import type { Queryable } from "./db/db.js";

export type AuditAction =
  | "login_succeeded"
  | "login_failed"
  | "logout"
  | "password_changed"
  | "admin_created"
  | "admin_activated"
  | "admin_deactivated"
  | "settings_changed";

/** Appends a security event. Never put passwords, tokens or other secrets in `data`. */
export async function recordAudit(
  db: Queryable,
  entry: { action: AuditAction; adminId?: number | null; ip?: string; data?: Record<string, unknown> },
): Promise<void> {
  await db.query("insert into audit_log (admin_id, action, ip, data) values ($1, $2, $3, $4::jsonb)", [
    entry.adminId ?? null,
    entry.action,
    entry.ip ?? null,
    JSON.stringify(entry.data ?? {}),
  ]);
}
