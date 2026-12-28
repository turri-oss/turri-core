import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import {
  agentsFileIn,
  checkModules,
  CONFIG_FILE,
  CONFIG_KEYS,
  configFileProblem,
  configModuleFor,
  configProblems,
  conformanceTestsOn,
  currentValue,
  agentTestingFor,
  findTestScripts,
  isProjectDir,
  isWithin,
  projectConfigFile,
  projectSources,
  readProjectConfig,
  shownValue,
  slashed,
  parseModelChoice,
  testingScriptSkill,
  turriDirOf,
  withKeysTurriReads,
  withSetting,
  writeSetting,
  type AgentsFile,
  type PulseMode,
} from "../project/index.ts";
import { quickStartForCapture } from "../models/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import { accountedFor, mapCodebase, mapSummary, mapText, SLICE_LINES, type CodeMap } from "./map.ts";
import { capturedCodebase, capturePieces, choosePiece, keepPiece, pieceFolder, pieceName, pieceRequestFile, type CapturePiece } from "./pieces.ts";
import { forgetProgress, startedProgress } from "./progress.ts";

/**
 * Capture: an existing codebase written down as ***plain in a project of its own - `<codebase>/plain` - by the chat's own
 * agent (docs/capture.md): whole, or piece by piece, each piece what the person asked for in their words, with a guide if
 * they gave one, built on the pieces before (pieces.ts). The harness does what needs no model: it makes the project and
 * its config, maps the codebase with Tree-sitter (map.ts) and briefs the agent with what must hold and when it is done;
 * how - what it reads, what it plans, whether writers help it - is the agent's, its working files on disk so a capture
 * stopped goes on from them.
 */

/**
 * Where a capture keeps its working files - the map, the report, and whatever the agent keeps: `capture/` in the own
 * `.turri` of the project it writes (`turriDirOf`).
 */
export function captureWorkDir(plainDir: string): string {
  return join(turriDirOf(plainDir), "capture");
}

/** The map in the working folder, as the agent reads it, and as data beside it: what capture_coverage reads. */
const MAP_TEXT = "map.md";
const MAP_DATA = "map.json";

export interface CaptureTarget {
  /** The codebase captured. */
  root: string;
  /** The project the ***plain goes into: `<root>/plain` unless `--into` names another. */
  plainDir: string;
  /** What to capture, in the person's words - a piece of the codebase; none for the whole of it, or the rest. */
  what?: string;
  /** The guide the person gave with `--guide`: the file as they named it, and where it is. */
  guide?: { file: string; path: string };
}

const CAPTURE_USAGE = "/capture [path] [what to capture, in your words] [--guide <file>] [--into <folder>]";

/** The options /capture takes, each with the value it names. */
const CAPTURE_OPTIONS = { "--into": "the folder the ***plain goes into", "--guide": "a file of guidance for the capture" } as const;
type CaptureOption = keyof typeof CAPTURE_OPTIONS;

/**
 * The folder a project builds into (`build-into:`, docs/regenerating.md#building-into-a-folder), by its own config - none
 * when `dir` is no project, or one that builds into none. A project that builds into a codebase is where a capture of that
 * codebase is written: the ***plain its code is regenerated from, in place.
 */
