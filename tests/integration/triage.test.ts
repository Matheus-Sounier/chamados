import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setupApp } from "../helpers.js";
import { handleInbound, type InboundMessage } from "../../src/server/bot/engine.js";

let ctx: Awaited<ReturnType<typeof setupApp>>;
let headers: { cookie: string };
let seq = 0;
beforeEach(async () => {
  ctx = await setupApp();
  headers = await ctx.login();
});
afterEach(async () => ctx.close());

const engine = { allowedDomains: ["empresa.com.br"] };
const inbound = (overrides: Partial<InboundMessage> = {}): InboundMessage => {
  const id = `<t${++seq}@mail>`;
  return {
    transport: "gmail",
    externalId: id,
    thread: id,
    replyTo: id,
    fromAddress: "carlos@empresa.com.br",
    fromName: "Carlos Mendes",
    subject: "Ajuda",
    text: "Setor: Financeiro\nmeu computador não liga",
    receivedAt: new Date(Date.now() - 60_000),
    automated: false,
    ...overrides,
  };
};
const list = async (automated = false) =>
  (await ctx.app.inject({ url: `/api/bot/messages${automated ? "?automated=1" : ""}`, headers })).json().messages;

describe("manual triage of messages the bot could not handle", () => {
  it("lists them with a best-effort pre-fill", async () => {
    await handleInbound(ctx.db, inbound(), engine);
    const [m] = await list();
    expect(m).toMatchObject({ address: "carlos@empresa.com.br", outcome: "template_sent" });
    expect(m.guess.sector).toBe("Financeiro");
    expect(m.guess.unit).toBeNull();
  });

  it("creates a ticket from a message, joins its conversation and replies to the requester", async () => {
    const msg = inbound();
    await handleInbound(ctx.db, msg, engine);
    const [m] = await list();
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/bot/messages/${m.id}/ticket`,
      headers,
      payload: { sector: "Financeiro", unit: "VAC", description: "Computador não liga." },
    });
    expect(res.statusCode).toBe(201);
    const { ticketId } = res.json();
    const ticket = (await ctx.app.inject({ url: `/api/tickets/${ticketId}`, headers })).json().ticket;
    expect(ticket).toMatchObject({ botThread: msg.thread, requesterContact: "carlos@empresa.com.br", createdBy: { name: "Admin Teste" } });
    expect(new Date(ticket.receivedAt).getTime()).toBeLessThan(Date.now() - 1000);
    expect(await list()).toHaveLength(0);

    const outbox = (await ctx.db.query<{ subject: string; thread: string }>("select subject, thread from outbox order by id")).rows;
    expect(outbox.at(-1)).toMatchObject({ subject: `[Chamado #${ticketId}] Computador não liga.`, thread: msg.thread });

    // The requester can now interrupt it like any bot ticket.
    expect(await handleInbound(ctx.db, inbound({ thread: msg.thread, text: "interrompa" }), engine)).toBe("interrupted");
  });

  it("refuses to handle the same message twice", async () => {
    await handleInbound(ctx.db, inbound(), engine);
    const [m] = await list();
    const payload = { sector: "RH", unit: "VAC", description: "Teste de duplicidade." };
    await ctx.app.inject({ method: "POST", url: `/api/bot/messages/${m.id}/ticket`, headers, payload });
    const again = await ctx.app.inject({ method: "POST", url: `/api/bot/messages/${m.id}/ticket`, headers, payload });
    expect(again.statusCode).toBe(409);
    expect((await ctx.app.inject({ method: "POST", url: `/api/bot/messages/${m.id}/dismiss`, headers, payload: {} })).statusCode).toBe(409);
  });

  it("dismisses messages without creating tickets", async () => {
    await handleInbound(ctx.db, inbound({ fromAddress: "spam@externo.com" }), engine);
    const [m] = await list();
    expect(m.outcome).toBe("ignored_sender");
    await ctx.app.inject({ method: "POST", url: `/api/bot/messages/${m.id}/dismiss`, headers, payload: {} });
    expect(await list()).toHaveLength(0);
  });

  it("hides a message once the person sent a valid reply in the same conversation", async () => {
    const first = inbound({ text: "oi" });
    await handleInbound(ctx.db, first, engine);
    expect(await list()).toHaveLength(1);
    await handleInbound(ctx.db, inbound({ thread: first.thread, text: "Setor: RH\nUnidade: VTE\nProblema: sem acesso" }), engine);
    expect(await list()).toHaveLength(0);
  });

  it("hides automated mail unless asked", async () => {
    await handleInbound(ctx.db, inbound({ automated: true }), engine);
    expect(await list()).toHaveLength(0);
    expect(await list(true)).toHaveLength(1);
  });
});
