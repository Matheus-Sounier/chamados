import { createHash, randomBytes } from "node:crypto";
import type { Queryable } from "../db/db.js";

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 60 * 60 * 1000;
const TOUCH_INTERVAL_MS = 60 * 1000;

/** `__Host-` binds the cookie to this exact origin over HTTPS; browsers reject it without `Secure`. */
export const sessionCookieName = (secure: boolean) => (secure ? "__Host-chamado_sessao" : "chamado_sessao");

export interface SessionAdmin {
  id: number;
  name: string;
  username: string;
}

/** SHA-256 of a session token, the only form stored in the database. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Issues a fresh random token at every login (no fixation); only its hash is stored. Purges expired sessions. */
export async function createSession(db: Queryable, adminId: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.query("insert into sessions (token_hash, admin_id, expires_at) values ($1, $2, $3)", [
    hashToken(token),
    adminId,
    new Date(Date.now() + SESSION_TTL_MS),
  ]);
  await db.query("delete from sessions where expires_at < sysutcdatetime() or last_seen_at < $1", [
    new Date(Date.now() - SESSION_IDLE_MS),
  ]);
  return token;
}

/**
 * Resolves a token to its active admin, enforcing both the absolute lifetime and the idle
 * timeout, and refreshes the idle clock at most once a minute.
 */
export async function findSession(db: Queryable, token: string): Promise<SessionAdmin | null> {
  const now = Date.now();
  const { rows } = await db.query<SessionAdmin & { lastSeenAt: Date | string }>(
    `select a.id, a.name, a.username, s.last_seen_at as "lastSeenAt"
     from sessions s join admins a on a.id = s.admin_id
     where s.token_hash = $1 and s.expires_at > sysutcdatetime() and s.last_seen_at > $2 and a.active = 1`,
    [hashToken(token), new Date(now - SESSION_IDLE_MS)],
  );
  const row = rows[0];
  if (!row) return null;
  if (now - new Date(row.lastSeenAt).getTime() > TOUCH_INTERVAL_MS) {
    await db.query("update sessions set last_seen_at = sysutcdatetime() where token_hash = $1", [hashToken(token)]);
  }
  return { id: row.id, name: row.name, username: row.username };
}

/** Revokes a single session (logout). */
export async function deleteSession(db: Queryable, token: string): Promise<void> {
  await db.query("delete from sessions where token_hash = $1", [hashToken(token)]);
}
