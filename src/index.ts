// One run of the agent: fetch quotes, ask the strategy for orders, apply risk limits, then log or send.
// Schedule this (e.g. Windows Task Scheduler) for unattended use; each run is independent.

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadConfig, LIVE_CONFIRM_PHRASE, type Config } from "./config.js";
import { callJson, connect } from "./connect.js";
import { RiskGuard } from "./risk.js";
import { decide, type Quote } from "./strategy.js";

function audit(cfg: Config, event: Record<string, unknown>): void {
  const line = { time: new Date().toISOString(), mode: cfg.mode, target: cfg.target, ...event };
  mkdirSync(dirname(cfg.auditLog), { recursive: true });
  appendFileSync(cfg.auditLog, JSON.stringify(line) + "\n");
  console.log(JSON.stringify(line));
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const guard = new RiskGuard(cfg.risk, cfg.stateFile);

  if (guard.killSwitchOn()) {
    audit(cfg, { event: "halted", reason: `kill switch file "${cfg.risk.killSwitchFile}" exists` });
    return;
  }
  const sendOrders = cfg.mode === "live" && (cfg.target === "mock" || cfg.liveConfirmed);
  if (cfg.mode === "live" && !sendOrders) {
    throw new Error(`MODE=live with TARGET=robinhood also needs LIVE_TRADING_CONFIRM="${LIVE_CONFIRM_PHRASE}".`);
  }

  const client = await connect(cfg);
  try {
    const quotes: Quote[] = [];
    for (const symbol of cfg.watchlist) quotes.push(await callJson<Quote>(client, cfg.tools.quote, { symbol }));
    audit(cfg, { event: "quotes", quotes });

    for (const order of decide(quotes, cfg.strategy)) {
      const decision = guard.check(order);
      if (!decision.ok) {
        audit(cfg, { event: "rejected", order, reason: decision.reason });
        continue;
      }
      if (!sendOrders) {
        audit(cfg, { event: "dry-run", order });
        continue;
      }
      const result = await callJson<unknown>(client, cfg.tools.placeOrder, {
        symbol: order.symbol,
        side: order.side,
        notionalUsd: order.notionalUsd,
      });
      guard.record(order);
      audit(cfg, { event: "sent", order, result });
    }
  } finally {
    await client.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
