// Opens an MCP client session to either the local mock server or Robinhood's Trading MCP.

import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { FileOAuthProvider, NotSignedInError } from "./auth.js";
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

  // TARGET=robinhood: use the tokens saved by `npm run login`. The SDK refreshes them when it can;
  // this provider never opens a browser, so an unattended run fails with NotSignedInError instead.
  const authProvider = new FileOAuthProvider(cfg.authFile, cfg.oauthCallbackPort, false);
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(cfg.robinhoodMcpUrl), { authProvider }));
  } catch (err) {
    if (err instanceof UnauthorizedError) throw new NotSignedInError();
    throw err;
  }
  return client;
}