export function builtInto(dir: string): string | undefined {
  if (!isProjectDir(dir)) return undefined;
  try {
    const named = readProjectConfig(dir).buildInto;
    return named !== undefined && named !== "" ? resolve(dir, named) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * When `dir` is inside a codebase that an existing project above it (`<root>/plain` or `<root>`) already captures from or
 * builds into - and not inside that project itself - return that codebase and project: a subfolder of a codebase with its
 * own project is a piece of that codebase, captured into its project, never a new `<subfolder>/plain`.
 */
function owningProjectOf(dir: string): { root: string; plainDir: string } | undefined {
  const target = resolve(dir);
  const home = resolve(homedir());
  for (let up = dirname(target); up !== dirname(up) && up !== home; up = dirname(up)) {
    for (const candidate of [join(up, "plain"), up]) {
      if (!isProjectDir(candidate)) continue;
      const project = resolve(candidate);
      if (isWithin(target, project)) continue;
      const of = capturedCodebase(project) ?? builtInto(project);
      if (of === undefined) continue;
      const root = resolve(of);
      if (isWithin(target, root)) return { root, plainDir: project };
    }
  }
  return undefined;
}

/**
 * `/capture [path] [what to capture] [--guide <file>] [--into <folder>]`, read: the codebase, where its ***plain goes, what
 * of it to capture and the guide - or what is wrong with the words. The codebase is the first word when it is written as
 * a path - `.`, `..`, or with a slash in it: `./app`, `../app`, `/work/app` - so a word of what to capture is never taken
 * for a folder; the rest, as the person wrote it, is what to capture. With no path, it is `cwd` - or, when `cwd` is a
 * project of a codebase, `codebase`: the one a capture that wrote it is of, or the one it builds into (`build-into:`).
 * A path inside `codebase` (such as `/capture ../src/sp_ui/sandworm` or `/capture src/sp_ui/sandworm` from `plain/`) is a
 * piece of `codebase` captured into that project, never a new `<subfolder>/plain`.
 */
export function captureTarget(args: string, cwd: string, codebase?: string): CaptureTarget | { problem: string } {
  const words = [...args.matchAll(/\S+/g)].map((match) => ({ word: match[0], from: match.index, to: match.index + match[0].length }));
  const taken = new Set<number>();
  const given: Partial<Record<CaptureOption, string>> = {};
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at]!.word;
    const option = (Object.keys(CAPTURE_OPTIONS) as CaptureOption[]).find((name) => word === name || word.startsWith(`${name}=`));
    if (option === undefined) continue;
    taken.add(at);
    let value = word.length > option.length ? word.slice(option.length + 1) : undefined;
    if (value === undefined && words[at + 1] !== undefined) {
      value = words[at + 1]!.word;
      taken.add((at += 1));
    }
    if (value === undefined || value === "") return { problem: `${option} names ${CAPTURE_OPTIONS[option]}: ${CAPTURE_USAGE}.` };
    if (given[option] !== undefined) return { problem: `${option} is given twice: ${CAPTURE_USAGE}.` };
    given[option] = value;
  }
  const first = words.findIndex((_, at) => !taken.has(at));
  const path = first !== -1 && isWrittenAsPath(words[first]!.word) ? words[first]!.word : undefined;
  if (path !== undefined) taken.add(first);
  // What is left, as it was written: the person's words, with the options and the path taken out.
  let what = "";
  let from = 0;
  for (const at of [...taken].sort((a, b) => a - b)) {
    what += args.slice(from, words[at]!.from);
    from = words[at]!.to;
  }
  what = `${what}${args.slice(from)}`.replace(/[ \t]{2,}/g, " ").trim();
  const guide = given["--guide"];
  const withPiece = (root: string, plainDir: string, subpath?: string): CaptureTarget => {
    const piece = [subpath ?? "", what].filter((part) => part !== "").join(" ");
    return {
      root,
      plainDir,
      ...(piece !== "" ? { what: piece } : {}),
      ...(guide !== undefined ? { guide: { file: guide, path: resolve(cwd, guide) } } : {}),
    };
  };

  if (given["--into"] !== undefined) {
    const intoHere = path === undefined && codebase !== undefined;
    const root = intoHere ? resolve(codebase) : resolve(cwd, path ?? ".");
    return withPiece(root, resolve(cwd, given["--into"]));
  }

  const cwdDir = resolve(cwd);
  if (path === undefined) {
    if (codebase !== undefined) return withPiece(resolve(codebase), cwdDir);
    return withPiece(cwdDir, join(cwdDir, "plain"));
  }

  const fromCwd = resolve(cwdDir, path);
  if (codebase !== undefined) {
    const codebaseDir = resolve(codebase);
    if (fromCwd === codebaseDir) return withPiece(codebaseDir, cwdDir);
    if (isWithin(fromCwd, codebaseDir) && !isWithin(fromCwd, cwdDir)) {
      return withPiece(codebaseDir, cwdDir, slashed(relative(codebaseDir, fromCwd)));
    }
    if (!path.startsWith(".") && !isAbsolute(path)) {
      const fromCodebase = resolve(codebaseDir, path);
      if (isWithin(fromCodebase, codebaseDir) && !isWithin(fromCodebase, cwdDir)) {
        return withPiece(codebaseDir, cwdDir, slashed(relative(codebaseDir, fromCodebase)));
      }
    }
  }

  const owner = owningProjectOf(fromCwd);
  if (owner !== undefined) {
    return fromCwd === owner.root ? withPiece(owner.root, owner.plainDir) : withPiece(owner.root, owner.plainDir, slashed(relative(owner.root, fromCwd)));
  }

  return withPiece(fromCwd, join(fromCwd, "plain"));
}

