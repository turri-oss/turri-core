import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type * as PlainModule from "../../code/src/plain/index.ts";
import { resolveBuildRoot } from "./system.ts";

export type PlainApi = typeof PlainModule;

export function plainEntryPath(root: string = resolveBuildRoot()): string {
  return path.join(root, "src", "plain", "index.ts");
}

export async function loadPlain(root: string = resolveBuildRoot()): Promise<PlainApi> {
  const entryUrl = pathToFileURL(plainEntryPath(root)).href;
  const loaded: unknown = await import(entryUrl);
  return loaded as PlainApi;
}

export async function withTempDir<T>(prefix: string, run: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function writeFixture(root: string, relPath: string, content: string): string {
  const fullPath = path.join(root, relPath);
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
  return fullPath;
}

export function realPath(filePath: string): string {
  return realpathSync.native(filePath);
}

export function expectNamedError(run: () => unknown, expectedName: string): Error {
  let caught: unknown;
  let threw = false;
  try {
    run();
  } catch (error: unknown) {
    threw = true;
    caught = error;
  }
  assert.strictEqual(threw, true, `Expected ${expectedName} to be thrown`);
  assert.ok(caught instanceof Error, `Expected thrown value to be an Error, got ${String(caught)}`);
  assert.strictEqual(caught.constructor.name, expectedName);
  assert.strictEqual(caught.name, expectedName);
  return caught;
}

export function requireDefined<T>(value: T | null | undefined, message: string): T {
  assert.notStrictEqual(value, undefined, message);
  assert.notStrictEqual(value, null, message);
  return value as T;
}
