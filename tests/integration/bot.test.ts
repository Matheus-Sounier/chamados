import { afterEach, beforeEach, describe, expect, it } from "vitest";
import nodemailer from "nodemailer";
import { setupApp } from "../helpers.js";
import { handleInbound, type InboundMessage } from "../../src/server/bot/engine.js";
import { sendDue } from "../../src/server/bot/gmail.js";

let ctx: Awaited<ReturnType<typeof setupApp>>;
let headers: { cookie: string };
let seq = 0;
beforeEach(async () => {
  ctx = await setupApp();
  headers = await ctx.login();
});
afterEach(async () => ctx.close());

const engine = { allowedDomains: ["empresa.com.br"], ownAddress: "chamados@empresa.com.br" };
const COMPLETE = "Setor: Financeiro\nUnidade: VAC\nProblema: computador não liga desde cedo";

const inbound = (overrides: Partial<InboundMessage> = {}): InboundMessage => {
  const id = `<m${++seq}@mail>`;
  return {
    transport: "gmail",
    externalId: id,
    thread: id,
    replyTo: id,
    fromAddress: "carlos@empresa.com.br",
    fromName: "Carlos Mendes",
    subject: "Ajuda",
    text: COMPLETE,
    receivedAt: new Date(Date.now() - 30_000),
    automated: false,
    ...overrides,
  };
};
const outbox = async () =>
  (await ctx.db.query<{ to_address: string; subject: string; body: string; thread: string; in_reply_to: string }>(
    "select * from outbox order by id",
  )).rows;
const ticketRows = async () =>
  (await ctx.db.query<{ id: number; status: string; sector: string; unit: string; requester_contact: string }>(
    "select id, status, sector, unit, requester_contact from tickets order by id",
  )).rows;

