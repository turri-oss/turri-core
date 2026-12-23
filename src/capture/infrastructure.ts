import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import type { MapFile } from "./map.ts";

// Only at a project or package root. A config of the application itself is still implementation.
const PROFILE =
  /^(?:(?:vitest|jest|playwright|cypress|eslint|prettier|stryker|vite|rollup|webpack|babel|postcss|tailwind)(?:\.[\w-]+)?\.config|\.(?:eslint|prettier|babel)rc)\.[cm]?[jt]s$/;
const TASK = /^(?:(?:pre|post)?(?:build|test)|check|lint|format|typecheck|coverage|complexity|mutation|prepack|api:(?:check|report))(?::|$)/;
const TOOL_DIR = /^(?:scripts|tools)\//;

function read(root: string, path: string): string {
  return readFileSync(join(root, ...path.split("/")), "utf8");
}

function packageAt(root: string, path: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(read(root, path));
    if (value && typeof value === "object" && !Array.isArray(value)) return Object.fromEntries(Object.entries(value));
  } catch {
    // Without a readable manifest, leave scripts for the capture agent.
  }
  return {};
}

function entryPaths(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return value && typeof value === "object" ? Object.values(value).flatMap(entryPaths) : [];
}

// Read literal script invocations, not arguments to other tools. Never execute a manifest or profile.
function commands(command: string): string[] {
  const paths: string[] = [];
  for (const part of command.split(/&&|\|\||;/)) {
    const match = /^\s*(?:(?:node|tsx|ts-node|bash|sh|python3?)\s+(?:--[\w-]+\s+)*)?["']?(?:\.\/)?((?:scripts|tools)\/[\w./-]+)["']?(?:\s|$)/.exec(part);
    if (match && !match[1]!.includes("../")) paths.push(match[1]!);
  }
  return paths;
}

function packageRoles(dir: string, manifest: Record<string, unknown>, tools: Set<string>, product: Set<string>) {
  for (const key of ["main", "module", "bin", "exports", "browser"]) {
    for (const entry of entryPaths(manifest[key])) product.add(posix.join(dir, entry));
  }
  const scripts = manifest.scripts;
  if (!scripts || typeof scripts !== "object") return;
  for (const [name, command] of Object.entries(scripts)) {
    if (typeof command !== "string") continue;
    const role = TASK.test(name) ? tools : product;
    for (const path of commands(command)) role.add(posix.join(dir, path));
  }
}

function setupFiles(root: string, profile: string, files: Map<string, MapFile>): string[] {
  const paths: string[] = [];
  for (const match of read(root, profile).matchAll(/(?:^|[,{])\s*setupFiles(?:AfterEnv)?\s*:\s*(\[[^\]]*\]|["'][^"']+["'])/gm)) {
    for (const literal of match[1]!.matchAll(/["'](?:<rootDir>\/|\.\/)?([\w./-]+)["']/g)) {
      const path = posix.join(posix.dirname(profile), literal[1]!);
      const file = files.get(path);
      if (!file || file.binary || literal[1]!.includes("../") || /\.(test|spec)\./.test(path)) continue;
      if (/(?:^|\/)(?:[\w-]+\.)?setup(?:[-.]\w+)*\.[cm]?[jt]s$/i.test(path)) paths.push(path);
    }
  }
  return paths;
}

function profileFiles(root: string, files: MapFile[], packages: Set<string>, tools: Set<string>) {
  const byPath = new Map(files.map((file) => [file.path, file]));
  for (const { path, kind } of files) {
    if (kind !== "code" || !packages.has(posix.dirname(path)) || !PROFILE.test(posix.basename(path))) continue;
    tools.add(path);
    if (/^(vitest|jest)\./.test(posix.basename(path))) {
      for (const setup of setupFiles(root, path, byPath)) tools.add(setup);
    }
  }
}

/** Keep explicitly selected tooling and its private helpers. A file used by the application always belongs to it. */
export function infrastructure(root: string, files: MapFile[], imports: Map<string, Set<string>>): Set<string> {
  const packages = new Set(["."]);
  const tools = new Set<string>();
  const product = new Set<string>();
  for (const { path, kind } of files) {
    if (kind !== "other" || posix.basename(path) !== "package.json") continue;
    const dir = posix.dirname(path);
    packages.add(dir);
    packageRoles(dir, packageAt(root, path), tools, product);
  }
  for (const path of tools) if (!imports.has(path)) tools.delete(path);
  profileFiles(root, files, packages, tools);
  includeHelpers(tools, packages, imports);
  // A development skill can call the project's tools without making them part of the product.
  for (const path of imports.keys()) {
    if (!tools.has(path) && !/^\.(agents|claude)\/skills\//.test(path)) product.add(path);
  }
  for (const path of product) {
    tools.delete(path);
    for (const dependency of imports.get(path) ?? []) product.add(dependency);
  }
  return tools;
}

// Follow imports within a tooling directory, never into src/ or the test suite.
function includeHelpers(tools: Set<string>, packages: Set<string>, imports: Map<string, Set<string>>) {
  for (const path of tools) {
    for (const dependency of imports.get(path) ?? []) {
      if (TOOL_DIR.test(posix.relative(packageRoot(path, packages), dependency))) tools.add(dependency);
    }
  }
}

function packageRoot(path: string, packages: Set<string>): string {
  let dir = posix.dirname(path);
  while (!packages.has(dir)) dir = posix.dirname(dir);
  return dir;
}