/** A word written as a path: `.`, `..`, or one with a slash - or the OS's separator - in it. */
function isWrittenAsPath(word: string): boolean {
  return word === "." || word === ".." || word.includes("/") || word.includes(sep);
}

/**
 * Why the codebase cannot be captured into `plainDir`, or undefined when it can: a new or empty folder, a capture started
 * before - gone on with - or a project that builds into the codebase.
 */
export function captureRefusal(target: CaptureTarget, configFrom: string): string | undefined {
  const { root, plainDir } = target;
  if (!existsSync(root) || !statSync(root).isDirectory()) return `${root} is not a folder. Nothing was started.`;
  const captured = capturedCodebase(root);
  if (captured !== undefined) {
    return `${root} is the project a capture of ${captured} wrote, not a codebase: /capture there, with no path, goes on capturing ${captured} into it. Nothing was started.`;
  }
  const builds = builtInto(root);
  if (builds !== undefined) {
    return `${root} is a project that builds into ${builds} (build-into:), not a codebase: /capture there, with no path, captures ${builds} into it. Nothing was started.`;
  }
  if (target.guide !== undefined && !(existsSync(target.guide.path) && statSync(target.guide.path).isFile())) {
    return `--guide names a file of guidance for the capture, and ${target.guide.path} is not one. Nothing was started.`;
  }
  if (existsSync(plainDir) && !statSync(plainDir).isDirectory())
    return `${plainDir} is a file: capture writes its ***plain into a folder of its own. Nothing was started.`;
  if (resolve(plainDir) === resolve(root))
    return `The ***plain goes into a folder of its own, never the codebase's own folder: name another with --into. Nothing was started.`;
  // A project that builds into the codebase, or is captured from it, is where its capture goes, as it is: its config, and
  // any ***plain of the person's.
  const into = builtInto(plainDir);
  if (into !== undefined && resolve(into) !== resolve(root)) {
    return `${plainDir} builds into ${into} (build-into:), so a capture into it is of that codebase: /capture there with no path - or name another folder with --into. Nothing was started.`;
  }
  const from = capturedCodebase(plainDir);
  if (from !== undefined && resolve(from) !== resolve(root)) {
    return `${plainDir} is captured from ${from} (capture-from:), so a capture into it is of that codebase: /capture there with no path - or name another folder with --into. Nothing was started.`;
  }
  if (into === undefined && from === undefined && existsSync(plainDir) && !existsSync(captureWorkDir(plainDir))) {
    const held = readdirSync(plainDir).filter((entry) => entry !== ".turri" && entry !== ".DS_Store");
    if (held.length > 0)
      return `${plainDir} holds ${held.slice(0, 3).join(", ")}${held.length > 3 ? ", ..." : ""} and no capture of turri's: capture writes its ***plain into a folder of its own - name another with --into. Nothing was started.`;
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
const ORIGINAL_ONLY = [
  CONFIG_KEYS.module,
  CONFIG_KEYS.testDir,
  CONFIG_KEYS.baseFolder,
  CONFIG_KEYS.buildInto,
  CONFIG_KEYS.captureFrom,
  CONFIG_KEYS.unittestsScript,
  CONFIG_KEYS.conformanceTestsScript,
  CONFIG_KEYS.prepareEnvironmentScript,
];

/**
 * The captured project's first config. It starts as the config in use where the capture was started - the person's models,
 * thinking, reviews, limits - so the capture's agents and every pulse after it run as they chose, without what belongs to the
 * original project alone: its module, testing scripts, base folder, the folder it builds into and test folder, nor a key turri does not read, and an
 * old name of a renamed key under its new one. With none in use, init-config's. Then conformance tests on, and the models
 * the session was opened with over the file's.
 */
export async function captureConfig(
  source: string | undefined,
  given: { harnessModel?: string; codingModel?: string; conformance?: boolean; pulseMode?: PulseMode },
): Promise<string> {
  const carried = source !== undefined && existsSync(source) ? readFileSync(source, "utf8") : "";
  // Only what turri reads, under the names it reads them by: a key it renamed, or one it no longer has, would be said under
  // the captured project's banner from its first start.
  let text = withKeysTurriReads(carried || (await quickStartForCapture(parseModelChoice(given.harnessModel).model, parseModelChoice(given.codingModel).model)));
  for (const key of ORIGINAL_ONLY) text = withSetting(text, key, undefined);
  const conformance = given.conformance !== false;
  text = withSetting(text, CONFIG_KEYS.conformanceTests, conformance);
  if (!conformance) text = withSetting(text, CONFIG_KEYS.captureConformance, false);
  if (given.pulseMode !== undefined) text = withSetting(text, CONFIG_KEYS.pulseMode, given.pulseMode);
  // Where the setting takes effect: under models: when that role's entry overrides the top-level key.
  for (const [role, key, value] of [
    ["chat", CONFIG_KEYS.harnessModel, given.harnessModel],
    ["coding", CONFIG_KEYS.codingModel, given.codingModel],
  ] as const) {
    if (value === undefined || value === "") continue;
    const target = currentValue(text, `models.${role}`) !== undefined ? `models.${role}` : key;
    if (shownValue(currentValue(text, target)) !== value) text = withSetting(text, target, value);
  }
  const header = [
    "# Written by turri capture.",
    ...(carried !== ""
      ? [
          `# It started as the config in use where the capture was started - ${source} - without what was that project's own:`,
          "# its module, testing scripts, base folder, test folder and the codebases it builds into and is captured from.",
        ]
      : []),
    "# Every key is in turri's docs/config.md.",
  ];
  return `${header.join("\n")}\n${text.replace(/^\s*\n/, "")}`;
}

export interface PreparedCapture {
  /** The codebase captured. */
  root: string;
  /** The project the ***plain goes into. */
  plainDir: string;
  /** The piece of the codebase this /capture captures: what the person asked for, and its guide. */
  piece: CapturePiece;
  /** The pieces captured into the project before this one, in order - done, or stopped before they were. */
  earlier: CapturePiece[];
  /** A piece stopped before it was done, gone on with. */
  goesOn: boolean;
  /** Whether the plan an earlier run gave capture_progress is shown again - one it did not finish. */
  planKept: boolean;
  /** Whether the project builds into the codebase (`build-into:`): its code is regenerated there, in place. */
  buildsInto: boolean;
  /** Whether conformance (test reqs, testing scenarios, conformance testing script) is captured. Default: true. */
  conformance: boolean;
  /** The codebase's own AGENTS.md, when it has one. */
  agents?: AgentsFile;
  map: CodeMap;
}

/**
 * The project a capture writes, made ready for its agent: the folder, its config - written once, never over one there,
 * whose conformance tests are turned on - a .gitignore, the working folder, the piece this /capture captures kept there,
 * and the codebase's map - always the whole of it, whatever the piece - written into it, as the agents read it and as
 * data. A new piece starts with no plan.
 */
export async function prepareCapture(
  target: CaptureTarget,
  options: { configFrom: string; harnessModel?: string; codingModel?: string; conformance?: boolean; pulseMode?: PulseMode; now?: number },
): Promise<PreparedCapture> {
  const { root, plainDir } = target;
  const guide = target.guide !== undefined ? { file: target.guide.file, text: readFileSync(target.guide.path, "utf8") } : undefined;
  const chosen = choosePiece(
    capturePieces(plainDir),
    { ...(target.what !== undefined ? { what: target.what } : {}), ...(guide !== undefined ? { guide } : {}) },
    options.now,
  );
  const work = captureWorkDir(plainDir);
  mkdirSync(work, { recursive: true });
  keepPiece(plainDir, root, chosen);
  if (!chosen.goesOn) forgetProgress(plainDir);
  const configFile = join(plainDir, CONFIG_FILE);
  const conformance =
    options.conformance ??
    (existsSync(configFile) ? readProjectConfig(plainDir).captureConformance : undefined) ??
    readProjectConfig(options.configFrom).captureConformance ??
    true;
  if (!existsSync(configFile)) {
    writeFileSync(
      configFile,
      await captureConfig(configInUse(options.configFrom), {
        ...(options.harnessModel !== undefined ? { harnessModel: options.harnessModel } : {}),
        ...(options.codingModel !== undefined ? { codingModel: options.codingModel } : {}),
        ...(options.pulseMode !== undefined ? { pulseMode: options.pulseMode } : {}),
        conformance,
      }),
    );
  } else {
    if (conformance && readProjectConfig(plainDir).conformanceTests !== true) {
      // A capture's scenarios are run on the original, and are the conformance tests its code is regenerated against: on
      // in the project it writes - one there already, a project that builds into the codebase, kept as it is otherwise.
      writeSetting(plainDir, CONFIG_KEYS.conformanceTests, true);
    } else if (!conformance && readProjectConfig(plainDir).conformanceTests === true) {
      writeSetting(plainDir, CONFIG_KEYS.conformanceTests, false);
    }
    if (options.conformance === false) writeSetting(plainDir, CONFIG_KEYS.captureConformance, false);
    if (options.pulseMode !== undefined) writeSetting(plainDir, CONFIG_KEYS.pulseMode, options.pulseMode);
  }
  // The codebase the project is captured from, as its config says it: where /capture with no path captures from.
  if (readProjectConfig(plainDir).captureFrom === undefined) writeSetting(plainDir, CONFIG_KEYS.captureFrom, slashed(relative(plainDir, root)) || ".");
  const gitignore = join(plainDir, ".gitignore");
  if (!existsSync(gitignore)) writeFileSync(gitignore, "plain_modules/**/.plaingit/\ndist/\n");
  const map = await mapCodebase(root, [plainDir]);
  writeFileSync(join(work, MAP_TEXT), `${mapText(map)}\n`);
  writeFileSync(join(work, MAP_DATA), `${JSON.stringify(map)}\n`);
  writeBase(root, plainDir, map);
  const { piece, earlier, goesOn } = chosen;
  const into = builtInto(plainDir);
  const buildsInto = into !== undefined && resolve(into) === resolve(root);
  const agents = agentsFileIn(root);
  return {
    root,
    plainDir,
    piece,
    earlier,
    goesOn,
    planKept: startedProgress(root, plainDir).phases.length > 0,
    buildsInto,
    conformance,
    ...(agents !== undefined ? { agents } : {}),
    map,
  };
}

/** The base folder a capture writes in the project it captures into, as `base-folder:` names it. */
export const CAPTURE_BASE = "base";

/**
 * The base folder of a captured project, written by the harness, never by an agent: every file of the codebase the map
 * identifies as resources or development infrastructure, copied whole into `<plainDir>/base`
 * at the path it has, and named in `base-folder:`. Made again at each /capture, so it holds what the codebase holds
 * now: a file gone from the codebase goes from it too. A project whose `base-folder:` names another folder, or that
 * has a `base/` of its own no `base-folder:` names, is left as it is - that folder is the person's.
 */
export function writeBase(root: string, plainDir: string, map: CodeMap): void {
  const named = readProjectConfig(plainDir).baseFolder;
  const base = join(plainDir, CAPTURE_BASE);
  if (named === undefined ? existsSync(base) : slashed(named).replace(/\/$/, "") !== CAPTURE_BASE) return;
  rmSync(base, { recursive: true, force: true });
  mkdirSync(base, { recursive: true });
  for (const file of map.files) {
    if (file.kind !== "other" && file.kind !== "infrastructure") continue;
    const target = join(base, ...file.path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(root, ...file.path.split("/")), target);
  }
  if (named === undefined) writeSetting(plainDir, CONFIG_KEYS.baseFolder, CAPTURE_BASE);
}

/** What the chat's agent is told to do: the capture's brief - the piece, its guide, the pieces before it - with the map's summary. */
export function captureBrief(prepared: PreparedCapture, options: { unattended: boolean; chatCwd?: string }): string {
  const { root, plainDir, map, piece, earlier, agents } = prepared;
  const requested = piece.what !== undefined || piece.guide !== undefined;
  const agentsInContext = agents !== undefined && options.chatCwd !== undefined && isWithin(resolve(options.chatCwd), resolve(root));
  const hasAgents = agents !== undefined && !agentsInContext;
  return formatPrompt("capture/capture", {
    root,
    plainDir,
    work: captureWorkDir(plainDir),
    map: mapSummary(map),
    sliceLines: String(SLICE_LINES),
    goesOn: prepared.goesOn,
    planKept: prepared.planKept,
    buildsInto: prepared.buildsInto,
    agentTesting: readProjectConfig(plainDir).experimental?.agentTesting === true,
    conformance: prepared.conformance !== false,
    unattended: options.unattended,
    part: piece.what !== undefined,
    what: piece.what?.trim() ?? "",
    number: String(piece.number),
    rest: piece.what === undefined && earlier.length > 0,
    earlier: earlier.length > 0,
    pieces: earlier
      .map(
        (each) => `${each.number}. ${pieceName(each, earlier.slice(0, each.number - 1))} - ${each.done !== undefined ? "done" : "stopped before it was done"}`,
      )
      .join("\n"),
    guided: piece.guide !== undefined,
    guide: piece.guide?.text.trim() ?? "",
    guideFile: piece.guide?.file ?? "",
    agentsInContext,
    hasAgents,
    agentsFile: agents?.path ?? "",
    agents: hasAgents ? agents.content : "",
    requested,
    request: requested ? pieceRequestFile(plainDir, piece.number) : "",
    pieceFolder: pieceFolder(plainDir, piece.number),
  });
}

/** What the person is told as a capture starts: the piece, what it builds on, and the codebase counted. */
export function captureStartedText(prepared: PreparedCapture): string {
  const { root, plainDir, map, piece, earlier } = prepared;
  const code = map.files.filter((file) => file.kind === "code").length;
  const counted = `${code} code files, ${map.lines.code} lines of code`;
  const work = `its working files are in ${captureWorkDir(plainDir)}.`;
  const guided = piece.guide !== undefined ? `, with the guide ${piece.guide.file}` : "";
  if (earlier.length === 0 && piece.what === undefined) {
    return `${prepared.goesOn ? "Going on with the capture of" : "Capturing"} ${root} - ${counted} - into ${plainDir}${guided}. The chat's agent captures it from a map of the code, with writers for its parts if it wants them; ${work}`;
  }
  const name = piece.what !== undefined ? `"${pieceName(piece, earlier)}"` : pieceName(piece, earlier);
  const stopped = earlier.filter((each) => each.done === undefined).map((each) => `${each.number}, ${pieceName(each, earlier.slice(0, each.number - 1))}`);
  return [
    `${prepared.goesOn ? "Going on with" : "Capturing"} piece ${piece.number} of ${root} - ${name} - into ${plainDir}${guided}${earlier.length > 0 ? `, building on the piece${earlier.length === 1 ? "" : "s"} before it` : ""}.`,
    ...(stopped.length > 0 ? [`Stopped before it was done, and left as it was: piece ${stopped.join("; piece ")}.`] : []),
    `The chat's agent finds it from a map of the whole codebase - ${counted} - with writers for its parts if it wants them; ${work}`,
  ].join(" ");
}

/** The capture's report, in its working folder: the agent writes it, and the person is pointed to it. */
export function captureReportFile(plainDir: string): string {
  return join(captureWorkDir(plainDir), REPORT);
}

const REPORT = "report.md";

/**
 * What the first chat of a session opened in a captured project - `cwd` - is told, and shows: the capture's report as
 * it is - its summary, when the report cannot be read - and what next: after a piece the person named, how the capture
 * goes on from here.
 */
export function capturedText(cwd: string, summary: string): string {
  const file = captureReportFile(cwd);
  const pieces = capturePieces(cwd);
  const last = pieces.at(-1);
  const piece = last?.what !== undefined ? last : undefined;
  const next =
    piece !== undefined
      ? `The rest of ${capturedCodebase(cwd) ?? "the codebase"} is still to capture, and the capture goes on from here: /capture with what ` +
        "to capture next, in your words, captures the next piece, built on this one, and /capture alone the rest. /regenerate builds " +
        "what is captured so far, its first module first."
      : "The ***plain here is the source of truth now: /regenerate builds it, its first module first.";
  let report = "";
  try {
    report = readFileSync(file, "utf8").trim();
  } catch {
    /* none to show: the summary is told instead */
  }
  const done =
    piece !== undefined
      ? `Piece ${piece.number} of the capture that writes this project - ${pieceName(piece, pieces.slice(0, piece.number - 1))} - is done`
      : undefined;
  if (report === "") return `${done ?? "Capture finished"}: ${summary.trim()}\n\n${next}`;
  return `${done ?? "The capture that wrote this project is done"}. Its report, ${slashed(relative(cwd, file))}:\n\n${report}\n\n${next}`;
}

/**
 * How much older than the run a report written in it may look. A file's time is not the clock's: Linux stamps it from a
 * clock that can be a tick behind `Date.now()`, HFS+ keeps whole seconds and FAT two - so a report written as the run
 * starts can seem written before it. An earlier run's is older by the whole of a capture, minutes at the least.
 */
export const MTIME_SLACK_MS = 2_000;

/**
 * What a capture has yet to do before it is done, by what turri can check without a model - none when it is done: the
 * report written; every config file of the captured project parsing - read as empty otherwise, it would regenerate
 * nothing; every module parsing in its project, with no step of adding tests skipped; and the unit and conformance
 * testing scripts there for every module. Each item says what is wrong and what puts it right.
 */
export function captureUnfinished(plainDir: string, run: { since?: number } = {}): string[] {
  const left: string[] = [];
  const report = captureReportFile(plainDir);
  if (!existsSync(report) || readFileSync(report, "utf8").trim() === "") left.push(`There is no report: write ${report}.`);
  else if (run.since !== undefined && statSync(report).mtimeMs < run.since - MTIME_SLACK_MS)
    left.push(`The report in ${report} is an earlier run's: write this run's.`);
  // The project's own files: the person's global config, which is not the capture's, is said where it is read.
  for (const problem of configProblems(plainDir).filter((problem) => existsSync(join(plainDir, problem.file)))) {
    left.push(
      `${problem.text}: ${join(plainDir, problem.file)} is read as empty while it does not parse - fix it, each key set once and every comment line whole.`,
    );
  }
  const { modules } = projectSources(plainDir);
  if (modules.length === 0) return [...left, `${plainDir} holds no module: write the ***plain there.`];
  for (const result of checkModules(plainDir)) {
    const shown = slashed(relative(plainDir, result.file)) || result.file;
    if (!result.ok)
      left.push(`${shown} does not parse: ${[result.error, ...(result.problems ?? [])].filter((text) => text !== undefined && text !== "").join(" ")}`);
    for (const warning of result.warnings ?? []) left.push(`${shown}: ${warning}`);
  }
  return [...left, ...missingCaptureScripts(plainDir, modules)];
}

function missingCaptureScripts(plainDir: string, modules: string[]) {
  const left: string[] = [];
  // Each script once for the modules built with the same config file: a module's own, else the one of a module it requires.
  const asked = new Set<string>();
  for (const module of modules) {
    let configModule: string | undefined;
    try {
      configModule = configModuleFor(module);
    } catch {
      continue; // two config files among the modules it requires: its check above says so
    }
    if (agentTestingFor(module)) continue;
    const scripts = findTestScripts(plainDir, module);
    const kinds = conformanceTestsOn(module) ? (["unit", "conformance"] as const) : (["unit"] as const);
    for (const kind of kinds) {
      const key = `${kind}\0${configModule ?? ""}`;
      if (scripts[kind] !== undefined || asked.has(key)) continue;
      asked.add(key);
      const { skill, what } = testingScriptSkill(kind);
      const note = scripts.notes?.[kind];
      left.push(
        `There is no ${what} for ${slashed(relative(plainDir, module))}: cultivate ${skill}, plainFile ${module}.${note !== undefined ? ` ${note}` : ""}`,
      );
    }
  }
  return left;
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
 * working files do not name yet - every Markdown file in its working folder but the map and the pieces' requests, which
 * are the person's words, or the files and folders `files` names there - of all the code, or of the files and folders
 * `code` names in the codebase: a piece's. Which files the agent keeps, and how it names the code in them, is its own.
 */
export function captureCoverage(plainDir: string, files?: string[], code?: string[]): string {
  const work = captureWorkDir(plainDir);
  let map: CodeMap;
  try {
    map = JSON.parse(readFileSync(join(work, MAP_DATA), "utf8")) as CodeMap;
  } catch {
    return `There is no map of the codebase in ${work}: run /capture again on the codebase to make one.`;
  }
  const notFound: string[] = [];
  const requests = new Set(capturePieces(plainDir).map((piece) => pieceRequestFile(plainDir, piece.number)));
  const chosen = (
    (files ?? []).length === 0
      ? markdownFiles(work).filter((file) => file !== join(work, MAP_TEXT))
      : files!.flatMap((path) => {
          const full = resolve(work, path);
          try {
            return statSync(full).isDirectory() ? markdownFiles(full) : [full];
          } catch {
            notFound.push(path);
            return [];
          }
        })
  ).filter((file) => !requests.has(file));
  // The code asked about, by its names in the codebase: a file, or every file in a folder.
  const asked = (code ?? []).map((path) => posix.normalize(path.replace(/\\/g, "/")).replace(/^\.\/|\/$/g, "")).filter((path) => path !== "");
  const inScope = (path: string) => asked.length === 0 || asked.some((name) => name === "." || path === name || path.startsWith(`${name}/`));
  const unknown = asked.filter((name) => name !== "." && !map.order.some((path) => path === name || path.startsWith(`${name}/`)));
  if (asked.length > 0) map = { ...map, order: map.order.filter(inScope) };
  const lost = [
    ...(notFound.length > 0 ? [`Not found in ${work}: ${notFound.join(", ")}.`] : []),
    ...(unknown.length > 0
      ? [`No code of the codebase is in ${unknown.join(", ")}: \`code\` names its files and folders by their paths in it, as the map does.`]
      : []),
  ];
  if (chosen.length === 0) return [...lost, `No working file in ${work} names any code yet: name it as \`path\` or \`path:start-end\`.`].join("\n");
  const text = chosen
    .map((file) => {
      try {
        return readFileSync(file, "utf8");
      } catch {
        return "";
      }
    })
    .join("\n");
  const names = chosen.map((file) => slashed(relative(work, file)));
  const title = `Named in ${names.length === 1 ? "1 working file" : `${names.length} working files`} (${names.slice(0, 8).join(", ")}${names.length > 8 ? `, and ${names.length - 8} more` : ""})`;
  const { lines, total, missing, more } = accountedFor(text, map);
  const of = `lines of code${asked.length > 0 ? ` in ${asked.join(", ")}` : ""}`;
  if (missing.length === 0 && lines === total) return [...lost, `${title}: all ${total} ${of}.`].join("\n");
  if (missing.length === 0)
    return [...lost, `${title}: ${lines} of ${total} ${of} - what is left is in no definition, and short: imports, blank lines.`].join("\n");
  return [
    ...lost,
    `${title}: ${lines} of ${total} ${of}. Not yet:`,
    ...missing.map((entry) => `- ${entry}`),
    ...(more > 0 ? [`- and ${more} files more`] : []),
  ].join("\n");
}
