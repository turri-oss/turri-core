import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, symlinkSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type * as PromptsModule from "../../code/src/prompts/index.ts";
import { resolveBuildRoot } from "./system.ts";

export type PromptsApi = typeof PromptsModule;

export function promptsEntryPath(root: string = resolveBuildRoot()): string {
  return path.join(root, "src", "prompts", "index.ts");
}

export function compiledPromptsEntryPath(root: string = resolveBuildRoot()): string {
  return path.join(root, "dist", "prompts", "index.js");
}

export async function loadPrompts(root: string = resolveBuildRoot()): Promise<PromptsApi> {
  const entryUrl = pathToFileURL(promptsEntryPath(root)).href;
  const loaded: unknown = await import(entryUrl);
  return loaded as PromptsApi;
}

export function nativePromptsDir(root: string = resolveBuildRoot()): string {
  return `${path.join(root, "genome", "prompts")}${path.sep}`;
}

export function expectedInstallationFailure(promptsDir: string, causeMessage: string): string {
  return `turri could not use its prompts in ${promptsDir}: ${causeMessage}. Check that the core and its prompts match. Rebuild the core (npm run build) or reinstall the package, then restart turri.`;
}

export function createIsolatedPackageCopy(targetDir: string, includeCompiled: boolean): void {
  const buildRoot = resolveBuildRoot();
  mkdirSync(targetDir, { recursive: true });
  cpSync(path.join(buildRoot, "package.json"), path.join(targetDir, "package.json"));
  const nodeModulesSrc = path.join(buildRoot, "node_modules");
  assert.ok(existsSync(nodeModulesSrc), `expected node_modules at ${nodeModulesSrc}`);
  symlinkSync(nodeModulesSrc, path.join(targetDir, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  for (const rel of ["src/system", "src/plain", "src/prompts", "genome/prompts", "stdlib"]) {
    cpSync(path.join(buildRoot, rel), path.join(targetDir, rel), { recursive: true });
  }
  if (includeCompiled) {
    for (const rel of ["dist/system", "dist/plain", "dist/prompts"]) {
      cpSync(path.join(buildRoot, rel), path.join(targetDir, rel), { recursive: true });
    }
    const distPromptsSrc = path.join(buildRoot, "dist", "genome", "prompts");
    if (existsSync(distPromptsSrc)) {
      cpSync(distPromptsSrc, path.join(targetDir, "dist", "genome", "prompts"), { recursive: true });
    }
  }
}
