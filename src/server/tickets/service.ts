import { z } from "zod";
import type { Db, Queryable } from "../db/db.js";
import { HttpError } from "../errors.js";
import { notifyRequester } from "../bot/notify.js";
import { CHANNELS, STATUS_LABEL, STATUSES } from "../../shared/types.js";
import type { AdminRef, BotTransport, Stats, Ticket, TicketEvent, TicketEventType, TicketStatus } from "../../shared/types.js";

/**
 * Who performs an action. Phase 1 is always an IT admin; the phase 2 intake bot
 * calls the same functions with `{ kind: "bot" }`.
 */
export type Actor = { kind: "admin"; id: number } | { kind: "bot" };

const text = (max: number) => z.string().trim().min(1, "Campo obrigatório").max(max);

export const createTicketSchema = z.object({
  requesterName: text(120),
  requesterContact: z.string().trim().max(200).optional().nullable(),
  sector: text(80),
  unit: text(80),
  subject: text(160),
  description: z.string().trim().max(5000).default(""),
  category: z.string().trim().max(60).optional().nullable(),
  channel: z.enum(CHANNELS),
  receivedAt: z.coerce.date(),
});
export type CreateTicketInput = z.input<typeof createTicketSchema>;

export const listQuerySchema = z.object({
  status: z.enum(STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

/** Selects an admin reference as two flat columns, reassembled by `refOf`. */
const ref = (alias: string, as: string) => `${alias}.id as "${as}Id", ${alias}.name as "${as}Name"`;
const refOf = (row: Record<string, unknown>, as: string): AdminRef | null =>
  row[`${as}Id`] == null ? null : { id: row[`${as}Id`] as number, name: row[`${as}Name`] as string };
const REFS = ["createdBy", "acceptedBy", "assignedTo", "rejectedBy", "concludedBy", "priorityClearedBy"] as const;

const TICKET_SELECT = `
  select t.id, t.requester_name as "requesterName", t.requester_contact as "requesterContact",
    t.sector, t.unit, t.subject, t.description, t.category, t.channel, t.status,
    t.received_at as "receivedAt", t.created_at as "createdAt",
    ${ref("cb", "createdBy")},
    ${ref("ab", "acceptedBy")}, t.accepted_at as "acceptedAt",
    ${ref("asg", "assignedTo")},
    ${ref("rb", "rejectedBy")}, t.rejected_at as "rejectedAt", t.rejection_reason as "rejectionReason",
    ${ref("co", "concludedBy")}, t.concluded_at as "concludedAt", t.solution,
    t.priority_cleared_at as "priorityClearedAt", ${ref("pc", "priorityClearedBy")},
    t.priority_cleared_reason as "priorityClearedReason", t.cancelled_at as "cancelledAt",
    t.bot_transport as "botTransport", t.bot_thread as "botThread"
  from tickets t
  left join admins cb on cb.id = t.created_by
  left join admins ab on ab.id = t.accepted_by
  left join admins asg on asg.id = t.assigned_to
  left join admins rb on rb.id = t.rejected_by
  left join admins co on co.id = t.concluded_by
  left join admins pc on pc.id = t.priority_cleared_by`;

function normalize(row: Record<string, unknown>): Ticket {
  const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
  const t = { ...row } as Record<string, unknown>;
  for (const key of REFS) {
    t[key] = refOf(row, key);
    delete t[`${key}Id`];
    delete t[`${key}Name`];
  }
  return {
    ...(t as unknown as Ticket),
    receivedAt: iso(row.receivedAt)!,
    createdAt: iso(row.createdAt)!,
    acceptedAt: iso(row.acceptedAt),
    rejectedAt: iso(row.rejectedAt),
    concludedAt: iso(row.concludedAt),
    priorityClearedAt: iso(row.priorityClearedAt),
    cancelledAt: iso(row.cancelledAt),
  };
}

const actorId = (actor: Actor) => (actor.kind === "admin" ? actor.id : null);

/** Appends to the audit trail; exported for the bot, which records requester messages. */
export async function addEvent(
  db: Queryable,
  ticketId: number,
  actor: Actor,
  type: TicketEventType,
  data: Record<string, unknown> = {},
) {
  await db.query("insert into ticket_events (ticket_id, admin_id, type, data) values ($1, $2, $3, $4)", [
    ticketId,
    actorId(actor),
    type,
    JSON.stringify(actor.kind === "bot" ? { ...data, via: "bot" } : data),
  ]);
}

/** Loads one ticket with admin references resolved. Throws 404 when missing. */
export async function getTicket(db: Queryable, id: number): Promise<Ticket> {
  const { rows } = await db.query(`${TICKET_SELECT} where t.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, `Chamado #${id} não encontrado.`);
  return normalize(rows[0]);
}

/** Lists tickets newest-first by arrival, optionally filtered by status and a text/#id search. */
export async function listTickets(db: Queryable, query: z.input<typeof listQuerySchema>): Promise<Ticket[]> {
  const q = listQuerySchema.parse(query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.status) {
    params.push(q.status);
    where.push(`t.status = $${params.length}`);
  }
  if (q.q) {
    const asNumber = /^#?(\d+)$/.exec(q.q);
    // Case- and accent-insensitive, with LIKE wildcards in the search text escaped.
    params.push(`%${q.q.replace(/[\\%_[]/g, (c) => `\\${c}`)}%`);
    const p = `$${params.length}`;
    const like = (col: string) => `${col} collate Latin1_General_CI_AI like ${p} escape '\\'`;
    const conds = ["t.subject", "t.requester_name", "t.sector", "t.unit"].map(like);
    if (asNumber) {
      params.push(Number(asNumber[1]));
      conds.push(`t.id = $${params.length}`);
    }
    where.push(`(${conds.join(" or ")})`);
  }
  params.push(q.limit);
  const sql = `${TICKET_SELECT} ${where.length ? `where ${where.join(" and ")}` : ""}
    order by t.received_at desc, t.id desc offset 0 rows fetch next $${params.length} rows only`;
  const { rows } = await db.query(sql, params);
  return rows.map(normalize);
}

/** Conversation a bot-created ticket belongs to. */
export interface BotOrigin {
  transport: BotTransport;
  thread: string;
}

/**
 * Inserts a validated ticket and its "created" event inside the caller's transaction.
 * The bot uses this directly so the ticket and its reply are committed together.
 */
export async function insertTicket(
  tx: Queryable,
  input: CreateTicketInput,
  actor: Actor,
  origin?: BotOrigin,
): Promise<number> {
  const data = createTicketSchema.parse(input);
  if (data.receivedAt.getTime() > Date.now() + 60_000) {
    throw new HttpError(400, "O horário de chegada da mensagem não pode estar no futuro.");
  }
  const { rows } = await tx.query<{ id: number }>(
    `insert into tickets (requester_name, requester_contact, sector, unit, subject, description, category,
       channel, received_at, created_by, bot_transport, bot_thread)
     output inserted.id
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      data.requesterName,
      data.requesterContact || null,
      data.sector,
      data.unit,
      data.subject,
      data.description,
      data.category || null,
      data.channel,
      data.receivedAt,
      actorId(actor),
      origin?.transport ?? null,
      origin?.thread ?? null,
    ],
  );
  const ticketId = rows[0]!.id;
  await addEvent(tx, ticketId, actor, "created", { channel: data.channel });
  return ticketId;
}

/** Single entry point for ticket creation, shared by the admin form (phase 1) and the bot (phase 2). */
export async function createTicket(db: Db, input: CreateTicketInput, actor: Actor, origin?: BotOrigin): Promise<Ticket> {
  const id = await db.transaction((tx) => insertTicket(tx, input, actor, origin));
  return getTicket(db, id);
}

/**
 * Compare-and-set status update: only applies when the ticket is still in `from`,
 * so two admins cannot accept the same ticket concurrently.
 */
async function transition(
  db: Db,
  id: number,
  from: TicketStatus,
  set: string,
  params: unknown[],
  actor: Actor,
  event: TicketEventType,
  eventData: Record<string, unknown>,
  after?: (tx: Queryable) => Promise<void>,
): Promise<Ticket> {
  await db.transaction(async (tx) => {
    const { rows } = await tx.query(
      `update tickets set ${set}, updated_at = sysutcdatetime() output inserted.id where id = $1 and status = $${params.length + 2}`,
      [id, ...params, from],
    );
    if (!rows.length) {
      const current = await tx.query<{ status: TicketStatus }>("select status from tickets where id = $1", [id]);
      if (!current.rows[0]) throw new HttpError(404, `Chamado #${id} não encontrado.`);
      throw new HttpError(409, `Este chamado já está como "${STATUS_LABEL[current.rows[0].status]}". Atualize a tela.`);
    }
    await addEvent(tx, id, actor, event, eventData);
    await after?.(tx);
  });
  return getTicket(db, id);
}

const reasonSchema = z.string().trim().min(3, "Explique o motivo em poucas palavras.").max(1000);

/** pending → in_progress; the accepting admin becomes the assignee. */
export function acceptTicket(db: Db, id: number, actor: Actor & { kind: "admin" }) {
  return transition(
    db,
    id,
    "pending",
    "status = 'in_progress', accepted_by = $2, accepted_at = sysutcdatetime(), assigned_to = $2",
    [actor.id],
    actor,
    "accepted",
    {},
    (tx) => notifyRequester(tx, id, "accepted"),
  );
}

/** pending → rejected, with a mandatory reason shown to the requester. */
export function rejectTicket(db: Db, id: number, reason: string, actor: Actor & { kind: "admin" }) {
  const r = reasonSchema.parse(reason);
  return transition(
    db,
    id,
    "pending",
    "status = 'rejected', rejected_by = $2, rejected_at = sysutcdatetime(), rejection_reason = $3",
    [actor.id, r],
    actor,
    "rejected",
    { reason: r },
    (tx) => notifyRequester(tx, id, "rejected"),
  );
}

/** in_progress → concluded, recording the solution as the ticket's documentation. */
export function concludeTicket(db: Db, id: number, solution: string, actor: Actor & { kind: "admin" }) {
  const s = z.string().trim().min(3, "Descreva o que foi feito.").max(10_000).parse(solution);
  return transition(
    db,
    id,
    "in_progress",
    "status = 'concluded', concluded_by = $2, concluded_at = sysutcdatetime(), solution = $3",
    [actor.id, s],
    actor,
    "concluded",
    {},
    (tx) => notifyRequester(tx, id, "concluded"),
  );
}

/**
 * Requester-initiated cancel ("interrompa"), only while nobody has accepted the ticket.
 * Runs inside the caller's transaction; returns the status the ticket was found in.
 */
export async function cancelByRequester(tx: Queryable, id: number): Promise<TicketStatus | null> {
  const { rows } = await tx.query<{ id: number }>(
    `update tickets set status = 'cancelled', cancelled_at = sysutcdatetime(), updated_at = sysutcdatetime()
     output inserted.id where id = $1 and status = 'pending'`,
    [id],
  );
  if (rows.length) {
    await addEvent(tx, id, { kind: "bot" }, "cancelled", {});
    return "pending";
  }
  const current = await tx.query<{ status: TicketStatus }>("select status from tickets where id = $1", [id]);
  return current.rows[0]?.status ?? null;
}

/** Reassigns an in-progress ticket to another active admin. */
export async function assignTicket(db: Db, id: number, adminId: number, actor: Actor & { kind: "admin" }) {
  const target = await db.query<AdminRef>("select id, name from admins where id = $1 and active = 1", [adminId]);
  if (!target.rows[0]) throw new HttpError(400, "Escolha um admin ativo.");
  return transition(db, id, "in_progress", "assigned_to = $2", [adminId], actor, "assigned", {
    to: target.rows[0],
  });
}

/** Manually removes the priority flag from an open ticket; a reason is required and audited. */
export async function clearPriority(db: Db, id: number, reason: string, actor: Actor & { kind: "admin" }) {
  const r = reasonSchema.parse(reason);
  await db.transaction(async (tx) => {
    const { rows } = await tx.query(
      `update tickets set priority_cleared_at = sysutcdatetime(), priority_cleared_by = $2, priority_cleared_reason = $3,
         updated_at = sysutcdatetime()
       output inserted.id
       where id = $1 and status in ('pending', 'in_progress') and priority_cleared_at is null`,
      [id, actor.id, r],
    );
    if (!rows.length) throw new HttpError(409, "A marca de prioridade não pode ser removida deste chamado.");
    await addEvent(tx, id, actor, "priority_cleared", { reason: r });
  });
  return getTicket(db, id);
}

/** Appends a comment to the ticket's audit trail. */
export async function addComment(db: Db, id: number, body: string, actor: Actor) {
  const b = z.string().trim().min(1, "Escreva o comentário.").max(5000).parse(body);
  await getTicket(db, id);
  await addEvent(db, id, actor, "commented", { body: b });
}

/** Returns the ticket's audit trail in chronological order. */
export async function listEvents(db: Queryable, id: number): Promise<TicketEvent[]> {
  const { rows } = await db.query<Record<string, unknown> & { id: number; type: TicketEventType; data: string; createdAt: Date }>(
    `select e.id, e.type, ${ref("a", "admin")}, e.data, e.created_at as "createdAt"
     from ticket_events e left join admins a on a.id = e.admin_id
     where e.ticket_id = $1 order by e.created_at, e.id`,
    [id],
  );
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    admin: refOf(r, "admin"),
    data: JSON.parse(r.data) as Record<string, unknown>,
    createdAt: new Date(r.createdAt).toISOString(),
  }));
}

/** Ticket counts per status and per admin. The priority count is derived by the caller. */
export async function getStats(db: Queryable): Promise<Omit<Stats, "priority">> {
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<TicketStatus, number>;
  const counts = await db.query<{ status: TicketStatus; n: number }>(
    "select status, count(*) as n from tickets group by status",
  );
  for (const row of counts.rows) byStatus[row.status] = row.n;
  const { rows } = await db.query<{ id: number; name: string; accepted: number; concluded: number; inProgress: number }>(
    `select a.id, a.name,
       (select count(*) from tickets where accepted_by = a.id) as accepted,
       (select count(*) from tickets where concluded_by = a.id) as concluded,
       (select count(*) from tickets where assigned_to = a.id and status = 'in_progress') as "inProgress"
     from admins a order by accepted desc, a.name`,
  );
  return {
    byStatus,
    byAdmin: rows.map((r) => ({
      admin: { id: r.id, name: r.name },
      accepted: r.accepted,
      concluded: r.concluded,
      inProgress: r.inProgress,
    })),
  };
}
