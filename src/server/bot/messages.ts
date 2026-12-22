import type { ParsedRequest } from "./text.js";

const firstName = (name: string | null | undefined) => (name ?? "").trim().split(/\s+/)[0] || "";
const hello = (name?: string | null) => (firstName(name) ? `Olá, ${firstName(name)}!` : "Olá!");

export const TEMPLATE_FIELDS = "Setor:\nUnidade:\nProblema:";

/** Reply asking for the three fields, explaining what was wrong when the person already tried. */
export function templateReply(opts: {
  name?: string | null;
  parsed?: ParsedRequest;
  sectors: readonly string[];
  units: readonly string[];
  intro?: string;
}): string {
  const issues: string[] = [];
  const p = opts.parsed;
  if (p && (p.sector || p.unit || p.problem || p.unknownSector || p.unknownUnit)) {
    if (p.unknownSector) issues.push(`- Não encontrei o setor "${p.unknownSector}" na lista.`);
    else if (!p.sector) issues.push("- Faltou o setor.");
    if (p.unknownUnit) issues.push(`- Não encontrei a unidade "${p.unknownUnit}" na lista.`);
    else if (!p.unit) issues.push("- Faltou a unidade.");
    if (!p.problem) issues.push("- Faltou descrever o problema.");
  }
  return [
    hello(opts.name),
    "",
    opts.intro ?? "Para abrir um chamado para a TI, responda este e-mail preenchendo:",
    ...(issues.length ? ["", "O que precisa ajustar:", ...issues] : []),
    "",
    TEMPLATE_FIELDS,
    "",
    `Unidades: ${opts.units.join(", ")}.`,
    `Setores: ${opts.sectors.join(", ")}.`,
    "",
    "Não envie senhas, códigos de acesso ou outros dados sensíveis.",
  ].join("\n");
}

export function createdReply(t: {
  id: number;
  requesterName: string;
  sector: string;
  unit: string;
  description: string;
  category: string | null;
}): string {
  return [
    `${hello(t.requesterName)} Seu chamado #${t.id} foi aberto.`,
    "",
    `Setor: ${t.sector}`,
    `Unidade: ${t.unit}`,
    `Problema: ${t.description}`,
    ...(t.category ? [`Categoria sugerida: ${t.category}`] : []),
    "",
    "A TI vai analisar e você recebe uma mensagem aqui quando alguém assumir.",
    'Se algum dado estiver errado, responda "interrompa" para cancelar esta solicitação e enviar de novo.',
  ].join("\n");
}

export const interruptedIntro = (id: number) =>
  `A solicitação #${id} foi interrompida. Para abrir de novo, responda este e-mail preenchendo:`;

export const interruptTooLateReply = (id: number, name: string, status: "in_progress" | "concluded" | "rejected" | "cancelled") =>
  [
    hello(name),
    "",
    status === "in_progress"
      ? `O chamado #${id} já está em atendimento pela TI, por isso não pode mais ser interrompido. Se algum dado estiver errado, responda explicando a correção.`
      : status === "cancelled"
        ? `A solicitação #${id} já tinha sido interrompida.`
        : `O chamado #${id} já foi encerrado. Se precisar de ajuda de novo, envie uma nova mensagem.`,
  ].join("\n");

export const commentReceivedReply = (id: number, name: string) =>
  `${hello(name)} Sua mensagem foi anexada ao chamado #${id} e a TI vai ver no atendimento.`;

export const rateLimitedReply = (name: string | null) =>
  `${hello(name)} Recebemos muitas solicitações suas em pouco tempo. Aguarde alguns minutos ou fale com a TI pessoalmente.`;

/** Status notices sent back through the original conversation. */
export function statusNotice(
  kind: "accepted" | "rejected" | "concluded",
  t: { id: number; requesterName: string; subject: string; assignee: string | null; reason: string | null; solution: string | null },
): string {
  const ref = `chamado #${t.id} (${t.subject})`;
  switch (kind) {
    case "accepted":
      return `${hello(t.requesterName)} Seu ${ref} foi aceito e já está em atendimento com ${t.assignee ?? "a equipe de TI"}. Avisaremos quando for concluído.`;
    case "rejected":
      return `${hello(t.requesterName)} Seu ${ref} não pôde ser atendido.\nMotivo: ${t.reason}\nSe precisar, é só responder esta mensagem.`;
    case "concluded":
      return `${hello(t.requesterName)} Seu ${ref} foi concluído.\nO que foi feito: ${t.solution}\nSe o problema voltar, envie uma nova mensagem.`;
  }
}

/** Subject used for every message about a ticket, so the person and the bot keep one thread. */
export const ticketSubject = (id: number, subject: string) => `[Chamado #${id}] ${subject}`;
export const replySubject = (subject: string | null | undefined) => {
  const clean = (subject ?? "").replace(/[\r\n]+/g, " ").trim();
  return /^re:/i.test(clean) ? clean : `Re: ${clean || "Chamado para a TI"}`;
};
