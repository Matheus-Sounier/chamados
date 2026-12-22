import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import { gsap, reducedMotion } from "../motion";
import { STATUS_LABEL, STATUSES, type Stats } from "../../shared/types";
import { statusColor } from "../components/Status";
import { Banner } from "../components/FieldError";

/** Totals by status, the current priority count and per-admin workload. */
export function Dashboard() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<unknown>(null);
  const row = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.stats().then(setStats, setError);
  }, []);

  useLayoutEffect(() => {
    if (!stats || !row.current || reducedMotion()) return;
    row.current.querySelectorAll<HTMLElement>(".num").forEach((el) => {
      const target = Number(el.dataset.value);
      const counter = { v: 0 };
      gsap.to(counter, {
        v: target,
        duration: 0.9,
        ease: "power2.out",
        onUpdate: () => {
          el.textContent = String(Math.round(counter.v));
        },
      });
    });
  }, [stats]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Indicadores</h1>
          <p>Volume de trabalho da equipe, desde o primeiro chamado cadastrado.</p>
        </div>
      </div>
      <Banner error={error} />
      {stats && (
        <>
          <div className="stat-row" ref={row}>
            {STATUSES.map((s) => (
              <div className="stat" key={s}>
                <span className="lbl">
                  <span className="dot" style={{ background: statusColor(s) }} />
                  {STATUS_LABEL[s]}
                </span>
                <span className="num" data-value={stats.byStatus[s]}>
                  {stats.byStatus[s]}
                </span>
              </div>
            ))}
            <div className="stat" style={{ background: stats.priority ? "var(--signal-soft)" : undefined }}>
              <span className="lbl">
                <span className="dot" style={{ background: "var(--signal)" }} />
                Com prioridade agora
              </span>
              <span className="num" data-value={stats.priority}>
                {stats.priority}
              </span>
            </div>
          </div>

          <h2 style={{ marginBottom: "0.75rem" }}>Por pessoa da TI</h2>
          <table className="plain">
            <thead>
              <tr>
                <th>Admin</th>
                <th>Aceitou</th>
                <th>Em atendimento agora</th>
                <th>Concluiu</th>
              </tr>
            </thead>
            <tbody>
              {stats.byAdmin.map((a) => (
                <tr key={a.admin.id}>
                  <td>{a.admin.name}</td>
                  <td className="n">{a.accepted}</td>
                  <td className="n">{a.inProgress}</td>
                  <td className="n">{a.concluded}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
