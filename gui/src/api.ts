// Typed calls to the local agent server (src/server.ts).

export interface Status {
  mode: "dry-run" | "live";
  target: "mock" | "robinhood";
  sendsOrders: boolean;
  liveBlocked: boolean;
  watchlist: string[];
  risk: {
    maxOrderUsd: number;
    maxDailyUsd: number;
    allowedSymbols: string[];
    allowedSides: string[];
    killSwitchFile: string;
  };
  strategy: { fastMa: number; slowMa: number; orderUsd: number };
  accountNumber: string | null;
  maxQuoteAgeMin: number;
  auth: { signedIn: boolean; savedAt: string | null; expiresAt: string | null; canRefresh: boolean };
  killSwitch: boolean;
  spentToday: number;
  running: boolean;
}

export type QuoteRow =
  | { symbol: string; price: number; previousClose: number; changePct: number; asOf: string; stale: boolean }
  | { symbol: string; error: string };

export type AuditEvent = Record<string, unknown> & { time: string; event: string; mode?: string; target?: string };

export interface Tool {
  name: string;
  description: string;
}

async function request<T>(path: string, init?: { method: "POST"; body: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? "GET",
    headers: init ? { "Content-Type": "application/json", "X-Agent-GUI": "1" } : {},
    body: init ? JSON.stringify(init.body) : undefined,
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw Object.assign(new Error(body.error ?? `${res.status} ${res.statusText}`), { body });
  return body;
}

export const api = {
  status: () => request<Status>("/api/status"),
  quotes: () => request<QuoteRow[]>("/api/quotes"),
  tools: () => request<Tool[]>("/api/tools"),
  audit: (limit = 200) => request<AuditEvent[]>(`/api/audit?limit=${limit}`),
  setKillSwitch: (on: boolean) => request<Status>("/api/kill-switch", { method: "POST", body: { on } }),
  run: (confirmLive: boolean) =>
    request<{ events: AuditEvent[]; error?: string }>("/api/run", { method: "POST", body: { confirmLive } }),
};
