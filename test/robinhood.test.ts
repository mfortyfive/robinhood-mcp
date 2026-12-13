import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatQuantity,
  historyStart,
  openOrderSymbols,
  orderArgs,
  parseCloses,
  parsePositions,
  parseQuotes,
  reviewProblem,
} from "../src/robinhood.js";

// Shape taken from a real get_equity_quotes response.
const raw = (over: Record<string, unknown> = {}) => ({
  symbol: "AAPL",
  quote: {
    symbol: "AAPL",
    last_trade_price: "338.450000",
    venue_last_trade_time: "2026-12-11T20:59:59.977320183Z",
    last_non_reg_trade_price: "339.461500",
    venue_last_non_reg_trade_time: "2026-12-12T00:59:33.729458152Z",
    adjusted_previous_close: "341.430000",
    previous_close: "341.430000",
    has_traded: true,
    state: "active",
    ...over,
  },
});

test("parses the regular-session price, previous close and trade time", () => {
  const [p] = parseQuotes({ results: [raw()] });
  assert.ok(p?.ok);
  assert.equal(p.quote.price, 338.45);
  assert.equal(p.quote.previousClose, 341.43);
  assert.equal(p.quote.asOf.toISOString(), "2026-12-11T20:59:59.977Z");
});

test("skips inactive, untraded and incomplete quotes", () => {
  const results = [
    raw({ state: "halted" }),
    raw({ has_traded: false }),
    raw({ last_trade_price: undefined }),
    { symbol: "XYZ" },
  ];
  assert.deepEqual(parseQuotes({ results }).map((p) => p.ok), [false, false, false, false]);
});

test("builds a regular-hours dollar-amount market order", () => {
  assert.deepEqual(orderArgs({ symbol: "AAPL", side: "buy", notionalUsd: 10, reason: "t" }), {
    symbol: "AAPL",
    side: "buy",
    type: "market",
    dollar_amount: "10.00",
    time_in_force: "gfd",
    market_hours: "regular_hours",
  });
});

test("an order passes review only with empty order_checks", () => {
  assert.equal(reviewProblem({ order_checks: {}, customer_approval_required: false }), undefined);
  assert.ok(reviewProblem({ order_checks: { buying_power: "insufficient" } }));
  assert.ok(reviewProblem({}));
});

test("a sell order uses the share quantity and the account", () => {
  const args = orderArgs({ symbol: "AAPL", side: "sell", notionalUsd: 50, quantity: 0.1234567, reason: "t" }, "ACC1");
  assert.equal(args.quantity, "0.123456");
  assert.equal(args.dollar_amount, undefined);
  assert.equal(args.account_number, "ACC1");
});

test("formatQuantity rounds down and trims zeros", () => {
  assert.equal(formatQuantity(2), "2");
  assert.equal(formatQuantity(100), "100");
  assert.equal(formatQuantity(0.5), "0.5");
  assert.equal(formatQuantity(0.0000019), "0.000001");
});

test("parses daily closes oldest first, skipping gap-filled bars", () => {
  // Shape taken from a real get_equity_historicals response.
  const closes = parseCloses({
    results: [
      {
        symbol: "AAPL",
        bars: [
          { begins_at: "2026-12-09T00:00:00Z", close_price: "352.270000" },
          { begins_at: "2026-12-08T00:00:00Z", close_price: "354.050000" },
          { begins_at: "2026-12-10T00:00:00Z", close_price: "341.430000", interpolated: true },
        ],
      },
    ],
  });
  assert.deepEqual(closes, { AAPL: [354.05, 352.27] });
});

test("history window covers the slow average with room for holidays", () => {
  const start = historyStart(200, new Date("2026-12-12T00:00:00Z"));
  const days = (Date.parse("2026-12-12") - Date.parse(start)) / 86_400_000;
  assert.ok(days * (5 / 7) - 10 >= 200, `only ${days} calendar days`);
});

test("positions and open orders fail loudly when unreadable", () => {
  assert.deepEqual(parsePositions({ positions: [{ symbol: "aapl", quantity: "0.5" }, { symbol: "MSFT", quantity: "0" }] }), {
    AAPL: 0.5,
  });
  assert.throws(() => parsePositions({ positions: [{ quantity: "1" }] }));
  assert.deepEqual([...openOrderSymbols({ orders: [{ symbol: "msft", state: "queued" }] })], ["MSFT"]);
  assert.throws(() => openOrderSymbols({ orders: [{ state: "queued" }] }));
});
