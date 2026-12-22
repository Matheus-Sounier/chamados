import { createHash, randomBytes } from "node:crypto";
import type { Queryable } from "../db/db.js";

export const SESSION_COOKIE = "chamado_sessao";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export interface SessionAdmin {
  id: number;
  name: string;
  username: string;
}

/** SHA-256 of a session token, the only form stored in the database. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Issues a random session token; only its SHA-256 is stored. Also purges expired sessions. */
export async function createSession(db: Queryable, adminId: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.query("insert into sessions (token_hash, admin_id, expires_at) values ($1, $2, $3)", [
    hashToken(token),
    adminId,
    new Date(Date.now() + SESSION_TTL_MS),
  ]);
  await db.query("delete from sessions where expires_at < now()");
  return token;
}

/** Resolves a token to its active admin, or null if unknown, expired or deactivated. */
export async function findSession(db: Queryable, token: string): Promise<SessionAdmin | null> {
  const { rows } = await db.query<SessionAdmin>(
    `select a.id, a.name, a.username from sessions s join admins a on a.id = s.admin_id
     where s.token_hash = $1 and s.expires_at > now() and a.active`,
    [hashToken(token)],
  );
  return rows[0] ?? null;
}

/** Revokes a single session (logout). */
export async function deleteSession(db: Queryable, token: string): Promise<void> {
  await db.query("delete from sessions where token_hash = $1", [hashToken(token)]);
}
