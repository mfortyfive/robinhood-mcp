// Hard risk limits, enforced in code before any order is sent.
// Robinhood states no per-trade or daily limits for agents, so these are the only guardrails.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Config } from "./config.js";

export interface OrderIntent {
  symbol: string;
  side: "buy" | "sell";
  notionalUsd: number;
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
    if (!(order.notionalUsd > 0)) return { ok: false, reason: "order amount must be positive" };
    if (!this.risk.allowedSymbols.includes(order.symbol.toUpperCase()))
      return { ok: false, reason: `${order.symbol} is not in ALLOWED_SYMBOLS` };
    if (!this.risk.allowedSides.includes(order.side)) return { ok: false, reason: `side "${order.side}" is not allowed` };
    if (order.notionalUsd > this.risk.maxOrderUsd)
      return { ok: false, reason: `$${order.notionalUsd} exceeds MAX_ORDER_USD $${this.risk.maxOrderUsd}` };
    const after = this.spentToday() + order.notionalUsd;
    if (after > this.risk.maxDailyUsd)
      return { ok: false, reason: `daily total would be $${after}, over MAX_DAILY_USD $${this.risk.maxDailyUsd}` };
    return { ok: true };
  }

  /** Call only after an order was actually sent. */
  record(order: OrderIntent): void {
    const state: DailySpend = { date: this.today(), spentUsd: this.spentToday() + order.notionalUsd };
    mkdirSync(dirname(this.stateFile), { recursive: true });
    writeFileSync(this.stateFile, JSON.stringify(state, null, 2));
  }
}
