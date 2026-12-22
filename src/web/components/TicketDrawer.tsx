import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { api, type AdminRow, type Me, type TicketView } from "../api";
import { useToast } from "../hooks";
import { gsap, reducedMotion } from "../motion";
import { CHANNEL_LABEL, type Settings, type TicketEvent } from "../../shared/types";
import { fmtDuration, fmtFull } from "../format";
import { PriorityFlag, StatusTag } from "./Status";
import { Banner } from "./FieldError";

type Panel = null | "reject" | "conclude" | "clear" | "assign";

const EVENT_TEXT: Record<string, string> = {
  created: "cadastrou o chamado",
  accepted: "aceitou e assumiu o atendimento",
  rejected: "rejeitou o pedido",
  assigned: "mudou o responsável",
  commented: "comentou",
  concluded: "concluiu o chamado",
  priority_cleared: "removeu a marca de prioridade",
  cancelled: "interrompeu a solicitação pelo e-mail",
  requester_message: "respondeu pelo e-mail",
};

/** Suggested message to send back through the original channel (manual in phase 1). */
function replyText(t: TicketView): string | null {
  const first = t.requesterName.split(" ")[0];
  const ref = `chamado #${t.id} (${t.subject})`;
  switch (t.status) {
    case "in_progress":
      return `Olá, ${first}! Seu ${ref} foi aceito e já está em atendimento com ${t.assignedTo?.name ?? "a equipe de TI"}. Avisaremos quando for concluído.`;
    case "rejected":
      return `Olá, ${first}. Seu ${ref} não pôde ser atendido.\nMotivo: ${t.rejectionReason}\nSe precisar, é só responder esta mensagem.`;
    case "concluded":
      return `Olá, ${first}! Seu ${ref} foi concluído.\nO que foi feito: ${t.solution}\nSe o problema voltar, é só responder esta mensagem.`;
    default:
      return null;
  }
}

