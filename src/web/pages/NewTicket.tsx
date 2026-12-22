import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { useToast } from "../hooks";
import { CHANNEL_LABEL, CHANNELS, type Channel } from "../../shared/types";
import { toLocalInput } from "../format";
import { Banner, fieldError } from "../components/FieldError";

const empty = {
  requesterName: "",
  requesterContact: "",
  sector: "",
  unit: "",
  subject: "",
  description: "",
  category: "",
};

/** Phase 1 intake: an admin transcribes a request that arrived by Gmail or Google Chat. */
export function NewTicket({ onCreated }: { onCreated: (id: number) => void }) {
  const [form, setForm] = useState(empty);
  const [channel, setChannel] = useState<Channel>("google_chat");
  const [receivedAt, setReceivedAt] = useState(() => toLocalInput(new Date()));
  const [categories, setCategories] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    api.settings().then((r) => setCategories(r.settings.categories), () => {});
  }, []);

  const set = (key: keyof typeof empty) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { ticket } = await api.createTicket({
        ...form,
        requesterContact: form.requesterContact || null,
        category: form.category || null,
        channel,
        receivedAt: new Date(receivedAt).toISOString(),
      });
      toast(`Chamado #${ticket.id} cadastrado`);
      onCreated(ticket.id);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const text = (key: keyof typeof empty, label: string, opts: { required?: boolean; hint?: string; wide?: boolean } = {}) => {
    const err = fieldError(error, key);
    return (
      <div className={`field${opts.wide ? " wide" : ""}`}>
        <label htmlFor={key}>
          {label}
          {opts.required ? "" : " (opcional)"}
        </label>
        <input id={key} value={form[key]} onChange={set(key)} required={opts.required} aria-invalid={!!err} />
        {opts.hint && <span className="hint">{opts.hint}</span>}
        {err && <span className="err">{err}</span>}
      </div>
    );
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Novo chamado</h1>
          <p>Copie os dados da mensagem recebida. A contagem de prioridade começa no horário em que ela chegou.</p>
        </div>
      </div>
      <form className="panel" onSubmit={submit} style={{ maxWidth: 860 }}>
        <Banner error={error} />
        <div className="form-grid">
          <div className="field">
            <label htmlFor="channel">Canal de origem</label>
            <select id="channel" value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
              {CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {CHANNEL_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="receivedAt">Mensagem chegou em</label>
            <input
              id="receivedAt"
              type="datetime-local"
              value={receivedAt}
              max={toLocalInput(new Date())}
              onChange={(e) => setReceivedAt(e.target.value)}
              required
            />
            {fieldError(error, "receivedAt") && <span className="err">{fieldError(error, "receivedAt")}</span>}
          </div>
          {text("requesterName", "Nome do solicitante", { required: true })}
          {text("requesterContact", "E-mail ou contato", { hint: "Para responder pelo mesmo canal." })}
          {text("sector", "Setor", { required: true })}
          {text("unit", "Unidade", { required: true })}
          {text("subject", "Assunto", { required: true, wide: true })}
          <div className="field wide">
            <label htmlFor="category">Categoria (opcional)</label>
            <select id="category" value={form.category} onChange={set("category")}>
              <option value="">Sem categoria</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="field wide">
            <label htmlFor="description">Descrição</label>
            <textarea id="description" value={form.description} onChange={set("description")} rows={6} />
            <span className="hint">Não copie senhas, códigos de acesso ou outros dados sensíveis da mensagem.</span>
          </div>
        </div>
        <div className="actions" style={{ marginTop: "1.5rem" }}>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Cadastrando…" : "Cadastrar chamado"}
          </button>
        </div>
      </form>
    </>
  );
}
