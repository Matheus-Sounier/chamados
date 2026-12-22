import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type Me, type TicketView } from "../api";
import { navigate, useNow, usePolling } from "../hooks";
import { gsap, reducedMotion } from "../motion";
import { businessMsBetween } from "../../shared/business-hours";
import { CHANNEL_LABEL, STATUS_LABEL, STATUSES, type Settings, type TicketStatus } from "../../shared/types";
import { fmtDateTime } from "../format";
import { Fuse } from "../components/Fuse";
import { PriorityFlag, StatusTag, statusColor } from "../components/Status";
import { Banner } from "../components/FieldError";
import { TicketDrawer } from "../components/TicketDrawer";

type Filter = TicketStatus | "todos" | "prioridade";

/** Live business-time waiting for a pending ticket, ticking client-side between polls. */
function liveWaiting(t: TicketView, settings: Settings, now: Date) {
  if (t.status !== "pending") return t.waitingMs;
  return businessMsBetween(new Date(t.receivedAt), now, settings.businessHours);
}

export function Queue({ openId, me, onChange }: { openId: number | null; me: Me; onChange: () => void }) {
  const [filter, setFilter] = useState<Filter>("pending");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<TicketView[] | null>(null);
  const [all, setAll] = useState<TicketView[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [clockSkew, setClockSkew] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const animatedOnce = useRef(false);
  const now = new Date(useNow(1000).getTime() + clockSkew);

  const load = useCallback(async () => {
    try {
      const params =
        filter === "prioridade" ? { priority: true } : filter === "todos" ? {} : { status: filter };
      const [list, everything] = await Promise.all([api.tickets({ ...params, q: query || undefined }), api.tickets({})]);
      setItems(list.items);
      setAll(everything.items);
      setSettings(list.settings);
      setClockSkew(new Date(list.serverTime).getTime() - Date.now());
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [filter, query]);

  useEffect(() => {
    const id = window.setTimeout(load, query ? 250 : 0);
    return () => window.clearTimeout(id);
  }, [load, query]);
  usePolling(load, 20_000);

  useLayoutEffect(() => {
    if (!items?.length || animatedOnce.current || !listRef.current || reducedMotion()) return;
    animatedOnce.current = true;
    gsap.from(listRef.current.querySelectorAll(".q-row"), {
      opacity: 0,
      x: -12,
      duration: 0.45,
      stagger: 0.04,
      ease: "power2.out",
      clearProps: "all",
    });
  }, [items]);

  const counts = Object.fromEntries(STATUSES.map((s) => [s, all.filter((t) => t.status === s).length])) as Record<
    TicketStatus,
    number
  >;
  const priorityCount = all.filter((t) => t.priority).length;
  const total = all.length || 1;
  const thresholdMs = (settings?.priorityMinutes ?? 10) * 60_000;

  const changed = (updated: TicketView) => {
    setItems((prev) => prev?.map((t) => (t.id === updated.id ? updated : t)) ?? null);
    load();
    onChange();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Fila de chamados</h1>
          <p>
            Mais recentes primeiro. Sem ninguém assumir em {settings?.priorityMinutes ?? 10} minutos úteis, o chamado
            vira prioridade.
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => navigate("novo")}>
          Novo chamado
        </button>
      </div>

      <section className="strip" aria-label="Chamados por estado">
        <div className="strip-bar" aria-hidden="true">
          {STATUSES.map((s) => (
            <span key={s} style={{ width: `${(counts[s] / total) * 100}%`, background: statusColor(s) }} />
          ))}
        </div>
        <div className="strip-tabs">
          {STATUSES.map((s) => (
            <button key={s} aria-pressed={filter === s} onClick={() => setFilter(s)}>
              <span className="dot" style={{ background: statusColor(s) }} />
              {STATUS_LABEL[s]} <b>{counts[s]}</b>
            </button>
          ))}
          <button aria-pressed={filter === "prioridade"} onClick={() => setFilter("prioridade")}>
            <span className="dot" style={{ background: "var(--signal)" }} />
            Prioridade <b>{priorityCount}</b>
          </button>
          <button aria-pressed={filter === "todos"} onClick={() => setFilter("todos")}>
            Todos <b>{all.length}</b>
          </button>
        </div>
      </section>

      <div className="toolbar">
        <label htmlFor="busca" className="sr-only">
          Buscar
        </label>
        <input
          id="busca"
          type="search"
          placeholder="Buscar por assunto, pessoa, setor ou #número"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <Banner error={error} />

      <div className="queue" ref={listRef}>
        <div className="q-head" aria-hidden="true">
          <span>Espera</span>
          <span>Chamado</span>
          <span>Canal</span>
          <span>Estado</span>
          <span>Responsável</span>
        </div>
        {items?.length === 0 && (
          <div className="empty">
            {query ? "Nenhum chamado encontrado para essa busca." : "Nada nesta fila. Cadastre um chamado quando chegar um pedido."}
          </div>
        )}
        {items?.map((t) => {
          const waiting = settings ? liveWaiting(t, settings, now) : t.waitingMs;
          const priority = t.priority || (t.status === "pending" && !t.priorityClearedAt && waiting >= thresholdMs);
          return (
            <button key={t.id} className={`q-row${priority ? " is-priority" : ""}`} onClick={() => navigate(`fila/${t.id}`)}>
              <div>
                {t.status === "pending" ? (
                  <Fuse waitingMs={waiting} thresholdMs={thresholdMs} />
                ) : priority ? (
                  <PriorityFlag />
                ) : (
                  <span className="q-sub">{fmtDateTime(t.receivedAt)}</span>
                )}
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="q-subject">
                  <span className="q-id">#{t.id}</span>
                  {t.subject}
                </div>
                <div className="q-sub">
                  {t.requesterName}, {t.sector}, {t.unit}
                </div>
              </div>
              <span className="q-sub">{CHANNEL_LABEL[t.channel]}</span>
              <StatusTag status={t.status} />
              <span className="q-sub">{t.assignedTo?.name ?? "Ninguém ainda"}</span>
            </button>
          );
        })}
      </div>

      {openId && settings && (
        <TicketDrawer id={openId} me={me} settings={settings} onClose={() => navigate("fila")} onChanged={changed} />
      )}
    </>
  );
}
