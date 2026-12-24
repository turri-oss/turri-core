import { AsyncLocalStorage } from "node:async_hooks";
import { configForPlainFile } from "../project/index.ts";
import type { AgentProfile } from "./contract.ts";
import { standard } from "./standard.ts";
import { minimal } from "./minimal.ts";

// Keep the selected profile across retries, reviews and corrections, even if settings change mid-pulse.
const active = new AsyncLocalStorage<AgentProfile>();

export function profileFor(plainFile: string): AgentProfile {
  return configForPlainFile(plainFile).experimental?.minimalHarness ? minimal : standard;
}

export function agentProfile(): AgentProfile {
  return active.getStore() ?? standard;
}

export function withProfile<T>(profile: AgentProfile, run: () => T): T {
  return active.run(profile, run);
}

/** Direct calls and previews have no queued job to choose for them. */
export function withProfileFor<T>(plainFile: string, run: () => T): T {
  return active.getStore() ? run() : active.run(profileFor(plainFile), run);
}
