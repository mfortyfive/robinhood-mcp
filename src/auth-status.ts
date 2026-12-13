// Answers "am I signed in to Robinhood?" from the saved sign-in file, without contacting Robinhood.

import { readStore, tokenExpiry } from "./auth.js";
import { loadConfig } from "./config.js";

const cfg = loadConfig();
const store = readStore(cfg.authFile);

if (!store.tokens) {
  console.log("Not signed in. Run `npm run login`.");
  process.exitCode = 1;
} else {
  const expiry = tokenExpiry(store);
  const refresh = store.tokens.refresh_token ? "yes" : "no (you will have to sign in again when it expires)";
  console.log(`Signed in (tokens saved ${store.tokensSavedAt ?? "at an unknown time"}).`);
  if (expiry) {
    const expired = expiry.getTime() <= Date.now();
    console.log(`Access token ${expired ? "expired" : "expires"} ${expiry.toISOString()}.`);
  } else {
    console.log("Access token expiry: not given by the server.");
  }
  console.log(`Refresh token: ${refresh}`);
}
