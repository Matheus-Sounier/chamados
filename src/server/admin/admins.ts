import type { Queryable } from "../db/db.js";
import { hashPassword, MIN_PASSWORD_LENGTH } from "../auth/password.js";
import { HttpError } from "../errors.js";

export interface AdminRow {
  id: number;
  name: string;
  username: string;
  active: boolean;
  createdAt: string;
}

export async function listAdmins(db: Queryable): Promise<AdminRow[]> {
  const { rows } = await db.query<AdminRow>(
    `select id, name, username, active, created_at as "createdAt" from admins order by active desc, name`,
  );
  return rows;
}

/** Creates an admin with a normalized lowercase username. Throws 409 if the username is taken. */
export async function createAdmin(
  db: Queryable,
  input: { name: string; username: string; password: string },
): Promise<AdminRow> {
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `A senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`);
  }
  const username = input.username.trim().toLowerCase();
  const exists = await db.query("select 1 from admins where username = $1", [username]);
  if (exists.rows.length) throw new HttpError(409, `O usuário "${username}" já existe.`);
  const { rows } = await db.query<AdminRow>(
    `insert into admins (name, username, password_hash)
     output inserted.id, inserted.name, inserted.username, inserted.active, inserted.created_at as "createdAt"
     values ($1, $2, $3)`,
    [input.name.trim(), username, await hashPassword(input.password)],
  );
  return rows[0]!;
}

/**
 * Activates or deactivates an admin. Deactivation revokes their sessions and is refused
 * for the caller's own account or the last active admin.
 */
export async function setAdminActive(db: Queryable, id: number, active: boolean, actorId: number): Promise<void> {
  if (id === actorId && !active) throw new HttpError(400, "Você não pode desativar a própria conta.");
  if (!active) {
    const { rows } = await db.query<{ n: number }>("select count(*) as n from admins where active = 1 and id <> $1", [id]);
    if ((rows[0]?.n ?? 0) === 0) throw new HttpError(400, "É preciso manter pelo menos um admin ativo.");
  }
  const result = await db.query("update admins set active = $2 output inserted.id where id = $1", [id, active]);
  if (!result.rows.length) throw new HttpError(404, "Admin não encontrado.");
  if (!active) await db.query("delete from sessions where admin_id = $1", [id]);
}

/** Replaces an admin's password after enforcing the minimum length. */
export async function changePassword(db: Queryable, id: number, password: string): Promise<void> {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `A senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`);
  }
  await db.query("update admins set password_hash = $2 where id = $1", [id, await hashPassword(password)]);
}
