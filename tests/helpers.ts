import { openPglite, openPostgres, type Db } from "../src/server/db/db.js";
import { migrate } from "../src/server/db/migrate.js";
import { buildApp } from "../src/server/app.js";
import { createAdmin } from "../src/server/admin/admins.js";

/** Fresh migrated database: server PostgreSQL when TEST_DATABASE_URL is set (CI), otherwise in-memory PGlite. */
export async function freshDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  if (url) {
    const db = await openPostgres(url);
    await db.exec("drop schema public cascade; create schema public;");
    await migrate(db);
    return db;
  }
  const db = await openPglite();
  await migrate(db);
  return db;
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
