// A fake trading MCP server for local development. No network, no account, no money.
// Prices are random; orders are only echoed back.

import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "mock-trading", version: "0.1.0" });

const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });

server.registerTool(
  "get_quote",
  { description: "Mock quote: random price within ±4% of a fixed previous close.", inputSchema: { symbol: z.string() } },
  async ({ symbol }) => {
    const previousClose = 100;
    const price = Number((previousClose * (1 + (Math.random() * 8 - 4) / 100)).toFixed(2));
    return json({ symbol: symbol.toUpperCase(), price, previousClose });
  },
);

server.registerTool(
  "place_order",
  {
    description: "Mock order: nothing is traded, the order is echoed back with a fake id.",
    inputSchema: { symbol: z.string(), side: z.enum(["buy", "sell"]), notionalUsd: z.number().positive() },
  },
  async (order) => json({ id: `mock-${randomUUID()}`, status: "filled (mock)", ...order }),
);

await server.connect(new StdioServerTransport());
