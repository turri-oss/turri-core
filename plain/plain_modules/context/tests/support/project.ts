import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type * as ProjectModule from "../../code/src/project/index.ts";
import { resolveBuildRoot } from "./system.ts";
import { realPath } from "./plain.ts";

export type ProjectApi = typeof ProjectModule;

export function projectEntryPath(root: string = resolveBuildRoot()): string {
  return path.join(root, "src", "project", "index.ts");
}

export async function loadProject(root: string = resolveBuildRoot()): Promise<ProjectApi> {
  const entryUrl = pathToFileURL(projectEntryPath(root)).href;
  const loaded: unknown = await import(entryUrl);
  return loaded as ProjectApi;
}

export async function withEnv<T>(overrides: Readonly<Record<string, string | undefined>>, run: () => Promise<T> | T): Promise<T> {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, process.env[key]);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  try {
    return await run();
  } finally {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

export function assertSamePath(actual: string | undefined, expected: string, message?: string): void {
  assert.notStrictEqual(actual, undefined, message ?? `Expected path ${expected}, got undefined`);
  const actualResolved = path.resolve(actual as string);
  const expectedResolved = path.resolve(expected);
  let a = actualResolved;
  let b = expectedResolved;
  try {
    a = realPath(actualResolved);
    b = realPath(expectedResolved);
  } catch {
    // Compare resolved paths when a target does not exist yet.
  }
  if (message !== undefined) {
    assert.strictEqual(a, b, message);
  } else {
    assert.strictEqual(a, b);
  }
}
