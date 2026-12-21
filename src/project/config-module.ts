import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readFileSync } from "node:fs";
import { resolve, basename, join } from "node:path";
import { load as loadYaml } from "js-yaml";
import { resolveTemplateDirs } from "../plain/index.ts";
import { projectDirOf } from "./paths.ts";
import { moduleConfigsOf, moduleConfigFileIn } from "./config-files.ts";

/** The module whose config file a pulse runs with: worked out as it was queued, whatever the files say since. */
const pinnedConfig = new AsyncLocalStorage<{ module: string | undefined }>();

/** Inside a pulse - or work pinned like one - the module whose config file it runs with; none outside. */
export function pinnedConfigModule(): string | undefined {
  return pinnedConfig.getStore()?.module;
}

/** Run `work` with `module`'s config file over the project's, whatever the files say meanwhile: a pulse keeps the one it started with. */
export function withConfigModule<T>(module: string | undefined, work: () => T): T {
  return pinnedConfig.run({ module }, work);
}

/** Whether a module's config file is pinned here - by the pulse it runs in, or the work that plans it. */
export function configModulePinned(): boolean {
  return pinnedConfig.getStore() !== undefined;
}

/**
 * The module whose config file builds a module - its `config.turri.<module>.yaml` laid over `config.turri.yaml` - or
 * none, `config.turri.yaml` alone. The one pinned, inside a pulse; else the module's own file; else the one file among
 * its base modules, all the way down - a module is built on their code, in one codebase, with their testing
 * scripts. Two among them is an error: which one builds it cannot be told. Only `base` counts, not `imports`.
 */
export function configModuleFor(plainFile: string): string | undefined {
  const root = projectDirOf(resolve(plainFile));
  if (configModulePinned()) return configModuleOf(root);
  const own = basename(plainFile).replace(/\.plain$/, "");
  const files = moduleConfigsOf(root);
  if (files.length === 0) return undefined;
  if (files.includes(own)) return own;
  const below = baseModulesOf(resolve(plainFile)).filter((name) => files.includes(name));
  if (below.length > 1) throw new Error(moduleConfigClash(own, below, root));
  return below[0];
}

/** Why a module's config cannot be told: two or more of its base modules have a config file of their own. */
export function moduleConfigClash(module: string, below: string[], root: string): string {
  const named = below.map((name) => moduleConfigFileIn(root, name)).join(", ");
  return (
    `${module}.plain builds on base modules that each have a config file of their own - ${named} - and a module built on others ` +
    `takes theirs, so which builds ${module}.plain cannot be told. Give ${module}.plain its own ${moduleConfigFileIn(root, module)}, ` +
    `or keep only one of them.`
  );
}

/**
 * Every base module of a module, all the way down, by name - read from each file's frontmatter alone, found as the
 * parser finds them (the module's folder, its template/ folder, PLAIN_TEMPLATE_DIRS). One that is not there, or does
 * not read, ends its branch: the parse says what is wrong with it.
 */
export function baseModulesOf(plainFile: string): string[] {
  const dirs = resolveTemplateDirs(plainFile);
  const found: string[] = [];
  const visit = (file: string) => {
    for (const name of baseIn(file)) {
      const bare = basename(name.replace(/^\.\//, ""), ".plain");
      if (found.includes(bare)) continue;
      found.push(bare);
      const next = dirs.map((dir) => join(dir, `${name}.plain`)).find((candidate) => existsSync(candidate));
      if (next !== undefined) visit(next);
    }
  };
  visit(plainFile);
  return found;
}

/** The base modules a .plain file's frontmatter names. */
function baseIn(file: string): string[] {
  try {
    const match = /^-{3,}[ \t]*\n(?:([\s\S]*?)\n)?-{3,}[ \t]*(?:\n|$)/.exec(readFileSync(file, "utf8"));
    const front = match?.[1] !== undefined ? (loadYaml(match[1]) as { base?: unknown } | null) : undefined;
    const base = front?.base;
    const names = typeof base === "string" ? [base] : Array.isArray(base) ? base : [];
    return names.filter((name): name is string => typeof name === "string" && name.trim() !== "").map((name) => name.trim());
  } catch {
    return [];
  }
}

/** The module whose config file is pinned here, when the project folder has that file. */
export function configModuleOf(root: string): string | undefined {
  const module = pinnedConfigModule();
  return module !== undefined && moduleConfigsOf(root).includes(module) ? module : undefined;
}
