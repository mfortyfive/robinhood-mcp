// Local server for the GUI (gui/): a small JSON API over the agent, plus the built React app.
// Listens on 127.0.0.1 only. Sign-in tokens stay here; the browser never sees them.
// The GUI can run the agent, read state and flip the kill switch. It cannot call arbitrary tools or
// change limits, so every order still goes through src/agent.ts (risk limits + Robinhood review).

import { createReadStream, existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { runOnce, sendsOrders, type AuditEvent } from "./agent.js";
import { readStore, tokenExpiry } from "./auth.js";
import { loadConfig } from "./config.js";
import { connect } from "./connect.js";
import { callData, parseQuotes, TOOLS, type QuotesData } from "./robinhood.js";
import { RiskGuard } from "./risk.js";

const PORT = Number(process.env.GUI_PORT ?? 8787);
const STATIC_DIR = resolve("gui/dist");
const OWN_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
// The Vite dev server (npm run gui:dev) proxies /api here from port 5173.
const ALLOWED_ORIGINS = new Set([...OWN_HOSTS, "127.0.0.1:5173", "localhost:5173"].map((h) => `http://${h}`));

let running = false;

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10_000) throw new Error("request body too large");
  }
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

/**
 * Blocks other websites from driving this API: DNS rebinding (wrong Host), cross-site requests (wrong
 * Origin), and simple-form POSTs (writes need a custom header, which browsers will not send cross-site
 * without a CORS preflight this server never approves).
 */
function allowed(req: IncomingMessage): boolean {
  if (!OWN_HOSTS.has(req.headers.host ?? "")) return false;
  const origin = req.headers.origin;
  if (origin !== undefined && !ALLOWED_ORIGINS.has(origin)) return false;
  if (req.method !== "GET" && req.headers["x-agent-gui"] !== "1") return false;
  return true;
}

function status() {
  const cfg = loadConfig();
  const store = readStore(cfg.authFile);
  const guard = new RiskGuard(cfg.risk, cfg.stateFile);
  return {
    mode: cfg.mode,
    target: cfg.target,
    sendsOrders: sendsOrders(cfg),
    liveBlocked: cfg.mode === "live" && !sendsOrders(cfg),
    watchlist: cfg.watchlist,
    risk: cfg.risk,
    strategy: cfg.strategy,
    // Masked: the page only needs to show which account is set.
    accountNumber: cfg.accountNumber ? `••••${cfg.accountNumber.slice(-4)}` : null,
    maxQuoteAgeMin: cfg.maxQuoteAgeMin,
    auth: {
      signedIn: Boolean(store.tokens),
      savedAt: store.tokensSavedAt ?? null,
      expiresAt: tokenExpiry(store)?.toISOString() ?? null,
      canRefresh: Boolean(store.tokens?.refresh_token),
    },
    killSwitch: guard.killSwitchOn(),
    spentToday: guard.spentToday(),
    running,
  };
}

async function quotes() {
  const cfg = loadConfig();
  const client = await connect(cfg);
  try {
    const data = await callData<QuotesData>(client, TOOLS.quotes, { symbols: cfg.watchlist });
    const maxAgeMs = cfg.maxQuoteAgeMin * 60_000;
    return parseQuotes(data).map((p) =>
      p.ok
        ? {
            symbol: p.quote.symbol,
            price: p.quote.price,
            previousClose: p.quote.previousClose,
            changePct: ((p.quote.price - p.quote.previousClose) / p.quote.previousClose) * 100,
            asOf: p.quote.asOf.toISOString(),
            stale: Date.now() - p.quote.asOf.getTime() > maxAgeMs,
          }
        : { symbol: p.symbol, error: p.reason },
    );
  } finally {
    await client.close();
  }
}

async function tools() {
  const client = await connect(loadConfig());
  try {
    const { tools } = await client.listTools();
    return tools.map((t) => ({ name: t.name, description: t.description ?? "" }));
  } finally {
    await client.close();
  }
}

function auditTail(limit: number): AuditEvent[] {
  const file = loadConfig().auditLog;
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").trim().split("\n").filter(Boolean);
  return lines
    .slice(-limit)
    .reverse()
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as AuditEvent];
      } catch {
        return [];
      }
    });
}

async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const route = `${req.method} ${path}`;
  switch (route) {
    case "GET /api/status":
      return send(res, 200, status());
    case "GET /api/quotes":
      return send(res, 200, await quotes());
    case "GET /api/tools":
      return send(res, 200, await tools());
    case "GET /api/audit": {
      const limit = Math.min(Number(new URL(req.url ?? "", "http://x").searchParams.get("limit") ?? 200) || 200, 2000);
      return send(res, 200, auditTail(limit));
    }
    case "POST /api/kill-switch": {
      const { on } = await readJson(req);
      const file = loadConfig().risk.killSwitchFile;
      if (on === true) writeFileSync(file, `Created from the GUI at ${new Date().toISOString()}\n`);
      else if (on === false) rmSync(file, { force: true });
      else return send(res, 400, { error: 'body must be {"on": true|false}' });
      return send(res, 200, status());
    }
    case "POST /api/run": {
      const cfg = loadConfig();
      // A live run must be confirmed by the page, so a stray click or request cannot place orders.
      const { confirmLive } = await readJson(req);
      if (sendsOrders(cfg) && confirmLive !== true)
        return send(res, 400, { error: "This config places real orders: confirm the live run first." });
      if (running) return send(res, 409, { error: "A run is already in progress." });
      running = true;
      const events: AuditEvent[] = [];
      try {
        await runOnce(cfg, (e) => events.push(e));
        return send(res, 200, { events });
      } catch (err) {
        return send(res, 500, { events, error: err instanceof Error ? err.message : String(err) });
      } finally {
        running = false;
      }
    }
    default:
      return send(res, 404, { error: `No route ${route}` });
  }
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

function serveStatic(res: ServerResponse, urlPath: string): void {
  if (!existsSync(STATIC_DIR)) {
    res.writeHead(503, { "Content-Type": "text/plain" }).end("GUI not built: run `npm run gui`.");
    return;
  }
  let file = normalize(join(STATIC_DIR, decodeURIComponent(urlPath)));
  if (!file.startsWith(STATIC_DIR)) {
    res.writeHead(403).end();
    return;
  }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(STATIC_DIR, "index.html");
  res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
}

createServer((req, res) => {
  if (!allowed(req)) {
    send(res, 403, { error: "Forbidden" });
    return;
  }
  const path = new URL(req.url ?? "/", "http://x").pathname;
  if (!path.startsWith("/api/")) return serveStatic(res, path);
  api(req, res, path).catch((err: unknown) => {
    if (!res.headersSent) send(res, 500, { error: err instanceof Error ? err.message : String(err) });
  });
}).listen(PORT, "127.0.0.1", () => {
  console.log(`Agent GUI: http://127.0.0.1:${PORT}`);
});
