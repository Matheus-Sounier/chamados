/**
 * Creates an IT admin account.
 *
 *   npm run admin:create -- --name "Maria Souza" --username maria
 *
 * The password is prompted for, or read from ADMIN_PASSWORD for automation.
 */
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { openDbFromEnv } from "../db/db.js";
import { migrate } from "../db/migrate.js";
import { createAdmin } from "../admin/admins.js";

const { values } = parseArgs({ options: { name: { type: "string" }, username: { type: "string" } } });
const rl = createInterface({ input: process.stdin, output: process.stdout });
const name = values.name ?? (await rl.question("Full name: "));
const username = values.username ?? (await rl.question("Username: "));
const password = process.env.ADMIN_PASSWORD ?? (await rl.question("Password (min. 10 characters): "));
rl.close();

const db = await openDbFromEnv();
try {
  await migrate(db);
  const admin = await createAdmin(db, { name, username, password });
  console.log(`Admin created: ${admin.name} (${admin.username})`);
} catch (err) {
  console.error(`Could not create admin: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await db.close();
}
