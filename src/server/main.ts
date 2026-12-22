import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDbFromEnv } from "./db/db.js";
import { migrate } from "./db/migrate.js";
import { buildApp } from "./app.js";
import { gmailConfigFromEnv, runGmailBot } from "./bot/gmail.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const db = await openDbFromEnv();
const applied = await migrate(db);
const app = await buildApp({
  db,
  logger: true,
  cookieSecure: process.env.COOKIE_SECURE === "true",
  trustProxy: process.env.TRUST_PROXY === "true",
  webDir: path.resolve(here, "../../web"),
});
if (applied.length) app.log.info({ applied }, "migrations applied");

const { rows } = await db.query<{ n: number }>("select count(*)::int as n from admins");
if (rows[0]?.n === 0) {
  app.log.warn("No admin accounts yet. Create the first one with: npm run admin:create");
}

// PGlite allows a single process, so in development the Gmail bot runs inside the app.
// In Docker it runs as its own service (bot/worker.ts) with BOT_EMBEDDED unset.
const botAbort = new AbortController();
const gmail = gmailConfigFromEnv();
if (gmail && process.env.BOT_EMBEDDED === "true") {
  const allowedDomains = (process.env.BOT_ALLOWED_DOMAINS ?? "").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
  void runGmailBot(db, gmail, { allowedDomains, ownAddress: gmail.user }, app.log, botAbort.signal);
  app.log.info("gmail bot running embedded");
}

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: process.env.HOST ?? "0.0.0.0" });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    botAbort.abort();
    await app.close();
    await db.close();
    process.exit(0);
  });
}
