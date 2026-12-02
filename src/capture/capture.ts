import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { CONFIG_FILE, CONFIG_KEYS, configFileProblem, projectConfigFile, splitModelSpec } from "../config.ts";
import { currentValue, shownValue, withSetting } from "../config-edit.ts";
import { quickStartForCapture } from "../init-config.ts";
import { renderPrompt } from "../prompts.ts";
import { isProjectDir, slashed } from "../regenerate/paths.ts";
import { accountedFor, mapCodebase, mapSummary, mapText, MODULE_LINES, SLICE_LINES, type CodeMap } from "./map.ts";

/**
 * Capture: an existing codebase, whole, written down as ***plain in a project of its own - `<codebase>/plain` - by the
 * chat's own agent (docs/capture.md). The harness does what needs no model: it makes the project and its config, maps the
 * codebase with Tree-sitter (map.ts) and briefs the agent with what must hold and when it is done; how - what it reads,
 * what it plans, whether writers help it - is the agent's, its working files on disk so a capture stopped goes on from them.
 */

/** Where a capture keeps its working files - the map, the report, and whatever the agent keeps - in the project it writes. */
export const CAPTURE_WORK_DIR = join(".turri", "capture");

/** The map in the working folder, as the agent reads it, and as data beside it: what capture_coverage reads. */
const MAP_TEXT = "map.md";
const MAP_DATA = "map.json";

export interface CaptureTarget {
  /** The codebase captured. */
  root: string;
  /** The project the ***plain goes into: `<root>/plain` unless `--into` names another. */
  plainDir: string;
}

/** `/capture [path] [--into <folder>]`, read: the codebase and where its ***plain goes - or what is wrong with the words. */
export function captureTarget(args: string, cwd: string): CaptureTarget | { problem: string } {
  const words = args.trim() === "" ? [] : args.trim().split(/\s+/);
  let path: string | undefined;
  let into: string | undefined;
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at]!;
    if (word === "--into") {
      into = words[at + 1];
      at += 1;
      if (into === undefined) return { problem: "--into names the folder the ***plain goes into: /capture [path] [--into <folder>]." };
    } else if (word.startsWith("--into=")) into = word.slice("--into=".length);
    else if (path === undefined) path = word;
    else return { problem: `capture takes one path, and was given ${path} and ${word}: /capture [path] [--into <folder>].` };
  }
  const root = resolve(cwd, path ?? ".");
  return { root, plainDir: into !== undefined ? resolve(cwd, into) : join(root, "plain") };
}

/** Whether `plainDir` holds a capture started before: it goes on from what is there. */
export function captureGoesOn(plainDir: string): boolean {
  return existsSync(join(plainDir, CAPTURE_WORK_DIR));
}

/** Why the codebase cannot be captured into `plainDir`, or undefined when it can - a capture started before goes on. */
export function captureRefusal(target: CaptureTarget, configFrom: string): string | undefined {
  const { root, plainDir } = target;
  if (!existsSync(root) || !statSync(root).isDirectory()) return `${root} is not a folder. Nothing was started.`;
  if (existsSync(plainDir) && !statSync(plainDir).isDirectory()) return `${plainDir} is a file: capture writes its ***plain into a folder of its own. Nothing was started.`;
  if (resolve(plainDir) === resolve(root)) return `The ***plain goes into a folder of its own, never the codebase's own folder: name another with --into. Nothing was started.`;
  if (existsSync(plainDir) && !captureGoesOn(plainDir)) {
    const held = readdirSync(plainDir).filter((entry) => entry !== ".turri" && entry !== ".DS_Store");
    if (held.length > 0) return `${plainDir} holds ${held.slice(0, 3).join(", ")}${held.length > 3 ? ", ..." : ""} and no capture of turri's: capture writes its ***plain into a folder of its own - name another with --into. Nothing was started.`;
  }
  const config = configInUse(configFrom);
  const problem = config !== undefined ? configFileProblem(config) : undefined;
  if (problem !== undefined && !existsSync(join(plainDir, CONFIG_FILE))) {
    return `${problem} (${config}). A capture starts from the config in use - its models among it - and this one does not parse: fix it, then capture again. Nothing was started.`;
  }
  return undefined;
}

