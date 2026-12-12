// Prints the tools the configured MCP server offers, with their input schemas.
// Use it to find Robinhood's real tool names, then set TOOL_QUOTE / TOOL_PLACE_ORDER.

import { loadConfig } from "./config.js";
import { connect } from "./connect.js";

const client = await connect(loadConfig());
try {
  const { tools } = await client.listTools();
  for (const t of tools) console.log(`${t.name}: ${t.description ?? ""}\n  input: ${JSON.stringify(t.inputSchema)}`);
} finally {
  await client.close();
}
