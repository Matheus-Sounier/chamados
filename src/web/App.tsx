import { useCallback, useEffect, useState } from "react";
import { api, setUnauthorizedHandler, type Me } from "./api";
import { navigate, ToastContext, useHashRoute, usePolling, useToastState, type Route } from "./hooks";
import { Login } from "./pages/Login";
import { Queue } from "./pages/Queue";
import { NewTicket } from "./pages/NewTicket";
import { Dashboard } from "./pages/Dashboard";
import { SettingsPage } from "./pages/SettingsPage";
import { Team } from "./pages/Team";
import { Messages } from "./pages/Messages";
import { Simulator } from "./pages/Simulator";

const NAV: { route: Route; label: string }[] = [
  { route: "fila", label: "Fila" },
  { route: "mensagens", label: "Mensagens recebidas" },
  { route: "novo", label: "Novo chamado" },
  { route: "simulador", label: "Simular bot" },
  { route: "indicadores", label: "Indicadores" },
  { route: "configuracoes", label: "Configurações" },
  { route: "equipe", label: "Equipe de TI" },
];

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const toast = useToastState();

  useEffect(() => {
    setUnauthorizedHandler(() => setMe(null));
    api.me().then((r) => setMe(r.admin), () => setMe(null));
  }, []);

  if (me === undefined) return null;
  return (
    <ToastContext.Provider value={toast.show}>
      {me ? <Shell me={me} onLogout={() => setMe(null)} /> : <Login onLogin={setMe} />}
      {toast.message && (
        <div className="toast" role="status">
          {toast.message}
        </div>
      )}
    </ToastContext.Provider>
  );
}

function Shell({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const { route, param } = useHashRoute();
  const [priorityCount, setPriorityCount] = useState(0);
  const [messageCount, setMessageCount] = useState(0);

  const refreshCount = useCallback(() => {
    api.stats().then((s) => setPriorityCount(s.priority), () => {});
    api.botMessages().then((r) => setMessageCount(r.messages.length), () => {});
  }, []);
  useEffect(refreshCount, [refreshCount, route]);
  usePolling(refreshCount, 30_000);

  const logout = async () => {
    await api.logout().catch(() => {});
    onLogout();
  };

  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand">
          Chamados TI
          <small>Fila interna de atendimento</small>
        </div>
        <nav className="nav" aria-label="Seções">
          {NAV.map((item) => (
            <a key={item.route} href={`#/${item.route}`} aria-current={route === item.route ? "page" : undefined}>
              {item.label}
              {item.route === "fila" && priorityCount > 0 && (
                <span className="count" title="Chamados com prioridade">
                  {priorityCount}
                </span>
              )}
              {item.route === "mensagens" && messageCount > 0 && (
                <span className="count" title="Mensagens esperando a TI">
                  {messageCount}
                </span>
              )}
            </a>
          ))}
        </nav>
        <div className="rail-foot">
          <span>
            Conectado como <strong>{me.name}</strong>
          </span>
          <button className="btn btn-quiet" style={{ padding: 0, color: "#dfe9e6" }} onClick={logout}>
            Sair
          </button>
        </div>
      </aside>
      <main className="main">
        {route === "fila" && <Queue openId={param ? Number(param) : null} me={me} onChange={refreshCount} />}
        {route === "mensagens" && <Messages onChange={refreshCount} />}
        {route === "simulador" && <Simulator onChange={refreshCount} />}
        {route === "novo" && <NewTicket onCreated={(id) => navigate(`fila/${id}`)} />}
        {route === "indicadores" && <Dashboard />}
        {route === "configuracoes" && <SettingsPage />}
        {route === "equipe" && <Team me={me} />}
      </main>
    </div>
  );
}
