// OAuth sign-in state for Robinhood's Trading MCP, kept in a local git-ignored file.
// `npm run login` signs you in once in a browser; scheduled runs reuse (and refresh) the saved tokens
// and never open a browser: if sign-in is needed they fail with a message telling you to run login.

import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";

export interface AuthStore {
  clientInformation?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  /** When the tokens were saved (ISO time), so expires_in can be turned into an expiry time. */
  tokensSavedAt?: string;
  codeVerifier?: string;
}

export function readStore(file: string): AuthStore {
  if (!existsSync(file)) return {};
  return JSON.parse(readFileSync(file, "utf8")) as AuthStore;
}

function writeStore(file: string, store: AuthStore): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(store, null, 2));
  try {
    chmodSync(file, 0o600);
  } catch {
    // Not supported on every file system (e.g. Windows); the folder is git-ignored either way.
  }
}

export function clearStore(file: string): void {
  rmSync(file, { force: true });
}

/** Access-token expiry, if the server said how long it lasts. */
export function tokenExpiry(store: AuthStore): Date | undefined {
  const secs = store.tokens?.expires_in;
  if (!store.tokensSavedAt || secs === undefined) return undefined;
  return new Date(new Date(store.tokensSavedAt).getTime() + secs * 1000);
}

export class NotSignedInError extends Error {
  constructor() {
    super("Not signed in to Robinhood (or the sign-in expired). Run `npm run login` and sign in in the browser.");
  }
}

export class FileOAuthProvider implements OAuthClientProvider {
  constructor(
    private readonly file: string,
    private readonly callbackPort: number,
    /** true only for `npm run login`: lets the provider open a browser to sign in. */
    private readonly interactive: boolean,
  ) {}

  get redirectUrl(): string {
    return `http://127.0.0.1:${this.callbackPort}/callback`;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "robinhood-mcp-agent",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return readStore(this.file).clientInformation;
  }

  saveClientInformation(clientInformation: OAuthClientInformationMixed): void {
    writeStore(this.file, { ...readStore(this.file), clientInformation });
  }

  tokens(): OAuthTokens | undefined {
    return readStore(this.file).tokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    writeStore(this.file, { ...readStore(this.file), tokens, tokensSavedAt: new Date().toISOString() });
  }

  saveCodeVerifier(codeVerifier: string): void {
    writeStore(this.file, { ...readStore(this.file), codeVerifier });
  }

  codeVerifier(): string {
    const v = readStore(this.file).codeVerifier;
    if (!v) throw new Error("No PKCE code verifier saved: start again with `npm run login`.");
    return v;
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    const store = readStore(this.file);
    if (scope === "all" || scope === "client") delete store.clientInformation;
    if (scope === "all" || scope === "tokens") {
      delete store.tokens;
      delete store.tokensSavedAt;
    }
    if (scope === "all" || scope === "verifier") delete store.codeVerifier;
    writeStore(this.file, store);
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    if (!this.interactive) throw new NotSignedInError();
    console.log(`\nOpening your browser to sign in to Robinhood. If it does not open, visit:\n\n  ${authorizationUrl}\n`);
    openBrowser(authorizationUrl.toString());
  }
}

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  spawn(cmd, args, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
}
