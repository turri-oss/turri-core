import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import type * as LedgerModule from "../../code/src/ledger/index.ts";
import { resolveBuildRoot } from "./system.ts";

export type LedgerApi = typeof LedgerModule;
export type DebuggedSession = Parameters<LedgerApi["startDebugLog"]>[0];
export type SessionListener = Parameters<DebuggedSession["subscribe"]>[0];
export type SessionEvent = Parameters<SessionListener>[0];

export function ledgerEntryPath(root: string = resolveBuildRoot()): string {
  return path.join(root, "src", "ledger", "index.ts");
}

export async function loadLedger(root: string = resolveBuildRoot()): Promise<LedgerApi> {
  const entryUrl = pathToFileURL(ledgerEntryPath(root)).href;
  const loaded: unknown = await import(entryUrl);
  return loaded as LedgerApi;
}

export function listLedgerRunFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((name) => name.endsWith(".jsonl") || name.endsWith(".jsonl.gz"))
    .sort();
}

export function parseJsonlFile(filePath: string): LedgerModule.LedgerEntry[] {
  const raw = filePath.endsWith(".gz") ? gunzipSync(readFileSync(filePath)).toString("utf8") : readFileSync(filePath, "utf8");
  return raw
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as LedgerModule.LedgerEntry);
}

export async function withCwd<T>(dir: string, run: () => Promise<T> | T): Promise<T> {
  const previous = process.cwd();
  process.chdir(dir);
  try {
    return await run();
  } finally {
    process.chdir(previous);
  }
}

export function createFakeSession(
  options: {
    model?: { provider?: string; id?: string };
    thinkingLevel?: string;
    systemPrompt?: string;
    sessionFile?: string;
  } = {},
): {
  session: DebuggedSession;
  emit(event: SessionEvent): void;
} {
  const listeners = new Set<SessionListener>();
  const session: DebuggedSession = {
    model: options.model,
    thinkingLevel: options.thinkingLevel,
    systemPrompt: options.systemPrompt,
    sessionFile: options.sessionFile,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    session,
    emit(event) {
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
  };
}
