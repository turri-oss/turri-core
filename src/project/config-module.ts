// Module settings selection, base frontmatter traversal and async pin scopes.
// func-id: select-settings-module
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { load as loadYaml } from "js-yaml";
import { resolveTemplateDirs } from "../plain/index.ts";
import { moduleConfigFileIn, moduleConfigsOf } from "./config-files.ts";
import { projectDirOf } from "./paths.ts";

const HEADER_PATTERN = /^-{3,}[ \t]*\n(?:([\s\S]*?)\n)?-{3,}[ \t]*(?:\n|$)/;
const STRIP_PLAIN = /\.plain$/;
const LOCAL_PREFIX = /^\.\//;

const pinStore = new AsyncLocalStorage<{ module: string | undefined }>();

/** Inside a pulse - or work pinned like one - the module whose config file it runs with; none outside. */
export function pinnedConfigModule(): string | undefined {
  return pinStore.getStore()?.module;
}

/** Run `work` with `module`'s config file over the project's, whatever the files say meanwhile: a pulse keeps the one it started with. */
export function withConfigModule<T>(module: string | undefined, work: () => T): T {
  return pinStore.run({ module }, work);
}

/** Whether a module's config file is pinned here - by the pulse it runs in, or the work that plans it. */
export function configModulePinned(): boolean {
  return pinStore.getStore() !== undefined;
}

/** The module whose config file is pinned here, when the project folder has that file. */
export function configModuleOf(root: string): string | undefined {
  const pinned = pinnedConfigModule();
  if (!pinned) return undefined;
  return moduleConfigsOf(root).includes(pinned) ? pinned : undefined;
}

/** Why a module's config cannot be told: two or more of its base modules have a config file of their own. */
export function moduleConfigClash(module: string, below: string[], root: string): string {
  const files = below.map((item) => moduleConfigFileIn(root, item)).join(", ");
  const ownFile = moduleConfigFileIn(root, module);
  return `${module}.plain builds on base modules that each have a config file of their own - ${files} - and a module built on others takes theirs, so which builds ${module}.plain cannot be told. Give ${module}.plain its own ${ownFile}, or keep only one of them.`;
}

function readBaseRefs(file: string): string[] {
  let content: string;
  try {
    content = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const match = HEADER_PATTERN.exec(content.replace(/\r\n?/g, "\n"));
  if (!match?.[1]) return [];
  let parsed: unknown;
  try {
    parsed = loadYaml(match[1]);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  const rawBase = (parsed as Record<string, unknown>).base;
  const items = typeof rawBase === "string" ? [rawBase] : Array.isArray(rawBase) ? rawBase : [];
  const refs: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed.length > 0) refs.push(trimmed);
  }
  return refs;
}

function findPlainFile(dirs: string[], ref: string): string | undefined {
  const fileName = ref.endsWith(".plain") ? ref : `${ref}.plain`;
  for (const dir of dirs) {
    const candidate = join(dir, fileName);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Every base module of a module, all the way down, by name - read from each file's frontmatter alone, found as the
 * parser finds them (the module's folder, its template/ folder, PLAIN_TEMPLATE_DIRS). One that is not there, or does
 * not read, ends its branch: the parse says what is wrong with it.
 */
export function baseModulesOf(plainFile: string): string[] {
  const resolved = resolve(plainFile);
  const dirs = resolveTemplateDirs(resolved);
  const ownName = basename(resolved).replace(STRIP_PLAIN, "");
  const seen = new Set<string>([ownName]);
  const result: string[] = [];

  const visit = (file: string): void => {
    for (const ref of readBaseRefs(file)) {
      const cleaned = ref.replace(LOCAL_PREFIX, "").replace(STRIP_PLAIN, "");
      const name = basename(cleaned);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      result.push(name);
      const next = findPlainFile(dirs, ref);
      if (next) visit(next);
    }
  };

  visit(resolved);
  return result;
}

/**
 * The module whose config file builds a module - its `config.turri.<module>.yaml` laid over `config.turri.yaml` - or
 * none, `config.turri.yaml` alone. The one pinned, inside a pulse; else the module's own file; else the one file among
 * its base modules, all the way down - a module is built on their code, in one codebase, with their testing
 * scripts. Two among them is an error: which one builds it cannot be told. Only `base` counts, not `imports`.
 */
export function configModuleFor(plainFile: string): string | undefined {
  const root = projectDirOf(plainFile);
  if (configModulePinned()) return configModuleOf(root);
  const configured = moduleConfigsOf(root);
  if (configured.length === 0) return undefined;
  const own = basename(plainFile).replace(STRIP_PLAIN, "");
  if (configured.includes(own)) return own;
  const configuredSet = new Set(configured);
  const below = baseModulesOf(plainFile).filter((base) => configuredSet.has(base));
  if (below.length === 0) return undefined;
  if (below.length === 1) return below[0];
  throw new Error(moduleConfigClash(own, below, root));
}
