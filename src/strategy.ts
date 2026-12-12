// Placeholder strategy: an example rule only, not a recommendation.
// Replace this with your own logic. It must return order intents; it never sends orders itself.

import type { Config } from "./config.js";
import type { OrderIntent } from "./risk.js";

export interface Quote {
  symbol: string;
  price: number;
  previousClose: number;
}

/** Example: propose a fixed-size buy when a symbol is down at least `dropTriggerPct` from the previous close. */
export function decide(quotes: Quote[], cfg: Config["strategy"]): OrderIntent[] {
  const orders: OrderIntent[] = [];
  for (const q of quotes) {
    const changePct = ((q.price - q.previousClose) / q.previousClose) * 100;
    if (changePct <= -cfg.dropTriggerPct) {
      orders.push({
        symbol: q.symbol,
        side: "buy",
        notionalUsd: cfg.orderUsd,
        reason: `${changePct.toFixed(2)}% vs previous close`,
      });
    }
  }
  return orders;
}
