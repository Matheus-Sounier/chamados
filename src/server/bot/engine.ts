import type { Db, Queryable } from "../db/db.js";
import type { BotTransport, Settings } from "../../shared/types.js";
import { getSettings } from "../settings.js";
import { addEvent, cancelByRequester, insertTicket } from "../tickets/service.js";
import { enqueue } from "./outbox.js";
import { isInterruptCommand, parseRequest, stripQuoted, subjectFrom, suggestCategory } from "./text.js";
import * as msg from "./messages.js";

/** A message received on any channel, already reduced to plain text. */
export interface InboundMessage {
  transport: BotTransport;
  /** Provider id used for deduplication (email Message-ID). */
  externalId: string | null;
  /** Conversation key: the root Message-ID of the email thread. */
  thread: string;
  /** Id to reply to (the message's own Message-ID for email). */
  replyTo: string | null;
  fromAddress: string;
  fromName: string | null;
  subject: string | null;
  text: string;
  receivedAt: Date;
  /** Auto-replies, bounces and mailing-list traffic must never get an answer. */
  automated: boolean;
}

export type InboundOutcome =
  | "duplicate"
  | "ignored_automated"
  | "ignored_sender"
  | "rate_limited"
  | "ticket_created"
  | "template_sent"
  | "interrupted"
  | "interrupt_too_late"
  | "comment_added";

export interface EngineOptions {
  /** Email domains allowed to open tickets (e.g. ["empresa.com.br"]). Empty = any. */
  allowedDomains: string[];
  /** The bot's own address, never answered (prevents loops). */
  ownAddress?: string;
  /** Max inbound messages answered per sender per hour. */
  maxPerHour?: number;
}

