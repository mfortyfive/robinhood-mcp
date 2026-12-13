// Hard risk limits, enforced in code before any order is sent.
// Robinhood states no per-trade or daily limits for agents, so these are the only guardrails.
// The dollar limits (per order, per day) apply to buys, which spend money. A sell can only sell shares the
// account holds (Robinhood's review rejects anything more), so it is checked for side and symbol only.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Config } from "./config.js";

export interface OrderIntent {
  symbol: string;
  side: "buy" | "sell";
  /** Buys: the dollar amount to spend. Sells: an estimate (quantity x price), for the log. */
  notionalUsd: number;
  /** Sells: the number of shares to sell. */
  quantity?: number;
  reason: string;
}

export type RiskDecision = { ok: true } | { ok: false; reason: string };

interface DailySpend {
  date: string;
  spentUsd: number;
}

export class RiskGuard {
  constructor(
    private readonly risk: Config["risk"],
    private readonly stateFile: string,
    private readonly today: () => string = () => new Date().toISOString().slice(0, 10),
  ) {}

  killSwitchOn(): boolean {
    return existsSync(this.risk.killSwitchFile);
  }

  spentToday(): number {
    if (!existsSync(this.stateFile)) return 0;
    const state = JSON.parse(readFileSync(this.stateFile, "utf8")) as DailySpend;
    return state.date === this.today() ? state.spentUsd : 0;
  }

  check(order: OrderIntent): RiskDecision {
    if (this.killSwitchOn()) return { ok: false, reason: `kill switch file "${this.risk.killSwitchFile}" exists` };
    if (!this.risk.allowedSymbols.includes(order.symbol.toUpperCase()))
      return { ok: false, reason: `${order.symbol} is not in ALLOWED_SYMBOLS` };
    if (!this.risk.allowedSides.includes(order.side))
      return { ok: false, reason: `side "${order.side}" is not in ALLOWED_SIDES` };
    if (order.side === "sell") {
      if (!(order.quantity !== undefined && order.quantity > 0))
        return { ok: false, reason: "a sell needs a positive share quantity" };
      return { ok: true };
    }
    if (!(order.notionalUsd > 0)) return { ok: false, reason: "order amount must be positive" };
    if (order.notionalUsd > this.risk.maxOrderUsd)
      return { ok: false, reason: `$${order.notionalUsd} exceeds MAX_ORDER_USD $${this.risk.maxOrderUsd}` };
    const after = this.spentToday() + order.notionalUsd;
    if (after > this.risk.maxDailyUsd)
      return { ok: false, reason: `daily total would be $${after}, over MAX_DAILY_USD $${this.risk.maxDailyUsd}` };
    return { ok: true };
  }

  /** Call when an order is sent. Only buys count toward the daily spending limit. */
  record(order: OrderIntent): void {
    if (order.side !== "buy") return;
    const state: DailySpend = { date: this.today(), spentUsd: this.spentToday() + order.notionalUsd };
    mkdirSync(dirname(this.stateFile), { recursive: true });
    writeFileSync(this.stateFile, JSON.stringify(state, null, 2));
  }
}