/** The config file in use for a folder: the nearest folder upwards that is a project's, its config.turri.yaml - or none. */
export function configInUse(dir: string): string | undefined {
  for (let at = resolve(dir); ; at = dirname(at)) {
    if (isProjectDir(at)) {
      const file = join(at, projectConfigFile(at));
      return existsSync(file) ? file : undefined;
    }
    if (dirname(at) === at) return undefined;
  }
}

/** The keys of a config in use that name the original project's own things: never carried into a capture. */
const ORIGINAL_ONLY = [CONFIG_KEYS.module, CONFIG_KEYS.testDir, CONFIG_KEYS.baseFolder, CONFIG_KEYS.unittestsScript, CONFIG_KEYS.conformanceTestsScript, CONFIG_KEYS.prepareEnvironmentScript];

/**
 * The captured project's first config. It starts as the config in use where the capture was started - the person's models,
 * thinking, reviews, limits - so the capture's agents and every pulse after it run as they chose, without what belongs to the
 * original project alone: its module, testing scripts, base folder and test folder. With none in use, init-config's. Then
 * conformance tests on, and the models the session was opened with over the file's.
 */
export async function captureConfig(source: string | undefined, given: { harnessModel?: string; codingModel?: string }): Promise<string> {
  const carried = source !== undefined && existsSync(source) ? readFileSync(source, "utf8") : "";
  let text = carried || (await quickStartForCapture(splitModelSpec(given.harnessModel).model, splitModelSpec(given.codingModel).model));
  for (const key of ORIGINAL_ONLY) text = withSetting(text, key, undefined);
  text = withSetting(text, CONFIG_KEYS.conformanceTests, true);
  // Where the setting takes effect: under models: when that role's entry overrides the top-level key.
  for (const [role, key, value] of [["chat", CONFIG_KEYS.harnessModel, given.harnessModel], ["coding", CONFIG_KEYS.codingModel, given.codingModel]] as const) {
    if (value === undefined || value === "") continue;
    const target = currentValue(text, `models.${role}`) !== undefined ? `models.${role}` : key;
    if (shownValue(currentValue(text, target)) !== value) text = withSetting(text, target, value);
  }
  const header = [
    "# Written by turri capture.",
    ...(carried !== "" ? [`# It started as the config in use where the capture was started - ${source} - without what was that project's own:`, "# its module, testing scripts, base folder and test folder."] : []),
    "# Every key is in turri's docs/config.md.",
  ];
  return `${header.join("\n")}\n${text.replace(/^\s*\n/, "")}`;
}

export interface PreparedCapture extends CaptureTarget {
  /** A capture started before, gone on with. */
  goesOn: boolean;
  map: CodeMap;
}

/**
 * The project a capture writes, made ready for its agent: the folder, its config - written once, never over one there -
 * a .gitignore, the working folder, and the codebase's map written into it, as the agents read it and as data.
 */
export async function prepareCapture(target: CaptureTarget, options: { configFrom: string; harnessModel?: string; codingModel?: string }): Promise<PreparedCapture> {
  const { root, plainDir } = target;
  const goesOn = captureGoesOn(plainDir);
  const work = join(plainDir, CAPTURE_WORK_DIR);
  mkdirSync(work, { recursive: true });
  const configFile = join(plainDir, CONFIG_FILE);
  if (!existsSync(configFile)) {
    writeFileSync(
      configFile,
      await captureConfig(configInUse(options.configFrom), {
        ...(options.harnessModel !== undefined ? { harnessModel: options.harnessModel } : {}),
        ...(options.codingModel !== undefined ? { codingModel: options.codingModel } : {}),
      }),
    );
  }
  const gitignore = join(plainDir, ".gitignore");
  if (!existsSync(gitignore)) writeFileSync(gitignore, "plain_modules/**/.plaingit/\ndist/\n");
  const map = await mapCodebase(root, [plainDir]);
  writeFileSync(join(work, MAP_TEXT), `${mapText(map)}\n`);
  writeFileSync(join(work, MAP_DATA), `${JSON.stringify(map)}\n`);
  return { root, plainDir, goesOn, map };
}


