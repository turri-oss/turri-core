import path from "node:path";
import { pathToFileURL } from "node:url";
import type * as ContextModule from "../../code/src/context/index.ts";
import { resolveBuildRoot } from "./system.ts";

export type ContextApi = typeof ContextModule;

export function contextEntryPath(root: string = resolveBuildRoot()): string {
  return path.join(root, "src", "context", "index.ts");
}

export async function loadContext(root: string = resolveBuildRoot()): Promise<ContextApi> {
  const entryUrl = pathToFileURL(contextEntryPath(root)).href;
  const loaded: unknown = await import(entryUrl);
  return loaded as ContextApi;
}

export function makeSink(overrides: Partial<ContextModule.ActivitySink> = {}): ContextModule.ActivitySink {
  return {
    stage() {},
    activity() {},
    now() {},
    usage() {},
    transcript() {},
    ...overrides,
  };
}
