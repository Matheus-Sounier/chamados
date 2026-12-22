import { z } from "zod";
import type { Db, Queryable } from "../db/db.js";
import { HttpError } from "../errors.js";
import { getSettings } from "../settings.js";
import { insertTicket } from "../tickets/service.js";
import type { BotTransport } from "../../shared/types.js";
import { enqueue } from "./outbox.js";
import { parseRequest, stripQuoted, subjectFrom, suggestCategory } from "./text.js";
import { createdReply, ticketSubject } from "./messages.js";

export interface UnhandledMessage {
  id: number;
  transport: BotTransport;
  address: string;
  name: string | null;
  subject: string | null;
  body: string;
  outcome: string | null;
  createdAt: string;
  /** Best-effort pre-fill for the manual ticket form. */
  guess: { sector: string | null; unit: string | null; problem: string | null; category: string | null };
}

/**
 * Inbound messages that did not become a ticket and nobody has handled yet, newest first.
 * A message is hidden once any ticket exists for its conversation (e.g. the person replied
 * correctly afterwards). Automated mail is only listed when `includeAutomated` is set.
 */
export async function listUnhandled(db: Queryable, includeAutomated = false): Promise<UnhandledMessage[]> {
  const settings = await getSettings(db);
  const { rows } = await db.query<Omit<UnhandledMessage, "guess">>(
    `select top 200 m.id, m.transport, m.address, m.name, m.subject, m.body, m.outcome,
       coalesce(m.received_at, m.created_at) as "createdAt"
     from bot_messages m
     where m.direction = 'in' and m.ticket_id is null and m.handled_at is null
       and ($1 = 1 or m.outcome is null or m.outcome <> 'ignored_automated')
       and not exists (select 1 from tickets t where t.bot_transport = m.transport and t.bot_thread = m.thread)
     order by coalesce(m.received_at, m.created_at) desc`,
    [includeAutomated],
  );
  return rows.map((r) => {
    const parsed = parseRequest(r.body, settings);
    const problem = parsed.problem ?? (stripQuoted(r.body) || null);
    return {
      ...r,
      createdAt: new Date(r.createdAt).toISOString(),
      guess: {
        sector: parsed.sector,
        unit: parsed.unit,
        problem,
        category: problem ? suggestCategory(problem, settings.categories) : null,
      },
    };
  });
}

export const ticketFromMessageSchema = z.object({
  sector: z.string().trim().min(1, "Campo obrigatório").max(80),
  unit: z.string().trim().min(1, "Campo obrigatório").max(80),
  subject: z.string().trim().max(160).optional(),
  description: z.string().trim().min(3, "Descreva o problema.").max(5000),
  category: z.string().trim().max(60).optional().nullable(),
  requesterName: z.string().trim().max(120).optional(),
});

async function loadOpen(tx: Queryable, id: number) {
  const { rows } = await tx.query<{
    id: number;
    transport: BotTransport;
    thread: string;
    externalId: string | null;
    address: string;
    name: string | null;
    createdAt: Date;
  }>(
    `select id, transport, thread, external_id as "externalId", address, name,
       coalesce(received_at, created_at) as "createdAt"
     from bot_messages with (updlock, rowlock)
     where id = $1 and direction = 'in' and ticket_id is null and handled_at is null`,
    [id],
  );
  if (!rows[0]) throw new HttpError(409, "Esta mensagem já foi tratada. Atualize a tela.");
  return rows[0];
}

/**
 * Turns an unhandled message into a ticket typed by an admin. The ticket joins the message's
 * conversation, so the requester gets the usual summary and later status notices.
 */
export async function createTicketFromMessage(
  db: Db,
  messageId: number,
  input: z.input<typeof ticketFromMessageSchema>,
  adminId: number,
): Promise<number> {
  const data = ticketFromMessageSchema.parse(input);
  return db.transaction(async (tx) => {
    const m = await loadOpen(tx, messageId);
    const subject = data.subject || subjectFrom(data.description, 160);
    const ticketId = await insertTicket(
      tx,
      {
        requesterName: data.requesterName || m.name || m.address,
        requesterContact: m.address,
        sector: data.sector,
        unit: data.unit,
        subject,
        description: data.description,
        category: data.category || null,
        channel: "gmail",
        receivedAt: new Date(m.createdAt),
      },
      { kind: "admin", id: adminId },
      { transport: m.transport, thread: m.thread },
    );
    await tx.query("update bot_messages set ticket_id = $2, handled_at = sysutcdatetime(), handled_by = $3 where id = $1", [
      messageId,
      ticketId,
      adminId,
    ]);
    await enqueue(tx, {
      transport: m.transport,
      thread: m.thread,
      to: m.address,
      subject: ticketSubject(ticketId, subject),
      body: createdReply({
        id: ticketId,
        requesterName: data.requesterName || m.name || "",
        sector: data.sector,
        unit: data.unit,
        description: data.description,
        category: data.category || null,
      }),
      inReplyTo: m.externalId,
      ticketId,
    });
    return ticketId;
  });
}

/** Marks a message as handled without a ticket (spam, duplicate, solved in person...). */
export async function dismissMessage(db: Db, messageId: number, adminId: number): Promise<void> {
  await db.transaction(async (tx) => {
    await loadOpen(tx, messageId);
    await tx.query("update bot_messages set handled_at = sysutcdatetime(), handled_by = $2 where id = $1", [messageId, adminId]);
  });
}
