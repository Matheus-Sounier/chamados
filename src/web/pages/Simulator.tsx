import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { api, type SimMessage } from "../api";
import { navigate, usePolling } from "../hooks";
import { gsap, reducedMotion } from "../motion";
import { fmtFull } from "../format";
import { Banner } from "../components/FieldError";

const TEMPLATE = "Setor: \nUnidade: \nProblema: ";

/**
 * Talk to the real bot engine as an employee would by email, without a mailbox.
 * Tickets it creates are real and show up in the queue; status notices appear here.
 */
export function Simulator({ onChange }: { onChange: () => void }) {
  const [name, setName] = useState("Carlos Mendes");
  const [email, setEmail] = useState("carlos.mendes@empresa.com.br");
  const [text, setText] = useState("");
  const [thread, setThread] = useState<string | null>(null);
  const [messages, setMessages] = useState<SimMessage[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const seen = useRef(0);

  useEffect(() => {
    if (!thread) return;
    api.simulatorThread(thread).then((r) => setMessages(r.messages), () => {});
  }, [thread]);
  usePolling(() => {
    if (thread) api.simulatorThread(thread).then((r) => setMessages(r.messages), () => {});
  }, 5_000);

  useLayoutEffect(() => {
    const items = list.current?.querySelectorAll("li");
    if (!items || items.length <= seen.current) return;
    const fresh = Array.from(items).slice(seen.current);
    seen.current = items.length;
    fresh.at(-1)?.scrollIntoView({ block: "nearest" });
    if (!reducedMotion()) gsap.from(fresh, { opacity: 0, y: 10, duration: 0.35, stagger: 0.12, ease: "power2.out" });
  }, [messages]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.simulate({ name, email, text, thread: thread ?? undefined });
      setThread(r.thread);
      setMessages(r.messages);
      setText("");
      onChange();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const restart = () => {
    setThread(null);
    setMessages([]);
    seen.current = 0;
  };

  const ticketId = [...messages].reverse().find((m) => m.ticketId)?.ticketId;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Simular conversa com o bot</h1>
          <p>Escreva como um funcionário escreveria para o e-mail da TI. O bot responde aqui como responderia por e-mail.</p>
        </div>
        <button className="btn" onClick={restart}>
          Nova conversa
        </button>
      </div>

      <div className="sim">
        <div className="panel sim-chat">
          {messages.length === 0 ? (
            <div className="empty">
              Comece com qualquer mensagem, por exemplo "oi, meu computador não liga", ou já no formato do modelo.
            </div>
          ) : (
            <ol className="bubbles" ref={list}>
              {messages.map((m, i) => (
                <li key={i} className={`bubble is-${m.direction}`}>
                  <span className="who">{m.direction === "in" ? name : "Bot da TI"}</span>
                  <pre>{m.body}</pre>
                  <span className="when">{fmtFull(m.createdAt)}</span>
                </li>
              ))}
            </ol>
          )}
          <form onSubmit={send} className="sim-compose">
            <Banner error={error} />
            <label htmlFor="sim-text" className="sr-only">
              Mensagem
            </label>
            <textarea id="sim-text" value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="Escreva a mensagem" required />
            <div className="actions">
              <button className="btn btn-primary" disabled={busy}>
                Enviar
              </button>
              <button type="button" className="btn" onClick={() => setText(TEMPLATE)}>
                Usar o modelo
              </button>
              <button type="button" className="btn" onClick={() => setText("interrompa")} disabled={!ticketId}>
                Escrever "interrompa"
              </button>
            </div>
          </form>
        </div>

        <aside className="panel sim-side">
          <h3>Quem está escrevendo</h3>
          <div className="field">
            <label htmlFor="sim-name">Nome</label>
            <input id="sim-name" value={name} onChange={(e) => setName(e.target.value)} disabled={!!thread} />
          </div>
          <div className="field">
            <label htmlFor="sim-email">E-mail</label>
            <input id="sim-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!!thread} />
          </div>
          {ticketId && (
            <button className="btn" onClick={() => navigate(`fila/${ticketId}`)}>
              Abrir chamado #{ticketId} na fila
            </button>
          )}
          <p className="hint" style={{ color: "var(--muted)", margin: 0 }}>
            Os chamados criados aqui são reais e aparecem na fila. Quando a TI aceitar, rejeitar ou concluir, o aviso aparece
            nesta conversa.
          </p>
        </aside>
      </div>
    </>
  );
}
