import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sampleTicket, setupApp } from "../helpers.js";
import { createTicket } from "../../src/server/tickets/service.js";

let ctx: Awaited<ReturnType<typeof setupApp>>;
let headers: { cookie: string };
beforeEach(async () => {
  ctx = await setupApp();
  headers = await ctx.login();
});
afterEach(async () => ctx.close());

const create = async (overrides: Record<string, unknown> = {}) => {
  const res = await ctx.app.inject({ method: "POST", url: "/api/tickets", headers, payload: sampleTicket(overrides) });
  expect(res.statusCode).toBe(201);
  return res.json().ticket;
};
const act = (id: number, action: string, payload: object = {}, h = headers) =>
  ctx.app.inject({ method: "POST", url: `/api/tickets/${id}/${action}`, headers: h, payload });

describe("ticket lifecycle", () => {
  it("creates, accepts, comments and concludes with an audit trail", async () => {
    const t = await create();
    expect(t.status).toBe("pending");
    expect(t.createdBy.name).toBe("Admin Teste");

    const accepted = await act(t.id, "accept");
    expect(accepted.json().ticket.status).toBe("in_progress");
    expect(accepted.json().ticket.acceptedBy.id).toBe(ctx.admin.id);
    expect(accepted.json().ticket.assignedTo.id).toBe(ctx.admin.id);

    await act(t.id, "comments", { body: "Testando a fonte." });
    const done = await act(t.id, "conclude", { solution: "Fonte trocada." });
    expect(done.statusCode).toBe(200);
    const body = done.json();
    expect(body.ticket.status).toBe("concluded");
    expect(body.ticket.solution).toBe("Fonte trocada.");
    expect(body.events.map((e: { type: string }) => e.type)).toEqual(["created", "accepted", "commented", "concluded"]);
  });

  it("requires a reason to reject", async () => {
    const t = await create();
    expect((await act(t.id, "reject", { reason: "" })).statusCode).toBe(400);
    const res = await act(t.id, "reject", { reason: "Pedido fora do escopo da TI." });
    expect(res.json().ticket.status).toBe("rejected");
    expect(res.json().ticket.rejectionReason).toBe("Pedido fora do escopo da TI.");
  });

  it("blocks invalid transitions", async () => {
    const t = await create();
    expect((await act(t.id, "conclude", { solution: "feito" })).statusCode).toBe(409);
    await act(t.id, "reject", { reason: "duplicado" });
    expect((await act(t.id, "accept")).statusCode).toBe(409);
  });

  it("lets only one of two concurrent accepts succeed", async () => {
    const t = await create();
    const otherHeaders = await ctx.login("outro");
    const results = await Promise.all([act(t.id, "accept"), act(t.id, "accept", {}, otherHeaders)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });

  it("reassigns to another admin while in progress", async () => {
    const t = await create();
    await act(t.id, "accept");
    const res = await act(t.id, "assign", { adminId: ctx.other.id });
    expect(res.json().ticket.assignedTo.name).toBe("Outro Admin");
    expect(res.json().ticket.acceptedBy.name).toBe("Admin Teste");
  });

  it("validates required fields", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/tickets", headers, payload: sampleTicket({ sector: "  " }) });
    expect(res.statusCode).toBe(400);
    expect(res.json().fields[0].path).toBe("sector");
  });

  it("rejects a received time in the future", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/tickets",
      headers,
      payload: sampleTicket({ receivedAt: new Date(Date.now() + 3_600_000).toISOString() }),
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 404 for unknown tickets", async () => {
    expect((await ctx.app.inject({ url: "/api/tickets/999", headers })).statusCode).toBe(404);
  });
});

