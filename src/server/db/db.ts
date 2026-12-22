import sql from "mssql";

export interface Queryable {
  /**
   * Runs one parameterized T-SQL statement. Placeholders are written `$1, $2, ...` and bound as
   * typed parameters (never interpolated). Use `output inserted.col` where Postgres would use `returning`.
   */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export interface Db extends Queryable {
  /** Runs a script without parameters, split into batches on lines containing only `GO`. */
  exec(sql: string): Promise<void>;
  /** Runs `fn` in a READ COMMITTED transaction; rolls back if it throws. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Binds a JS value with an explicit SQL type, so dates keep millisecond precision in UTC. */
function bind(request: sql.Request, name: string, value: unknown) {
  if (value === null || value === undefined) return request.input(name, sql.NVarChar(sql.MAX), null);
  if (value instanceof Date) return request.input(name, sql.DateTime2(3), value);
  if (typeof value === "boolean") return request.input(name, sql.Bit, value);
  if (typeof value === "number") {
    return request.input(name, Number.isInteger(value) ? sql.Int : sql.Float, value);
  }
  const text = String(value);
  return request.input(name, text.length <= 4000 ? sql.NVarChar(4000) : sql.NVarChar(sql.MAX), text);
}

/** Rewrites `$n` placeholders to the driver's `@pn` named parameters. */
export const toNamedParams = (text: string) => text.replace(/\$(\d+)/g, "@p$1");

async function run<T>(request: sql.Request, text: string, params: unknown[] = []): Promise<{ rows: T[] }> {
  params.forEach((value, i) => bind(request, `p${i + 1}`, value));
  const result = await request.query(toNamedParams(text));
  return { rows: (result.recordset ?? []) as T[] };
}

/** Splits a migration script into batches, as `sqlcmd` does with `GO`. */
export const splitBatches = (script: string) =>
  script
    .split(/^\s*GO\s*$/im)
    .map((b) => b.trim())
    .filter(Boolean);

/**
 * Connects to SQL Server with an ADO.NET style connection string, e.g.
 * `Server=host,1433;Database=chamado;User Id=app;Password=...;Encrypt=true;TrustServerCertificate=true`.
 */
export async function openSqlServer(connectionString: string, database?: string): Promise<Db> {
  const config = sql.ConnectionPool.parseConnectionString(connectionString) as sql.config;
  if (database) config.database = database;
  config.pool = { max: 10, ...config.pool };
  config.options = { ...config.options, useUTC: true };
  const pool = await new sql.ConnectionPool(config).connect();
  return {
    query: (text, params) => run(pool.request(), text, params),
    exec: async (script) => {
      for (const batch of splitBatches(script)) await pool.request().batch(batch);
    },
    transaction: async (fn) => {
      const tx = new sql.Transaction(pool);
      await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
      let rollback = false;
      tx.on("rollback", () => {
        rollback = true;
      });
      try {
        const result = await fn({ query: (text, params) => run(new sql.Request(tx), text, params) });
        await tx.commit();
        return result;
      } catch (err) {
        // SQL Server may already have aborted the transaction (e.g. on a trigger error).
        if (!rollback) await tx.rollback().catch(() => {});
        throw err;
      }
    },
    close: () => pool.close(),
  };
}

/**
 * Opens DATABASE_URL, retrying for a while so the app can start before the database is
 * ready (e.g. right after `docker compose up`).
 */
export async function openDbFromEnv(log: (msg: string) => void = console.warn): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. Example: Server=localhost,1433;Database=chamado;User Id=chamado_app;Password=...;Encrypt=true;TrustServerCertificate=true",
    );
  }
  const deadline = Date.now() + Number(process.env.DB_CONNECT_TIMEOUT_MS ?? 90_000);
  for (let attempt = 1; ; attempt++) {
    try {
      return await openSqlServer(url);
    } catch (err) {
      if (Date.now() > deadline) throw err;
      log(`database not reachable yet (attempt ${attempt}): ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