export function TicketDrawer({
  id,
  me,
  settings,
  onClose,
  onChanged,
}: {
  id: number;
  me: Me;
  settings: Settings;
  onClose: () => void;
  onChanged: (t: TicketView) => void;
}) {
  const [ticket, setTicket] = useState<TicketView | null>(null);
  const [events, setEvents] = useState<TicketEvent[]>([]);
  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [panel, setPanel] = useState<Panel>(null);
  const [text, setText] = useState("");
  const [comment, setComment] = useState("");
  const [assignee, setAssignee] = useState<number | "">("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const drawer = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    setTicket(null);
    api.ticket(id).then(
      (r) => {
        setTicket(r.ticket);
        setEvents(r.events);
      },
      setError,
    );
    api.admins().then((r) => setAdmins(r.admins.filter((a) => a.active)), () => {});
  }, [id]);

  useLayoutEffect(() => {
    heading.current?.focus();
    if (reducedMotion()) return;
    gsap.fromTo(drawer.current, { xPercent: 100 }, { xPercent: 0, duration: 0.42, ease: "power3.out" });
    gsap.fromTo(scrim.current, { opacity: 0 }, { opacity: 1, duration: 0.3 });
  }, []);

  const close = () => {
    if (reducedMotion()) return onClose();
    gsap.to(scrim.current, { opacity: 0, duration: 0.2 });
    gsap.to(drawer.current, { xPercent: 100, duration: 0.28, ease: "power2.in", onComplete: onClose });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const run = async (action: string, body: Record<string, unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.act(id, action, body);
      setTicket(r.ticket);
      setEvents(r.events);
      setPanel(null);
      setText("");
      onChanged(r.ticket);
      toast(done);
      if (!reducedMotion()) gsap.fromTo(".drawer-head", { backgroundColor: "#fdf1d3" }, { backgroundColor: "#ffffff", duration: 1.2 });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const submitPanel = (e: FormEvent) => {
    e.preventDefault();
    if (panel === "reject") run("reject", { reason: text }, "Pedido rejeitado");
    if (panel === "conclude") run("conclude", { solution: text }, "Chamado concluído");
    if (panel === "clear") run("clear-priority", { reason: text }, "Prioridade removida");
    if (panel === "assign" && assignee !== "") run("assign", { adminId: assignee }, "Responsável alterado");
  };

  const submitComment = async (e: FormEvent) => {
    e.preventDefault();
    await run("comments", { body: comment }, "Comentário adicionado");
    setComment("");
  };

  const reply = ticket ? replyText(ticket) : null;
  const open = ticket && (ticket.status === "pending" || ticket.status === "in_progress");

  return (
    <>
      <div className="scrim" ref={scrim} onClick={close} />
      <div className="drawer" ref={drawer} role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <div className="drawer-head">
          <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", alignItems: "start" }}>
            <h2 id="drawer-title" tabIndex={-1} ref={heading}>
              {ticket ? `#${ticket.id} ${ticket.subject}` : "Carregando…"}
            </h2>
            <button className="btn btn-quiet" onClick={close} aria-label="Fechar">
              Fechar
            </button>
          </div>
          {ticket && (
            <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
              <StatusTag status={ticket.status} />
              {ticket.priority && <PriorityFlag />}
            </div>
          )}
        </div>

        <div className="drawer-body">
          <Banner error={error} />
          {ticket && (
            <>
              <dl className="facts">
                <dt>Solicitante</dt>
                <dd>
                  {ticket.requesterName}
                  {ticket.requesterContact ? ` (${ticket.requesterContact})` : ""}
                </dd>
                <dt>Setor e unidade</dt>
                <dd>
                  {ticket.sector}, {ticket.unit}
                </dd>
                <dt>Canal</dt>
                <dd>{CHANNEL_LABEL[ticket.channel]}</dd>
                <dt>Categoria</dt>
                <dd>{ticket.category ?? "Sem categoria"}</dd>
                <dt>Mensagem chegou</dt>
                <dd>{fmtFull(ticket.receivedAt)}</dd>
                <dt>Espera até assumir</dt>
                <dd>
                  {fmtDuration(ticket.waitingMs)} úteis{ticket.status === "pending" ? " até agora" : ""} (limite{" "}
                  {settings.priorityMinutes} min)
                </dd>
                {ticket.acceptedBy && (
                  <>
                    <dt>Aceito por</dt>
                    <dd>{ticket.acceptedBy.name}</dd>
                    <dt>Responsável</dt>
                    <dd>{ticket.assignedTo?.name}</dd>
                  </>
                )}
              </dl>

              {ticket.description && <p className="desc">{ticket.description}</p>}

              {open && (
                <div className="actions">
                  {ticket.status === "pending" && (
                    <>
                      <button className="btn btn-primary" disabled={busy} onClick={() => run("accept", {}, "Chamado aceito: você é o responsável")}>
                        Aceitar e assumir
                      </button>
                      <button className="btn btn-danger" onClick={() => setPanel("reject")}>
                        Rejeitar
                      </button>
                    </>
                  )}
                  {ticket.status === "in_progress" && (
                    <>
                      <button className="btn btn-primary" onClick={() => setPanel("conclude")}>
                        Concluir
                      </button>
                      <button className="btn" onClick={() => setPanel("assign")}>
                        Mudar responsável
                      </button>
                    </>
                  )}
                  {ticket.priority && (
                    <button className="btn" onClick={() => setPanel("clear")}>
                      Remover prioridade
                    </button>
                  )}
                </div>
              )}

              {panel && (
                <form className="action-form" onSubmit={submitPanel}>
                  {panel === "assign" ? (
                    <div className="field">
                      <label htmlFor="assignee">Novo responsável</label>
                      <select id="assignee" value={assignee} onChange={(e) => setAssignee(Number(e.target.value))} required>
                        <option value="">Escolha</option>
                        {admins
                          .filter((a) => a.id !== ticket.assignedTo?.id)
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                              {a.id === me.id ? " (você)" : ""}
                            </option>
                          ))}
                      </select>
                    </div>
                  ) : (
                    <div className="field">
                      <label htmlFor="panel-text">
                        {panel === "reject" && "Motivo da rejeição (vai para o solicitante)"}
                        {panel === "conclude" && "O que foi feito (documentação do chamado)"}
                        {panel === "clear" && "Por que remover a prioridade?"}
                      </label>
                      <textarea id="panel-text" value={text} onChange={(e) => setText(e.target.value)} required autoFocus />
                    </div>
                  )}
                  <div className="actions">
                    <button className={`btn ${panel === "reject" ? "btn-danger" : "btn-primary"}`} disabled={busy}>
                      {panel === "reject" && "Rejeitar pedido"}
                      {panel === "conclude" && "Concluir chamado"}
                      {panel === "clear" && "Remover prioridade"}
                      {panel === "assign" && "Mudar responsável"}
                    </button>
                    <button type="button" className="btn btn-quiet" onClick={() => setPanel(null)}>
                      Cancelar
                    </button>
                  </div>
                </form>
              )}

              {ticket.botTransport && (ticket.status !== "pending" || events.length > 1) && (
                <p className="hint" style={{ margin: 0, color: "var(--muted)" }}>
                  Este chamado veio pelo bot: {ticket.requesterName.split(" ")[0]} recebe os avisos automaticamente pelo{" "}
                  {CHANNEL_LABEL[ticket.channel]}.
                </p>
              )}

              {reply && !ticket.botTransport && (
                <section className="reply" aria-label="Resposta para o solicitante">
                  <h3>Avise {ticket.requesterName.split(" ")[0]} pelo {CHANNEL_LABEL[ticket.channel]}</h3>
                  <pre>{reply}</pre>
                  <div>
                    <button
                      className="btn"
                      onClick={() => navigator.clipboard.writeText(reply).then(() => toast("Mensagem copiada"))}
                    >
                      Copiar mensagem
                    </button>
                  </div>
                </section>
              )}

              <section style={{ display: "grid", gap: "0.75rem" }}>
                <h3>Histórico</h3>
                <ol className="timeline">
                  {events.map((e) => (
                    <li key={e.id}>
                      <div>
                        <strong>
                          {e.admin?.name ?? (e.type === "cancelled" || e.type === "requester_message" ? ticket.requesterName : "Bot")}
                        </strong>{" "}
                        {EVENT_TEXT[e.type] ?? e.type}
                        {e.type === "assigned" && ` para ${(e.data.to as { name?: string })?.name ?? "outro admin"}`}
                      </div>
                      <div className="when">{fmtFull(e.createdAt)}</div>
                      {typeof e.data.body === "string" && <div className="note">{e.data.body}</div>}
                      {typeof e.data.reason === "string" && <div className="note">{e.data.reason}</div>}
                    </li>
                  ))}
                  {ticket.solution && (
                    <li>
                      <strong>Solução registrada</strong>
                      <div className="note">{ticket.solution}</div>
                    </li>
                  )}
                </ol>
                <form onSubmit={submitComment} className="field">
                  <label htmlFor="comment">Comentário interno</label>
                  <textarea id="comment" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Visível só para a TI" />
                  <div>
                    <button className="btn" disabled={busy || !comment.trim()}>
                      Comentar
                    </button>
                  </div>
                </form>
              </section>
            </>
          )}
        </div>
      </div>
    </>
  );
}
