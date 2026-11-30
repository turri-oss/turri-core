import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { applyBedrockRegion } from "../bedrock-region.ts";
import { CONFIG_FILE, inheritModel, modelSpec, projectModels, readProjectConfig, roleModel } from "../config.ts";
import { slashed } from "../regenerate/paths.ts";
import { CaptureError } from "./answers.ts";
import { captureConfig, configInUse, configInUseProblem } from "./config.ts";
import { FLOW_STEPS, isFlowStep, runFlow, type FlowStep } from "./graph/flow.ts";
import { buildMap } from "./map.ts";
import { captureDefaults, type CaptureRole } from "./models.ts";
import { CaptureTracker, type CaptureStatus } from "./progress.ts";
import type { ScriptWriter } from "./scripts.ts";
import { captureDir, newState, readState, reportFile, saveState, type CaptureState } from "./state.ts";

/**
 * Capture: an existing codebase captured into ***plain, offline, into a folder of its own - `plain/` in the codebase by
 * default - after which the ***plain is worked on and the original abandoned (docs/capture.md).
 *
 * One pipeline, the graph capture (src/capture/graph/): the files sorted, carried and chunked; a card a chunk and the
 * edges between them; an overview by a tree of agents; the interface as data; features by reach over the graph; the
 * steward's checkpoints; modules by concern; the tests and docs linked; a writer a feature; coverage; each module read,
 * checked against the code and tried on the original; then the files. A small codebase collapses it - one chunk, one
 * card, no tree, no steward without a signal - rather than taking another path. Each result is kept in a file of its
 * own under the hash of its inputs, so a capture stopped part-way goes on from where it was.
 */

export { CaptureError };

export interface CaptureOptions {
  /** The codebase to capture. */
  root: string;
  /** Where the ***plain goes: `<root>/plain` unless given. */
  plainDir?: string;
  /** The harness model from which capture chooses its provider and default tiers. */
  model?: string;
  /** Written into the new project's config, when given. */
  harnessModel?: string;
  codingModel?: string;
  /** How many agents of one model start at once: they grow until the provider pushes back. */
  parallel?: number;
  signal?: AbortSignal;
  /** A line of progress: a step done, a checkpoint's fix. */
  progress?: (line: string) => void;
  /** Each change in where it is - its step, each agent at work and what it did last - for a live view. */
  watch?: (status: CaptureStatus) => void;
  /** Writes a part's testing script: turri's skill for it unless given. */
  writeScript?: ScriptWriter;
  /**
   * The folder whose config is in use where the capture was started - the chat's, the command line's: the captured
   * project's config starts as it (`capture/config.ts`). Without one it starts with the init-config defaults.
   */
  configFrom?: string;
  /** Stop after this step (`FLOW_STEPS`); a run after it goes on from there. */
  until?: string;
  /** Tasks to run again, by a part of their name - `card src/cli.py`, `writer add` - every other result read back. */
  again?: string[];
}

export interface CaptureResult {
  plainDir: string;
  reportFile: string;
  summary: string;
  modules: string[];
  specs: number;
  /** Features that could not be captured. */
  uncaptured: number;
  /** Modules the parser fails. */
  failing: number;
}

/** How many agents of one model start at once, unless told: more as they succeed. */
export const DEFAULT_PARALLEL = 8;

/** The output folder's state as it stands: nothing there, a capture to go on with, or something capture must not touch. */
export function plainDirState(plainDir: string): { kind: "empty" } | { kind: "resume"; state: CaptureState } | { kind: "finished" } | { kind: "taken"; why: string } {
  if (!existsSync(plainDir)) return { kind: "empty" };
  if (!statSync(plainDir).isDirectory()) return { kind: "taken", why: `${plainDir} is a file` };
  const state = readState(plainDir);
  if (state?.finished !== undefined) return { kind: "finished" };
  if (state !== undefined) return { kind: "resume", state };
  const entries = readdirSync(plainDir).filter((entry) => entry !== ".turri" && entry !== ".DS_Store");
  return entries.length === 0 ? { kind: "empty" } : { kind: "taken", why: `${plainDir} holds ${entries.slice(0, 3).join(", ")}${entries.length > 3 ? ", ..." : ""} and no capture of turri's` };
}

