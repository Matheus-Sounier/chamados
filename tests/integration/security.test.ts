import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PASSWORD, sampleTicket, setupApp } from "../helpers.js";
import { buildApp } from "../../src/server/app.js";
import { SESSION_IDLE_MS } from "../../src/server/auth/sessions.js";

let ctx: Awaited<ReturnType<typeof setupApp>>;
beforeEach(async () => {
  ctx = await setupApp();
});
afterEach(async () => ctx.close());

describe("security controls", () => {
  it("blocks cross-site mutations reported by Sec-Fetch-Site", async () => {
    const headers = await ctx.login();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/tickets",
      headers: { ...headers, "sec-fetch-site": "cross-site" },
      payload: sampleTicket(),
    });
    expect(res.statusCode).toBe(403);
    const same = await ctx.app.inject({
      method: "POST",
      url: "/api/tickets",
      headers: { ...headers, "sec-fetch-site": "same-origin" },
      payload: sampleTicket(),
    });
    expect(same.statusCode).toBe(201);
  });

  it("expires idle sessions", async () => {
    const headers = await ctx.login();
    await ctx.db.query("update sessions set last_seen_at = $1", [new Date(Date.now() - SESSION_IDLE_MS - 1000)]);
    expect((await ctx.app.inject({ url: "/api/auth/me", headers })).statusCode).toBe(401);
  });

  it("uses a __Host- prefixed Secure cookie when served over HTTPS", async () => {
    const secure = await buildApp({ db: ctx.db, cookieSecure: true, loginRateLimit: 1000 });
    const res = await secure.inject({ method: "POST", url: "/api/auth/login", payload: { username: "teste", password: PASSWORD } });
    const cookie = res.cookies.find((c) => c.name === "__Host-chamado_sessao")!;
    expect(cookie.secure).toBe(true);
    expect(cookie.path).toBe("/");
    expect(cookie.domain).toBeUndefined();
    await secure.close();
  });

  it("records security events without secrets", async () => {
    await ctx.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "teste", password: "wrong-password" } });
    const headers = await ctx.login();
    await ctx.app.inject({ method: "POST", url: "/api/admins", headers, payload: { name: "Nova", username: "nova", password: "senha-inicial-123" } });
    const { rows } = await ctx.db.query<{ action: string; data: unknown }>("select action, data from audit_log order by id");
    expect(rows.map((r) => r.action)).toEqual(["login_failed", "login_succeeded", "admin_created"]);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain("wrong-password");
    expect(dump).not.toContain("senha-inicial-123");
  });

  it("keeps audit trails append-only at the database level", async () => {
    const headers = await ctx.login();
    await ctx.app.inject({ method: "POST", url: "/api/tickets", headers, payload: sampleTicket() });
    await expect(ctx.db.query("update ticket_events set type = 'x'")).rejects.toThrow(/append-only/);
    await expect(ctx.db.query("delete from ticket_events")).rejects.toThrow(/append-only/);
    await expect(ctx.db.query("delete from audit_log")).rejects.toThrow(/append-only/);
  });

  it("does not leak password hashes through the admin API", async () => {
    const headers = await ctx.login();
    const body = (await ctx.app.inject({ url: "/api/admins", headers })).body;
    expect(body).not.toContain("scrypt$");
  });
});
