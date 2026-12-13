// Moving-average crossover (trend following), ported from the classic QuantConnect example:
//   fast SMA > slow SMA and nothing held  -> buy a fixed dollar amount
//   fast SMA < slow SMA and shares held   -> sell the whole position
//   otherwise                             -> do nothing
// Averages use completed daily closes only, so the signal can change at most once a day; holding state comes
// from the account, so repeated runs (e.g. every 15 minutes) do not buy again.
// An example of a well-known rule, not a recommendation. It returns order intents; it never sends orders itself.

import type { Config } from "./config.js";
import type { OrderIntent } from "./risk.js";

export interface Quote {
  symbol: string;
  price: number;
  previousClose: number;
  /** Time of the trade that set `price`. */
  asOf: Date;
}

export interface StrategyInput {
  /** Fresh quotes only (stale or halted symbols are filtered out before the strategy runs). */
  quotes: Quote[];
  /** Completed daily closes per symbol, oldest first. */
  closes: Record<string, number[]>;
  /** Shares held per symbol. */
  positions: Record<string, number>;
  /** Symbols with an order that can still fill: the strategy waits for it instead of piling on. */
  openOrderSymbols: Set<string>;
}

export interface Signal {
  symbol: string;
  fastMa?: number;
  slowMa?: number;
  trend?: "up" | "down";
  held: number;
  action: "buy" | "sell" | "none";
  reason: string;
}

export function sma(values: number[], period: number): number | undefined {
  if (period < 1 || values.length < period) return undefined;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i]!;
  return sum / period;
}

export function decide(input: StrategyInput, cfg: Config["strategy"]): { orders: OrderIntent[]; signals: Signal[] } {
  const orders: OrderIntent[] = [];
  const signals: Signal[] = [];

  for (const q of input.quotes) {
    const held = input.positions[q.symbol] ?? 0;
    const closes = input.closes[q.symbol] ?? [];
    const fastMa = sma(closes, cfg.fastMa);
    const slowMa = sma(closes, cfg.slowMa);
    const base = { symbol: q.symbol, held };

    if (fastMa === undefined || slowMa === undefined) {
      signals.push({ ...base, action: "none", reason: `only ${closes.length} daily closes, need ${cfg.slowMa}` });
      continue;
    }
    const trend = fastMa > slowMa ? "up" : "down";
    const ma = { ...base, fastMa, slowMa, trend } as const;
    const label = `${cfg.fastMa}d ${fastMa.toFixed(2)} ${trend === "up" ? ">" : "<="} ${cfg.slowMa}d ${slowMa.toFixed(2)}`;

    if (input.openOrderSymbols.has(q.symbol)) {
      signals.push({ ...ma, action: "none", reason: `${label}; an order is still open, waiting for it` });
    } else if (trend === "up" && held === 0) {
      signals.push({ ...ma, action: "buy", reason: `${label}; up trend and nothing held` });
      orders.push({ symbol: q.symbol, side: "buy", notionalUsd: cfg.orderUsd, reason: `${label}: up trend` });
    } else if (trend === "down" && held > 0) {
      signals.push({ ...ma, action: "sell", reason: `${label}; down trend, selling ${held} shares` });
      orders.push({
        symbol: q.symbol,
        side: "sell",
        quantity: held,
        notionalUsd: held * q.price,
        reason: `${label}: down trend`,
      });
    } else {
      const state = held > 0 ? `holding ${held} shares` : "nothing held";
      signals.push({ ...ma, action: "none", reason: `${label}; ${trend} trend, ${state}` });
    }
  }
  return { orders, signals };
}
