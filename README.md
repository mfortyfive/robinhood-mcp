# robinhood-mcp

An unattended, scheduled trading agent for [Robinhood's Trading MCP](https://robinhood.com/us/en/agents/external-agents/), written in TypeScript.

It runs in **dry-run mode against a local mock server by default**. It never touches a real account until you sign in yourself and turn on live mode on purpose.

> This project is a tool, not investment advice. The included strategy is a placeholder example. Robinhood says it does not supervise, monitor or audit third-party agents. Every order this agent sends is your responsibility.

## Goal

Run a strategy on a schedule (for example, Windows Task Scheduler every 15 minutes) with no person in the loop:

1. Connect to an MCP server: the local mock, or Robinhood's Trading MCP at `https://agent.robinhood.com/mcp/trading`.
2. Fetch quotes for a watchlist.
3. Ask the strategy for order intents.
4. Check each intent against **hard risk limits written in code**.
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

To configure it, copy `.env.example` to `.env` and edit the values. `.env` is git-ignored.

## Layout

```
src/
  index.ts        one run: quotes -> strategy -> risk -> log/send
  config.ts       env config with safe defaults
  risk.ts         RiskGuard: hard limits, daily spend, kill switch
  strategy.ts     placeholder strategy (replace with your own)
  connect.ts      MCP client: mock (stdio) or Robinhood (sign-in still to do)
  list-tools.ts   print the tools a server offers
  mock/server.ts  fake trading MCP server, no network, no money
test/
  risk.test.ts    risk-limit and strategy tests
```

## Next steps

1. **Sign in to Robinhood (OAuth).** Write an `OAuthClientProvider` (`@modelcontextprotocol/sdk/client/auth.js`) that stores tokens locally after *you* sign in once in a browser. Pass it to `StreamableHTTPClientTransport` in `src/connect.ts`. Then check how long a session stays signed in when nobody is around.
2. **Match the real tools.** With `TARGET=robinhood`, run `npm run tools`. Set `TOOL_QUOTE` and `TOOL_PLACE_ORDER`, and adapt the arguments and response parsing in `src/index.ts` to the real schemas.
3. **Replace the strategy** in `src/strategy.ts` and backtest it.
4. **Schedule it** with Windows Task Scheduler running `npm start`. Watch it in dry-run with `TARGET=robinhood` before going live.
5. Go live only by your own decision: `MODE=live`, the confirm phrase, small limits, and a small deposit in the MCP account.
