// Runtime configuration, read from environment variables (and an optional .env file).
// Every default is the safe choice: dry-run mode, mock server, small limits.

try {
  process.loadEnvFile(".env");
} catch {
  // No .env file: use the environment and the defaults below.
}

export type Mode = "dry-run" | "live";
export type Target = "mock" | "robinhood";

export interface Config {
  mode: Mode;
  target: Target;
  robinhoodMcpUrl: string;
  /** Where `npm run login` saves the Robinhood sign-in (tokens). Git-ignored. */
  authFile: string;
  /** Local port the browser returns to after sign-in (http://127.0.0.1:<port>/callback). */
  oauthCallbackPort: number;
  /** Required, word for word, before live orders may go to the real Robinhood server. */
  liveConfirmed: boolean;
  watchlist: string[];
  risk: {
    maxOrderUsd: number;
    maxDailyUsd: number;
    allowedSymbols: string[];
    allowedSides: Array<"buy" | "sell">;
    killSwitchFile: string;
  };
  /** The agent's Robinhood account (the one with agentic_allowed=true). `npm run accounts` lists them. */
  accountNumber: string | undefined;
  strategy: {
    /** Moving-average crossover: periods in trading days, and the dollar amount of each buy. */
    fastMa: number;
    slowMa: number;
    orderUsd: number;
  };
  /** Skip a symbol when its last regular-hours trade is older than this (keeps the agent idle when the market is closed). */
  maxQuoteAgeMin: number;
  auditLog: string;
  stateFile: string;
}

export const LIVE_CONFIRM_PHRASE = "I accept real-money trading";

function list(value: string | undefined, fallback: string): string[] {
  return (value || fallback)
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

function num(value: string | undefined, fallback: number): number {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid number in config: "${value}"`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const fast = num(env.FAST_MA, 50);
  const slow = num(env.SLOW_MA, 200);
  if (!Number.isInteger(fast) || !Number.isInteger(slow) || fast < 1 || fast >= slow)
    throw new Error(`FAST_MA and SLOW_MA must be whole numbers with FAST_MA < SLOW_MA (got ${fast} and ${slow})`);
  const mode = (env.MODE ?? "dry-run") as Mode;
  if (mode !== "dry-run" && mode !== "live") throw new Error(`MODE must be dry-run or live, got "${mode}"`);
  const target = (env.TARGET ?? "mock") as Target;
  if (target !== "mock" && target !== "robinhood") throw new Error(`TARGET must be mock or robinhood, got "${target}"`);

  const watchlist = list(env.WATCHLIST, "AAPL,MSFT");
  return {
    mode,
    target,
    robinhoodMcpUrl: env.ROBINHOOD_MCP_URL ?? "https://agent.robinhood.com/mcp/trading",
    authFile: env.AUTH_FILE ?? ".auth/robinhood.json",
    oauthCallbackPort: num(env.OAUTH_CALLBACK_PORT, 8976),
    liveConfirmed: env.LIVE_TRADING_CONFIRM === LIVE_CONFIRM_PHRASE,
    watchlist,
    risk: {
      maxOrderUsd: num(env.MAX_ORDER_USD, 25),
      maxDailyUsd: num(env.MAX_DAILY_USD, 100),
      allowedSymbols: list(env.ALLOWED_SYMBOLS, watchlist.join(",")),
      allowedSides: list(env.ALLOWED_SIDES, "buy").map((s) => s.toLowerCase()) as Array<"buy" | "sell">,
      killSwitchFile: env.KILL_SWITCH_FILE ?? "KILL_SWITCH",
    },
    accountNumber: env.ACCOUNT_NUMBER || undefined,
    strategy: {
      fastMa: num(env.FAST_MA, 50),
      slowMa: num(env.SLOW_MA, 200),
      orderUsd: num(env.ORDER_USD, 10),
    },
    maxQuoteAgeMin: num(env.MAX_QUOTE_AGE_MIN, 15),
    auditLog: env.AUDIT_LOG ?? "logs/audit.jsonl",
    stateFile: env.STATE_FILE ?? ".state/daily-spend.json",
  };
}
