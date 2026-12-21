import { readFileSync } from "node:fs";
import { relative, basename, dirname } from "node:path";
import { codeTree, readRecord } from "../codebase/index.ts";
import { reportActivity, reportStage, withPlace } from "../context/index.ts";
import type { MarshalledPlainSource } from "../plain/index.ts";
import {
  codeWork,
  type PlainChange,
  stillWanted,
  changesBetween,
  serializeTree,
  whyNotWanted,
  changeDiffInFiles,
  agentChanges,
  MAX_SPECS_PER_JOB,
  MAX_LINES_PER_JOB,
  pureRenames,
  type PlanInput,
  llmChunkAgents,
  planChunks,
  stepsOf,
  casesOf,
  parseTree,
} from "../plan/index.ts";
import { slashed, projectDirOf, configForPlainFile } from "../project/index.ts";
import { type MementoSnapshot, waitingSteer, MAX_STEERS, steer, markTold } from "../regenerate/index.ts";
import { type JobRegistry, pulseModule } from "./jobs.ts";
import type { Track, PlannedJob } from "./loop-types.ts";
import { belowOf, chainMemento, whereInFiles, testPlainPathOf, started } from "./loop-chain.ts";
import { firstLine, record } from "../ledger/index.ts";
import { codeKeyOf, loopPlace, type ModuleState, builtOf, testedOf, tipEntry, type LoopOptions, testsDirOf } from "./loop-state.ts";
import { conformanceWanted, workOf, conformanceOf } from "./loop-conformance.ts";

/**
 * The module below this one that it waits for, and why: one with a job running, code left to build, or conformance
 * tests wanted and not yet written and passing - a codebase starts from the code and the conformance tests below it,
 * so they pass before anything is built on them. Conformance tests below that did not pass hold it until they do.
 */
export const waitingOn = (
  state: ModuleState,
  modules: ReadonlyMap<string, ModuleState>,
  looking: ReadonlySet<ModuleState>,
): { module: string; why: string } | undefined => {
  for (const entry of belowOf(state.chain)) {
    const below = modules.get(entry.buildDir);
    if (below === undefined || (!looking.has(below) && below.running === undefined)) continue;
    const waiting = (why: string) => ({ module: entry.moduleName, why: `waiting for ${entry.moduleName}: ${why}` });
    if (below.running !== undefined)
      return waiting(below.running.planned.track === "conformance" ? "its conformance tests are being written" : "the code it is built on is not built yet");
    if (below.held !== undefined) return waiting("you halted it - nothing is built on it until it is asked for again");
    const memento = chainMemento(below.chain);
    if (codeWork(builtOf(below), memento.tree).length > 0) return waiting("the code it is built on is not built yet");
    if (below.conformanceHalted !== undefined) return waiting(`its conformance tests did not pass - ${below.conformanceHalted.why}`);
    if (conformanceWanted(below, memento) && workOf("conformance", testedOf(below), below, memento).length > 0)
      return waiting("its conformance tests are not written yet");
  }
  return undefined;
};

/**
 * Steer the running code job when the memento moved on inside what it regenerates: its target moved to the memento as it
 * now is there, its agent told - now, in its turn, or when the step it is at ends - its view in the panel moved too.
 * Whatever else changed is the next job's. True when it was steered: not a third time, unless into a steer still
 * waiting.
 */
