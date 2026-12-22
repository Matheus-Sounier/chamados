import { describe, expect, it } from "vitest";
import { toInbound } from "../../src/server/bot/gmail.js";

const mail = (headers: string, body: string) => `${headers.trim()}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}`;
const at = new Date("2026-12-21T13:00:00Z");

describe("toInbound", () => {
  it("extracts sender, text and ids from a new message", async () => {
    const m = await toInbound(
      mail("From: Carlos Mendes <Carlos@Empresa.com.br>\r\nTo: chamados@empresa.com.br\r\nSubject: PC\r\nMessage-ID: <a1@mail.gmail.com>", "Setor: RH"),
      at,
    );
    expect(m).toMatchObject({
      fromAddress: "carlos@empresa.com.br",
      fromName: "Carlos Mendes",
      externalId: "<a1@mail.gmail.com>",
      thread: "<a1@mail.gmail.com>",
      text: "Setor: RH",
      automated: false,
      receivedAt: at,
    });
  });

  it("uses the root of References as the thread of a reply", async () => {
    const m = await toInbound(
      mail(
        "From: a@empresa.com.br\r\nSubject: Re: PC\r\nMessage-ID: <c3@x>\r\nIn-Reply-To: <b2@x>\r\nReferences: <a1@x> <b2@x>",
        "interrompa",
      ),
      at,
    );
    expect(m.thread).toBe("<a1@x>");
    expect(m.replyTo).toBe("<c3@x>");
  });

  it("flags auto-replies and list mail", async () => {
    for (const header of ["Auto-Submitted: auto-replied", "Precedence: bulk", "X-Autoreply: yes", "List-Id: <x.list>"]) {
      const m = await toInbound(mail(`From: a@empresa.com.br\r\nMessage-ID: <z@x>\r\n${header}`, "Estou de férias"), at);
      expect(m.automated, header).toBe(true);
    }
  });

  it("reduces HTML-only mail to text without markup", async () => {
    const raw = "From: a@empresa.com.br\r\nMessage-ID: <h@x>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Setor: RH</p><script>alert(1)</script><p>Unidade: VAC</p>";
    const m = await toInbound(raw, at);
    expect(m.text).toContain("Setor: RH");
    expect(m.text).toContain("Unidade: VAC");
    expect(m.text).not.toContain("<");
    expect(m.text).not.toContain("alert");
  });
});
