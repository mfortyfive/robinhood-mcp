// Command-line entry: one run of the agent (see src/agent.ts).
// Schedule this (e.g. Windows Task Scheduler) for unattended use; each run is independent.

import { runOnce } from "./agent.js";
import { loadConfig } from "./config.js";

try {
  await runOnce(loadConfig(), (e) => console.log(JSON.stringify(e)));
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
