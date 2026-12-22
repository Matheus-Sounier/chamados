import type { Queryable } from "../db/db.js";
import type { BotTransport } from "../../shared/types.js";

export interface OutgoingMessage {
  transport: BotTransport;
  thread: string;
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
  ticketId?: number | null;
}

/** Queues a reply for delivery. Call inside the transaction of the change that caused it. */
export async function enqueue(db: Queryable, msg: OutgoingMessage): Promise<void> {
  await db.query(
    `insert into outbox (transport, thread, to_address, subject, body, in_reply_to, ticket_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [msg.transport, msg.thread, msg.to, msg.subject, msg.body, msg.inReplyTo ?? null, msg.ticketId ?? null],
  );
}

export interface OutboxRow {
  id: number;
  thread: string;
  toAddress: string;
  subject: string;
  body: string;
  inReplyTo: string | null;
  attempts: number;
}

/**
 * Claims due messages for a transport. `for update skip locked` lets several workers run
 * without sending the same message twice.
 */
export async function claimDue(db: Queryable, transport: BotTransport, limit = 20): Promise<OutboxRow[]> {
  const { rows } = await db.query<OutboxRow>(
    `update outbox set next_attempt_at = now() + interval '5 minutes'
     where id in (
       select id from outbox where transport = $1 and status = 'pending' and next_attempt_at <= now()
       order by id limit $2 for update skip locked)
     returning id, thread, to_address as "toAddress", subject, body, in_reply_to as "inReplyTo", attempts`,
    [transport, limit],
  );
  return rows;
}

const MAX_ATTEMPTS = 6;

export async function markSent(db: Queryable, id: number): Promise<void> {
  await db.query("update outbox set status = 'sent', sent_at = now(), attempts = attempts + 1 where id = $1", [id]);
}

/** Records a failed delivery and schedules a retry with exponential backoff, giving up after a few attempts. */
export async function markFailed(db: Queryable, row: OutboxRow, error: string): Promise<void> {
  const attempts = row.attempts + 1;
  const delayMinutes = Math.min(2 ** attempts, 60);
  await db.query(
    `update outbox set attempts = $2::int, last_error = $3,
       status = case when $2::int >= $4::int then 'failed' else 'pending' end,
       next_attempt_at = now() + make_interval(mins => $5::int)
     where id = $1`,
    [row.id, attempts, error.slice(0, 500), MAX_ATTEMPTS, delayMinutes],
  );
}
