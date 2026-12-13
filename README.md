# robinhood-mcp

An unattended, scheduled trading agent for [Robinhood's Trading MCP](https://robinhood.com/us/en/agents/external-agents/), written in TypeScript.

It runs in **dry-run mode against a local mock server by default**. It never touches a real account until you sign in yourself and turn on live mode on purpose.

> This project is a tool, not investment advice. The included strategy is a well-known textbook example, not a recommendation. Robinhood says it does not supervise, monitor or audit third-party agents. Every order this agent sends is your responsibility.

## Goal

Run a strategy on a schedule (for example, Windows Task Scheduler every 15 minutes) with no person in the loop:

1. Connect to an MCP server: the local mock, or Robinhood's Trading MCP at `https://agent.robinhood.com/mcp/trading`.
2. Fetch quotes for a watchlist.
3. Fetch daily price history, positions and open orders, and ask the strategy for order intents.
4. Check each intent against **hard risk limits written in code**, then have Robinhood review it (`review_equity_order`): any broker alert stops the order.
5. Dry-run: log the order. Live: send it. Every step goes to `logs/audit.jsonl`.

## What Robinhood's docs say

- Agents trade only in a dedicated **MCP (Agentic) account**, using only the money you deposit there. Read access covers all your Robinhood accounts.
- An external agent may trade without asking you each time, if you told it to. Robinhood notifies you of each trade, and you can disconnect the agent in the app.
- Robinhood documents **no per-trade or daily limits**, so the limits in `src/risk.ts` are the only guardrails.
- Robinhood does not document **how sign-in tokens work, how long they last or how they refresh**, or whether headless use is supported. Test this before relying on unattended runs.

## Safety design

| Guardrail | Where |
|---|---|
| Dry-run by default (`MODE=dry-run`) | `src/config.ts` |
| Mock server by default (`TARGET=mock`) | `src/connect.ts`, `src/mock/server.ts` |
| Live orders to Robinhood also need `LIVE_TRADING_CONFIRM="I accept real-money trading"` | `src/index.ts` |
| Maximum order size, maximum daily spend, symbol allowlist, allowed sides | `src/risk.ts` |
| Kill switch: create a file named `KILL_SWITCH` to stop all trading | `src/risk.ts` |
| Audit log of every quote, decision, rejection and order | `logs/audit.jsonl` |

## Quick start (PowerShell)

```powershell
npm install
npm test
npm start          # one dry run against the mock server
npm run tools      # list the server's tools and their input schemas
```

## Strategy

A 50/200-day moving-average crossover, ported from the classic QuantConnect example (`src/strategy.ts`):

- 50-day average above the 200-day average, nothing held, no open order: buy `ORDER_USD`.
- 50-day average below the 200-day average, shares held: sell the whole position. This needs `ALLOWED_SIDES=buy,sell`; with the default `buy`, sell signals are logged as rejected.
- Otherwise: nothing.

The averages use completed daily closes, so the signal changes at most once a day. Holdings come from the account, so frequent runs don't buy again. Change the periods with `FAST_MA` and `SLOW_MA`. The strategy reads your agent account, so set `ACCOUNT_NUMBER` in `.env` (`npm run accounts` lists your accounts and marks the one the agent can trade).

The dollar limits (`MAX_ORDER_USD`, `MAX_DAILY_USD`) apply to buys. A sell can only sell shares the account holds, so it is checked for side and symbol only and does not count toward the daily total.

## GUI

```powershell
npm run gui        # builds the React app and serves it at http://127.0.0.1:8787
npm run gui:dev    # for working on the GUI: run `npm run gui:server` too, then open http://localhost:5173
```

The GUI shows sign-in status, live watchlist quotes, the risk limits and today's spending, and the audit log (scheduled runs included). It has a "Run once" button and a kill switch. It uses the same settings from `.env` and the same run code as `npm start`, so every order still goes through the risk limits and Robinhood's review. A live run needs a confirmation click. The server only listens on 127.0.0.1 and refuses requests from other websites. Restart it after editing `.env`.

## Signing in to Robinhood

```powershell
npm run login        # opens a browser: sign in once, tokens are saved to .auth/robinhood.json (git-ignored)
npm run auth-status  # "am I signed in?" and when the access token expires
npm run logout       # delete the saved sign-in
```

After `npm run login`, set `TARGET=robinhood` in `.env`. Scheduled runs reuse the saved tokens and refresh them when Robinhood provides a refresh token. They never open a browser: if sign-in is needed, the run fails with a message telling you to run `npm run login` again.

To configure it, copy `.env.example` to `.env` and edit the values. `.env` is git-ignored.

## Layout

```
src/
  agent.ts        one run: quotes -> strategy -> risk -> Robinhood review -> log/place
  index.ts        command-line entry (npm start)
  server.ts       local API + static server for the GUI (npm run gui)
  robinhood.ts    Robinhood tool names, order arguments, quote/review parsing
  config.ts       env config with safe defaults
  risk.ts         RiskGuard: hard limits, daily spend, kill switch
  strategy.ts     50/200-day moving-average crossover
  accounts.ts     list your accounts (npm run accounts)
  connect.ts      MCP client: mock (stdio) or Robinhood (HTTP + saved sign-in)
  auth.ts         OAuth provider that keeps tokens in .auth/robinhood.json
  login.ts        one-time browser sign-in (npm run login / logout)
  auth-status.ts  shows whether you are signed in
  list-tools.ts   print the tools a server offers
  mock/server.ts  fake trading MCP server, no network, no money
gui/
  src/App.tsx     React GUI (Vite); built to gui/dist
test/
  risk.test.ts    risk limits
  strategy.test.ts  crossover rules
  robinhood.test.ts  parsing Robinhood responses
```

## Next steps

1. **Sign in to Robinhood** with `npm run login`, then use `npm run auth-status` over the following days to see how long a session stays signed in when nobody is around.
2. **Dry-run against Robinhood.** Set `TARGET=robinhood` (keep `MODE=dry-run`) and run `npm start` during market hours. Quotes are real and every order is reviewed by Robinhood, but nothing is placed.
3. **Backtest the strategy** on your watchlist before trusting it, and tune `FAST_MA`, `SLOW_MA` and `ORDER_USD`.
4. **Schedule it** with Windows Task Scheduler running `npm start`. Watch it in dry-run with `TARGET=robinhood` before going live.
5. Go live only by your own decision: `MODE=live`, the confirm phrase, small limits, and a small deposit in the MCP account.
