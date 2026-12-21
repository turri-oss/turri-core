import { readFileSync, statSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { load as loadYaml } from "js-yaml";
import { CONFIG_KEYS, type ProjectConfig } from "./config-schema.ts";
import {
  namesIn,
  RENAMED_KEYS,
  projectConfigFile,
  renameOldKeys,
  globalConfigFile,
  shownGlobalConfigFile,
  CONFIG_FILE,
  LEGACY_CONFIG_FILE,
  usesLegacyConfig,
} from "./config-files.ts";
import { modelSpec, projectModels, modelChoice, modelsSetting } from "./config-models.ts";
import { readProjectConfig, withSessionOverrides, withoutUndefined } from "./config.ts";

/** Keys a config file is read for besides CONFIG_KEYS: the older spellings turri still takes. */
const OLDER_KEYS = ["model", "turn_limit"];

/** Whether turri reads a top-level key of a config file: one of its settings, or an older spelling it still takes. */
export function readsConfigKey(key: string): boolean {
  return (Object.values(CONFIG_KEYS) as string[]).includes(key) || OLDER_KEYS.includes(key);
}

/** Read each project-owned YAML mapping once for both kinds of key warnings. Broken files are reported separately. */
function projectConfigMappings(root: string) {
  const files: Array<{ file: string; parsed: object }> = [];
  for (const file of namesIn(root)
    .filter((name) => /^config\.turri(\.[^.]+)?\.yaml$/.test(name))
    .sort()) {
    let parsed: unknown;
    try {
      parsed = loadYaml(readFileSync(join(root, file), "utf8"));
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    files.push({ file, parsed });
  }
  return files;
}

/**
 * The keys of the project's own config files - config.turri.yaml and each module's - that turri reads nothing of: a setting
 * turri no longer has (`test-advisor`), or one misspelt. Said as turri starts, so a setting the person thinks is on is
 * not silently ignored. config.yaml is left out: it may be another tool's, with keys of its own.
 */
export function unknownConfigKeys(root: string): Array<{ file: string; keys: string[] }> {
  return unknownKeysIn(projectConfigMappings(root));
}

function unknownKeysIn(files: ReturnType<typeof projectConfigMappings>) {
  // An old name of a renamed key is said on a line of its own (configLines), not as a key turri does not read.
  const known = (key: string) => readsConfigKey(key) || key in RENAMED_KEYS;
  const found: Array<{ file: string; keys: string[] }> = [];
  for (const { file, parsed } of files) {
    const keys = Object.keys(parsed).filter((key) => !known(key));
    if (keys.length > 0) found.push({ file, keys });
  }
  return found;
}

/**
 * What a line under the banner about a config file is, for a host that draws them without reading their text: `renamed`,
 * a key turri renamed in the file - information, nothing to do; `old-beside-new`, an old name left beside its new one,
 * doing nothing - take it out; `unknown`, keys turri does not read - take them out, or fix their spelling.
 */
export type ConfigLineKind = "broken" | "renamed" | "old-beside-new" | "unknown";

export interface ConfigLine {
  kind: ConfigLineKind;
  /** The file, from the project: `config.turri.yaml`, `config.turri.<module>.yaml`. */
  file: string;
  /** The line, as the terminal shows it. */
  text: string;
}

/**
 * The banner's lines for the project's config files: each key turri renamed in them this process, each old name left
 * beside its new one - doing nothing - and each file with keys turri does not read.
 */
export function configLines(root: string): ConfigLine[] {
  const projectFile = projectConfigFile(root);
  const broken = configProblems(root).map((problem): ConfigLine => {
    const module = /^config\.turri\.(.+)\.yaml$/.exec(problem.file)?.[1];
    let then: string;
    if (problem.file !== projectFile && module !== undefined) {
      then = `nothing is regenerated, and module ${module} is read with ${projectFile}'s settings alone`;
    } else {
      // The chat never falls to pi's own choice of model: it runs on the one the file still names for certain, or on none.
      const spec = chatHarnessModel(root).spec;
      then =
        "nothing is regenerated, every other setting is at its default, and the chat " +
        (spec !== undefined
          ? `talks to ${spec}, the harness-model the file still names for certain, so it can put the file right`
          : "sends nothing, as the file names no harness-model for certain - put it right by hand");
    }
    return { kind: "broken", file: problem.file, text: `${problem.text} - so none of ${problem.file} applies: ${then}. Set each key once.` };
  });
  const renamed = renameOldKeys(root).map(({ file, from, to }): ConfigLine => ({
    kind: "renamed",
    file,
    text: `${file}: ${from} is called ${to} now - turri renamed it there, its value kept.`,
  }));
  const left: ConfigLine[] = [];
  const files = projectConfigMappings(root);
  for (const { file, parsed } of files) {
    for (const [from, to] of Object.entries(RENAMED_KEYS)) {
      if (from in parsed && to in parsed)
        left.push({ kind: "old-beside-new", file, text: `${file} has ${from}, the old name of ${to}, which it sets too: ${from} does nothing - take it out.` });
    }
  }
  const unknown = unknownKeysIn(files).map(({ file, keys }): ConfigLine => ({
    kind: "unknown",
    file,
    text: `${file} has ${keys.length === 1 ? "a key" : "keys"} turri does not read - ${keys.join(", ")}: no setting turri has, so ${keys.length === 1 ? "it does" : "they do"} nothing. Take ${keys.length === 1 ? "it" : "them"} out, or see docs/config.md for the spelling.`,
  }));
  return [...broken, ...renamed, ...left, ...unknown];
}

/** The model a person's chat runs on, as the project names it - see `chatHarnessModel`. */
export interface ChatModelNamed {
  /** provider/model-id[:thinking] - none when the project names none, and the chat is on pi's own choice. */
  spec?: string;
  /** Why config.turri.yaml does not parse, while it does not: the chat runs only on a model the file still names for certain. */
  problem?: string;
}

/**
 * The harness-model a person's chat runs on: config.turri.yaml's, with the session's own over it. While the file does not
 * parse it is read as empty - every other setting at its default - but the chat never falls to pi's own choice of model,
 * the first provider with credentials, billed unseen: it runs on the model the file still names for certain, its
 * `harness-model:` line and its `models:` block read alone, else on none (`problem` alone).
 */
export function chatHarnessModel(root: string): ChatModelNamed {
  const file = join(root, projectConfigFile(root));
  const problem = configFileProblem(file);
  if (problem === undefined) {
    const spec = modelSpec(projectModels(readProjectConfig(root)).harness);
    return spec !== undefined ? { spec } : {};
  }
  const spec = harnessNamedIn(root, file);
  return { ...(spec !== undefined ? { spec } : {}), problem };
}

/** The top-level keys that name the chat's model. */
const CHAT_MODEL_KEYS = new Set<string>([CONFIG_KEYS.harnessModel, CONFIG_KEYS.models]);

/**
 * The harness-model a config file that does not parse still names for certain: its top-level `harness-model:` line and
 * `models:` block, read alone - each there at most once, and parsing on their own - with the session's own over them.
 * None when they do not say for certain.
 */
function harnessNamedIn(root: string, path: string): string | undefined {
  let lines: string[];
  try {
    lines = readFileSync(path, "utf8").split(/\r?\n/);
  } catch {
    return undefined;
  }
  const kept: string[] = [];
  const seen = new Map<string, number>();
  let keeping = false;
  for (const line of lines) {
    const key = /^([A-Za-z_][\w.-]*)\s*:/.exec(line)?.[1]?.replace(/_/g, "-");
    if (key !== undefined) {
      keeping = CHAT_MODEL_KEYS.has(key);
      if (keeping) seen.set(key, (seen.get(key) ?? 0) + 1);
    } else if (/^[^\s#]/.test(line)) {
      keeping = false;
    }
    if (keeping) kept.push(line);
  }
  if ([...seen.values()].some((count) => count > 1)) return undefined;
  let raw: Record<string, unknown> = {};
  if (kept.length > 0) {
    let parsed: unknown;
    try {
      parsed = loadYaml(kept.join("\n"));
    } catch {
      return undefined;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    raw = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key.replace(/_/g, "-"), value]));
  }
  const named: ProjectConfig = { harnessModel: modelChoice(raw[CONFIG_KEYS.harnessModel]), models: modelsSetting(raw[CONFIG_KEYS.models]) };
  return modelSpec(projectModels(withSessionOverrides(root, withoutUndefined(named))).harness);
}

/**
 * Why a config file does not parse - its line and what YAML says, a key set twice among them - or undefined when it
 * parses or is not there. turri reads a config that does not parse as empty, every setting at its default - but a
 * person's chat never on pi's own choice of model (`chatHarnessModel`) - and regenerates nothing with it: said, never
 * silently.
 */
export function configFileProblem(path: string): string | undefined {
  let text: string;
  try {
    if (!statSync(path).isFile()) return undefined;
    text = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  return configTextProblem(basename(path), text);
}

/** A config.turri.yaml or a module's own config.turri.<module>.yaml, by its name. */
const TURRI_CONFIG_NAME = /^config\.turri(\.[^/\\]+)?\.yaml$/;

/**
 * Why an agent may not write `text` to `path`, when it is a config.turri*.yaml and the text would not parse - an edit
 * that cut a comment line in two, a key indented under another - or undefined. A config that does not parse is read as
 * empty, so one that parses - `before`, the file as it is - is never written so: the agent is told what is wrong and
 * puts it right, the file as it was. One that does not parse already may be, while it is put right.
 */
export function configWriteRefusal(path: string, text: string, before: string | undefined = textIfThere(path)): string | undefined {
  const file = basename(path);
  if (!TURRI_CONFIG_NAME.test(file)) return undefined;
  if (before !== undefined && configTextProblem(file, before) !== undefined) return undefined;
  const problem = configTextProblem(file, text);
  if (problem === undefined) return undefined;
  return (
    `${problem} - so nothing was written, and ${file} is as it was. A config that does not parse is read as empty: ` +
    "none of it would apply. Set each key once, in a line of its own, and keep every comment line whole."
  );
}

/**
 * A config.turri*.yaml about to be changed by a tool that writes it itself - pi's edit: what it is now, and the check
 * made once the tool has run, which puts the file back when the tool left it not parsing and says why
 * (`configWriteRefusal`), or is undefined.
 */
export function configEditGuard(path: string): () => string | undefined {
  if (!TURRI_CONFIG_NAME.test(basename(path))) return () => undefined;
  const before = textIfThere(path);
  return () => {
    const after = textIfThere(path);
    if (after === undefined || after === before) return undefined;
    const refusal = configWriteRefusal(path, after, before);
    if (refusal === undefined) return undefined;
    if (before === undefined) rmSync(path, { force: true });
    else writeFileSync(path, before);
    return refusal;
  };
}

function textIfThere(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/** Why a config file's text - `file` by name - does not parse, as `configFileProblem` says it, or undefined when it does. */
export function configTextProblem(file: string, text: string): string | undefined {
  try {
    const parsed = loadYaml(text);
    if (parsed !== null && parsed !== undefined && (typeof parsed !== "object" || Array.isArray(parsed)))
      return `${file} is not a list of settings, a key and its value a line`;
    return undefined;
  } catch (error) {
    const reason = (error as { reason?: unknown }).reason;
    const line = (error as { mark?: { line?: unknown } }).mark?.line;
    const at = typeof line === "number" ? `, line ${line + 1}` : "";
    const key = typeof line === "number" ? /^\s*([\w.-]+)\s*:/.exec(text.split("\n")[line] ?? "")?.[1] : undefined;
    if (reason === "duplicated mapping key") return `${file}${at}: ${key !== undefined ? `${key} is` : "a key is"} set twice`;
    return `${file}${at} does not parse: ${typeof reason === "string" ? reason : error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}

/** The config files of a project folder that do not parse - config.turri.yaml and each module's own - each with why. */
export function configProblems(root: string): Array<{ file: string; text: string }> {
  // The person's global config is read under every project's: one that does not parse is said with the project's.
  const global = existsSync(globalConfigFile()) ? configFileProblem(globalConfigFile()) : undefined;
  const shown = shownGlobalConfigFile();
  return [
    ...(global !== undefined ? [{ file: shown, text: global.replace(CONFIG_FILE, `the global ${shown}`) }] : []),
    ...namesIn(root)
      // config.yaml only while turri reads it: until it writes config.turri.yaml, it may be another tool's.
      .filter((name) => /^config\.turri(\.[^.]+)?\.yaml$/.test(name) || (name === LEGACY_CONFIG_FILE && usesLegacyConfig(root)))
      .sort()
      .flatMap((file) => {
        const text = configFileProblem(join(root, file));
        return text === undefined ? [] : [{ file, text }];
      }),
  ];
}

/** Why a project's config does not parse, in a sentence for a refusal - undefined when every file of it parses. */
export function brokenConfig(root: string): string | undefined {
  const problems = configProblems(root);
  if (problems.length === 0) return undefined;
  return (
    `${problems.map((problem) => problem.text).join("; ")}. A config that does not parse is read as empty: none of it would apply - ` +
    `not the models, not conformance tests, no other setting - and turri would run on its defaults and pi's. Fix it - each key set once - then ask again.`
  );
}