const trySteer = (registry: JobRegistry, state: ModuleState, memento: MementoSnapshot, own: PlainChange[], work: PlainChange[]): boolean => {
  const running = state.running;
  const steering = running?.steering;
  if (running === undefined || steering === undefined || running.planned.track !== "code") return false;
  const waiting = waitingSteer(steering) !== undefined;
  if (steering.steers >= MAX_STEERS && !waiting) return false;
  const moved = steer(steering, running.from, own, (tree) => workOf("code", tree, state, memento));
  if (moved === undefined) return false;
  // Steered, everything it regenerates is wanted - else something it regenerates was taken out, and that is no steer.
  if (!stillWanted(changesBetween(serializeTree(running.from), serializeTree(moved.target)), work)) return false;
  const why = whyNotWanted(own, work);
  steering.target = moved.target;
  steering.agent = moved.agent;
  if (!waiting) steering.steers += 1;
  steering.notes.push(why);
  running.after = moved.target;
  const text = waitingSteer(steering);
  if (text !== undefined && steering.deliver?.(text) === true) markTold(steering);
  const tip = tipEntry(state);
  const job = registry.get(running.jobId);
  if (job !== undefined) {
    const mod = job.cases !== undefined ? pulseModule({ module: tip.moduleName, cases: job.cases }) : undefined;
    const entry = (mod !== undefined ? state.chain.find((candidate) => candidate.moduleName === mod) : undefined) ?? tip;
    const shown = changeDiffInFiles(
      agentChanges(changesBetween(serializeTree(running.from), serializeTree(steering.agent)), "code"),
      slashed(relative(projectDirOf(entry.plainFile), entry.plainFile)) || basename(entry.plainFile),
      (diff) => whereInFiles(diff, state.chain),
    );
    registry.setDiff(job.id, shown.diff, shown.where);
  }
  reportActivity(`  ⇢ steered pulse ${running.jobId} (${steering.steers} of ${MAX_STEERS}): ${why}`);
  return true;
};

const plan = async (
  options: Pick<LoopOptions, "cwd" | "planner" | "plannerModel">,
  state: ModuleState,
  memento: MementoSnapshot,
  from: MarshalledPlainSource,
  track: Track = "code",
): Promise<{ jobs: PlannedJob[]; notes: string[] }> => {
  const tip = tipEntry(state);
  const current = track === "code" ? codeTree(memento.tree) : conformanceOf(state, memento, from);
  const plainFile = slashed(relative(options.cwd, tip.plainFile));
  let plainSourceText = "";
  try {
    plainSourceText = readFileSync(tip.plainFile, "utf8");
  } catch {
    /* the layout is only for how the diffs read */
  }
  const separately = track === "conformance" && state.conformanceSeparately === true;
  // How big a pulse may be: the module's config, else the defaults.
  const config = configForPlainFile(tip.plainFile);
  const limits = { specs: config.maxSpecsPerPulse ?? MAX_SPECS_PER_JOB, lines: config.maxLinesPerPulse ?? MAX_LINES_PER_JOB };
  const testPlainPath = track === "conformance" ? testPlainPathOf(memento.tree, tip.moduleName, tip.plainFile, dirname(plainFile)) : undefined;
  // A pure rename is turri's to make before the next pulse, not a delete and an add: the work is planned from the code as renamed.
  const renamed = track === "code" ? pureRenames(from, readRecord(testsDirOf(state)), memento.tree, tip.moduleName) : undefined;
  const base = renamed !== undefined && renamed.renames.length > 0 && renamed.code !== null ? codeTree(renamed.code) : from;
  const pulseMode = config.pulseMode;
  const input: PlanInput = {
    base,
    current,
    plainFile,
    plainSourceText,
    track,
    moduleName: tip.moduleName,
    limits,
    ...(pulseMode !== undefined ? { pulseMode } : {}),
    ...(separately ? { separately } : {}),
    ...(testPlainPath !== undefined ? { testPlainPath } : {}),
  };
  const model = typeof options.plannerModel === "function" ? options.plannerModel(tip.plainFile) : options.plannerModel;
  // In the module's project, wherever turri was started: its config - its models: entries, its debug setting - is the
  // project's, and what the planner spends is recorded in the project's ledger, with the pulses it plans.
  const project = projectDirOf(tip.plainFile);
  const agents =
    options.planner === false || pulseMode === "module"
      ? undefined
      : (options.planner ?? llmChunkAgents({ cwd: project, model: model ?? state.model, label: `${basename(tip.plainFile)} planner` }));
  reportStage(`${tip.moduleName}: planning the ${track === "code" ? "work" : "conformance tests"} into pulses`);
  const notes: string[] = [];
  const draft = await withPlace({ project, module: tip.moduleName }, () => planChunks(input, agents, notes));
  const fresh = tip.base === null && (track === "code" ? !started(tip) : readRecord(testsDirOf(state)) === null);
  const jobs = stepsOf(input, draft).map((job, index) => {
    // Its cases from its own change: the memento before it to the memento after it - the plan's changes are numbered from where the plan starts.
    const cases = casesOf(parseTree(job.step.before), changesBetween(job.step.before, job.step.after), {
      fresh: fresh && index === 0,
      module: tip.moduleName,
    });
    return { title: job.title, reason: job.reason, cases, step: job.step, track };
  });
  return { jobs, notes };
};

