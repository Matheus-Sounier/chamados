import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { splitBatches, type Db } from "./db.js";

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

/**
 * Applies pending T-SQL migrations in filename order. Each file runs in one transaction,
 * batch by batch (split on `GO`), and is recorded in schema_migrations. Returns the applied names.
 */
export async function migrate(db: Db): Promise<string[]> {
  await db.exec(
    `if object_id('dbo.schema_migrations') is null
       create table dbo.schema_migrations (
         name nvarchar(200) not null primary key,
         applied_at datetime2(3) not null default sysutcdatetime()
       )`,
  );
  const dir = await migrationsDir();
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set((await db.query<{ name: string }>("select name from dbo.schema_migrations")).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const script = await readFile(path.join(dir, file), "utf8");
    await db.transaction(async (tx) => {
      for (const batch of splitBatches(script)) await tx.query(batch);
      await tx.query("insert into dbo.schema_migrations (name) values ($1)", [file]);
    });
    applied.push(file);
  }
  return applied;
}
