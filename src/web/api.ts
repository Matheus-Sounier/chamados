import type { AdminRef, Settings, Stats, Ticket, TicketEvent } from "../shared/types";

export type TicketView = Ticket & { priority: boolean; waitingMs: number };
export interface Me {
  id: number;
  name: string;
  username: string;
}
export interface AdminRow extends AdminRef {
  username: string;
  active: boolean;
  createdAt: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields: { path: string; message: string }[] = [],
  ) {
    super(message);
  }
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: body !== undefined || method !== "GET" ? { "content-type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : method !== "GET" ? "{}" : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith("/api/auth/")) onUnauthorized();
    throw new ApiError(res.status, data.error ?? "Não foi possível falar com o servidor.", data.fields);
  }
  return data as T;
}

type Detail = { ticket: TicketView; events: TicketEvent[] };

export interface SimMessage {
  direction: "in" | "out";
  body: string;
  createdAt: string;
  ticketId: number | null;
}
export interface UnhandledMessage {
  id: number;
  transport: "gmail" | "simulator";
  address: string;
  name: string | null;
  subject: string | null;
  body: string;
  outcome: string | null;
  createdAt: string;
  guess: { sector: string | null; unit: string | null; problem: string | null; category: string | null };
}

export const api = {
  me: () => request<{ admin: Me }>("GET", "/api/auth/me"),
  login: (username: string, password: string) => request<{ admin: Me }>("POST", "/api/auth/login", { username, password }),
  logout: () => request("POST", "/api/auth/logout"),
  changePassword: (current: string, next: string) => request("POST", "/api/auth/password", { current, next }),

  tickets: (params: { status?: string; q?: string; priority?: boolean }) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set("status", params.status);
    if (params.q) qs.set("q", params.q);
    if (params.priority) qs.set("priority", "1");
    return request<{ items: TicketView[]; settings: Settings; serverTime: string }>("GET", `/api/tickets?${qs}`);
  },
  ticket: (id: number) => request<Detail>("GET", `/api/tickets/${id}`),
  createTicket: (body: Record<string, unknown>) => request<{ ticket: TicketView }>("POST", "/api/tickets", body),
  act: (id: number, action: string, body: Record<string, unknown> = {}) =>
    request<Detail>("POST", `/api/tickets/${id}/${action}`, body),

  stats: () => request<Stats>("GET", "/api/stats"),
  settings: () => request<{ settings: Settings }>("GET", "/api/settings"),
  saveSettings: (settings: Settings) => request<{ settings: Settings }>("PUT", "/api/settings", settings),

  simulate: (body: { name: string; email: string; text: string; thread?: string }) =>
    request<{ outcome: string; thread: string; messages: SimMessage[] }>("POST", "/api/bot/simulate", body),
  simulatorThread: (thread: string) =>
    request<{ thread: string; messages: SimMessage[] }>("GET", `/api/bot/simulate/${thread}`),
  botMessages: (automated = false) =>
    request<{ messages: UnhandledMessage[] }>("GET", `/api/bot/messages${automated ? "?automated=1" : ""}`),
  ticketFromMessage: (id: number, body: Record<string, unknown>) =>
    request<{ ticketId: number }>("POST", `/api/bot/messages/${id}/ticket`, body),
  dismissMessage: (id: number) => request("POST", `/api/bot/messages/${id}/dismiss`),

  admins: () => request<{ admins: AdminRow[] }>("GET", "/api/admins"),
  createAdmin: (body: { name: string; username: string; password: string }) =>
    request<{ admin: AdminRow }>("POST", "/api/admins", body),
  setAdminActive: (id: number, active: boolean) =>
    request<{ admins: AdminRow[] }>("POST", `/api/admins/${id}/active`, { active }),
};
