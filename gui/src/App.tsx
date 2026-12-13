import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type AuditEvent, type QuoteRow, type Status, type Tool } from "./api";

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const pct = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App() {
  const [status, setStatus] = useState<Status>();
  const [statusError, setStatusError] = useState<string>();

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await api.status());
      setStatusError(undefined);
    } catch (e) {
      setStatusError(errText(e));
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    const id = setInterval(refreshStatus, 10_000);
    return () => clearInterval(id);
  }, [refreshStatus]);

  if (!status) {
    return (
      <main className="page">
        <p className={statusError ? "error" : "muted"}>
          {statusError ? `Can't reach the agent server: ${statusError}` : "Connecting to the agent server…"}
        </p>
      </main>
    );
  }

  return (
    <main className="page">
      <Header status={status} />
      {status.sendsOrders && (
        <div className="banner live">
          LIVE: runs place real orders{status.target === "robinhood" ? " with real money" : " on the mock server"}.
        </div>
      )}
      {status.liveBlocked && (
        <div className="banner warn">
          MODE=live is set, but LIVE_TRADING_CONFIRM is missing, so runs will refuse to start.
        </div>
      )}
      {status.target === "robinhood" && !status.auth.signedIn && (
        <div className="banner warn">
          Not signed in to Robinhood. Run <code>npm run login</code> in a terminal.
        </div>
      )}
      <div className="grid">
        <Controls status={status} onChange={refreshStatus} />
        <Limits status={status} />
      </div>
      <Quotes target={status.target} />
      <Activity />
      <Tools />
      <footer className="muted">
        Settings come from <code>.env</code>; restart the GUI server after changing it.
      </footer>
    </main>
  );
}

function Header({ status }: { status: Status }) {
  const { auth } = status;
  const expired = auth.expiresAt !== null && new Date(auth.expiresAt) < new Date();
  return (
    <header className="header">
      <h1>Trading agent</h1>
      <div className="badges">
        <span className={`badge ${status.target === "robinhood" ? "info" : ""}`}>
          {status.target === "robinhood" ? "Robinhood" : "Mock server"}
        </span>
        <span className={`badge ${status.sendsOrders ? "danger" : "ok"}`}>
          {status.sendsOrders ? "Live" : "Dry-run"}
        </span>
        {status.target === "robinhood" && (
          <span
            className={`badge ${auth.signedIn && !expired ? "ok" : "warn"}`}
            title={auth.expiresAt ? `Access token expires ${time(auth.expiresAt)}` : undefined}
          >
            {!auth.signedIn
              ? "Not signed in"
              : expired
                ? auth.canRefresh
                  ? "Token expired (will refresh)"
                  : "Sign-in expired"
                : `Signed in${auth.expiresAt ? ` · until ${time(auth.expiresAt)}` : ""}`}
          </span>
        )}
      </div>
    </header>
  );
}

function Controls({ status, onChange }: { status: Status; onChange: () => Promise<void> }) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ events: AuditEvent[]; error?: string }>();
  const [killBusy, setKillBusy] = useState(false);

  async function run() {
    if (status.sendsOrders) {
      const where = status.target === "robinhood" ? "Robinhood, with real money" : "the mock server";
      if (!window.confirm(`This run can place real orders on ${where}. Continue?`)) return;
    }
    setRunning(true);
    setResult(undefined);
    try {
      setResult(await api.run(status.sendsOrders));
    } catch (e) {
      const body = (e as { body?: { events?: AuditEvent[] } }).body;
      setResult({ events: body?.events ?? [], error: errText(e) });
    } finally {
      setRunning(false);
      void onChange();
    }
  }

  async function toggleKill() {
    setKillBusy(true);
    try {
      await api.setKillSwitch(!status.killSwitch);
    } finally {
      setKillBusy(false);
      void onChange();
    }
  }

  const disabled = running || status.running || status.killSwitch || status.liveBlocked;
  return (
    <section className="card">
      <h2>Run</h2>
      <p className="muted">
        One pass: quotes → strategy → risk limits → Robinhood review →{" "}
        {status.sendsOrders ? <strong className="danger-text">place order</strong> : "log only"}.
      </p>
      <div className="row">
        <button className={status.sendsOrders ? "danger" : "primary"} onClick={run} disabled={disabled}>
          {running || status.running ? "Running…" : status.sendsOrders ? "Run once (live)" : "Run once (dry-run)"}
        </button>
      </div>

      <div className={`kill ${status.killSwitch ? "on" : ""}`}>
        <div>
          <strong>Kill switch</strong>
          <div className="muted small">
            {status.killSwitch
              ? `On: every run halts until it is turned off (file "${status.risk.killSwitchFile}").`
              : "Off. Turn on to stop all trading, including scheduled runs."}
          </div>
        </div>
        <button className={status.killSwitch ? "" : "danger"} onClick={toggleKill} disabled={killBusy}>
          {status.killSwitch ? "Turn off" : "Stop trading"}
        </button>
      </div>

      {result && (
        <div className="run-result">
          {result.error && <p className="error">{result.error}</p>}
          {result.events.length === 0 && !result.error && <p className="muted">No events.</p>}
          <EventList events={result.events} />
        </div>
      )}
    </section>
  );
}

