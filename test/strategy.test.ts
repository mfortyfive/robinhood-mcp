import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, sma, type StrategyInput } from "../src/strategy.js";

const cfg = { fastMa: 3, slowMa: 5, orderUsd: 10 };
const quote = (symbol: string, price = 100) => ({ symbol, price, previousClose: price, asOf: new Date() });
const rising = [1, 2, 3, 4, 5, 6]; // fast 5 > slow 4
const falling = [6, 5, 4, 3, 2, 1]; // fast 2 < slow 3

function input(over: Partial<StrategyInput>): StrategyInput {
  return { quotes: [quote("AAPL")], closes: {}, positions: {}, openOrderSymbols: new Set(), ...over };
}

test("sma averages the last N values", () => {
  assert.equal(sma([1, 2, 3, 4], 2), 3.5);
  assert.equal(sma([1, 2], 3), undefined);
});

test("buys on an up trend when nothing is held", () => {
  const { orders, signals } = decide(input({ closes: { AAPL: rising } }), cfg);
  assert.deepEqual(orders.map((o) => [o.side, o.notionalUsd]), [["buy", 10]]);
  assert.equal(signals[0]?.trend, "up");
});

test("does not buy again while holding", () => {
  const { orders } = decide(input({ closes: { AAPL: rising }, positions: { AAPL: 0.1 } }), cfg);
  assert.equal(orders.length, 0);
});

test("sells the whole position on a down trend", () => {
  const { orders } = decide(input({ quotes: [quote("AAPL", 50)], closes: { AAPL: falling }, positions: { AAPL: 0.25 } }), cfg);
  assert.deepEqual(orders.map((o) => [o.side, o.quantity, o.notionalUsd]), [["sell", 0.25, 12.5]]);
});

test("does nothing on a down trend with nothing held", () => {
  assert.equal(decide(input({ closes: { AAPL: falling } }), cfg).orders.length, 0);
});

test("waits while an order is open", () => {
  assert.equal(decide(input({ closes: { AAPL: rising }, openOrderSymbols: new Set(["AAPL"]) }), cfg).orders.length, 0);
});

test("needs enough history", () => {
  const { orders, signals } = decide(input({ closes: { AAPL: [1, 2, 3] } }), cfg);
  assert.equal(orders.length, 0);
  assert.match(signals[0]?.reason ?? "", /need 5/);
});
