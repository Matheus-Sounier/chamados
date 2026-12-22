import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../../src/server/auth/password.js";

describe("passwords", () => {
  it("accepts the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("uma-senha-longa");
    expect(hash).not.toContain("uma-senha-longa");
    expect(await verifyPassword("uma-senha-longa", hash)).toBe(true);
    expect(await verifyPassword("outra-senha", hash)).toBe(false);
  });

  it("salts hashes", async () => {
    expect(await hashPassword("mesma-senha-123")).not.toBe(await hashPassword("mesma-senha-123"));
  });

  it("rejects unknown hash formats", async () => {
    expect(await verifyPassword("x", "md5$abc")).toBe(false);
  });
});
