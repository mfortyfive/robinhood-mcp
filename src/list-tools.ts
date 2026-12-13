// Prints the tools the configured MCP server offers, with their input schemas.
// The tools the agent itself calls are named in src/robinhood.ts.

import { loadConfig } from "./config.js";
import { connect } from "./connect.js";

const client = await connect(loadConfig());
try {
  const { tools } = await client.listTools();
  for (const t of tools) console.log(`${t.name}: ${t.description ?? ""}\n  input: ${JSON.stringify(t.inputSchema)}`);
} finally {
  await client.close();
}
