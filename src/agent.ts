// One run of the agent: fetch quotes, ask the strategy for orders, apply risk limits,
// have Robinhood review each order, then log it (dry-run) or place it (live).
// Used by the command line (src/index.ts) and the GUI server (src/server.ts): both take exactly this path.

import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { LIVE_CONFIRM_PHRASE, type Config } from "./config.js";
import { connect } from "./connect.js";
import {
  callAllPages,
  callData,
  historyStart,
  openOrderSymbols,
  orderArgs,
  parseCloses,
  parsePositions,
  parseQuotes,
  reviewProblem,
  TOOLS,
  type HistoricalsData,
  type OrdersData,
  type PositionsData,
  type QuotesData,
  type ReviewData,
} from "./robinhood.js";
import { RiskGuard } from "./risk.js";
import { decide, type Quote } from "./strategy.js";

export type AuditEvent = Record<string, unknown> & { time: string; event: string };

export function audit(cfg: Config, event: Record<string, unknown> & { event: string }): AuditEvent {
  const line: AuditEvent = { time: new Date().toISOString(), mode: cfg.mode, target: cfg.target, ...event };
  mkdirSync(dirname(cfg.auditLog), { recursive: true });
  appendFileSync(cfg.auditLog, JSON.stringify(line) + "\n");
  return line;
}

/** True when this config sends real orders (live mode, and for Robinhood also the confirm phrase). */
export function sendsOrders(cfg: Config): boolean {
  return cfg.mode === "live" && (cfg.target === "mock" || cfg.liveConfirmed);
}

/** The account the strategy reads and trades. The mock server has one fixed account. */
export function accountFor(cfg: Config): string {
  if (cfg.accountNumber) return cfg.accountNumber;
  if (cfg.target === "mock") return "MOCK0001";
  throw new Error("Set ACCOUNT_NUMBER in .env to your agent account (run `npm run accounts` to find it).");
}

export async function runOnce(cfg: Config, onEvent: (e: AuditEvent) => void = () => {}): Promise<void> {
  const log = (e: Record<string, unknown> & { event: string }) => onEvent(audit(cfg, e));
  const guard = new RiskGuard(cfg.risk, cfg.stateFile);

  if (guard.killSwitchOn()) {
    log({ event: "halted", reason: `kill switch file "${cfg.risk.killSwitchFile}" exists` });
    return;
  }
  const sendOrders = sendsOrders(cfg);
  if (cfg.mode === "live" && !sendOrders) {
    throw new Error(`MODE=live with TARGET=robinhood also needs LIVE_TRADING_CONFIRM="${LIVE_CONFIRM_PHRASE}".`);
  }

  const account = accountFor(cfg);
  const client = await connect(cfg);
  try {
    const data = await callData<QuotesData>(client, TOOLS.quotes, { symbols: cfg.watchlist });
    const fresh: Quote[] = [];
    const maxAgeMs = cfg.maxQuoteAgeMin * 60_000;
    for (const p of parseQuotes(data)) {
      if (!p.ok) {
        log({ event: "quote-skipped", symbol: p.symbol, reason: p.reason });
      } else if (Date.now() - p.quote.asOf.getTime() > maxAgeMs) {
        log({
          event: "quote-skipped",
          symbol: p.quote.symbol,
          reason: `last regular-hours trade at ${p.quote.asOf.toISOString()} is older than ${cfg.maxQuoteAgeMin} min (market closed?)`,
        });
      } else {
        fresh.push(p.quote);
      }
    }
    log({ event: "quotes", quotes: fresh });
    if (fresh.length === 0) return;

    const symbols = fresh.map((q) => q.symbol);
    const [history, positions, openOrders] = await Promise.all([
      callData<HistoricalsData>(client, TOOLS.historicals, {
        symbols,
        start_time: historyStart(cfg.strategy.slowMa),
        interval: "day",
      }),
      callAllPages<"positions", PositionsData["positions"][number]>(
        client,
        TOOLS.positions,
        { account_number: account },
        "positions",
      ),
      callAllPages<"orders", OrdersData["orders"][number]>(
        client,
        TOOLS.orders,
        { account_number: account, state_group: "open" },
        "orders",
      ),
    ]);
    const { orders, signals } = decide(
      {
        quotes: fresh,
        closes: parseCloses(history),
        positions: parsePositions(positions),
        openOrderSymbols: openOrderSymbols(openOrders),
      },
      cfg.strategy,
    );
    log({ event: "signals", signals });

    for (const order of orders) {
      const decision = guard.check(order);
      if (!decision.ok) {
        log({ event: "rejected", order, reason: decision.reason });
        continue;
      }

      // Robinhood's review simulates the order (buying power, PDT, halts...) without placing it.
      const args = orderArgs(order, cfg.target === "robinhood" ? account : undefined);
      const review = await callData<ReviewData>(client, TOOLS.review, args);
      const problem = reviewProblem(review);
      if (problem) {
        log({ event: "rejected", order, reason: problem, review });
        continue;
      }
      if (!sendOrders) {
        log({ event: "dry-run", order, args, review });
        continue;
      }

      // Count the spend before sending: if the call fails midway the order may still have gone through,
      // and over-counting is the safe side of the daily limit.
      guard.record(order);
      const refId = randomUUID();
      const result = await callData<unknown>(client, TOOLS.place, { ...args, ref_id: refId });
      log({ event: "sent", order, args, refId, approvalRequired: review.customer_approval_required ?? false, result });
    }
  } finally {
    await client.close();
  }
}
