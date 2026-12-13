// Robinhood Trading MCP: tool names, argument building and response parsing.
// The mock server (src/mock/server.ts) implements the same tools and response shapes.

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { OrderIntent } from "./risk.js";
import type { Quote } from "./strategy.js";

export const TOOLS = {
  accounts: "get_accounts",
  quotes: "get_equity_quotes",
  historicals: "get_equity_historicals",
  positions: "get_equity_positions",
  orders: "get_equity_orders",
  review: "review_equity_order",
  place: "place_equity_order",
} as const;

/** Calls a tool and returns its payload: Robinhood wraps results as {data, guide}; this returns data. */
export async function callData<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  const content = (result.content ?? []) as Array<{ type: string; text?: string }>;
  const text = content.find((c) => c.type === "text")?.text;
  if (result.isError) throw new Error(`Tool ${name} failed: ${text ?? "no details"}`);
  const body = (result.structuredContent ?? (text !== undefined ? JSON.parse(text) : undefined)) as
    | { data?: T }
    | undefined;
  if (body === undefined) throw new Error(`Tool ${name} returned no content`);
  return (body.data ?? body) as T;
}

interface RawQuote {
  symbol: string;
  last_trade_price?: string;
  venue_last_trade_time?: string;
  adjusted_previous_close?: string;
  has_traded?: boolean;
  state?: string;
}

export interface QuotesData {
  results: Array<{ symbol: string; quote?: RawQuote }>;
}

export type ParsedQuote = { ok: true; quote: Quote } | { ok: false; symbol: string; reason: string };

/**
 * Turns get_equity_quotes data into strategy quotes. Uses the regular-session last trade (not the
 * pre/post-market price), because the agent only sends regular-hours market orders: outside regular hours
 * this price is old, and the staleness check in index.ts then keeps the agent from trading.
 */
export function parseQuotes(data: QuotesData): ParsedQuote[] {
  return data.results.map((r): ParsedQuote => {
    const q = r.quote;
    if (!q) return { ok: false, symbol: r.symbol, reason: "no quote returned" };
    if (q.state !== "active") return { ok: false, symbol: r.symbol, reason: `instrument state is "${q.state}"` };
    if (q.has_traded === false) return { ok: false, symbol: r.symbol, reason: "has not traded" };
    const price = Number(q.last_trade_price);
    const previousClose = Number(q.adjusted_previous_close);
    const asOf = q.venue_last_trade_time ? new Date(q.venue_last_trade_time) : undefined;
    if (!(price > 0) || !(previousClose > 0) || !asOf || Number.isNaN(asOf.getTime()))
      return { ok: false, symbol: r.symbol, reason: "quote is missing a price, previous close or trade time" };
    return { ok: true, quote: { symbol: q.symbol ?? r.symbol, price, previousClose, asOf } };
  });
}

/**
 * Arguments for review_equity_order / place_equity_order: a regular-hours market order, good for the day.
 * Buys spend a dollar amount; sells sell a share quantity (fractional shares are allowed for this order type).
 */
export function orderArgs(order: OrderIntent, accountNumber?: string): Record<string, string> {
  const size: Record<string, string> =
    order.side === "sell" && order.quantity !== undefined
      ? { quantity: formatQuantity(order.quantity) }
      : { dollar_amount: order.notionalUsd.toFixed(2) };
  return {
    ...(accountNumber ? { account_number: accountNumber } : {}),
    symbol: order.symbol,
    side: order.side,
    type: "market",
    ...size,
    time_in_force: "gfd",
    market_hours: "regular_hours",
  };
}

/** Up to 6 decimals, rounded down so a sell never asks for more shares than held; no trailing zeros. */
export function formatQuantity(q: number): string {
  return String(Math.floor(q * 1e6 + 1e-6) / 1e6);
}

export interface HistoricalsData {
  results: Array<{ symbol: string; bars?: Array<{ begins_at: string; close_price: string; interpolated?: boolean }> }>;
}

/** Completed daily closes per symbol, oldest first. Gap-filling (interpolated) bars are dropped. */
export function parseCloses(data: HistoricalsData): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const r of data.results) {
    out[r.symbol] = (r.bars ?? [])
      .filter((b) => !b.interpolated)
      .sort((a, b) => a.begins_at.localeCompare(b.begins_at))
      .map((b) => Number(b.close_price))
      .filter((n) => n > 0);
  }
  return out;
}

/** Start date for enough daily bars: trading days -> calendar days, plus room for ~10 market holidays a year. */
export function historyStart(tradingDays: number, now = new Date()): string {
  const calendarDays = Math.ceil((tradingDays * 7) / 5) + 45;
  return new Date(now.getTime() - calendarDays * 86_400_000).toISOString().slice(0, 10);
}

export interface PositionsData {
  positions: Array<{ symbol?: string; quantity?: string }>;
  next?: string | null;
}

/**
 * Shares held per symbol. Throws on an entry it cannot read: guessing "nothing held" would make the
 * strategy buy again on every run.
 */
export function parsePositions(data: PositionsData): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of data.positions) {
    const q = Number(p.quantity);
    if (!p.symbol || !Number.isFinite(q))
      throw new Error(`Cannot read a position (expected symbol and quantity): ${JSON.stringify(p).slice(0, 300)}`);
    if (q > 0) out[p.symbol.toUpperCase()] = (out[p.symbol.toUpperCase()] ?? 0) + q;
  }
  return out;
}

export interface OrdersData {
  orders: Array<{ symbol?: string; state?: string }>;
  next?: string | null;
}

/** Symbols with an open order. Throws on an order without a symbol, for the same reason as parsePositions. */
export function openOrderSymbols(data: OrdersData): Set<string> {
  return new Set(
    data.orders.map((o) => {
      if (!o.symbol) throw new Error(`Cannot read an open order's symbol: ${JSON.stringify(o).slice(0, 300)}`);
      return o.symbol.toUpperCase();
    }),
  );
}

/** Calls a paginated list tool (positions, orders) and joins every page. */
export async function callAllPages<K extends string, T>(
  client: Client,
  name: string,
  args: Record<string, unknown>,
  key: K,
): Promise<Record<K, T[]>> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const data = await callData<Record<K, T[]> & { next?: string | null }>(client, name, {
      ...args,
      ...(cursor ? { cursor } : {}),
    });
    items.push(...(data[key] ?? []));
    if (!data.next) return { [key]: items } as Record<K, T[]>;
    cursor = data.next;
  }
  throw new Error(`${name}: more than 50 pages`);
}

export interface ReviewData {
  order_checks?: Record<string, unknown>;
  customer_approval_required?: boolean;
  customer_approval_required_reason?: string;
}

/** The agent places an order only if Robinhood's review raised no alerts. Returns the reason to stop, if any. */
export function reviewProblem(review: ReviewData): string | undefined {
  const checks = review.order_checks;
  if (checks === undefined) return "review returned no order_checks, so it cannot be confirmed clean";
  if (Object.keys(checks).length > 0) return `Robinhood review raised alerts: ${JSON.stringify(checks)}`;
  return undefined;
}
