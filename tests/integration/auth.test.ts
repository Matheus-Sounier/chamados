import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PASSWORD, setupApp } from "../helpers.js";
import { buildApp } from "../../src/server/app.js";

let ctx: Awaited<ReturnType<typeof setupApp>>;
beforeEach(async () => {
  ctx = await setupApp();
});
afterEach(async () => ctx.close());

describe("auth and sessions", () => {
  it("rate limits login attempts per client IP and ignores spoofed X-Forwarded-For", async () => {
    const strict = await buildApp({ db: ctx.db, loginRateLimit: 3 });
    const attempt = (ip: string) =>
      strict.inject({ method: "POST", url: "/api/auth/login", headers: { "x-forwarded-for": ip }, payload: { username: "teste", password: "errada" } });
    for (let i = 0; i < 3; i++) expect((await attempt(`10.0.0.${i}`)).statusCode).toBe(401);
    expect((await attempt("10.0.0.99")).statusCode).toBe(429);
    await strict.close();
  });

  it("requires login for the API", async () => {
    const res = await ctx.app.inject({ url: "/api/tickets" });
    expect(res.statusCode).toBe(401);
  });

  it("logs in, uses the session and logs out", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "TESTE", password: PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.find((c) => c.name === "chamado_sessao")!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe("Strict");

    const headers = { cookie: `chamado_sessao=${cookie.value}` };
    const me = await ctx.app.inject({ url: "/api/auth/me", headers });
    expect(me.json().admin.username).toBe("teste");

    await ctx.app.inject({ method: "POST", url: "/api/auth/logout", headers, payload: {} });
    expect((await ctx.app.inject({ url: "/api/auth/me", headers })).statusCode).toBe(401);
  });

  it("gives the same error for a wrong password and an unknown user", async () => {
    const wrong = await ctx.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "teste", password: "errada" } });
    const ghost = await ctx.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "ninguem", password: "errada" } });
    expect(wrong.statusCode).toBe(401);
    expect(ghost.statusCode).toBe(401);
    expect(wrong.json().error).toBe(ghost.json().error);
  });

  it("stores only a hash of the session token", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "teste", password: PASSWORD } });
    const token = res.cookies.find((c) => c.name === "chamado_sessao")!.value;
    const { rows } = await ctx.db.query<{ token_hash: string }>("select token_hash from sessions");
    expect(rows.map((r) => r.token_hash)).not.toContain(token);
  });

  it("rejects non-JSON mutations (CSRF defense)", async () => {
    const { cookie } = await ctx.login();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/tickets",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      payload: "subject=x",
    });
    expect(res.statusCode).toBe(415);
  });

  it("revokes sessions and login of a deactivated admin", async () => {
    const mine = await ctx.login("teste");
    const theirs = await ctx.login("outro");
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/admins/${ctx.other.id}/active`,
      headers: mine,
      payload: { active: false },
    });
    expect(res.statusCode).toBe(200);
    expect((await ctx.app.inject({ url: "/api/auth/me", headers: theirs })).statusCode).toBe(401);
    await expect(ctx.login("outro")).rejects.toThrow();
  });

  it("prevents admins from deactivating themselves", async () => {
    const headers = await ctx.login();
    const res = await ctx.app.inject({ method: "POST", url: `/api/admins/${ctx.admin.id}/active`, headers, payload: { active: false } });
    expect(res.statusCode).toBe(400);
  });

  it("changes own password after verifying the current one and revokes other sessions", async () => {
    const elsewhere = await ctx.login();
    const headers = await ctx.login();
    const bad = await ctx.app.inject({ method: "POST", url: "/api/auth/password", headers, payload: { current: "x", next: "nova-senha-segura" } });
    expect(bad.statusCode).toBe(400);
    const ok = await ctx.app.inject({ method: "POST", url: "/api/auth/password", headers, payload: { current: PASSWORD, next: "nova-senha-segura" } });
    expect(ok.statusCode).toBe(200);
    const relogin = await ctx.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "teste", password: "nova-senha-segura" } });
    expect(relogin.statusCode).toBe(200);
    expect((await ctx.app.inject({ url: "/api/auth/me", headers })).statusCode).toBe(200);
    expect((await ctx.app.inject({ url: "/api/auth/me", headers: elsewhere })).statusCode).toBe(401);
  });
});
