import { describe, expect, it } from "vitest";
import {
  isInterruptCommand,
  matchOption,
  parseRequest,
  stripQuoted,
  subjectFrom,
  suggestCategory,
} from "../../src/server/bot/text.js";

const sectors = ["Produção", "Financeiro", "RH", "Engenharia", "SESMT", "Logística", "TI", "PCP"];
const units = ["VAC", "VTE", "VTT", "VCD"];
const lists = { sectors, units };

describe("matchOption", () => {
  it("matches ignoring case and accents", () => {
    expect(matchOption("producao", sectors)).toBe("Produção");
    expect(matchOption("LOGISTICA", sectors)).toBe("Logística");
    expect(matchOption("vac", units)).toBe("VAC");
  });
  it("accepts a unique prefix of 3+ characters", () => {
    expect(matchOption("fin", sectors)).toBe("Financeiro");
    expect(matchOption("eng", sectors)).toBe("Engenharia");
  });
  it("accepts small typos", () => {
    expect(matchOption("financero", sectors)).toBe("Financeiro");
    expect(matchOption("engenharai", sectors)).toBe("Engenharia");
  });
  it("finds a known option inside longer text", () => {
    expect(matchOption("TI estagiário", sectors)).toBe("TI");
    expect(matchOption("Financeiro - contas a pagar", sectors)).toBe("Financeiro");
  });
  it("refuses ambiguous or unknown values", () => {
    expect(matchOption("VT", units)).toBeNull();
    expect(matchOption("Marketing", sectors)).toBeNull();
    expect(matchOption("", sectors)).toBeNull();
  });
});

describe("parseRequest", () => {
  it("reads the template in any order and case", () => {
    const r = parseRequest("unidade: vte\nPROBLEMA: impressora sem toner\nsetor: logistica", lists);
    expect(r).toMatchObject({ sector: "Logística", unit: "VTE", problem: "impressora sem toner" });
  });
  it("keeps a multi-line problem", () => {
    const r = parseRequest("Setor: RH\nUnidade: VAC\nProblema: não consigo acessar o ponto.\nAparece erro 403 desde ontem.", lists);
    expect(r.problem).toBe("não consigo acessar o ponto.\nAparece erro 403 desde ontem.");
  });
  it("tolerates markdown bullets, accents and extra spaces around labels", () => {
    const r = parseRequest("- Setor : Produção\n* Unidade :VCD\nDescrição: máquina 3 travada", lists);
    expect(r).toMatchObject({ sector: "Produção", unit: "VCD", problem: "máquina 3 travada" });
  });
  it("ignores the quoted template and history in a reply", () => {
    const reply = [
      "Setor: Financeiro",
      "Unidade: VTT",
      "Problema: computador não liga",
      "",
      "Em seg., 21 de dez. de 2026 às 09:00, Chamados TI escreveu:",
      "> Setor:",
      "> Unidade:",
    ].join("\n");
    expect(parseRequest(reply, lists)).toMatchObject({ sector: "Financeiro", unit: "VTT", problem: "computador não liga" });
  });
  it("reports unknown values and missing fields", () => {
    const r = parseRequest("Setor: Marketing\nUnidade: VAC", lists);
    expect(r).toMatchObject({ sector: null, unknownSector: "Marketing", unit: "VAC", problem: null });
  });
  it("returns nothing for free text without labels", () => {
    expect(parseRequest("oi, meu pc não liga", lists)).toMatchObject({ sector: null, unit: null, problem: null });
  });
});

describe("helpers", () => {
  it("strips quotes and signatures", () => {
    expect(stripQuoted("oi\n> antigo\n-- \nAssinatura")).toBe("oi");
  });
  it("detects the interrupt command only on the first line", () => {
    expect(isInterruptCommand("Interrompa")).toBe(true);
    expect(isInterruptCommand("  INTERROMPA!\n\nEm ... escreveu:")).toBe(true);
    expect(isInterruptCommand("interromper")).toBe(true);
    expect(isInterruptCommand("não interrompa o chamado, por favor")).toBe(false);
  });
  it("suggests categories from keywords", () => {
    const categories = ["Acesso e contas", "Computadores", "Impressoras", "Rede", "Sistemas e aplicativos"];
    expect(suggestCategory("A impressora está sem toner", categories)).toBe("Impressoras");
    expect(suggestCategory("Esqueci a senha do e-mail", categories)).toBe("Acesso e contas");
    expect(suggestCategory("algo estranho", categories)).toBeNull();
  });
  it("builds a short subject from the first line", () => {
    expect(subjectFrom("Computador não liga\nmais detalhes")).toBe("Computador não liga");
    expect(subjectFrom("palavra ".repeat(40), 60).length).toBeLessThanOrEqual(61);
  });
});
