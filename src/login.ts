// One-time interactive sign-in to Robinhood's Trading MCP:
//   npm run login           sign in in the browser, save tokens, then list the server's tools to prove it works
//   npm run login -- --logout   delete the saved sign-in

import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { clearStore, FileOAuthProvider } from "./auth.js";
import { loadConfig } from "./config.js";

const cfg = loadConfig();

if (process.argv.includes("--logout")) {
  clearStore(cfg.authFile);
  console.log(`Signed out: deleted ${cfg.authFile}.`);
  process.exit(0);
}

const provider = new FileOAuthProvider(cfg.authFile, cfg.oauthCallbackPort, true);
const url = new URL(cfg.robinhoodMcpUrl);

/** Waits for the browser to come back to http://127.0.0.1:<port>/callback?code=... */
function waitForCode(): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? "/", provider.redirectUrl);
      if (u.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }
      const code = u.searchParams.get("code");
      const error = u.searchParams.get("error");
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(code ? "Signed in. You can close this tab." : `Sign-in failed: ${error ?? "no code returned"}`);
      server.close();
      if (code) resolve(code);
      else reject(new Error(`Sign-in failed: ${error ?? "no code returned"}`));
    });
    server.on("error", reject);
    server.listen(cfg.oauthCallbackPort, "127.0.0.1");
    setTimeout(() => {
      server.close();
      reject(new Error("Timed out after 5 minutes waiting for the browser sign-in."));
    }, 5 * 60_000).unref();
  });
}

async function tryConnect(): Promise<Client> {
  const client = new Client({ name: "robinhood-mcp-agent", version: "0.1.0" });
  await client.connect(new StreamableHTTPClientTransport(url, { authProvider: provider }));
  return client;
}

let client: Client;
try {
  client = await tryConnect();
  console.log("Already signed in.");
} catch (err) {
  if (!(err instanceof UnauthorizedError)) throw err;
  // The provider has opened the browser; finish the code exchange when it redirects back.
  const code = await waitForCode();
  const transport = new StreamableHTTPClientTransport(url, { authProvider: provider });
  await transport.finishAuth(code);
  client = await tryConnect();
  console.log(`Signed in. Tokens saved to ${cfg.authFile}.`);
}

try {
  const { tools } = await client.listTools();
  console.log(`\nThe server offers ${tools.length} tools: ${tools.map((t) => t.name).join(", ")}`);
  console.log("Run `npm run tools` for their input schemas.");
} finally {
  await client.close();
}
