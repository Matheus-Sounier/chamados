import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "./db.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Locates migrations/ whether running from source (tsx) or from the compiled build. */
async function migrationsDir(): Promise<string> {
  for (const candidate of [path.resolve(here, "../../../migrations"), path.resolve(here, "../../../../migrations")]) {
    try {
      await readdir(candidate);
      return candidate;
    } catch {
      /* try next candidate */
    }
  }
  throw new Error("migrations/ directory not found");
}

/** Applies pending SQL migrations in filename order, each in its own transaction. Returns the applied names. */
export async function migrate(db: Db): Promise<string[]> {
  await db.exec(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const dir = await migrationsDir();
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set(
    (await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name),
  );
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(path.join(dir, file), "utf8");
    await db.exec(`begin;\n${sql}\ninsert into schema_migrations (name) values ('${file.replace(/'/g, "''")}');\ncommit;`);
    applied.push(file);
  }
  return applied;
}
