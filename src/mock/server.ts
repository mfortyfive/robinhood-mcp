// A fake trading MCP server for local development. No network, no account, no money.
// It mirrors the names and response shapes of the Robinhood tools the agent uses (src/robinhood.ts).
// Daily history is a random walk, seeded per symbol and day (so it is stable within a day and differs
// between days); quotes sit near the last close. Mock fills are kept in .state/mock-positions.json so the
// strategy sees what it "bought" on the next run. Delete that file to start over.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const ACCOUNT = "MOCK0001";
const POSITIONS_FILE = ".state/mock-positions.json";
const HISTORY_DAYS = 400;

const server = new McpServer({ name: "mock-trading", version: "0.3.0" });

const wrap = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify({ data, guide: "mock server" }) }],
});

/** Small deterministic PRNG (mulberry32) seeded from a string. */
function rng(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const today = () => new Date().toISOString().slice(0, 10);

/** Completed weekday bars up to yesterday, oldest first. */
function history(symbol: string): Array<{ begins_at: string; close_price: string }> {
  const rand = rng(`${symbol}:${today()}`);
  const drift = (rand() - 0.5) * 0.004; // a gentle up or down trend, different each day
  const days: string[] = [];
  const d = new Date(`${today()}T00:00:00Z`);
  while (days.length < HISTORY_DAYS) {
    d.setUTCDate(d.getUTCDate() - 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days.unshift(d.toISOString());
  }
  let price = 100;
  return days.map((begins_at) => {
    price *= 1 + drift + (rand() - 0.5) * 0.03;
    return { begins_at, close_price: price.toFixed(6) };
  });
}

function quote(symbol: string) {
  const bars = history(symbol);
  const previousClose = Number(bars.at(-1)!.close_price);
  const price = previousClose * (1 + (Math.random() - 0.5) * 0.02);
  return {
    symbol,
    last_trade_price: price.toFixed(6),
    venue_last_trade_time: new Date().toISOString(),
    adjusted_previous_close: previousClose.toFixed(6),
    previous_close: previousClose.toFixed(6),
    has_traded: true,
    state: "active",
  };
}

function loadPositions(): Record<string, number> {
  return existsSync(POSITIONS_FILE) ? (JSON.parse(readFileSync(POSITIONS_FILE, "utf8")) as Record<string, number>) : {};
}

function savePositions(p: Record<string, number>): void {
  mkdirSync(dirname(POSITIONS_FILE), { recursive: true });
  writeFileSync(POSITIONS_FILE, JSON.stringify(p, null, 2));
}

const orderSchema = {
  account_number: z.string().optional(),
  symbol: z.string(),
  side: z.enum(["buy", "sell"]),
  type: z.literal("market"),
  dollar_amount: z.string().optional(),
  quantity: z.string().optional(),
  time_in_force: z.string().optional(),
  market_hours: z.string().optional(),
};

server.registerTool("get_accounts", { description: "Mock account list." }, async () =>
  wrap({ accounts: [{ account_number: ACCOUNT, type: "limited_margin", nickname: "Mock agent", agentic_allowed: true }] }),
);

server.registerTool(
  "get_equity_quotes",
  { description: "Mock quotes.", inputSchema: { symbols: z.array(z.string()).min(1) } },
  async ({ symbols }) =>
    wrap({ results: symbols.map((s) => ({ symbol: s.toUpperCase(), quote: quote(s.toUpperCase()) })) }),
);

server.registerTool(
  "get_equity_historicals",
  {
    description: "Mock daily bars.",
    inputSchema: { symbols: z.array(z.string()).min(1), start_time: z.string(), interval: z.string().optional() },
  },
  async ({ symbols, start_time }) =>
    wrap({
      results: symbols.map((s) => ({
        symbol: s.toUpperCase(),
        interval: "day",
        bars: history(s.toUpperCase()).filter((b) => b.begins_at >= start_time),
      })),
    }),
);

server.registerTool(
  "get_equity_positions",
  { description: "Mock positions.", inputSchema: { account_number: z.string(), cursor: z.string().optional() } },
  async () =>
    wrap({
      positions: Object.entries(loadPositions()).map(([symbol, q]) => ({ symbol, quantity: q.toFixed(6) })),
      next: null,
    }),
);

server.registerTool(
  "get_equity_orders",
  {
    description: "Mock orders: mock orders fill at once, so none are ever open.",
    inputSchema: { account_number: z.string(), state_group: z.string().optional(), cursor: z.string().optional() },
  },
  async () => wrap({ orders: [], next: null }),
);

server.registerTool(
  "review_equity_order",
  { description: "Mock review: alerts only when selling more than is held.", inputSchema: orderSchema },
  async (order) => {
    const held = loadPositions()[order.symbol] ?? 0;
    const checks = order.side === "sell" && Number(order.quantity) > held + 1e-9 ? { quantity: "exceeds shares held" } : {};
    return wrap({ ...order, order_checks: checks, quote_data: quote(order.symbol), customer_approval_required: false });
  },
);

server.registerTool(
  "place_equity_order",
  { description: "Mock order: fills at once at the quote; nothing is traded.", inputSchema: { ...orderSchema, ref_id: z.string().optional() } },
  async (order) => {
    const price = Number(quote(order.symbol).last_trade_price);
    const positions = loadPositions();
    const qty = order.quantity !== undefined ? Number(order.quantity) : Number(order.dollar_amount) / price;
    const next = (positions[order.symbol] ?? 0) + (order.side === "buy" ? qty : -qty);
    if (next > 1e-9) positions[order.symbol] = next;
    else delete positions[order.symbol];
    savePositions(positions);
    return wrap({ ...order, id: `mock-${randomUUID()}`, state: "filled", average_price: price.toFixed(4), quantity: qty.toFixed(6) });
  },
);

await server.connect(new StdioServerTransport());