function Limits({ status }: { status: Status }) {
  const { risk, strategy } = status;
  const used = Math.min(status.spentToday / risk.maxDailyUsd, 1);
  return (
    <section className="card">
      <h2>Limits</h2>
      <div className="meter-label">
        <span>Spent today</span>
        <span>
          {usd(status.spentToday)} of {usd(risk.maxDailyUsd)}
        </span>
      </div>
      <div className="meter" role="progressbar" aria-valuenow={Math.round(used * 100)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`meter-fill ${used >= 0.8 ? "high" : ""}`} style={{ width: `${used * 100}%` }} />
      </div>
      <dl className="facts">
        <dt>Max per order</dt>
        <dd>{usd(risk.maxOrderUsd)}</dd>
        <dt>Allowed symbols</dt>
        <dd>{risk.allowedSymbols.join(", ") || "none"}</dd>
        <dt>Allowed sides</dt>
        <dd>{risk.allowedSides.join(", ")}</dd>
        <dt>Strategy</dt>
        <dd>
          {strategy.fastMa}/{strategy.slowMa}-day MA crossover: buy {usd(strategy.orderUsd)} on an up trend,
          {risk.allowedSides.includes("sell") ? " sell all on a down trend" : " sells off (ALLOWED_SIDES)"}
        </dd>
        <dt>Account</dt>
        <dd>
          {status.accountNumber ??
            (status.target === "mock" ? "mock account" : <span className="danger-text">not set (ACCOUNT_NUMBER)</span>)}
        </dd>
        <dt>Quote max age</dt>
        <dd>{status.maxQuoteAgeMin} min</dd>
      </dl>
    </section>
  );
}

