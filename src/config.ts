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
  strategy: {
    dropTriggerPct: number;
    orderUsd: number;
  };
  /** Names of the MCP tools to call. Robinhood's real names are not documented yet: run `npm run tools` to list them. */
  tools: {
    quote: string;
    placeOrder: string;
  };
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
  const mode = (env.MODE ?? "dry-run") as Mode;
  if (mode !== "dry-run" && mode !== "live") throw new Error(`MODE must be dry-run or live, got "${mode}"`);
  const target = (env.TARGET ?? "mock") as Target;
  if (target !== "mock" && target !== "robinhood") throw new Error(`TARGET must be mock or robinhood, got "${target}"`);

  const watchlist = list(env.WATCHLIST, "AAPL,MSFT");
  return {
    mode,
    target,
    robinhoodMcpUrl: env.ROBINHOOD_MCP_URL ?? "https://agent.robinhood.com/mcp/trading",
    liveConfirmed: env.LIVE_TRADING_CONFIRM === LIVE_CONFIRM_PHRASE,
    watchlist,
    risk: {
      maxOrderUsd: num(env.MAX_ORDER_USD, 25),
      maxDailyUsd: num(env.MAX_DAILY_USD, 100),
      allowedSymbols: list(env.ALLOWED_SYMBOLS, watchlist.join(",")),
      allowedSides: list(env.ALLOWED_SIDES, "buy").map((s) => s.toLowerCase()) as Array<"buy" | "sell">,
      killSwitchFile: env.KILL_SWITCH_FILE ?? "KILL_SWITCH",
    },
    strategy: {
      dropTriggerPct: num(env.DROP_TRIGGER_PCT, 2),
      orderUsd: num(env.ORDER_USD, 10),
    },
    tools: {
      quote: env.TOOL_QUOTE ?? "get_quote",
      placeOrder: env.TOOL_PLACE_ORDER ?? "place_order",
    },
    auditLog: env.AUDIT_LOG ?? "logs/audit.jsonl",
    stateFile: env.STATE_FILE ?? ".state/daily-spend.json",
  };
}
