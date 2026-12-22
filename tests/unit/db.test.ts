import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { splitBatches, toNamedParams } from "../../src/server/db/db.js";

describe("SQL Server adapter helpers", () => {
  it("rewrites $n placeholders to named parameters, including repeats and two digits", () => {
    expect(toNamedParams("update t set a = $2, b = $2 where id = $1 and c = $12")).toBe(
      "update t set a = @p2, b = @p2 where id = @p1 and c = @p12",
    );
  });

  it("splits scripts on GO lines only", () => {
    expect(splitBatches("create table a (x int)\nGO\n  go  \ncreate trigger t on a after delete as select 1\nGO\n")).toEqual([
      "create table a (x int)",
      "create trigger t on a after delete as select 1",
    ]);
    expect(splitBatches("select 'GOOD' as go_value")).toEqual(["select 'GOOD' as go_value"]);
  });

  it("keeps each trigger of the initial migration in its own batch", () => {
    const batches = splitBatches(readFileSync("migrations/001_initial.sql", "utf8"));
    const triggers = batches.filter((b) => /create trigger/i.test(b));
    expect(triggers).toHaveLength(2);
    for (const t of triggers) expect(t.replace(/^(--.*\n)+/, "")).toMatch(/^create trigger/i);
  });
});
