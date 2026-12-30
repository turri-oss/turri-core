// Configuration file naming, discovery, caching and legacy migration.
// func-id: [locate-settings, migrate-settings]
import { copyFileSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { parseConfigDocument } from "./config-mapping.ts";

/** turri's settings for a project, in a file of its own: a `config.yaml` beside it may be another tool's. */
export const CONFIG_FILE = "config.turri.yaml";

/**
 * Where turri's settings were before they had a file of their own. A project with no `config.turri*.yaml` yet is read
 * from it - and a `config.<name>.yaml` beside it as the module `<name>`'s - and turri never writes it: the first setting
 * turri writes copies them to the new names (`adoptLegacyConfig`), and from then on the old files are not read.
 */
export const LEGACY_CONFIG_FILE = "config.yaml";

/** How long before it was read a config file must have last changed for its stamp to be trusted. */
export const RACY_MS = 1000;

/**
 * Keys turri has renamed, old to new - no alias: a project's config.turri.yaml or config.turri.<module>.yaml that still has
 * the old one has it renamed as turri first reads or writes the project's config (`renameOldKeys`), its value and its
 * comment kept. One that sets the new one too is left as it is, the old one said in the banner as doing nothing.
 */
export const RENAMED_KEYS: Readonly<Record<string, string>> = {
  "release-after-pulse": "launch-after-pulse",
};

/** A key renamed in a config file. */
export interface RenamedKey {
  file: string;
  from: string;
  to: string;
}

const CURRENT_PATTERN = /^config\.turri(?:\..+)?\.yaml$/;
const MODULE_PATTERN = /^config\.turri\.(.+)\.yaml$/;
const LEGACY_MODULE_PATTERN = /^config\.(?!turri(?:\.|$))(.+)\.yaml$/;
const MIGRATION_FILES = /^config\.turri(\.[^.]+)?\.yaml$/;
const DIR_CACHE_LIMIT = 64;

interface DirCacheEntry {
  mtimeMs: number;
  readAt: number;
  names: string[];
}

const dirCache = new Map<string, DirCacheEntry>();
const renamedByRoot = new Map<string, RenamedKey[]>();
const checkedRoots = new Set<string>();

/**
 * The folder of the person's global config, `~/.turri`: its config.turri.yaml holds what every project of theirs
 * starts from - the models, the time limit of a command, the caches - and a project's own config.turri.yaml overrides
 * any key of it. `TURRI_HOME` names another folder, as the tests do.
 */
export function globalConfigDir(): string {
  const fromEnv = process.env.TURRI_HOME?.trim();
  return fromEnv ? fromEnv : join(homedir(), ".turri");
}

/**
 * The person's own guidance for turri's chats, `~/.turri/AGENTS.md`: put in the system prompt of every chat - the
 * sentinel's too - each turn, first among the context files, as pi puts its own `~/.pi/agent/AGENTS.md`. The agents of a
 * pulse are never given it, nor any context file (pi.ts).
 */
export function globalAgentsFile(): string {
  return join(globalConfigDir(), "AGENTS.md");
}

/** The person's global config file, `~/.turri/config.turri.yaml`: read under every project's, written by `turri login --global`. */
export function globalConfigFile(): string {
  return join(globalConfigDir(), CONFIG_FILE);
}

/** The global config file as a person reads it: under their home folder, `~/.turri/config.turri.yaml`. */
export function shownGlobalConfigFile(): string {
  const file = globalConfigFile();
  const home = homedir();
  if (file === home) return "~";
  if (file.startsWith(home + sep)) return `~${file.slice(home.length)}`;
  return file;
}

/** A module's config file's name: `config.turri.backend.yaml` for `backend.plain`. */
export function moduleConfigFile(module: string): string {
  return `config.turri.${module}.yaml`;
}

/**
 * The names in a folder - read again only once the folder itself has changed: a name added, removed or renamed in it
 * moves its modification time. Asked many times a look, for every module of every chain. A folder changed less than a
 * second before it was read is read again each time: a name added within the same tick of the file system's clock
 * would not move it (readConfigFile).
 */
export function namesIn(root: string): string[] {
  const resolved = resolve(root);
  let mtimeMs: number;
  try {
    mtimeMs = statSync(resolved).mtimeMs;
  } catch {
    return [];
  }
  const cached = dirCache.get(resolved);
  if (cached && cached.mtimeMs === mtimeMs && mtimeMs < cached.readAt - RACY_MS) {
    return [...cached.names];
  }
  let names: string[];
  try {
    names = readdirSync(resolved);
  } catch {
    return [];
  }
  if (!dirCache.has(resolved) && dirCache.size >= DIR_CACHE_LIMIT) {
    const oldest = dirCache.keys().next().value;
    if (oldest !== undefined) dirCache.delete(oldest);
  }
  dirCache.set(resolved, { mtimeMs, readAt: Date.now(), names });
  return [...names];
}

/** Whether a folder's settings are still in the old files: a config.yaml or a config.<module>.yaml, and no config.turri*.yaml. */
export function usesLegacyConfig(root: string): boolean {
  const names = namesIn(root);
  if (names.some((name) => CURRENT_PATTERN.test(name))) return false;
  return names.some((name) => name === LEGACY_CONFIG_FILE || LEGACY_MODULE_PATTERN.test(name));
}

/** The file the project's settings are read from, by name: config.turri.yaml, or config.yaml while the folder has only the old files. */
export function projectConfigFile(root: string): string {
  return usesLegacyConfig(root) ? LEGACY_CONFIG_FILE : CONFIG_FILE;
}

/** The file a module's own settings are read from, by name - the old name while the folder has only the old files. */
export function moduleConfigFileIn(root: string, module: string): string {
  return usesLegacyConfig(root) ? `config.${module}.yaml` : moduleConfigFile(module);
}

/** Whether a folder holds a project's settings: a config.turri.yaml, a module's file, or the old files. */
export function hasProjectConfig(root: string): boolean {
  const names = namesIn(root);
  return names.some((name) => CURRENT_PATTERN.test(name) || name === LEGACY_CONFIG_FILE || LEGACY_MODULE_PATTERN.test(name));
}

/**
 * The config files turri reads in a project folder now, as absolute paths, sorted: config.turri.yaml and each module's
 * config.turri.<module>.yaml - or, while the folder has only the old files, config.yaml and each config.<module>.yaml.
 */
export function configFilesOf(root: string): string[] {
  const resolved = resolve(root);
  const names = namesIn(resolved);
  const legacy = usesLegacyConfig(resolved);
  const matched = legacy
    ? names.filter((name) => name === LEGACY_CONFIG_FILE || LEGACY_MODULE_PATTERN.test(name))
    : names.filter((name) => CURRENT_PATTERN.test(name));
  return matched.map((name) => join(resolved, name)).sort();
}

/** The modules a project folder has config files for, by name. */
export function moduleConfigsOf(root: string): string[] {
  const names = namesIn(root);
  const pattern = usesLegacyConfig(root) ? LEGACY_MODULE_PATTERN : MODULE_PATTERN;
  const modules: string[] = [];
  for (const name of names) {
    const match = pattern.exec(name);
    if (match?.[1]) modules.push(match[1]);
  }
  return modules.sort();
}

function renameKeysInFile(resolved: string, name: string, recorded: RenamedKey[]): void {
  let content: string;
  try {
    content = readFileSync(join(resolved, name), "utf8");
  } catch {
    return;
  }
  const doc = parseConfigDocument(content);
  if (doc.kind !== "mapping") return;
  let updated = content;
  const applied: RenamedKey[] = [];
  for (const [from, to] of Object.entries(RENAMED_KEYS)) {
    if (!(from in doc.values) || to in doc.values) continue;
    const escaped = from.replace(/-/g, "\\-");
    const pattern = new RegExp(`^${escaped}(?=[ \\t]*:)`, "m");
    if (!pattern.test(updated)) continue;
    updated = updated.replace(pattern, to);
    applied.push({ file: name, from, to });
  }
  if (applied.length === 0) return;
  try {
    writeFileSync(join(resolved, name), updated, "utf8");
  } catch {
    return;
  }
  for (const entry of applied) recorded.push(entry);
}

/**
 * Rename the old keys of `RENAMED_KEYS` in the project's config.turri*.yaml files - once a process, or again with `again`
 * (a file just copied from its old name). A top-level key alone, its line kept but for the key's name; a file that also
 * sets the new key, one that does not parse, or one that cannot be written is left as it is. Returns every key renamed
 * in the project this process.
 */
export function renameOldKeys(root: string, options: { again?: boolean } = {}): RenamedKey[] {
  const resolved = resolve(root);
  if (!options.again && checkedRoots.has(resolved)) {
    return [...(renamedByRoot.get(resolved) ?? [])];
  }
  checkedRoots.add(resolved);
  const recorded = renamedByRoot.get(resolved) ?? [];
  for (const name of namesIn(resolved)) {
    if (MIGRATION_FILES.test(name)) {
      renameKeysInFile(resolved, name, recorded);
    }
  }
  renamedByRoot.set(resolved, recorded);
  return [...recorded];
}

export function adoptLegacyConfig(root: string, options: { projectFile?: boolean } = {}): string[] {
  if (!usesLegacyConfig(root)) return [];
  const resolved = resolve(root);
  const names = namesIn(resolved);
  const written: string[] = [];
  if (options.projectFile !== false && names.includes(LEGACY_CONFIG_FILE)) {
    copyFileSync(join(resolved, LEGACY_CONFIG_FILE), join(resolved, CONFIG_FILE));
    written.push(CONFIG_FILE);
  }
  const modules: string[] = [];
  for (const name of names) {
    const match = LEGACY_MODULE_PATTERN.exec(name);
    if (match?.[1]) modules.push(match[1]);
  }
  modules.sort();
  for (const mod of modules) {
    const target = moduleConfigFile(mod);
    copyFileSync(join(resolved, `config.${mod}.yaml`), join(resolved, target));
    written.push(target);
  }
  if (written.length > 0) renameOldKeys(resolved, { again: true });
  return written;
}
