import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RiskGuard, type OrderIntent } from "../src/risk.js";

function guard() {
  const dir = mkdtempSync(join(tmpdir(), "rh-risk-"));
  const risk = {
    maxOrderUsd: 25,
    maxDailyUsd: 40,
    allowedSymbols: ["AAPL"],
    allowedSides: ["buy" as const],
    killSwitchFile: join(dir, "KILL_SWITCH"),
  };
  return { dir, risk, g: new RiskGuard(risk, join(dir, "state.json"), () => "2026-12-12") };
}

const buy = (notionalUsd: number, symbol = "AAPL"): OrderIntent => ({ symbol, side: "buy", notionalUsd, reason: "test" });

test("allows an order within every limit", () => {
  assert.deepEqual(guard().g.check(buy(10)), { ok: true });
});

test("rejects symbols, sides and sizes outside the limits", () => {
  const { g } = guard();
  assert.equal(g.check(buy(10, "TSLA")).ok, false);
  assert.equal(g.check({ ...buy(10), side: "sell" }).ok, false);
  assert.equal(g.check(buy(30)).ok, false);
  assert.equal(g.check(buy(0)).ok, false);
});

test("enforces the daily total across recorded orders", () => {
  const { g } = guard();
  g.record(buy(25));
  assert.equal(g.spentToday(), 25);
  assert.equal(g.check(buy(10)).ok, true);
  assert.equal(g.check(buy(20)).ok, false);
});

test("kill switch blocks everything", () => {
  const { g, risk } = guard();
  writeFileSync(risk.killSwitchFile, "");
  assert.equal(g.check(buy(1)).ok, false);
});

test("sells need sell allowed and a quantity, but skip the dollar limits", () => {
  const { dir, risk } = guard();
  const g = new RiskGuard({ ...risk, allowedSides: ["buy", "sell"] }, join(dir, "state.json"), () => "2026-12-12");
  const sell = (quantity?: number): OrderIntent => ({ symbol: "AAPL", side: "sell", notionalUsd: 500, quantity, reason: "t" });
  assert.deepEqual(g.check(sell(2)), { ok: true });
  assert.equal(g.check(sell(0)).ok, false);
  assert.equal(g.check(sell()).ok, false);
  g.record(sell(2));
  assert.equal(g.spentToday(), 0);
  assert.equal(guard().g.check(sell(2)).ok, false); // sell not in ALLOWED_SIDES
});
