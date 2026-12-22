/**
 * Gmail intake bot process. Runs next to the web app and shares its database.
 *
 *   npm run bot            (development)
 *   node dist/server/server/bot/worker.js
 */
import { openDbFromEnv } from "../db/db.js";
import { migrate } from "../db/migrate.js";
import { gmailConfigFromEnv, runGmailBot } from "./gmail.js";

const log = {
  info: (o: object, m?: string) => console.log(JSON.stringify({ level: "info", msg: m, ...o, time: new Date().toISOString() })),
  error: (o: object, m?: string) => console.error(JSON.stringify({ level: "error", msg: m, ...o, time: new Date().toISOString() })),
};

const cfg = gmailConfigFromEnv();
if (!cfg) {
  log.error({}, "BOT_GMAIL_USER and BOT_GMAIL_APP_PASSWORD are required");
  process.exit(1);
}
const allowedDomains = (process.env.BOT_ALLOWED_DOMAINS ?? "")
  .split(",")
  .map((d) => d.trim().toLowerCase())
  .filter(Boolean);
if (!allowedDomains.length) log.info({}, "BOT_ALLOWED_DOMAINS is empty: accepting mail from any domain");

const db = await openDbFromEnv();
await migrate(db);
const controller = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => controller.abort());

await runGmailBot(db, cfg, { allowedDomains, ownAddress: cfg.user, maxPerHour: Number(process.env.BOT_MAX_PER_HOUR ?? 15) }, log, controller.signal);
await db.close();
