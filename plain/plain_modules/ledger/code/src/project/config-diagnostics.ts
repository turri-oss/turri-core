// Configuration parse diagnostics, edit guards, chat model recovery and banner notices.
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  CONFIG_FILE,
  globalConfigFile,
  LEGACY_CONFIG_FILE,
  namesIn,
  projectConfigFile,
  RENAMED_KEYS,
  renameOldKeys,
  shownGlobalConfigFile,
  usesLegacyConfig,
} from "./config-files.ts";
import { parseConfigDocument, readConfigMapping } from "./config-mapping.ts";
import { formatModelChoice, modelChoice, modelsSetting, projectModels } from "./config-models.ts";
import { CONFIG_KEYS } from "./config-schema.ts";
import { readProjectConfig, withSessionOverrides } from "./config.ts";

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

/** The model a person's chat runs on, as the project names it - see `chatHarnessModel`. */
export interface ChatModelNamed {
  /** provider/model-id[:thinking] - none when the project names none, and the chat is on pi's own choice. */
  modelId?: string;
  /** Why config.turri.yaml does not parse, while it does not: the chat runs only on a model the file still names for certain. */
  problem?: string;
}

const SCANNED_FILES = /^config\.turri(\.[^.]+)?\.yaml$/;
const MODULE_FILE = /^config\.turri\.(.+)\.yaml$/;
const GUARDED_FILES = /^config\.turri(\.[^/\\]+)?\.yaml$/;
const TOP_LEVEL_KEY = /^([A-Za-z_][\w.-]*)\s*:/;
const BLOCK_BOUNDARY = /^[^\s#]/;
const KEY_AT_LINE = /^\s*([\w.-]+)\s*:/;

const KNOWN_KEYS: ReadonlySet<string> = new Set([
  ...Object.values(CONFIG_KEYS),
  "model",
  "turn_limit",
  ...Object.keys(RENAMED_KEYS),
  ...Object.values(RENAMED_KEYS),
]);

function textIfThere(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/** Whether turri reads a top-level key of a config file: one of its settings, or an older spelling it still takes. */
export function readsConfigKey(key: string): boolean {
  return KNOWN_KEYS.has(key);
}

/** Why a config file's text - `file` by name - does not parse, as `configFileProblem` says it, or undefined when it does. */
export function configTextProblem(file: string, text: string): string | undefined {
  const doc = parseConfigDocument(text);
  if (doc.kind === "empty" || doc.kind === "mapping") return undefined;
  if (doc.kind === "non-mapping") {
    return `${file} is not a list of settings, a key and its value a line`;
  }
  if (doc.kind !== "invalid") return undefined;
  const err = doc.error as { mark?: { line?: unknown }; reason?: unknown; message?: unknown } | undefined;
  const zeroLine = typeof err?.mark?.line === "number" ? err.mark.line : undefined;
  const location = zeroLine !== undefined ? `, line ${zeroLine + 1}` : "";
  const reason =
    typeof err?.reason === "string" ? err.reason : typeof err?.message === "string" ? (err.message.split(/\r?\n/)[0] ?? String(doc.error)) : String(doc.error);
  if (reason === "duplicated mapping key") {
    const lines = text.split(/\r?\n/);
    const offendingLine = zeroLine !== undefined ? (lines[zeroLine] ?? "") : "";
    const match = KEY_AT_LINE.exec(offendingLine);
    const keyPhrase = match?.[1] ? `${match[1]} is` : "a key is";
    return `${file}${location}: ${keyPhrase} set twice`;
  }
  return `${file}${location} does not parse: ${reason}`;
}

/**
 * Why a config file does not parse - its line and what YAML says, a key set twice among them - or undefined when it
 * parses or is not there. turri reads a config that does not parse as empty, every setting at its default - but a
 * person's chat never on pi's own choice of model (`chatHarnessModel`) - and regenerates nothing with it: said, never
 * silently.
 */
export function configFileProblem(path: string): string | undefined {
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(path);
  } catch {
    return undefined;
  }
  if (!stat.isFile()) return undefined;
  let content: string;
  try {
    content = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  return configTextProblem(basename(path), content);
}

/** The config files of a project folder that do not parse - config.turri.yaml and each module's own - each with why. */
export function configProblems(root: string): Array<{ file: string; text: string }> {
  const problems: Array<{ file: string; text: string }> = [];
  const globalPath = globalConfigFile();
  const globalProb = configFileProblem(globalPath);
  if (globalProb) {
    const shown = `the global ${shownGlobalConfigFile()}`;
    const base = basename(globalPath);
    const replaced = globalProb.startsWith(base) ? `${shown}${globalProb.slice(base.length)}` : globalProb;
    problems.push({ file: shown, text: replaced });
  }
  const legacy = usesLegacyConfig(root);
  const files = namesIn(root)
    .filter((name) => SCANNED_FILES.test(name) || (legacy && name === LEGACY_CONFIG_FILE))
    .sort();
  for (const name of files) {
    const prob = configFileProblem(join(root, name));
    if (prob) problems.push({ file: name, text: prob });
  }
  return problems;
}

/** Why a project's config does not parse, in a sentence for a refusal - undefined when every file of it parses. */
export function brokenConfig(root: string): string | undefined {
  const problems = configProblems(root);
  if (problems.length === 0) return undefined;
  const joined = problems.map((p) => p.text).join("; ");
  return `${joined}. A config that does not parse is read as empty: none of it would apply - not the models, not conformance tests, no other setting - and turri would run on its defaults and pi's. Fix it - each key set once - then ask again.`;
}

/**
 * Why an agent may not write `text` to `path`, when it is a config.turri*.yaml and the text would not parse - an edit
 * that cut a comment line in two, a key indented under another - or undefined. A config that does not parse is read as
 * empty, so one that parses - `before`, the file as it is - is never written so: the agent is told what is wrong and
 * puts it right, the file as it was. One that does not parse already may be, while it is put right.
 */
export function configWriteRefusal(path: string, text: string, before: string | undefined = textIfThere(path)): string | undefined {
  const file = basename(path);
  if (!GUARDED_FILES.test(file)) return undefined;
  if (before !== undefined && configTextProblem(file, before) !== undefined) return undefined;
  const problem = configTextProblem(file, text);
  if (!problem) return undefined;
  return `${problem} - so nothing was written, and ${file} is as it was. A config that does not parse is read as empty: none of it would apply. Set each key once, in a line of its own, and keep every comment line whole.`;
}

/**
 * A config.turri*.yaml about to be changed by a tool that writes it itself - pi's edit: what it is now, and the check
 * made once the tool has run, which puts the file back when the tool left it not parsing and says why
 * (`configWriteRefusal`), or is undefined.
 */
export function configEditGuard(path: string): () => string | undefined {
  const file = basename(path);
  if (!GUARDED_FILES.test(file)) return () => undefined;
  const before = textIfThere(path);
  return () => {
    const after = textIfThere(path);
    if (after === undefined || after === before) return undefined;
    const refusal = configWriteRefusal(path, after, before);
    if (!refusal) return undefined;
    if (before !== undefined) {
      writeFileSync(path, before, "utf8");
    } else {
      rmSync(path, { force: true });
    }
    return refusal;
  };
}

function extractChatFragment(content: string): string | undefined {
  const lines = content.split(/\r?\n/);
  const kept: string[] = [];
  const seen = new Set<string>();
  let keeping = false;
  for (const line of lines) {
    const match = TOP_LEVEL_KEY.exec(line);
    if (match?.[1]) {
      const norm = match[1].replace(/_/g, "-");
      if (norm === "harness-model" || norm === "models") {
        if (seen.has(norm)) return undefined;
        seen.add(norm);
        keeping = true;
        kept.push(line);
      } else {
        keeping = false;
      }
      continue;
    }
    if (BLOCK_BOUNDARY.test(line)) {
      keeping = false;
      continue;
    }
    if (keeping) kept.push(line);
  }
  return kept.join("\n");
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
  if (!problem) {
    const modelId = formatModelChoice(projectModels(readProjectConfig(root)).harness);
    return modelId !== undefined ? { modelId } : {};
  }
  let content: string;
  try {
    content = readFileSync(file, "utf8");
  } catch {
    return { problem };
  }
  const fragment = extractChatFragment(content);
  if (fragment === undefined) return { problem };
  const doc = parseConfigDocument(fragment);
  if (doc.kind === "invalid" || doc.kind === "non-mapping") return { problem };
  const raw = doc.kind === "mapping" ? doc.values : {};
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    normalized[key.replace(/_/g, "-")] = value;
  }
  const partial = withSessionOverrides(root, {
    harnessModel: modelChoice(normalized["harness-model"]),
    models: modelsSetting(normalized.models),
  });
  const modelId = formatModelChoice(projectModels(partial).harness);
  return modelId !== undefined ? { modelId, problem } : { problem };
}

/**
 * The keys of the project's own config files - config.turri.yaml and each module's - that turri reads nothing of: a setting
 * turri no longer has (`test-advisor`), or one misspelt. Said as turri starts, so a setting the person thinks is on is
 * not silently ignored. config.yaml is left out: it may be another tool's, with keys of its own.
 */
export function unknownConfigKeys(root: string): Array<{ file: string; keys: string[] }> {
  const result: Array<{ file: string; keys: string[] }> = [];
  const files = namesIn(root)
    .filter((name) => SCANNED_FILES.test(name))
    .sort();
  for (const name of files) {
    const mapped = readConfigMapping(join(root, name));
    if (!mapped) continue;
    const unknown = Object.keys(mapped.values).filter((key) => !readsConfigKey(key));
    if (unknown.length > 0) result.push({ file: name, keys: unknown });
  }
  return result;
}

/**
 * The banner's lines for the project's config files: each key turri renamed in them this process, each old name left
 * beside its new one - doing nothing - and each file with keys turri does not read.
 */
function brokenConsequence(file: string, chatModelId: string | undefined): string {
  const modMatch = MODULE_FILE.exec(file);
  if (modMatch?.[1]) {
    return `nothing is regenerated, and module ${modMatch[1]} is read with ${CONFIG_FILE}'s settings alone`;
  }
  if (chatModelId) {
    return `nothing is regenerated, every other setting is at its default, and the chat talks to ${chatModelId}, the harness-model the file still names for certain, so it can put the file right`;
  }
  return "nothing is regenerated, every other setting is at its default, and the chat sends nothing, as the file names no harness-model for certain - put it right by hand";
}

function redundantBannerLines(root: string): ConfigLine[] {
  const lines: ConfigLine[] = [];
  const files = namesIn(root)
    .filter((name) => SCANNED_FILES.test(name))
    .sort();
  for (const name of files) {
    const mapped = readConfigMapping(join(root, name));
    if (!mapped) continue;
    for (const [from, to] of Object.entries(RENAMED_KEYS)) {
      if (from in mapped.values && to in mapped.values) {
        lines.push({
          kind: "old-beside-new",
          file: name,
          text: `${name} has ${from}, the old name of ${to}, which it sets too: ${from} does nothing - take it out.`,
        });
      }
    }
  }
  return lines;
}

function unknownBannerLines(root: string): ConfigLine[] {
  return unknownConfigKeys(root).map((entry) => {
    const plural = entry.keys.length > 1;
    const noun = plural ? "keys" : "a key";
    const verb = plural ? "they do" : "it does";
    const pronoun = plural ? "them" : "it";
    return {
      kind: "unknown",
      file: entry.file,
      text: `${entry.file} has ${noun} turri does not read - ${entry.keys.join(", ")}: no setting turri has, so ${verb} nothing. Take ${pronoun} out, or see docs/config.md for the spelling.`,
    };
  });
}

/**
 * The banner's lines for the project's config files: each key turri renamed in them this process, each old name left
 * beside its new one - doing nothing - and each file with keys turri does not read.
 */
export function configLines(root: string): ConfigLine[] {
  const renamed = renameOldKeys(root);
  const problems = configProblems(root);
  const chat = problems.length > 0 ? chatHarnessModel(root) : undefined;
  const broken: ConfigLine[] = problems.map((prob) => ({
    kind: "broken",
    file: prob.file,
    text: `${prob.text} - so none of ${prob.file} applies: ${brokenConsequence(prob.file, chat?.modelId)}. Set each key once.`,
  }));
  const renamedLines: ConfigLine[] = renamed.map((item) => ({
    kind: "renamed",
    file: item.file,
    text: `${item.file}: ${item.from} is called ${item.to} now - turri renamed it there, its value kept.`,
  }));
  return [...broken, ...renamedLines, ...redundantBannerLines(root), ...unknownBannerLines(root)];
}
