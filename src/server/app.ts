import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { z, ZodError } from "zod";
import type { Db } from "./db/db.js";
import { HttpError } from "./errors.js";
import { DUMMY_HASH, verifyPassword } from "./auth/password.js";
import {
  createSession,
  deleteSession,
  findSession,
  hashToken,
  sessionCookieName,
  SESSION_TTL_MS,
  type SessionAdmin,
} from "./auth/sessions.js";
import { changePassword, createAdmin, listAdmins, setAdminActive } from "./admin/admins.js";
import { getSettings, saveSettings } from "./settings.js";
import { recordAudit } from "./audit.js";
import { randomUUID } from "node:crypto";
import { handleInbound } from "./bot/engine.js";
import { createTicketFromMessage, dismissMessage, listUnhandled } from "./bot/triage.js";
import * as tickets from "./tickets/service.js";
import { isPriority, waitingMs } from "../shared/business-hours.js";
import type { Settings, Ticket } from "../shared/types.js";

declare module "fastify" {
  interface FastifyRequest {
    admin: SessionAdmin | null;
  }
}

export interface AppOptions {
  db: Db;
  cookieSecure?: boolean;
  /** Directory with the built web panel (dist/web). When absent, only the API is served. */
  webDir?: string;
  logger?: boolean;
  /** Trust X-Forwarded-* only when a reverse proxy sits in front; otherwise clients could spoof their IP. */
  trustProxy?: boolean;
  /** Max login attempts per minute per IP. */
  loginRateLimit?: number;
}

const idParam = z.object({ id: z.coerce.number().int().positive() });

/** Adds derived fields: the priority flag and business-time waiting duration. */
function withComputed(ticket: Ticket, settings: Settings, now: Date) {
  return {
    ...ticket,
    priority: isPriority(ticket, settings.businessHours, settings.priorityMinutes, now),
    waitingMs: waitingMs(ticket, settings.businessHours, now),
  };
}

