/** Lowercase, strip accents and collapse punctuation/whitespace, for tolerant comparisons. */
export function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = temp;
    }
  }
  return prev[b.length]!;
}

/**
 * Resolves free text to one entry of an official list: exact match, then a unique prefix
 * (at least 3 characters, e.g. "fin" → "Financeiro"), then a unique close typo
 * (edit distance ≤ 1 for short names, ≤ 2 for 7+ characters). Ambiguity yields null.
 */
export function matchOption(input: string, options: readonly string[]): string | null {
  const needle = normalize(input);
  if (!needle) return null;
  const entries = options.map((option) => ({ option, key: normalize(option) }));

  const exact = entries.find((e) => e.key === needle);
  if (exact) return exact.option;

  const unique = (list: typeof entries) => (list.length === 1 ? list[0]!.option : null);
  const words = new Set(needle.split(" "));
  const contained = entries.filter((e) => needle.startsWith(`${e.key} `) || (!e.key.includes(" ") && words.has(e.key)));
  if (contained.length) return unique(contained);
  if (needle.length >= 3) {
    const prefixed = entries.filter((e) => e.key.startsWith(needle));
    if (prefixed.length) return unique(prefixed);
  }
  const close = entries.filter((e) => {
    const limit = e.key.length >= 7 ? 2 : 1;
    return e.key.length >= 3 && levenshtein(needle, e.key) <= limit;
  });
  return unique(close);
}

/** Removes quoted history and signatures from an email reply so only the new text is read. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (t === "--" || t === "-- ") break;
    if (/^(em|on)\s.+(escreveu|wrote):?$/i.test(t)) break;
    if (/^-{2,}\s*(mensagem original|original message|forwarded message)/i.test(t)) break;
    if (/^(de|from):\s.+/i.test(t) && kept.some((k) => k.trim())) break;
    if (t.startsWith(">")) continue;
    kept.push(line);
  }
  return kept.join("\n").trim();
}

export interface ParseLists {
  sectors: readonly string[];
  units: readonly string[];
}

export interface ParsedRequest {
  sector: string | null;
  unit: string | null;
  problem: string | null;
  /** What the person wrote for a field we could not match, to quote it back. */
  unknownSector: string | null;
  unknownUnit: string | null;
}

const LABELS: Record<string, "sector" | "unit" | "problem"> = {
  setor: "sector",
  departamento: "sector",
  area: "sector",
  unidade: "unit",
  planta: "unit",
  problema: "problem",
  descricao: "problem",
  solicitacao: "problem",
  pedido: "problem",
};

/**
 * Reads the "Setor: / Unidade: / Problema:" template, tolerating case, accents, missing
 * spaces, any field order and a multi-line problem. Values are validated against the
 * official lists; text without labels yields an empty result (the bot then sends the template).
 */
export function parseRequest(raw: string, lists: ParseLists): ParsedRequest {
  const fields: Record<"sector" | "unit" | "problem", string[]> = { sector: [], unit: [], problem: [] };
  let current: keyof typeof fields | null = null;

  for (const line of stripQuoted(raw).split("\n")) {
    const match = /^\s*[*_-]*\s*([\p{L} ]{3,20}?)\s*[*_]*\s*[:=\-–]\s*(.*)$/u.exec(line);
    const label = match ? LABELS[normalize(match[1]!)] : undefined;
    if (match && label) {
      current = label;
      fields[label] = [match[2]!.trim()];
    } else if (current === "problem") {
      fields.problem.push(line);
    } else if (current && !line.trim()) {
      current = null;
    }
  }

  const sectorText = fields.sector.join(" ").trim();
  const unitText = fields.unit.join(" ").trim();
  const problemText = fields.problem.join("\n").trim();
  const sector = sectorText ? matchOption(sectorText, lists.sectors) : null;
  const unit = unitText ? matchOption(unitText, lists.units) : null;
  return {
    sector,
    unit,
    problem: problemText.length >= 3 ? problemText : null,
    unknownSector: sectorText && !sector ? sectorText : null,
    unknownUnit: unitText && !unit ? unitText : null,
  };
}

/** True when the reply asks to stop the request: the first non-empty line is "interrompa" (or a variant). */
export function isInterruptCommand(raw: string): boolean {
  const first = stripQuoted(raw)
    .split("\n")
    .map((l) => normalize(l))
    .find(Boolean);
  return !!first && /^(interromp[aeo]r?|interrompa (a )?solicitacao|cancelar?|cancele)$/.test(first);
}

const CATEGORY_KEYWORDS: [string, string[]][] = [
  ["Impressoras", ["impressora", "imprimir", "impressao", "toner", "etiqueta", "zebra", "scanner", "digitalizar"]],
  ["Acesso e contas", ["senha", "acesso", "login", "bloqueado", "bloqueou", "usuario", "conta", "permissao", "grupo", "email"]],
  ["Rede", ["internet", "rede", "wifi", "wi fi", "conexao", "cabo", "vpn", "lento a internet"]],
  ["Computadores", ["computador", "pc", "notebook", "monitor", "mouse", "teclado", "nao liga", "tela", "maquina"]],
  ["Sistemas e aplicativos", ["sistema", "programa", "aplicativo", "instalar", "excel", "office", "erp", "sap", "pdf"]],
];

/** Suggests one of the configured categories from keywords in the problem text, or null. */
export function suggestCategory(problem: string, categories: readonly string[]): string | null {
  const text = ` ${normalize(problem)} `;
  for (const [category, words] of CATEGORY_KEYWORDS) {
    if (!categories.includes(category)) continue;
    if (words.some((w) => text.includes(` ${w} `))) return category;
  }
  return null;
}

/** Ticket subject from the problem: first line, cut at a word boundary. */
export function subjectFrom(problem: string, max = 120): string {
  const first = problem.split("\n").find((l) => l.trim())?.trim() ?? problem.trim();
  if (first.length <= max) return first;
  const cut = first.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : max).trim()}…`;
}