const ticketIdFromSubject = (subject: string | null) => {
  const m = /\[chamado #(\d+)\]/i.exec(subject ?? "");
  return m ? Number(m[1]) : null;
};

/** Finds the ticket a message refers to: same thread, or a "[Chamado #N]" subject, always from its requester. */
async function findTicket(tx: Queryable, m: InboundMessage): Promise<{ id: number; status: string } | null> {
  const byThread = await tx.query<{ id: number; status: string }>(
    `select top 1 id, status from tickets where bot_transport = $1 and bot_thread = $2 and lower(requester_contact) = $3
     order by id desc`,
    [m.transport, m.thread, m.fromAddress],
  );
  if (byThread.rows[0]) return byThread.rows[0];
  const id = ticketIdFromSubject(m.subject);
  if (!id) return null;
  const bySubject = await tx.query<{ id: number; status: string }>(
    "select id, status from tickets where id = $1 and lower(requester_contact) = $2",
    [id, m.fromAddress],
  );
  return bySubject.rows[0] ?? null;
}

/**
 * Processes one inbound message end to end, in one transaction: dedupe, filter, then either
 * create a ticket, cancel one ("interrompa"), attach a follow-up, or send the template.
 * Every reply is queued in the outbox; nothing is sent from here.
 */
export async function handleInbound(db: Db, input: InboundMessage, opts: EngineOptions): Promise<InboundOutcome> {
  const m = {
    ...input,
    fromAddress: input.fromAddress.trim().toLowerCase().slice(0, 320),
    externalId: input.externalId?.slice(0, 800) ?? null,
    thread: input.thread.slice(0, 800),
    fromName: input.fromName?.slice(0, 200) ?? null,
    subject: input.subject?.slice(0, 400) ?? null,
  };
  const settings = await getSettings(db);

  return db.transaction(async (tx) => {
    const logged = await tx.query<{ id: number }>(
      `insert into bot_messages (transport, direction, external_id, thread, address, name, subject, body, received_at)
       output inserted.id
       select $1, 'in', $2, $3, $4, $5, $6, $7, $8
       where $2 is null or not exists (
         select 1 from bot_messages with (updlock, holdlock) where transport = $1 and external_id = $2)`,
      [m.transport, m.externalId, m.thread, m.fromAddress, m.fromName, m.subject, m.text.slice(0, 20_000), m.receivedAt],
    );
    const logId = logged.rows[0]?.id;
    if (!logId) return "duplicate";
    const done = async (outcome: InboundOutcome, ticketId: number | null = null) => {
      await tx.query("update bot_messages set outcome = $2, ticket_id = $3 where id = $1", [logId, outcome, ticketId]);
      return outcome;
    };

    const domain = m.fromAddress.split("@")[1] ?? "";
    if (m.automated || m.fromAddress === opts.ownAddress?.toLowerCase() || /^(mailer-daemon|postmaster|no-?reply)@/.test(m.fromAddress)) {
      return done("ignored_automated");
    }
    if (opts.allowedDomains.length && !opts.allowedDomains.includes(domain)) return done("ignored_sender");

    const recent = await tx.query<{ n: number }>(
      `select count(*) as n from bot_messages
       where transport = $1 and address = $2 and direction = 'in' and created_at > dateadd(hour, -1, sysutcdatetime())`,
      [m.transport, m.fromAddress],
    );
    const limit = opts.maxPerHour ?? 15;
    const count = recent.rows[0]?.n ?? 0;
    if (count > limit) {
      if (count === limit + 1) await reply(tx, m, msg.rateLimitedReply(m.fromName));
      return done("rate_limited");
    }

    const existing = await findTicket(tx, m);

    if (isInterruptCommand(m.text)) {
      if (!existing) {
        await reply(tx, m, msg.templateReply({ name: m.fromName, ...lists(settings) }));
        return done("template_sent");
      }
      const status = await cancelByRequester(tx, existing.id);
      if (status === "pending") {
        await reply(tx, m, msg.templateReply({ name: m.fromName, intro: msg.interruptedIntro(existing.id), ...lists(settings) }), existing.id);
        return done("interrupted", existing.id);
      }
      await reply(tx, m, msg.interruptTooLateReply(existing.id, m.fromName ?? "", (status ?? "cancelled") as ClosedStatus), existing.id);
      return done("interrupt_too_late", existing.id);
    }

    if (existing && (existing.status === "pending" || existing.status === "in_progress")) {
      await addEvent(tx, existing.id, { kind: "bot" }, "requester_message", {
        body: stripQuoted(m.text).slice(0, 5000),
        from: m.fromAddress,
      });
      await reply(tx, m, msg.commentReceivedReply(existing.id, m.fromName ?? ""), existing.id);
      return done("comment_added", existing.id);
    }

    const parsed = parseRequest(m.text, settings);
    if (!parsed.sector || !parsed.unit || !parsed.problem) {
      await reply(tx, m, msg.templateReply({ name: m.fromName, parsed, ...lists(settings) }));
      return done("template_sent");
    }

    const category = suggestCategory(parsed.problem, settings.categories);
    const ticketId = await insertTicket(
      tx,
      {
        requesterName: m.fromName?.trim() || m.fromAddress,
        requesterContact: m.fromAddress,
        sector: parsed.sector,
        unit: parsed.unit,
        subject: subjectFrom(parsed.problem, 160),
        description: parsed.problem,
        category,
        // The simulator imitates email, so both transports are the Gmail channel.
        channel: "gmail",
        receivedAt: m.receivedAt,
      },
      { kind: "bot" },
      { transport: m.transport, thread: m.thread },
    );
    await enqueue(tx, {
      transport: m.transport,
      thread: m.thread,
      to: m.fromAddress,
      subject: msg.ticketSubject(ticketId, subjectFrom(parsed.problem, 160)),
      body: msg.createdReply({
        id: ticketId,
        requesterName: m.fromName ?? "",
        sector: parsed.sector,
        unit: parsed.unit,
        description: parsed.problem,
        category,
      }),
      inReplyTo: m.replyTo,
      ticketId,
    });
    return done("ticket_created", ticketId);
  });
}

type ClosedStatus = "in_progress" | "concluded" | "rejected" | "cancelled";
const lists = (s: Settings) => ({ sectors: s.sectors, units: s.units });

function reply(tx: Queryable, m: InboundMessage, body: string, ticketId: number | null = null) {
  return enqueue(tx, {
    transport: m.transport,
    thread: m.thread,
    to: m.fromAddress,
    subject: msg.replySubject(m.subject),
    body,
    inReplyTo: m.replyTo,
    ticketId,
  });
}