/** Builds the Fastify app: JSON API under /api plus, when built, the static web panel. */
export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const { db } = opts;
  const SESSION_COOKIE = sessionCookieName(opts.cookieSecure ?? false);
  const app = Fastify({
    logger: opts.logger
      ? { redact: ["req.headers.cookie", "req.headers.authorization", "res.headers[\"set-cookie\"]"] }
      : false,
    trustProxy: opts.trustProxy ?? false,
    bodyLimit: 256 * 1024,
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  app.decorateRequest("admin", null);

  // CSRF defense in depth on top of SameSite=Strict: mutations must be JSON and, when the
  // browser reports it, same-origin.
  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/")) return;
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const type = req.headers["content-type"] ?? "";
      if (!type.startsWith("application/json")) {
        return reply.code(415).send({ error: "Envie os dados como JSON." });
      }
      const site = req.headers["sec-fetch-site"];
      if (site && site !== "same-origin" && site !== "none") {
        return reply.code(403).send({ error: "Requisição de outra origem bloqueada." });
      }
    }
    const token = req.cookies[SESSION_COOKIE];
    if (token) req.admin = await findSession(db, token);
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return reply.code(400).send({
        error: first ? first.message : "Dados inválidos.",
        fields: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: (err as Error).message });
    req.log.error(err);
    return reply.code(500).send({ error: "Erro interno. Tente de novo; se continuar, veja os logs do servidor." });
  });

  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.admin) return reply.code(401).send({ error: "Faça login para continuar." });
  };
  const actor = (req: FastifyRequest) => ({ kind: "admin" as const, id: req.admin!.id });

  app.get("/api/health", async () => {
    await db.query("select 1");
    return { ok: true };
  });

  app.post(
    "/api/auth/login",
    { config: { rateLimit: { max: opts.loginRateLimit ?? 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const body = z
        .object({ username: z.string().trim().toLowerCase().max(60), password: z.string().max(200) })
        .parse(req.body);
      const { rows } = await db.query<{ id: number; password_hash: string }>(
        "select id, password_hash from admins where username = $1 and active = 1",
        [body.username],
      );
      const admin = rows[0];
      const ok = await verifyPassword(body.password, admin?.password_hash ?? DUMMY_HASH);
      if (!admin || !ok) {
        await recordAudit(db, { action: "login_failed", adminId: admin?.id, ip: req.ip, data: { username: body.username } });
        return reply.code(401).send({ error: "Usuário ou senha incorretos." });
      }
      await recordAudit(db, { action: "login_succeeded", adminId: admin.id, ip: req.ip });
      const token = await createSession(db, admin.id);
      reply.setCookie(SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: "strict",
        secure: opts.cookieSecure ?? false,
        path: "/",
        maxAge: SESSION_TTL_MS / 1000,
      });
      return { admin: await findSession(db, token) };
    },
  );

  app.post("/api/auth/logout", async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deleteSession(db, token);
    if (req.admin) await recordAudit(db, { action: "logout", adminId: req.admin.id, ip: req.ip });
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/me", async (req, reply) => {
    if (!req.admin) return reply.code(401).send({ error: "Sem sessão." });
    return { admin: req.admin };
  });

  app.post("/api/auth/password", { preHandler: requireAdmin }, async (req) => {
    const body = z.object({ current: z.string(), next: z.string() }).parse(req.body);
    const { rows } = await db.query<{ password_hash: string }>("select password_hash from admins where id = $1", [
      req.admin!.id,
    ]);
    if (!rows[0] || !(await verifyPassword(body.current, rows[0].password_hash))) {
      throw new HttpError(400, "A senha atual está incorreta.");
    }
    await changePassword(db, req.admin!.id, body.next);
    await db.query("delete from sessions where admin_id = $1 and token_hash <> $2", [
      req.admin!.id,
      hashToken(req.cookies[SESSION_COOKIE]!),
    ]);
    await recordAudit(db, { action: "password_changed", adminId: req.admin!.id, ip: req.ip });
    return { ok: true };
  });

  app.get("/api/tickets", { preHandler: requireAdmin }, async (req) => {
    const query = req.query as Record<string, string>;
    const priorityOnly = query.priority === "1";
    const [list, settings] = await Promise.all([
      tickets.listTickets(db, { ...query, limit: priorityOnly ? 200 : query.limit }),
      getSettings(db),
    ]);
    const now = new Date();
    let items = list.map((t) => withComputed(t, settings, now));
    if (priorityOnly) items = items.filter((t) => t.priority);
    return { items, settings, serverTime: now.toISOString() };
  });

  app.post("/api/tickets", { preHandler: requireAdmin }, async (req, reply) => {
    const ticket = await tickets.createTicket(db, req.body as tickets.CreateTicketInput, actor(req));
    return reply.code(201).send({ ticket: withComputed(ticket, await getSettings(db), new Date()) });
  });

  app.get("/api/tickets/:id", { preHandler: requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const [ticket, events, settings] = await Promise.all([
      tickets.getTicket(db, id),
      tickets.listEvents(db, id),
      getSettings(db),
    ]);
    return { ticket: withComputed(ticket, settings, new Date()), events };
  });

  const action = (
    path: string,
    run: (id: number, body: Record<string, unknown>, req: FastifyRequest) => Promise<unknown>,
  ) =>
    app.post(`/api/tickets/:id/${path}`, { preHandler: requireAdmin }, async (req) => {
      const { id } = idParam.parse(req.params);
      await run(id, (req.body ?? {}) as Record<string, unknown>, req);
      const [ticket, events, settings] = await Promise.all([
        tickets.getTicket(db, id),
        tickets.listEvents(db, id),
        getSettings(db),
      ]);
      return { ticket: withComputed(ticket, settings, new Date()), events };
    });

  action("accept", (id, _b, req) => tickets.acceptTicket(db, id, actor(req)));
  action("reject", (id, b, req) => tickets.rejectTicket(db, id, String(b.reason ?? ""), actor(req)));
  action("conclude", (id, b, req) => tickets.concludeTicket(db, id, String(b.solution ?? ""), actor(req)));
  action("assign", (id, b, req) => tickets.assignTicket(db, id, Number(b.adminId), actor(req)));
  action("clear-priority", (id, b, req) => tickets.clearPriority(db, id, String(b.reason ?? ""), actor(req)));
  action("comments", (id, b, req) => tickets.addComment(db, id, String(b.body ?? ""), actor(req)));

  app.get("/api/stats", { preHandler: requireAdmin }, async () => {
    const [base, open, settings] = await Promise.all([
      tickets.getStats(db),
      Promise.all([
        tickets.listTickets(db, { status: "pending", limit: 200 }),
        tickets.listTickets(db, { status: "in_progress", limit: 200 }),
      ]),
      getSettings(db),
    ]);
    const now = new Date();
    const priority = open.flat().filter((t) => isPriority(t, settings.businessHours, settings.priorityMinutes, now)).length;
    return { ...base, priority };
  });

  app.get("/api/settings", { preHandler: requireAdmin }, async () => ({ settings: await getSettings(db) }));
  app.put("/api/settings", { preHandler: requireAdmin }, async (req) => {
    const settings = await saveSettings(db, req.body as Settings);
    await recordAudit(db, { action: "settings_changed", adminId: req.admin!.id, ip: req.ip, data: { settings } });
    return { settings };
  });

  app.get("/api/admins", { preHandler: requireAdmin }, async () => ({ admins: await listAdmins(db) }));
  app.post("/api/admins", { preHandler: requireAdmin }, async (req, reply) => {
    const body = z
      .object({
        name: z.string().trim().min(1, "Informe o nome.").max(120),
        username: z.string().trim().regex(/^[a-zA-Z0-9._-]{3,40}$/, "Use de 3 a 40 letras, números, ponto, hífen ou _"),
        password: z.string().max(200),
      })
      .parse(req.body);
    const admin = await createAdmin(db, body);
    await recordAudit(db, { action: "admin_created", adminId: req.admin!.id, ip: req.ip, data: { target: admin.id, username: admin.username } });
    return reply.code(201).send({ admin });
  });
  app.post("/api/admins/:id/active", { preHandler: requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { active } = z.object({ active: z.boolean() }).parse(req.body);
    await setAdminActive(db, id, active, req.admin!.id);
    await recordAudit(db, { action: active ? "admin_activated" : "admin_deactivated", adminId: req.admin!.id, ip: req.ip, data: { target: id } });
    return { admins: await listAdmins(db) };
  });

  /** Simulator: talk to the real bot engine as an employee; replies are delivered instantly to the page. */
  const simulatorThread = async (thread: string) => {
    await db.query("update outbox set status = 'sent', sent_at = sysutcdatetime() where transport = 'simulator' and thread = $1 and status = 'pending'", [thread]);
    const { rows } = await db.query<{ direction: "in" | "out"; body: string; createdAt: Date; ticketId: number | null }>(
      `select 'in' as direction, body, created_at as "createdAt", ticket_id as "ticketId" from bot_messages
         where transport = 'simulator' and thread = $1
       union all
       select 'out', body, created_at, ticket_id from outbox where transport = 'simulator' and thread = $1
       order by "createdAt"`,
      [thread],
    );
    return { thread, messages: rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt).toISOString() })) };
  };

  app.post("/api/bot/simulate", { preHandler: requireAdmin }, async (req) => {
    const body = z
      .object({
        name: z.string().trim().min(1, "Informe o nome de quem está escrevendo.").max(120),
        email: z.string().trim().toLowerCase().email("Informe um e-mail válido."),
        text: z.string().trim().min(1, "Escreva a mensagem.").max(5000),
        thread: z.string().uuid().optional(),
      })
      .parse(req.body);
    const thread = body.thread ?? randomUUID();
    const id = `<${randomUUID()}@simulador>`;
    const outcome = await handleInbound(
      db,
      {
        transport: "simulator",
        externalId: id,
        thread,
        replyTo: id,
        fromAddress: body.email,
        fromName: body.name,
        subject: body.thread ? null : "Pedido para a TI",
        text: body.text,
        receivedAt: new Date(),
        automated: false,
      },
      { allowedDomains: [], maxPerHour: 1000 },
    );
    return { outcome, ...(await simulatorThread(thread)) };
  });

  app.get("/api/bot/simulate/:thread", { preHandler: requireAdmin }, async (req) => {
    const { thread } = z.object({ thread: z.string().uuid() }).parse(req.params);
    return simulatorThread(thread);
  });

  app.get("/api/bot/messages", { preHandler: requireAdmin }, async (req) => {
    const { automated } = z.object({ automated: z.enum(["0", "1"]).optional() }).parse(req.query);
    return { messages: await listUnhandled(db, automated === "1") };
  });

  app.post("/api/bot/messages/:id/ticket", { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const ticketId = await createTicketFromMessage(db, id, req.body as never, req.admin!.id);
    return reply.code(201).send({ ticketId });
  });

  app.post("/api/bot/messages/:id/dismiss", { preHandler: requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    await dismissMessage(db, id, req.admin!.id);
    return { ok: true };
  });

  app.all("/api/*", async (_req, reply) => reply.code(404).send({ error: "Rota não encontrada." }));

  if (opts.webDir && existsSync(opts.webDir)) {
    await app.register(fastifyStatic, { root: opts.webDir, wildcard: false });
    app.setNotFoundHandler((_req, reply) => reply.sendFile("index.html"));
  }

  return app;
}