/** Plan a track: while the planner works, the codebase says so rather than showing nothing - or, a job running, the old plan. */
export const planIdle = async (
  options: Pick<LoopOptions, "cwd" | "planner" | "plannerModel" | "registry">,
  state: ModuleState,
  memento: MementoSnapshot,
  from: MarshalledPlainSource,
  track: Track,
): Promise<{ jobs: PlannedJob[]; notes: string[] }> => {
  state.planning = track;
  state.planningSince = Date.now();
  // Planning takes a while - the planner is an agent: what shows the work says so at once, not when the first pulse starts.
  options.registry.notify?.();
  try {
    return await plan(options, state, memento, from, track);
  } finally {
    state.planning = undefined;
    state.planningSince = undefined;
    options.registry.notify?.();
  }
};

/** A running pulse may still fit, be steered, finish on the old memento, or be stopped. Replan only what follows it. */
export async function reconcileRunning(
  options: LoopOptions,
  state: ModuleState,
  running: NonNullable<ModuleState["running"]>,
  memento: MementoSnapshot,
  mementoKey: string,
) {
  const tip = tipEntry(state);
  if (running.stopping === true) return;
  // The stop rule: every change the running job makes is still part of the work, measured from the same record.
  const track = running.planned.track;
  let own = changesBetween(serializeTree(running.from), serializeTree(running.after));
  let work = workOf(track, running.from, state, memento);
  // A change inside what it regenerates steers it, rather than stopping it or leaving it to the next job.
  if (!stillWanted(own, work) && trySteer(options.registry, state, memento, own, work)) {
    work = workOf(track, running.from, state, memento);
    own = changesBetween(serializeTree(running.from), serializeTree(running.after));
  }
  if (!stillWanted(own, work)) {
    const why = whyNotWanted(own, work);
    // The project may have it run to its end instead: what it lands, the next job regenerates the change on top of.
    if (configForPlainFile(tip.plainFile).allowToStopJobs === false) {
      if (running.keptDespite !== why) {
        running.keptDespite = why;
        reportActivity(
          `  ${tip.moduleName}: pulse ${running.jobId} runs on although ${why} - allow-to-stop-jobs is false: the change is regenerated on top of what it lands`,
        );
      }
    } else {
      running.stopping = true;
      state.why = `pulse ${running.jobId} was stopped: ${why}, which it was regenerating from`;
      record({ kind: "loop.stopped", why: firstLine(why, 300) }, loopPlace(state, running.jobId));
      reportActivity(`  ${tip.moduleName}: ${state.why}`);
      options.registry.stop(
        running.jobId,
        `Stopped by turri, not by you: ${why}, which it was regenerating from. What it had done is rolled back, and the memento as it is now is regenerated instead. To have a running pulse finish first and the change regenerated on top of it, set allow-to-stop-jobs: false in config.turri.yaml.`,
      );
      return;
    }
  }
  const previous = track === "code" ? state.plan : state.conformancePlan;
  if (previous?.mementoKey === mementoKey) return;
  const rest =
    workOf(track, running.after, state, memento).length === 0 ? { jobs: [], notes: [] } : await planIdle(options, state, memento, running.after, track);
  // The pulse may have settled while the planner was working.
  if (state.running !== running) return;
  const next = { mementoKey, from: serializeTree(running.from), jobs: [running.planned, ...rest.jobs] };
  if (track === "code") state.plan = { ...next, notes: rest.notes };
  else state.conformancePlan = { ...next, codeKey: codeKeyOf(state) };
}