describe("gmail intake bot", () => {
  it("creates the ticket straight away from a well-formed message and replies with the summary", async () => {
    expect(await handleInbound(ctx.db, inbound(), engine)).toBe("ticket_created");
    const [ticket] = await ticketRows();
    expect(ticket).toMatchObject({ status: "pending", sector: "Financeiro", unit: "VAC", requester_contact: "carlos@empresa.com.br" });
    const [reply] = await outbox();
    expect(reply!.subject).toBe(`[Chamado #${ticket!.id}] computador não liga desde cedo`);
    expect(reply!.body).toContain('responda "interrompa"');
    expect(reply!.body).toContain("Categoria sugerida: Computadores");
    const detail = (await ctx.app.inject({ url: `/api/tickets/${ticket!.id}`, headers })).json();
    expect(detail.ticket.createdBy).toBeNull();
    expect(detail.ticket.channel).toBe("gmail");
  });

  it("sends the template when the message is not understood, then creates the ticket from the reply", async () => {
    const first = inbound({ text: "oi, meu pc não liga" });
    expect(await handleInbound(ctx.db, first, engine)).toBe("template_sent");
    expect(await ticketRows()).toHaveLength(0);
    expect((await outbox())[0]!.body).toContain("Setor:\nUnidade:\nProblema:");

    const answer = inbound({ thread: first.thread, subject: "Re: Ajuda", text: `${COMPLETE}\n\nEm seg. Chamados TI escreveu:\n> Setor:` });
    expect(await handleInbound(ctx.db, answer, engine)).toBe("ticket_created");
    expect(await ticketRows()).toHaveLength(1);
  });

  it("explains which field was wrong", async () => {
    await handleInbound(ctx.db, inbound({ text: "Setor: Marketing\nUnidade: VAC\nProblema: sem internet" }), engine);
    expect((await outbox())[0]!.body).toContain('Não encontrei o setor "Marketing"');
  });

  it("cancels a pending ticket on 'interrompa' and resends the template", async () => {
    const first = inbound();
    await handleInbound(ctx.db, first, engine);
    const stop = inbound({ thread: first.thread, subject: "Re: [Chamado #1] computador", text: "interrompa" });
    expect(await handleInbound(ctx.db, stop, engine)).toBe("interrupted");
    expect((await ticketRows())[0]!.status).toBe("cancelled");
    const last = (await outbox()).at(-1)!;
    expect(last.body).toContain("foi interrompida");
    expect(last.body).toContain("Setor:\nUnidade:\nProblema:");

    const stats = (await ctx.app.inject({ url: "/api/stats", headers })).json();
    expect(stats.byStatus.cancelled).toBe(1);
    expect(stats.priority).toBe(0);
  });

  it("does not cancel once IT accepted the ticket", async () => {
    const first = inbound();
    await handleInbound(ctx.db, first, engine);
    await ctx.app.inject({ method: "POST", url: "/api/tickets/1/accept", headers, payload: {} });
    expect(await handleInbound(ctx.db, inbound({ thread: first.thread, text: "interrompa" }), engine)).toBe("interrupt_too_late");
    expect((await ticketRows())[0]!.status).toBe("in_progress");
  });

  it("only lets the requester interrupt their own ticket", async () => {
    const first = inbound();
    await handleInbound(ctx.db, first, engine);
    const intruder = inbound({ thread: first.thread, fromAddress: "outra@empresa.com.br", subject: "[Chamado #1]", text: "interrompa" });
    expect(await handleInbound(ctx.db, intruder, engine)).toBe("template_sent");
    expect((await ticketRows())[0]!.status).toBe("pending");
  });

  it("attaches later replies on an open ticket as requester messages", async () => {
    const first = inbound();
    await handleInbound(ctx.db, first, engine);
    expect(await handleInbound(ctx.db, inbound({ thread: first.thread, text: "Esqueci: é a máquina da mesa 4." }), engine)).toBe(
      "comment_added",
    );
    const events = (await ctx.app.inject({ url: "/api/tickets/1", headers })).json().events;
    expect(events.at(-1)).toMatchObject({ type: "requester_message", data: { body: "Esqueci: é a máquina da mesa 4." } });
  });

  it("notifies the requester in the same thread when IT accepts, rejects or concludes", async () => {
    const a = inbound();
    const b = inbound();
    await handleInbound(ctx.db, a, engine);
    await handleInbound(ctx.db, b, engine);
    await ctx.app.inject({ method: "POST", url: "/api/tickets/1/accept", headers, payload: {} });
    await ctx.app.inject({ method: "POST", url: "/api/tickets/1/conclude", headers, payload: { solution: "Fonte trocada." } });
    await ctx.app.inject({ method: "POST", url: "/api/tickets/2/reject", headers, payload: { reason: "Duplicado do #1." } });
    const notices = (await outbox()).slice(2);
    expect(notices.map((n) => n.thread)).toEqual([a.thread, a.thread, b.thread]);
    expect(notices[0]!.body).toContain("foi aceito e já está em atendimento com Admin Teste");
    expect(notices[1]!.body).toContain("O que foi feito: Fonte trocada.");
    expect(notices[2]!.body).toContain("Motivo: Duplicado do #1.");
  });

  it("does not email requesters of tickets typed in by admins", async () => {
    await ctx.app.inject({
      method: "POST",
      url: "/api/tickets",
      headers,
      payload: { requesterName: "X", requesterContact: "x@empresa.com.br", sector: "RH", unit: "VAC", subject: "Teste", channel: "gmail", receivedAt: new Date().toISOString() },
    });
    await ctx.app.inject({ method: "POST", url: "/api/tickets/1/accept", headers, payload: {} });
    expect(await outbox()).toHaveLength(0);
  });

  it("ignores duplicates, automated mail, its own address and other domains", async () => {
    const m = inbound();
    await handleInbound(ctx.db, m, engine);
    expect(await handleInbound(ctx.db, m, engine)).toBe("duplicate");
    expect(await handleInbound(ctx.db, inbound({ automated: true }), engine)).toBe("ignored_automated");
    expect(await handleInbound(ctx.db, inbound({ fromAddress: "chamados@empresa.com.br" }), engine)).toBe("ignored_automated");
    expect(await handleInbound(ctx.db, inbound({ fromAddress: "mailer-daemon@googlemail.com" }), engine)).toBe("ignored_automated");
    expect(await handleInbound(ctx.db, inbound({ fromAddress: "golpe@externo.com" }), engine)).toBe("ignored_sender");
    expect(await ticketRows()).toHaveLength(1);
    expect(await outbox()).toHaveLength(1);
  });

  it("rate limits a sender and warns only once", async () => {
    const opts = { ...engine, maxPerHour: 2 };
    const outcomes = [];
    for (let i = 0; i < 5; i++) outcomes.push(await handleInbound(ctx.db, inbound({ text: "oi" }), opts));
    expect(outcomes).toEqual(["template_sent", "template_sent", "rate_limited", "rate_limited", "rate_limited"]);
    expect((await outbox()).filter((o) => o.body.includes("muitas solicitações"))).toHaveLength(1);
  });

  it("delivers the outbox over SMTP threaded to the original message", async () => {
    const m = inbound();
    await handleInbound(ctx.db, m, engine);
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
    const sent: string[] = [];
    const spy = { sendMail: async (opts: object) => { const info = await transport.sendMail(opts); sent.push(String(info.message)); return info; } };
    expect(await sendDue(ctx.db, spy, { name: "Chamados TI", address: "chamados@empresa.com.br" })).toBe(1);
    expect(sent[0]).toContain(`In-Reply-To: ${m.externalId}`);
    expect(sent[0]).toContain("Auto-Submitted: auto-replied");
    expect((await ctx.db.query<{ status: string }>("select status from outbox")).rows[0]!.status).toBe("sent");
    expect(await sendDue(ctx.db, spy, { name: "Chamados TI", address: "chamados@empresa.com.br" })).toBe(0);
  });

  it("retries failed deliveries later instead of losing them", async () => {
    await handleInbound(ctx.db, inbound(), engine);
    const failing = { sendMail: async () => { throw new Error("smtp down"); } };
    await sendDue(ctx.db, failing as never, { name: "x", address: "chamados@empresa.com.br" });
    const row = (await ctx.db.query<{ status: string; attempts: number; last_error: string }>("select * from outbox")).rows[0]!;
    expect(row).toMatchObject({ status: "pending", attempts: 1, last_error: "smtp down" });
  });

  it("drives the simulator through the same engine", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/bot/simulate",
      headers,
      payload: { name: "Ana Souza", email: "ana@empresa.com.br", text: "oi" },
    });
    const first = res.json();
    expect(first.outcome).toBe("template_sent");
    expect(first.messages.map((m: { direction: string }) => m.direction)).toEqual(["in", "out"]);
    const second = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/bot/simulate",
        headers,
        payload: { name: "Ana Souza", email: "ana@empresa.com.br", text: "Setor: RH\nUnidade: VTE\nProblema: sem acesso ao ponto", thread: first.thread },
      })
    ).json();
    expect(second.outcome).toBe("ticket_created");
    expect(second.messages).toHaveLength(4);
  });
});
