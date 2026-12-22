import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import nodemailer, { type Transporter } from "nodemailer";
import type { Db } from "../db/db.js";
import { handleInbound, type EngineOptions, type InboundMessage } from "./engine.js";
import { claimDue, markFailed, markSent } from "./outbox.js";

export interface GmailConfig {
  user: string;
  /** Google app password (the account needs 2-Step Verification). */
  password: string;
  fromName: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
}

/** Reads the bot's mail settings from the environment; null when the Gmail bot is not configured. */
export function gmailConfigFromEnv(env = process.env): GmailConfig | null {
  if (!env.BOT_GMAIL_USER || !env.BOT_GMAIL_APP_PASSWORD) return null;
  return {
    user: env.BOT_GMAIL_USER,
    password: env.BOT_GMAIL_APP_PASSWORD.replace(/\s+/g, ""),
    fromName: env.BOT_FROM_NAME ?? "Chamados TI",
    imapHost: env.BOT_IMAP_HOST ?? "imap.gmail.com",
    imapPort: Number(env.BOT_IMAP_PORT ?? 993),
    smtpHost: env.BOT_SMTP_HOST ?? "smtp.gmail.com",
    smtpPort: Number(env.BOT_SMTP_PORT ?? 465),
  };
}

const first = (a: AddressObject | AddressObject[] | undefined) => (Array.isArray(a) ? a[0] : a)?.value[0];
const ids = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? v.split(/\s+/) : []).filter(Boolean);

/** True for auto-replies, bounces and list traffic (RFC 3834 and common vendor headers). */
export function isAutomated(mail: ParsedMail): boolean {
  const raw = new Map(mail.headerLines.map((h) => [h.key.toLowerCase(), h.line.slice(h.line.indexOf(":") + 1).trim().toLowerCase()]));
  const auto = raw.get("auto-submitted");
  if (auto && auto !== "no") return true;
  if (["bulk", "junk", "list", "auto_reply"].includes(raw.get("precedence") ?? "")) return true;
  if (["x-autoreply", "x-autorespond", "list-id", "list-unsubscribe", "x-auto-response-suppress"].some((k) => raw.has(k))) return true;
  return (raw.get("content-type") ?? "").includes("multipart/report");
}

function textFromHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/**
 * Converts a raw RFC 822 message into the engine's channel-neutral form. Only the plain
 * text is kept (HTML is reduced to text, never rendered); attachments are ignored.
 * The thread key is the first Message-ID in References, so a whole email thread maps to one key.
 */
export async function toInbound(raw: Buffer | string, receivedAt: Date): Promise<InboundMessage> {
  const mail = await simpleParser(raw);
  const from = first(mail.from);
  const messageId = mail.messageId ?? null;
  const references = ids(mail.references);
  const thread = references[0] ?? ids(mail.inReplyTo)[0] ?? messageId ?? `no-id:${receivedAt.toISOString()}:${from?.address}`;
  return {
    transport: "gmail",
    externalId: messageId,
    thread,
    replyTo: messageId,
    fromAddress: (from?.address ?? "").toLowerCase(),
    fromName: from?.name || null,
    subject: mail.subject ?? null,
    text: mail.text ?? (typeof mail.html === "string" ? textFromHtml(mail.html) : ""),
    receivedAt,
    automated: isAutomated(mail),
  };
}

/** Sends every due outbox message for Gmail, keeping each reply in its original thread. */
export async function sendDue(db: Db, transporter: Pick<Transporter, "sendMail">, from: { name: string; address: string }) {
  let sent = 0;
  for (const row of await claimDue(db, "gmail")) {
    try {
      const references = [...new Set([row.thread, row.inReplyTo].filter((x): x is string => !!x && !x.startsWith("no-id:")))];
      await transporter.sendMail({
        from: { name: from.name, address: from.address },
        to: row.toAddress,
        subject: row.subject,
        text: row.body,
        inReplyTo: row.inReplyTo ?? undefined,
        references,
        headers: { "Auto-Submitted": "auto-replied" },
      });
      await markSent(db, row.id);
      sent++;
    } catch (err) {
      await markFailed(db, row, (err as Error).message);
    }
  }
  return sent;
}

type Log = { info: (o: object, m?: string) => void; error: (o: object, m?: string) => void };

/**
 * Runs the Gmail bot until `signal` aborts: an IMAP connection that waits (IDLE) for new
 * mail and processes unread INBOX messages, plus an SMTP loop that drains the outbox.
 * Reconnects with backoff on errors. Only outbound connections are made.
 */
export async function runGmailBot(db: Db, cfg: GmailConfig, engine: EngineOptions, log: Log, signal: AbortSignal) {
  const smtp = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpPort === 465,
    auth: { user: cfg.user, pass: cfg.password },
  });
  const sender = (async () => {
    while (!signal.aborted) {
      try {
        const n = await sendDue(db, smtp, { name: cfg.fromName, address: cfg.user });
        if (n) log.info({ sent: n }, "outbox delivered");
      } catch (err) {
        log.error({ err }, "outbox delivery failed");
      }
      await sleep(10_000, signal);
    }
  })();

  let backoff = 5_000;
  while (!signal.aborted) {
    const imap = new ImapFlow({
      host: cfg.imapHost,
      port: cfg.imapPort,
      secure: true,
      auth: { user: cfg.user, pass: cfg.password },
      logger: false,
      maxIdleTime: 5 * 60_000,
    });
    try {
      await imap.connect();
      const lock = await imap.getMailboxLock("INBOX");
      try {
        backoff = 5_000;
        log.info({ user: cfg.user }, "imap connected");
        while (!signal.aborted) {
          const uids = (await imap.search({ seen: false }, { uid: true })) || [];
          for (const uid of uids) {
            const msg = await imap.fetchOne(String(uid), { source: true, internalDate: true }, { uid: true });
            if (!msg || !msg.source) continue;
            const received = msg.internalDate ? new Date(msg.internalDate) : new Date();
            const inbound = await toInbound(msg.source, received > new Date() ? new Date() : received);
            const outcome = await handleInbound(db, inbound, engine);
            await imap.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
            log.info({ uid, outcome }, "message processed");
          }
          await imap.idle();
        }
      } finally {
        lock.release();
      }
      await imap.logout();
    } catch (err) {
      log.error({ err: (err as Error).message }, "imap error, reconnecting");
      imap.close();
      await sleep(backoff, signal);
      backoff = Math.min(backoff * 2, 5 * 60_000);
    }
  }
  await sender;
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });
}
