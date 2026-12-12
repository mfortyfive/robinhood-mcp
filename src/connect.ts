// Opens an MCP client session to either the local mock server or Robinhood's Trading MCP.

import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Config } from "./config.js";

export async function connect(cfg: Config): Promise<Client> {
  const client = new Client({ name: "robinhood-mcp-agent", version: "0.1.0" });

  if (cfg.target === "mock") {
    const serverPath = fileURLToPath(new URL("./mock/server.ts", import.meta.url));
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", serverPath] }),
    );
    return client;
  }

  // TARGET=robinhood: not wired up yet, on purpose.
  // Robinhood's server needs you to sign in (OAuth). The next step is an OAuthClientProvider
  // (@modelcontextprotocol/sdk/client/auth.js) that stores tokens locally after *you* sign in once in a
  // browser, passed to StreamableHTTPClientTransport(new URL(cfg.robinhoodMcpUrl), { authProvider }).
  // Robinhood does not document token lifetime or refresh, so check that unattended runs stay signed in.
  throw new Error(
    `TARGET=robinhood is not implemented yet: sign-in (OAuth) to ${cfg.robinhoodMcpUrl} still has to be added. Use TARGET=mock.`,
  );
}

/** Calls a tool and parses its first text block as JSON. */
export async function callJson<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as Array<{ type: string; text?: string }>;
  const text = content.find((c) => c.type === "text")?.text;
  if (result.isError || text === undefined) throw new Error(`Tool ${name} failed: ${text ?? "no text content"}`);
  return JSON.parse(text) as T;
}