function Quotes({ target }: { target: Status["target"] }) {
  const [rows, setRows] = useState<QuoteRow[]>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await api.quotes());
      setError(undefined);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, target]);

  return (
    <section className="card">
      <div className="card-head">
        <h2>Watchlist</h2>
        <button onClick={load} disabled={loading}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {rows && (
        <table>
          <thead>
            <tr>
              <th>Symbol</th>
              <th className="num">Last</th>
              <th className="num">Prev close</th>
              <th className="num">Change</th>
              <th>As of</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) =>
              "error" in r ? (
                <tr key={r.symbol}>
                  <td>{r.symbol}</td>
                  <td colSpan={4} className="muted">
                    {r.error}
                  </td>
                </tr>
              ) : (
                <tr key={r.symbol}>
                  <td className="sym">{r.symbol}</td>
                  <td className="num">{usd(r.price)}</td>
                  <td className="num muted">{usd(r.previousClose)}</td>
                  <td className={`num ${r.changePct >= 0 ? "up" : "down"}`}>{pct(r.changePct)}</td>
                  <td>
                    {time(r.asOf)}
                    {r.stale && <span className="tag">stale</span>}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
    </section>
  );
}

const EVENT_STYLE: Record<string, string> = {
  signals: "info",
  sent: "danger",
  "dry-run": "ok",
  rejected: "warn",
  halted: "warn",
  "quote-skipped": "",
  quotes: "",
};

function summary(e: AuditEvent): string {
  const order = e.order as { symbol?: string; side?: string; notionalUsd?: number } | undefined;
  const o = order ? `${order.side} ${usd(order.notionalUsd ?? 0)} ${order.symbol}` : "";
  switch (e.event) {
    case "quotes": {
      const q = (e.quotes as unknown[] | undefined) ?? [];
      return `${q.length} fresh quote${q.length === 1 ? "" : "s"}`;
    }
    case "signals": {
      const s = (e.signals as Array<{ symbol: string; action: string; trend?: string }> | undefined) ?? [];
      return s.map((x) => `${x.symbol} ${x.trend ?? "?"}${x.action !== "none" ? ` → ${x.action}` : ""}`).join(" · ");
    }
    case "quote-skipped":
      return `${String(e.symbol)}: ${String(e.reason)}`;
    case "rejected":
      return `${o}: ${String(e.reason)}`;
    case "dry-run":
      return `${o} (not placed)`;
    case "sent":
      return `${o} placed${e.approvalRequired ? ", awaiting your approval in the app" : ""}`;
    default:
      return String(e.reason ?? "");
  }
}

function EventList({ events }: { events: AuditEvent[] }) {
  const [open, setOpen] = useState<number>();
  return (
    <ul className="events">
      {events.map((e, i) => (
        <li key={`${e.time}-${i}`}>
          <button className="event-row" onClick={() => setOpen(open === i ? undefined : i)} aria-expanded={open === i}>
            <span className="muted small mono">{time(e.time)}</span>
            <span className={`badge ${EVENT_STYLE[e.event] ?? ""}`}>{e.event}</span>
            {e.target && <span className="muted small">{e.target}</span>}
            <span className="event-summary">{summary(e)}</span>
          </button>
          {open === i && <pre className="json">{JSON.stringify(e, null, 2)}</pre>}
        </li>
      ))}
    </ul>
  );
}

function Activity() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      setEvents(await api.audit(300));
      setError(undefined);
    } catch (e) {
      setError(errText(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(load, 10_000);
    return () => clearInterval(id);
  }, [load]);

  const kinds = useMemo(() => ["all", ...new Set(events.map((e) => e.event))], [events]);
  const shown = filter === "all" ? events : events.filter((e) => e.event === filter);

  return (
    <section className="card">
      <div className="card-head">
        <h2>Activity</h2>
        <div className="row">
          <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter events">
            {kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <button onClick={load}>Refresh</button>
        </div>
      </div>
      <p className="muted small">From logs/audit.jsonl, newest first, including scheduled runs. Click a row for details.</p>
      {error && <p className="error">{error}</p>}
      {shown.length === 0 ? <p className="muted">Nothing logged yet.</p> : <EventList events={shown} />}
    </section>
  );
}

function Tools() {
  const [tools, setTools] = useState<Tool[]>();
  const [error, setError] = useState<string>();
  const [query, setQuery] = useState("");

  async function load() {
    try {
      setTools(await api.tools());
      setError(undefined);
    } catch (e) {
      setError(errText(e));
    }
  }

  const q = query.toLowerCase();
  const shown = tools?.filter((t) => t.name.includes(q) || t.description.toLowerCase().includes(q));

  return (
    <details className="card" onToggle={(e) => (e.currentTarget.open && !tools ? void load() : undefined)}>
      <summary>
        <h2>Server tools</h2>
        {tools && <span className="muted small">{tools.length}</span>}
      </summary>
      <p className="muted small">
        Read-only list of what the MCP server offers. The agent itself only calls quotes, order review and order
        placement.
      </p>
      {error && <p className="error">{error}</p>}
      {!tools && !error && <p className="muted">Loading…</p>}
      {tools && (
        <>
          <input
            className="search"
            placeholder="Filter tools"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <ul className="tools">
            {shown?.map((t) => (
              <li key={t.name}>
                <code>{t.name}</code>
                <span className="muted small">{t.description}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