/** Run a whole capture - or go on with one stopped part-way. */
export async function runCapture(options: CaptureOptions): Promise<CaptureResult> {
  const root = resolve(options.root);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new CaptureError(`${root} is not a folder to capture.`);
  if (options.until !== undefined && !isFlowStep(options.until)) throw new CaptureError(`--until takes one of ${FLOW_STEPS.join(", ")}, not ${options.until}.`);
  const plainDir = resolve(options.plainDir ?? join(root, "plain"));
  const found = plainDirState(plainDir);
  if (found.kind === "finished") {
    throw new CaptureError(`${plainDir} holds a finished capture already - its report is ${reportFile(plainDir)}. To capture again, move that folder out of the way.`);
  }
  if (found.kind === "taken") throw new CaptureError(`Nothing captured: ${found.why}. Capture writes into a folder of its own - name another.`);
  if (found.kind === "resume" && found.state.plan?.kind !== "graph") {
    throw new CaptureError(`${plainDir} holds a capture an earlier turri started and never finished. Move that folder out of the way and capture again.`);
  }
  const source = options.configFrom !== undefined ? configInUse(options.configFrom) : undefined;
  const configPath = join(plainDir, CONFIG_FILE);
  const savedConfig = existsSync(configPath) ? readFileSync(configPath, "utf8") : undefined;
  const unusable = configInUseProblem(source) ?? (savedConfig !== undefined ? configInUseProblem(configPath) : undefined);
  if (unusable !== undefined) throw new CaptureError(unusable);
  const tracker = new CaptureTracker(root, options.progress, options.watch);
  const map = buildMap(root, { exclude: [plainDir] });
  if (!map.files.some((file) => file.kind === "source")) throw new CaptureError(`${root} holds no source code to capture.`);
  const state = found.kind === "resume" ? found.state : newState(root);
  if (found.kind === "resume") tracker.said(`going on with the capture started ${state.started}`);
  state.plan ??= { kind: "graph", reason: "cards, edges, features by reach, a writer a feature" };
  // Saved before the config, so a capture stopped here goes on: its agents run on its models, and the project keeps them.
  saveState(plainDir, state);
  const config = await captureConfig(source, { harnessModel: options.harnessModel ?? options.model, codingModel: options.codingModel }, savedConfig);
  if (config !== savedConfig) writeFileSync(configPath, config);
  // The AWS region its Bedrock models need, set as a session sets it as it opens: a capture calls them with none open.
  applyBedrockRegion(plainDir);
  const projectConfig = readProjectConfig(plainDir);
  const inUse = projectModels(projectConfig);
  const model = options.model ?? options.harnessModel ?? modelSpec(inUse.harness);
  const codingModel = options.codingModel ?? modelSpec(inUse.coding);
  const defaults = captureDefaults(model, codingModel);
  const tier = (role: CaptureRole) => modelSpec(inheritModel(roleModel(projectConfig, role), defaults[role]));
  const tiers = { capture: tier("capture"), "capture-analysis": tier("capture-analysis"), "capture-exploration": tier("capture-exploration"), harness: model };
  tracker.said(`models: exploration ${tiers["capture-exploration"]}, analysis ${tiers["capture-analysis"]}, writing ${tiers.capture}, the steward ${tiers.harness}`);
  const result = await runFlow({
    root,
    plainDir,
    map,
    tracker,
    state,
    tiers,
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
    ...(options.until !== undefined ? { until: options.until as FlowStep } : {}),
    ...(options.parallel !== undefined ? { parallel: options.parallel } : {}),
    ...(options.writeScript !== undefined ? { writeScript: options.writeScript } : {}),
    ...(options.again !== undefined ? { again: options.again } : {}),
  });
  if ("stopped" in result) {
    return { plainDir, reportFile: reportFile(plainDir), summary: `Stopped after ${result.stopped}, as asked: the graph is in ${slashed(relative(plainDir, join(captureDir(plainDir), "graph")))}. Run the capture again to go on from there.`, modules: [], specs: 0, uncaptured: 0, failing: 0 };
  }
  return result.result;
}
