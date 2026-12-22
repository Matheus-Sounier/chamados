import { createContext, useCallback, useContext, useEffect, useState } from "react";

export type Route = "fila" | "mensagens" | "novo" | "simulador" | "indicadores" | "configuracoes" | "equipe";
const ROUTES: Route[] = ["fila", "mensagens", "novo", "simulador", "indicadores", "configuracoes", "equipe"];

/** Minimal hash router: `#/fila`, `#/fila/42` (opens ticket 42), `#/novo`, ... */
export function useHashRoute(): { route: Route; param: string | null } {
  const read = () => {
    const [, name, param] = window.location.hash.split("/");
    const route = ROUTES.includes(name as Route) ? (name as Route) : "fila";
    return { route, param: param ?? null };
  };
  const [state, setState] = useState(read);
  useEffect(() => {
    const onChange = () => setState(read());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return state;
}

export const navigate = (path: string) => {
  window.location.hash = `#/${path}`;
};

/** Current time, re-rendering every `intervalMs`. */
export function useNow(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Re-runs `fn` every `intervalMs` while the tab is visible. */
export function usePolling(fn: () => void, intervalMs: number) {
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") fn();
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [fn, intervalMs]);
}

export const ToastContext = createContext<(message: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function useToastState() {
  const [message, setMessage] = useState<string | null>(null);
  const show = useCallback((m: string) => setMessage(m), []);
  useEffect(() => {
    if (!message) return;
    const id = window.setTimeout(() => setMessage(null), 3500);
    return () => window.clearTimeout(id);
  }, [message]);
  return { message, show };
}