describe("queue, search and stats", () => {
  it("lists newest first and filters by status and search", async () => {
    const old = await create({ subject: "Impressora travada", receivedAt: new Date(Date.now() - 3_600_000).toISOString() });
    const recent = await create({ subject: "Senha expirada" });
    await act(old.id, "accept");

    const all = (await ctx.app.inject({ url: "/api/tickets", headers })).json().items;
    expect(all.map((t: { id: number }) => t.id)).toEqual([recent.id, old.id]);

    const pending = (await ctx.app.inject({ url: "/api/tickets?status=pending", headers })).json().items;
    expect(pending.map((t: { id: number }) => t.id)).toEqual([recent.id]);

    const search = (await ctx.app.inject({ url: "/api/tickets?q=impressora", headers })).json().items;
    expect(search.map((t: { id: number }) => t.id)).toEqual([old.id]);

    const byNumber = (await ctx.app.inject({ url: `/api/tickets?q=%23${recent.id}`, headers })).json().items;
    expect(byNumber.map((t: { id: number }) => t.id)).toEqual([recent.id]);
  });

  it("treats LIKE wildcards in search as literals", async () => {
    await create({ subject: "Erro 100% da CPU" });
    await create({ subject: "Outro assunto" });
    const res = (await ctx.app.inject({ url: "/api/tickets?q=100%25", headers })).json().items;
    expect(res).toHaveLength(1);
  });

  it("counts tickets by status and by admin", async () => {
    const a = await create();
    const b = await create();
    await create();
    await act(a.id, "accept");
    await act(b.id, "accept");
    await act(b.id, "conclude", { solution: "ok, resolvido" });
    const stats = (await ctx.app.inject({ url: "/api/stats", headers })).json();
    expect(stats.byStatus).toEqual({ pending: 1, in_progress: 1, concluded: 1, rejected: 0, cancelled: 0 });
    const mine = stats.byAdmin.find((x: { admin: { id: number } }) => x.admin.id === ctx.admin.id);
    expect(mine).toMatchObject({ accepted: 2, concluded: 1, inProgress: 1 });
  });
});

describe("priority flag", () => {
  /** Business hours 24/7 so assertions do not depend on when the suite runs. */
  const alwaysOpen = async (priorityMinutes = 10) => {
    const current = (await ctx.app.inject({ url: "/api/settings", headers })).json().settings;
    const res = await ctx.app.inject({
      method: "PUT",
      url: "/api/settings",
      headers,
      payload: {
        ...current,
        priorityMinutes,
        businessHours: { ...current.businessHours, start: "00:00", end: "24:00", workdays: [0, 1, 2, 3, 4, 5, 6] },
      },
    });
    expect(res.statusCode).toBe(200);
  };

  it("flags unaccepted tickets after the threshold and clears with a reason", async () => {
    await alwaysOpen(10);
    const fresh = await create();
    const late = await create({ receivedAt: new Date(Date.now() - 15 * 60_000).toISOString() });
    expect(fresh.priority).toBe(false);
    expect(late.priority).toBe(true);

    const onlyPriority = (await ctx.app.inject({ url: "/api/tickets?priority=1", headers })).json().items;
    expect(onlyPriority.map((t: { id: number }) => t.id)).toEqual([late.id]);
    expect((await ctx.app.inject({ url: "/api/stats", headers })).json().priority).toBe(1);

    await act(late.id, "accept");
    expect((await ctx.app.inject({ url: `/api/tickets/${late.id}`, headers })).json().ticket.priority).toBe(true);

    expect((await act(late.id, "clear-priority", { reason: "" })).statusCode).toBe(400);
    const cleared = await act(late.id, "clear-priority", { reason: "Aguardando peça do fornecedor." });
    expect(cleared.json().ticket.priority).toBe(false);
    expect(cleared.json().ticket.priorityClearedBy.id).toBe(ctx.admin.id);
  });

  it("honors a changed threshold", async () => {
    await alwaysOpen(30);
    const t = await create({ receivedAt: new Date(Date.now() - 15 * 60_000).toISOString() });
    expect(t.priority).toBe(false);
  });

  it("rejects invalid settings", async () => {
    const current = (await ctx.app.inject({ url: "/api/settings", headers })).json().settings;
    const res = await ctx.app.inject({
      method: "PUT",
      url: "/api/settings",
      headers,
      payload: { ...current, businessHours: { ...current.businessHours, start: "18:00", end: "08:00" } },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("bot intake (phase 2)", () => {
  it("creates tickets through the same function with the bot as actor", async () => {
    const t = await createTicket(ctx.db, sampleTicket(), { kind: "bot" });
    expect(t.createdBy).toBeNull();
    const detail = (await ctx.app.inject({ url: `/api/tickets/${t.id}`, headers })).json();
    expect(detail.events[0]).toMatchObject({ type: "created", admin: null, data: { via: "bot" } });
  });
});
