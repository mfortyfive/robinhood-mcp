// Lists your Robinhood accounts so you can set ACCOUNT_NUMBER in .env to the one the agent may trade.

import { loadConfig } from "./config.js";
import { connect } from "./connect.js";
import { callData, TOOLS } from "./robinhood.js";

interface Account {
  account_number: string;
  type?: string;
  nickname?: string;
  agentic_allowed?: boolean;
}

const client = await connect(loadConfig());
try {
  const { accounts } = await callData<{ accounts: Account[] }>(client, TOOLS.accounts, {});
  for (const a of accounts) {
    const name = [a.nickname, a.type].filter(Boolean).join(", ");
    console.log(`${a.account_number}  ${name}  ${a.agentic_allowed ? "<- agent can trade this one" : "(read-only to the agent)"}`);
  }
  console.log("\nPut the agent's account in .env as ACCOUNT_NUMBER=...");
} finally {
  await client.close();
}