/** What the chat's agent is told to do: the capture's brief, with the map's summary. */
export function captureBrief(prepared: PreparedCapture, options: { unattended: boolean }): string {
  const { root, plainDir, map } = prepared;
  return renderPrompt("capture/capture", {
    root,
    plainDir,
    work: join(plainDir, CAPTURE_WORK_DIR),
    map: mapSummary(map),
    moduleLines: String(MODULE_LINES),
    sliceLines: String(SLICE_LINES),
    goesOn: prepared.goesOn,
    unattended: options.unattended,
  });
}

/** What the person is told as a capture starts. */
export function captureStartedText(prepared: PreparedCapture): string {
  const { root, plainDir, map } = prepared;
  const code = map.files.filter((file) => file.kind === "code").length;
  return `${prepared.goesOn ? "Going on with the capture of" : "Capturing"} ${root} - ${code} code files, ${map.lines.code} lines of code - into ${plainDir}. The chat's agent captures it from a map of the code, with writers for its parts if it wants them; its working files are in ${join(plainDir, CAPTURE_WORK_DIR)}.`;
}

/** The Markdown files in a folder, at any depth. */
function markdownFiles(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return markdownFiles(path);
    return entry.name.endsWith(".md") ? [path] : [];
  });
}

/**
 * How much of the code a capture accounts for, from the map made as it started: the definitions and lines the capture's
 * working files do not name yet - every Markdown file in its working folder but the map, or the files and folders
 * `files` names there. Which files the agent keeps, and how it names the code in them, is its own.
 */
export function captureCoverage(plainDir: string, files?: string[]): string {
  const work = join(plainDir, CAPTURE_WORK_DIR);
  let map: CodeMap;
  try {
    map = JSON.parse(readFileSync(join(work, MAP_DATA), "utf8")) as CodeMap;
  } catch {
    return `There is no map of the codebase in ${work}: run /capture again on the codebase to make one.`;
  }
  const notFound: string[] = [];
  const chosen = (files ?? []).length === 0
    ? markdownFiles(work).filter((file) => file !== join(work, MAP_TEXT))
    : files!.flatMap((path) => {
        const full = resolve(work, path);
        try {
          return statSync(full).isDirectory() ? markdownFiles(full) : [full];
        } catch {
          notFound.push(path);
          return [];
        }
      });
  const lost = notFound.length > 0 ? [`Not found in ${work}: ${notFound.join(", ")}.`] : [];
  if (chosen.length === 0) return [...lost, `No working file in ${work} names any code yet: name it as \`path\` or \`path:start-end\`.`].join("\n");
  const text = chosen.map((file) => {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return "";
    }
  }).join("\n");
  const names = chosen.map((file) => slashed(relative(work, file)));
  const title = `Named in ${names.length === 1 ? "1 working file" : `${names.length} working files`} (${names.slice(0, 8).join(", ")}${names.length > 8 ? `, and ${names.length - 8} more` : ""})`;
  const { lines, total, missing, more } = accountedFor(text, map);
  if (missing.length === 0 && lines === total) return [...lost, `${title}: all ${total} lines of code.`].join("\n");
  if (missing.length === 0) return [...lost, `${title}: ${lines} of ${total} lines of code - what is left is in no definition, and short: imports, blank lines.`].join("\n");
  return [...lost, `${title}: ${lines} of ${total} lines of code. Not yet:`, ...missing.map((entry) => `- ${entry}`), ...(more > 0 ? [`- and ${more} files more`] : [])].join("\n");
}
