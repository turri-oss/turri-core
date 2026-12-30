import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type * as SystemModule from "../../code/src/system/index.ts";

export type SystemApi = typeof SystemModule;

const INITIAL_CWD = process.cwd();

export function resolveBuildRoot(): string {
  if (existsSync(path.join(INITIAL_CWD, "src", "system", "index.ts"))) {
    return INITIAL_CWD;
  }
  return path.resolve(import.meta.dirname, "..", "..", "code");
}

export function systemEntryPath(root: string = resolveBuildRoot()): string {
  return path.join(root, "src", "system", "index.ts");
}

export async function loadSystem(root: string = resolveBuildRoot()): Promise<SystemApi> {
  const entryUrl = pathToFileURL(systemEntryPath(root)).href;
  const loaded: unknown = await import(entryUrl);
  return loaded as SystemApi;
}
