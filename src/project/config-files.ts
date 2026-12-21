import { statSync, readdirSync, existsSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { load as loadYaml } from "js-yaml";
import { isWithin } from "./paths.ts";

/** turri's settings for a project, in a file of its own: a `config.yaml` beside it may be another tool's. */
export const CONFIG_FILE = "config.turri.yaml";

/**
 * The folder of the person's global config, `~/.turri`: its config.turri.yaml holds what every project of theirs
 * starts from - the models, the time limit of a command, the caches - and a project's own config.turri.yaml overrides
 * any key of it. `TURRI_HOME` names another folder, as the tests do.
 */
export function globalConfigDir(): string {
  return process.env.TURRI_HOME?.trim() || join(homedir(), ".turri");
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
  return isWithin(file, home) ? join("~", relative(home, file)) : file;
}

/**
 * Where turri's settings were before they had a file of their own. A project with no `config.turri*.yaml` yet is read
 * from it - and a `config.<name>.yaml` beside it as the module `<name>`'s - and turri never writes it: the first setting
 * turri writes copies them to the new names (`adoptLegacyConfig`), and from then on the old files are not read.
 */
export const LEGACY_CONFIG_FILE = "config.yaml";

/** A module's config file's name: `config.turri.backend.yaml` for `backend.plain`. */
export function moduleConfigFile(module: string): string {
  return `config.turri.${module}.yaml`;
}

function legacyModuleConfigFile(module: string): string {
  return `config.${module}.yaml`;
}

/**
 * The names in a folder - read again only once the folder itself has changed: a name added, removed or renamed in it
 * moves its modification time. Asked many times a look, for every module of every chain. A folder changed less than a
 * second before it was read is read again each time: a name added within the same tick of the file system's clock
 * would not move it (readConfigFile).
 */
export function namesIn(root: string): string[] {
  try {
    const at = statSync(root).mtimeMs;
    const kept = keptNames.get(root);
    if (kept !== undefined && kept.at === at && at < kept.readAt - RACY_MS) return [...kept.names];
    const readAt = Date.now();
    const names = readdirSync(root);
    keptNames.set(root, { at, names, readAt });
    if (keptNames.size > 64) keptNames.delete(keptNames.keys().next().value!);
    return [...names];
  } catch {
    return [];
  }
}

const keptNames = new Map<string, { at: number; names: string[]; readAt: number }>();

/** The modules with a file of their own in the old naming, `config.<module>.yaml`. */
function legacyModuleConfigs(root: string): string[] {
  return namesIn(root)
    .map((name) => /^config\.(?!turri(?:\.|$))(.+)\.yaml$/.exec(name)?.[1])
    .filter((name): name is string => name !== undefined)
    .sort();
}

/** Whether a folder's settings are still in the old files: a config.yaml or a config.<module>.yaml, and no config.turri*.yaml. */
export function usesLegacyConfig(root: string): boolean {
  const names = namesIn(root);
  if (names.some((name) => /^config\.turri(?:\..+)?\.yaml$/.test(name))) return false;
  return names.includes(LEGACY_CONFIG_FILE) || legacyModuleConfigs(root).length > 0;
}

/** The file the project's settings are read from, by name: config.turri.yaml, or config.yaml while the folder has only the old files. */
export function projectConfigFile(root: string): string {
  return usesLegacyConfig(root) ? LEGACY_CONFIG_FILE : CONFIG_FILE;
}

/** The file a module's own settings are read from, by name - the old name while the folder has only the old files. */
export function moduleConfigFileIn(root: string, module: string): string {
  return usesLegacyConfig(root) ? legacyModuleConfigFile(module) : moduleConfigFile(module);
}

/** Whether a folder holds a project's settings: a config.turri.yaml, a module's file, or the old files. */
export function hasProjectConfig(root: string): boolean {
  return existsSync(join(root, CONFIG_FILE)) || moduleConfigsOf(root).length > 0 || usesLegacyConfig(root);
}

/**
 * The config files turri reads in a project folder now, as absolute paths, sorted: config.turri.yaml and each module's
 * config.turri.<module>.yaml - or, while the folder has only the old files, config.yaml and each config.<module>.yaml.
 */
export function configFilesOf(root: string): string[] {
  const folder = resolve(root);
  const project = projectConfigFile(folder);
  const names = [...(namesIn(folder).includes(project) ? [project] : []), ...moduleConfigsOf(folder).map((module) => moduleConfigFileIn(folder, module))];
  return names.map((name) => join(folder, name)).sort();
}

/** The modules a project folder has config files for, by name. */
export function moduleConfigsOf(root: string): string[] {
  if (usesLegacyConfig(root)) return legacyModuleConfigs(root);
  return namesIn(root)
    .map((name) => /^config\.turri\.(.+)\.yaml$/.exec(name)?.[1])
    .filter((name): name is string => name !== undefined)
    .sort();
}

/**
 * Before turri first writes a setting in a folder whose settings are still in the old files: config.yaml copied to
 * config.turri.yaml, and each config.<module>.yaml to config.turri.<module>.yaml, so nothing is lost when the old files
 * stop being read. The old files are left as they are. Gives back the files written, by name.
 */
/**
 * Keys turri has renamed, old to new - no alias: a project's config.turri.yaml or config.turri.<module>.yaml that still has
 * the old one has it renamed as turri first reads or writes the project's config (`renameOldKeys`), its value and its
 * comment kept. One that sets the new one too is left as it is, the old one said in the banner as doing nothing.
 */
export const RENAMED_KEYS: Readonly<Record<string, string>> = { "release-after-pulse": "launch-after-pulse" };

/** A key renamed in a config file. */
export interface RenamedKey {
  file: string;
  from: string;
  to: string;
}

/** The projects whose config files were looked at for old keys this process, and what was renamed in each - for the banner. */
const renamedKeys = new Map<string, RenamedKey[]>();

/**
 * Rename the old keys of `RENAMED_KEYS` in the project's config.turri*.yaml files - once a process, or again with `again`
 * (a file just copied from its old name). A top-level key alone, its line kept but for the key's name; a file that also
 * sets the new key, one that does not parse, or one that cannot be written is left as it is. Returns every key renamed
 * in the project this process.
 */
export function renameOldKeys(root: string, options: { again?: boolean } = {}): RenamedKey[] {
  const dir = resolve(root);
  const done = renamedKeys.get(dir);
  if (done !== undefined && options.again !== true) return done;
  const renamed = done ?? [];
  renamedKeys.set(dir, renamed);
  for (const file of namesIn(dir).filter((name) => /^config\.turri(\.[^.]+)?\.yaml$/.test(name))) {
    const path = join(dir, file);
    let text: string;
    let parsed: unknown;
    try {
      text = readFileSync(path, "utf8");
      parsed = loadYaml(text);
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    let changed = text;
    const now: RenamedKey[] = [];
    for (const [from, to] of Object.entries(RENAMED_KEYS)) {
      if (!(from in parsed) || to in parsed) continue;
      const line = new RegExp(`^${from.replace(/[-]/g, "\\-")}(?=[ \\t]*:)`, "m");
      if (!line.test(changed)) continue;
      changed = changed.replace(line, to);
      now.push({ file, from, to });
    }
    if (now.length === 0) continue;
    try {
      writeFileSync(path, changed);
      renamed.push(...now);
    } catch {
      /* a file turri cannot write keeps its old key: the banner says it does nothing */
    }
  }
  return renamed;
}

export function adoptLegacyConfig(root: string, options: { projectFile?: boolean } = {}): string[] {
  renameOldKeys(root);
  if (!usesLegacyConfig(root)) return [];
  const copies: Array<[string, string]> = [
    // `projectFile: false`: the modules' files alone - turri login writes config.turri.yaml itself.
    ...(options.projectFile !== false && existsSync(join(root, LEGACY_CONFIG_FILE)) ? [[LEGACY_CONFIG_FILE, CONFIG_FILE] as [string, string]] : []),
    ...legacyModuleConfigs(root).map((module) => [legacyModuleConfigFile(module), moduleConfigFile(module)] as [string, string]),
  ];
  for (const [from, to] of copies) copyFileSync(join(root, from), join(root, to));
  // What was copied may have keys turri has renamed since.
  if (copies.length > 0) renameOldKeys(root, { again: true });
  return copies.map(([, to]) => to);
}

/** How long before it was read a config file must have last changed for its stamp to be trusted. */
export const RACY_MS = 1_000;
