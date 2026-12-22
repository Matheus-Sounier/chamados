import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, type UnhandledMessage } from "../api";
import { navigate, usePolling, useToast } from "../hooks";
import type { Settings } from "../../shared/types";
import { fmtFull } from "../format";
import { Banner, fieldError } from "../components/FieldError";

const OUTCOME_TEXT: Record<string, string> = {
  template_sent: "O bot não entendeu e pediu os dados",
  ignored_sender: "Remetente de fora da empresa",
  rate_limited: "Bloqueada pelo limite de mensagens",
  ignored_automated: "Resposta automática",
  interrupt_too_late: "Pedido de interrupção recusado",
};

/**
 * Safety net for the bot: every inbound message that did not become a ticket, so IT can
 * read it and open the ticket by hand, or dismiss it.
 */
export function Messages({ onChange }: { onChange: () => void }) {
  const [messages, setMessages] = useState<UnhandledMessage[] | null>(null);
  const [automated, setAutomated] = useState(false);
  const [selected, setSelected] = useState<UnhandledMessage | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(() => {
    api.botMessages(automated).then((r) => {
      setMessages(r.messages);
      setSelected((s) => (s ? (r.messages.find((m) => m.id === s.id) ?? null) : null));
    }, setError);
  }, [automated]);
  useEffect(load, [load]);
  usePolling(load, 20_000);
  useEffect(() => {
    api.settings().then((r) => setSettings(r.settings), () => {});
  }, []);

  const handled = () => {
    setSelected(null);
    load();
    onChange();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Mensagens recebidas</h1>
          <p>O que chegou para a TI e não virou chamado. Leia e cadastre o chamado por aqui, ou descarte.</p>
        </div>
        <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
          <input type="checkbox" checked={automated} onChange={(e) => setAutomated(e.target.checked)} style={{ width: "auto" }} />
          Mostrar respostas automáticas
        </label>
      </div>
      <Banner error={error} />

      <div className="triage">
        <div className="queue">
          {messages?.length === 0 && <div className="empty">Nenhuma mensagem esperando. O bot deu conta de tudo.</div>}
          {messages?.map((m) => (
            <button
              key={m.id}
              className={`q-row msg-row${selected?.id === m.id ? " is-selected" : ""}`}
              onClick={() => setSelected(m)}
            >
              <div style={{ minWidth: 0 }}>
                <div className="q-subject">{m.name ?? m.address}</div>
                <div className="q-sub">{m.body.split("\n").find((l) => l.trim()) ?? "(sem texto)"}</div>
              </div>
              <div className="q-sub" style={{ textAlign: "right" }}>
                {fmtFull(m.createdAt)}
                <br />
                {OUTCOME_TEXT[m.outcome ?? ""] ?? m.outcome}
                {m.transport === "simulator" ? " (simulador)" : ""}
              </div>
            </button>
          ))}
        </div>

        {selected && settings && <TriageForm key={selected.id} message={selected} settings={settings} onDone={handled} />}
      </div>
    </>
  );
}

function TriageForm({ message, settings, onDone }: { message: UnhandledMessage; settings: Settings; onDone: () => void }) {
  const [form, setForm] = useState({
    requesterName: message.name ?? "",
    sector: message.guess.sector ?? "",
    unit: message.guess.unit ?? "",
    description: message.guess.problem ?? "",
    category: message.guess.category ?? "",
  });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { ticketId } = await api.ticketFromMessage(message.id, { ...form, category: form.category || null });
      toast(`Chamado #${ticketId} cadastrado e solicitante avisado`);
      onDone();
      navigate(`fila/${ticketId}`);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const dismiss = async () => {
    setBusy(true);
    try {
      await api.dismissMessage(message.id);
      toast("Mensagem descartada");
      onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const select = (k: "sector" | "unit", label: string, options: string[]) => (
    <div className="field">
      <label htmlFor={`t-${k}`}>{label}</label>
      <select id={`t-${k}`} value={form[k]} onChange={set(k)} required aria-invalid={!!fieldError(error, k)}>
        <option value="">Escolha</option>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </div>
  );

  return (
    <form className="panel triage-form" onSubmit={create}>
      <div>
        <h3>{message.name ?? message.address}</h3>
        <p className="q-sub" style={{ margin: "0.2rem 0 0" }}>
          {message.address}, {fmtFull(message.createdAt)}
          {message.subject ? `. Assunto: ${message.subject}` : ""}
        </p>
      </div>
      <pre className="original">{message.body}</pre>
      <Banner error={error} />
      <div className="form-grid">
        <div className="field wide">
          <label htmlFor="t-name">Nome do solicitante</label>
          <input id="t-name" value={form.requesterName} onChange={set("requesterName")} />
        </div>
        {select("sector", "Setor", settings.sectors)}
        {select("unit", "Unidade", settings.units)}
        <div className="field wide">
          <label htmlFor="t-desc">Problema</label>
          <textarea id="t-desc" value={form.description} onChange={set("description")} required rows={4} />
        </div>
        <div className="field wide">
          <label htmlFor="t-cat">Categoria (opcional)</label>
          <select id="t-cat" value={form.category} onChange={set("category")}>
            <option value="">Sem categoria</option>
            {settings.categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
      </div>
      <p className="hint" style={{ margin: 0, color: "var(--muted)" }}>
        A contagem de prioridade começa no horário em que a mensagem chegou. O solicitante recebe o resumo do chamado por
        e-mail.
      </p>
      <div className="actions">
        <button className="btn btn-primary" disabled={busy}>
          Criar chamado
        </button>
        <button type="button" className="btn" disabled={busy} onClick={dismiss}>
          Descartar mensagem
        </button>
      </div>
    </form>
  );
}
