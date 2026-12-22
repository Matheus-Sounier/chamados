import type { Queryable } from "../db/db.js";
import type { BotTransport } from "../../shared/types.js";
import { enqueue } from "./outbox.js";
import { statusNotice, ticketSubject } from "./messages.js";

/**
 * Queues a status notice to the requester of a bot-originated ticket, in the same thread it
 * came from. Tickets typed in by admins (no bot conversation) are left to the manual reply box.
 */
export async function notifyRequester(
  tx: Queryable,
  ticketId: number,
  kind: "accepted" | "rejected" | "concluded",
): Promise<void> {
  const { rows } = await tx.query<{
    requesterName: string;
    requesterContact: string | null;
    subject: string;
    botTransport: BotTransport | null;
    botThread: string | null;
    reason: string | null;
    solution: string | null;
    assignee: string | null;
  }>(
    `select t.requester_name as "requesterName", t.requester_contact as "requesterContact", t.subject,
       t.bot_transport as "botTransport", t.bot_thread as "botThread",
       t.rejection_reason as reason, t.solution, a.name as assignee
     from tickets t left join admins a on a.id = t.assigned_to where t.id = $1`,
    [ticketId],
  );
  const t = rows[0];
  if (!t?.botTransport || !t.botThread || !t.requesterContact) return;
  await enqueue(tx, {
    transport: t.botTransport,
    thread: t.botThread,
    to: t.requesterContact,
    subject: ticketSubject(ticketId, t.subject),
    body: statusNotice(kind, { id: ticketId, ...t }),
    inReplyTo: t.botThread,
    ticketId,
  });
}
