import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ask, BEGIN, createExecutor } from "../agent/index.ts";
import { renderPrompt } from "../project/index.ts";
import { reportActivity } from "../ledger/index.ts";
import { confinedTools } from "../agent/index.ts";
import { record } from "../ledger/index.ts";
import { isWithin, slashed } from "../project/index.ts";
import { chooseTests, walledOff, type BuildInto } from "../project/index.ts";
import { listFiles } from "../agent/index.ts";

/**
 * Where a `build-into:` folder's conformance tests go (docs/regenerating.md): the folder is the person's application,
 * laid out its own way, so a read-only agent chooses, once, before the first are written - and the harness checks its
 * choice: inside the folder, outside the ***plain project and the folder's `.git`, a folder of its own, new or empty,
 * and one the unit testing script does not name. Kept in the place's state from then on (place.ts).
 */

/** How many tool calls the chooser may make: it reads a little of the layout, and chooses. */
const CHOOSER_CALLS = 30;
/** The files of the folder shown to it, at most. */
const FILES_SHOWN = 300;
/** Where the tests go when no agent chose one that holds: a folder of their own at the top. */
export const FALLBACK_TESTS_FOLDER = "conformance_tests";

/** Why a folder cannot hold a place's conformance tests - or nothing, when it can. */
export function testsFolderRefusal(place: BuildInto, folder: string, unitScript?: string): string | undefined {
  const given = folder.trim();
  if (given === "" || isAbsolute(given)) return "Give the folder by a relative path from the codebase, as `tests/conformance`.";
  const at = resolve(place.code, given);
  if (!isWithin(at, place.code) || at === place.code) return `${given} is not a folder inside the codebase: give one in it.`;
  const { closed, readOnly } = walledOff([place.code]);
  if ([...closed, ...readOnly].some((dir) => isWithin(at, dir) || isWithin(dir, at))) return `${given} holds, or is in, the ***plain project, turri's .turri or the codebase's own .git: choose a folder of the code's.`;
  if (existsSync(at) && (!statSync(at).isDirectory() || listFiles(at).length > 0 || readdirSync(at).length > 0)) return `${given} is not empty: the conformance tests get a folder of their own, new or empty.`;
  const name = slashed(given).replace(/^\.\//, "").replace(/\/$/, "");
  if (unitScript !== undefined && unitScript.includes(name)) return `The unit testing script names ${name}: its tests would be run as unit tests. Choose one it does not run.`;
  return undefined;
}

/** A folder that holds, when the chooser gave none: `conformance_tests`, or with a number after it when that is taken. */
function fallbackFolder(place: BuildInto, unitScript?: string): string {
  for (let n = 1; ; n++) {
    const folder = n === 1 ? FALLBACK_TESTS_FOLDER : `${FALLBACK_TESTS_FOLDER}_${n}`;
    if (testsFolderRefusal(place, folder, unitScript) === undefined) return folder;
  }
}

export interface ChooseTestsFolderOptions {
  place: BuildInto;
  /** The project's unit testing script, when it has one: what it runs is no place for them. */
  unitScript?: string;
  model?: string;
  label: string;
  onDelta?: (delta: string) => void;
}

/** Choose, check and record where a place's conformance tests go; the folder chosen, absolute. */
export async function chooseTestsFolder(options: ChooseTestsFolderOptions): Promise<string> {
  const { place } = options;
  const script = options.unitScript !== undefined && existsSync(options.unitScript) ? readFileSync(options.unitScript, "utf8") : undefined;
  let chosen: { folder: string; why: string } | undefined;
  const submit = defineTool({
    name: "submit_tests_folder",
    label: "Submit the conformance tests' folder",
    description: "Say where the codebase's conformance tests go: a folder by path from the codebase, and why. Call this once; a folder that cannot hold them is refused with why, and you choose again.",
    executionMode: "sequential",
    parameters: Type.Object({
      folder: Type.String({ description: "The folder, by path from the codebase - `tests/conformance`" }),
      why: Type.String({ description: "In one line, why there" }),
    }),
    async execute(_id, params) {
      const given = params as { folder: string; why: string };
      const refused = testsFolderRefusal(place, given.folder, script);
      if (refused !== undefined) return { content: [{ type: "text" as const, text: refused }], details: {} };
      chosen = given;
      return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;
  const files = listFiles(place.code);
  const fence = confinedTools({ workdir: place.code, read: [place.code], write: [], noBash: true });
  try {
    const session = await createExecutor({
      cwd: place.code,
      customTools: [submit, ...fence.tools],
      tools: [...fence.names, "submit_tests_folder"],
      ...(options.model !== undefined ? { model: options.model } : {}),
      label: `${options.label} tests folder`,
      // A planning call, once a codebase: where its conformance tests belong in its layout.
      role: "planner",
      system: fence.note,
      task: renderPrompt("regenerate/tests-folder", {
        code: place.code,
        files: files.length === 0 ? "(none)" : `${files.slice(0, FILES_SHOWN).join("\n")}${files.length > FILES_SHOWN ? `\n… and ${files.length - FILES_SHOWN} more` : ""}`,
        hasScript: script !== undefined,
        script: script ?? "",
      }),
      budget: { calls: CHOOSER_CALLS, finish: ["submit_tests_folder"] },
    });
    try {
      await ask(session, BEGIN, options.onDelta);
      if (chosen === undefined) await ask(session, renderPrompt("regenerate/tests-folder-none"), options.onDelta);
    } finally {
      session.dispose();
    }
  } catch (error) {
    // Choosing is a help, not a gate: with no choice, the tests get a folder of their own.
    reportActivity(`  the conformance tests' folder could not be chosen (${error instanceof Error ? error.message : String(error)}) - ${FALLBACK_TESTS_FOLDER} instead`);
  }
  const folder = chosen?.folder.trim().replace(/[\\/]+$/, "") ?? fallbackFolder(place, script);
  const at = chooseTests(place, folder);
  record({ kind: "tests.folderChosen", folder: slashed(folder), ...(chosen !== undefined ? { why: chosen.why.slice(0, 300) } : {}) }, { project: place.project, module: place.code.split(sep).pop() ?? "" });
  reportActivity(`  the conformance tests go in ${slashed(folder)}${chosen !== undefined ? ` - ${chosen.why.trim()}` : ""}`);
  return at;
}
