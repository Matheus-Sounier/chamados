import { randomBytes } from "node:crypto";
import { openSqlServer, type Db } from "../src/server/db/db.js";
import { migrate } from "../src/server/db/migrate.js";
import { buildApp } from "../src/server/app.js";
import { createAdmin } from "../src/server/admin/admins.js";

let server: Promise<Db> | null = null;

/**
 * Creates a throwaway migrated database for one test and drops it on close. TEST_DATABASE_URL
 * must point at a SQL Server login allowed to create databases (e.g. the local container's sa).
 */
export async function freshDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      "TEST_DATABASE_URL is not set. Start SQL Server (docker compose --profile localdb up -d db) and see .env.example.",
    );
  }
  server ??= openSqlServer(url, "master");
  const admin = await server;
  const name = `chamado_test_${Date.now()}_${randomBytes(4).toString("hex")}`;
  await admin.exec(`create database [${name}]`);
  const db = await openSqlServer(url, name);
  await migrate(db);
  return {
    ...db,
    close: async () => {
      await db.close();
      await admin
        .exec(`alter database [${name}] set single_user with rollback immediate; drop database [${name}]`)
        .catch(() => {});
    },
  };
}

export const PASSWORD = "senha-de-teste-123";

export async function setupApp() {
  const db = await freshDb();
  const app = await buildApp({ db, loginRateLimit: 1000 });
  const admin = await createAdmin(db, { name: "Admin Teste", username: "teste", password: PASSWORD });
  const other = await createAdmin(db, { name: "Outro Admin", username: "outro", password: PASSWORD });

  async function login(username = "teste") {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password: PASSWORD } });
    const cookie = res.cookies.find((c) => c.name === "chamado_sessao");
    if (!cookie) throw new Error(`login falhou: ${res.body}`);
    return { cookie: `chamado_sessao=${cookie.value}` };
  }

  return {
    db,
    app,
    admin,
    other,
    login,
    close: async () => {
      await app.close();
      await db.close();
    },
  };
}

export const sampleTicket = (overrides: Record<string, unknown> = {}) => ({
  requesterName: "Carlos Mendes",
  sector: "Financeiro",
  unit: "Matriz",
  subject: "Computador não liga",
  description: "Tela preta desde cedo.",
  channel: "google_chat",
  receivedAt: new Date(Date.now() - 60_000).toISOString(),
  ...overrides,
});
