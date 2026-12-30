import { relative, basename, dirname, join } from "node:path";
import {
  commitNotes,
  resetToLastCommit,
  lastCommit,
  notBuilt,
  readRecord,
  isOneCodebase,
  copyBaseCode,
  refreshBaseFolder,
  seedFromBaseFolder,
  readTakeOut,
  ignoredOutputs,
} from "../codebase/index.ts";
import { record, firstLine } from "../ledger/index.ts";
import type { MarshalledPlainSource } from "../plain/index.ts";
import { serializeTree, changeDiffInFiles, agentChanges } from "../plan/index.ts";
import { profileFor, withProfile } from "../profiles/index.ts";
import { projectDirOf, NOTES_FILE, type ChainEntry, slashed, recordDirOf, RECORD_FILE, placeOfCode, sealOldCode } from "../project/index.ts";
import { type MementoSnapshot, createSteering } from "../regenerate/index.ts";
import { recordPulse } from "../workbench/index.ts";
import { type Job, formatDuration, pulseModule, type JobOutcome } from "./jobs.ts";
import { moduleLanes } from "./lanes.ts";
import type { JobRunner, PlannedJob } from "./loop-types.ts";
import { chainMemento, whereInFiles, testPlainPathOf, refsOf, started } from "./loop-chain.ts";
import { LOOKED_AHEAD } from "./loop-describe.ts";
import { defaultConformanceRunner, defaultRunner, pulseCases } from "./loop-runners.ts";
import { type ModuleState, tipEntry, testsDirOf, type LoopOptions, scriptsKey, conformanceKey, keyOf, loopPlace, withModuleConfig } from "./loop-state.ts";

/** A pulse as a halt keeps it: its number, and the trees it went between. */
const pulseOf = (running: RunningPulse) => ({
  number: running.number,
  before: serializeTree(running.from),
  after: serializeTree(running.after),
});

// What went wrong in a pulse that did not land, in a few words: the tests it stopped at, else its error's first line.
const causeOf = (job: Job | undefined): { cause?: string } => {
  const stoppedAt = job?.details?.stoppedAt;
  if (stoppedAt === "unit tests" || stoppedAt === "conformance") {
    return { cause: stoppedAt === "unit tests" ? "its unit tests never passed" : "its conformance tests never passed" };
  }
  const error = job?.error
    ?.split("\n")
    .find((line) => line.trim() !== "")
    ?.trim();
  return error !== undefined ? { cause: error } : {};
};

/**
 * A pulse's line in the notes, written as it ends: what it regenerated, whether it landed, how it went - the rounds,
 * the test runs, what the debugger found - and where its log is, for whoever wants the whole of it. Committed
 * with it.
 */
const notePulse = (state: ModuleState, running: RunningPulse, settled: Job | undefined, landed: boolean) => {
  const tip = tipEntry(state);
  const details = settled?.details;
  const outcome = landed
    ? "landed"
    : settled?.status === "stopped" || running.stopping === true
      ? "stopped - rolled back"
      : details?.notBuilt !== undefined
        ? `did not start: ${details.notBuilt}`
        : "did not pass - rolled back";
  const log = settled?.logFile !== undefined ? ` · log ${relative(projectDirOf(tip.plainFile), settled.logFile)}` : "";
  const took = settled !== undefined ? ` · ${formatDuration(settled)}${settled.usage.cost > 0 ? ` · $${settled.usage.cost.toFixed(2)}` : ""}` : "";
  const what = `${running.planned.track === "conformance" ? "conformance tests: " : ""}${running.planned.title}`;
  // A conformance pulse's line is the tests' notes', beside them: the coding agents never read of the black-box tests.
  const notesDir = running.planned.track === "conformance" ? testsDirOf(state) : tip.buildDir;
  recordPulse(
    notesDir,
    `${what} - ${outcome}${details?.story !== undefined ? `; ${details.story}` : ""}${took}${log}`,
    `${tip.moduleName} pulse ${running.number}`,
  );
  commitNotes(
    notesDir,
    NOTES_FILE,
    `pulse ${running.number} ${landed ? "landed" : "rolled back"}: ${what}`,
    landed ? (settled?.startedAt ?? Date.now()) : undefined,
  );
};

type RunningPulse = NonNullable<ModuleState["running"]>;

function failureReason(running: RunningPulse, job: Job | undefined): string {
  const pulse = `pulse ${running.jobId}`;
  if (job?.status === "stopped") return `${pulse} was stopped`;
  const named = `${pulse} ("${running.planned.title}")`;
  if (running.planned.track === "code") return `${named} did not land`;
  const unbuilt = job?.details?.notBuilt;
  return unbuilt !== undefined ? `conformance ${named} did not start: ${unbuilt}` : `conformance ${named} did not pass`;
}

/** A failed test pulse also holds the code above it. Each track resumes on its own inputs. */
function haltAfterFailure(state: ModuleState, running: RunningPulse, job: Job | undefined) {
  const track = running.planned.track;
  const why = failureReason(running, job);
  const scripts = scriptsKey(state);
  if (track === "conformance")
    state.conformanceHalted = {
      why: `${why} - its conformance tests are written again once the memento, the code or its testing scripts change, or they are asked for again`,
      key: conformanceKey(state),
      scripts,
    };
  let mementoKey = "";
  try {
    mementoKey = keyOf(chainMemento(state.chain));
  } catch {
    /* A broken memento halts it all the same. */
  }
  state.halted = {
    why:
      track === "conformance"
        ? `${why} - nothing more is built on it until its conformance tests pass`
        : `${why} - it runs again once the memento or its testing scripts change, or the module is asked for again`,
    mementoKey,
    scripts,
    pulse: pulseOf(running),
    ...(job?.status === "stopped" ? {} : causeOf(job)),
  };
  record({ kind: "loop.halted", why: firstLine(state.halted.why, 300), track }, loopPlace(state, running.jobId));
}

/** A conformance pulse tests only what the code record contains when its turn comes. */
function unbuiltCodeRefusal(tip: ChainEntry, planned: PlannedJob, options: LoopOptions): JobOutcome | undefined {
  const testing = [...planned.cases.add, ...planned.cases.patch, ...planned.cases.again];
  const missing = notBuilt(readRecord(tip.buildDir), planned.step.tree, testing, tip.moduleName);
  if (missing.length === 0) return undefined;
  const record = slashed(relative(options.cwd, join(recordDirOf(tip.buildDir), RECORD_FILE)));
  const notBuiltText = `${refsOf(tip.moduleName, missing)} ${missing.length === 1 ? "is" : "are"} not built`;
  return {
    report:
      `Not started: this conformance pulse is to test ${refsOf(tip.moduleName, testing)}, and ${notBuiltText} - ` +
      `${record} does not have ${missing.length === 1 ? "it" : "them"} as the memento has ${missing.length === 1 ? "it" : "them"}. ` +
      "No conformance test is written for code that is not built. Tell the user, and see with drift which code pulse regenerates it.",
    details: { passed: false, landed: false, notBuilt: notBuiltText },
  };
}

/** A new codebase inherits code and tests together, or starts from the configured base folder. */
function initialiseCodebase(state: ModuleState, tip: ChainEntry) {
  if (tip.base === null) {
    if (!started(tip)) withModuleConfig(state, () => seedFromBaseFolder(tip.buildDir, tip.plainFile, tip.moduleName));
    return;
  }
  // A chain built in one folder has nothing below it to copy.
  if (isOneCodebase(state.chain) || started(tip)) return;
  const below = state.chain.find((entry) => entry.moduleName === tip.base);
  if (below !== undefined && readRecord(below.buildDir) !== null) copyBaseCode(below.buildDir, tip.buildDir, below.moduleName);
}

function pulseOutcome(result: Awaited<ReturnType<JobRunner>>): JobOutcome {
  return {
    report: result.report,
    details: {
      passed: result.landed,
      landed: result.landed,
      ...(result.story !== undefined ? { story: result.story } : {}),
      // The memento gaps its agents met, for a headless run to say - in the chat the report puts them to the person.
      ...(result.mementoGaps !== undefined && result.mementoGaps.length > 0 ? { mementoGaps: result.mementoGaps } : {}),
      // Where its gate stopped it - the cause said of a pulse that did not land.
      ...(result.stoppedAt !== undefined ? { stoppedAt: result.stoppedAt } : {}),
    },
  };
}

/** Show each change where it is written, including imports and the scenarios' test plain files. */
function pulseDescription(state: ModuleState, tip: ChainEntry, planned: PlannedJob, memento: MementoSnapshot) {
  const conformance = planned.track === "conformance";
  const cases = pulseCases(planned.cases, tip.moduleName);
  const pulseMod = pulseModule({ module: tip.moduleName, cases });
  const pulseEntry = (pulseMod !== undefined ? state.chain.find((entry) => entry.moduleName === pulseMod) : undefined) ?? tip;
  const moduleFile = slashed(relative(projectDirOf(pulseEntry.plainFile), pulseEntry.plainFile)) || basename(pulseEntry.plainFile);
  const tipFile = slashed(relative(projectDirOf(tip.plainFile), tip.plainFile)) || basename(tip.plainFile);
  const shown = changeDiffInFiles(
    agentChanges(planned.step.changes, planned.track),
    moduleFile,
    (diff) => whereInFiles(diff, state.chain),
    conformance ? { module: tip.moduleName, pathOf: testPlainPathOf(memento.tree, tip.moduleName, tip.plainFile, dirname(tipFile)) } : undefined,
  );
  return {
    summary: `${basename(pulseEntry.plainFile)} ${conformance ? "conformance: " : ""}${planned.title}`,
    module: tip.moduleName,
    // Numbered as regen numbers it: the module's pulses this session, from 1.
    pulse: (state.pulses ?? 0) + 1,
    title: planned.title,
    diff: shown.diff,
    // Its lines where they are written: the module's .plain file, those it imports, and those of the modules below it.
    diffWhere: shown.where,
    // The functional specs it covers, by case - its own module's, and those of modules below it.
    cases,
  };
}

/** Tell the host only once the pulse's line in the notes is part of the commit. */
function announceLanding(options: LoopOptions, tip: ChainEntry, settled: Job, title: string) {
  const commit = lastCommit(tip.buildDir);
  if (commit === undefined) return;
  settled.details = { ...settled.details, commit };
  try {
    options.landed?.({ job: settled, plainFile: tip.plainFile, moduleName: tip.moduleName, commit, title });
  } catch {
    /* what is done with a landing is not the loop's to fail on */
  }
}

/** A pulse owns its running state until settlement. The loop alone decides what starts after it. */
export function pulseStarter(options: LoopOptions, discard: (entry: ChainEntry, why: string) => void, tick: () => Promise<void>) {
  const runConformance: JobRunner = options.runConformance ?? defaultConformanceRunner;
  const run: JobRunner = options.run ?? defaultRunner;
  const rollBack = (state: ModuleState, running: RunningPulse, settled: Job | undefined) => {
    resetToLastCommit(tipEntry(state).buildDir);
    if (running.planned.track === "conformance") state.conformancePlan = undefined;
    else {
      state.plan = undefined;
      // A module below it was asked for conformance: rebuild this codebase on it afterwards.
      if (running.discard !== undefined) discard(tipEntry(state), running.discard);
    }
    if (!running.stopping) haltAfterFailure(state, running, settled);
  };

  const settle = (state: ModuleState, settled: Job | undefined) => {
    const running = state.running;
    state.running = undefined;
    const landed = settled?.status === "succeeded" && settled.details?.landed === true;
    if (running !== undefined && !landed) {
      rollBack(state, running, settled);
    } else {
      const own = running?.planned.track === "conformance" ? state.conformancePlan : state.plan;
      if (own !== undefined) {
        own.jobs.shift();
        if (running !== undefined) own.from = serializeTree(running.after);
      }
    }
    // What it did, in the notes every agent after reads - once anything it did not land is rolled back, so the line stays.
    if (running !== undefined) notePulse(state, running, settled, landed);
    if (running !== undefined && settled !== undefined && landed) announceLanding(options, tipEntry(state), settled, running.planned.title);
    void tick();
  };

  return (state: ModuleState, memento: MementoSnapshot, from: MarshalledPlainSource, planned: PlannedJob) => {
    // Halted while it was being planned: the plan is made, nothing starts.
    if (state.held !== undefined) {
      state.why = state.held.why;
      return;
    }
    // Looked ahead: the plan is kept, and its first pulse waits for the module to be asked for.
    if (state.lookedAhead === true) {
      state.why = LOOKED_AHEAD;
      return;
    }
    const tip = tipEntry(state);
    const conformance = planned.track === "conformance";
    // A code job can be steered while it regenerates: its target moves with the memento, inside what it regenerates.
    const steering = conformance ? undefined : createSteering(planned.step.tree, tip.moduleName);
    const description = pulseDescription(state, tip, planned, memento);
    const profile = profileFor(tip.plainFile);
    const job: Job = options.registry.start({
      kind: conformance ? "conformance" : "regenerate",
      ...description,
      harnessProfile: profile.name,
      ...(profile.agentTesting && { agentTesting: true }),
      ...(state.model !== undefined ? { model: state.model } : {}),
      lanes: [...moduleLanes(tip.plainFile)],
      rerun: `turri regenerate ${relative(options.cwd, tip.plainFile) || basename(tip.plainFile)}`,
      run: async (onDelta) => {
        if (conformance) {
          const refusal = unbuiltCodeRefusal(tip, planned, options);
          if (refusal !== undefined) return refusal;
        }
        initialiseCodebase(state, tip);
        // The default runner picks up additions inside its unit of work, after recovering any interrupted pulse.
        if (!conformance && run !== defaultRunner) refreshBaseFolder(tip.buildDir, tip.plainFile);
        // A rebuild from scratch under way in a `build-into:` folder: the old code is out of every pulse's reach, the
        // conformance agent's too, until its last pulse lands (a code pulse seals it itself, as it builds).
        const unseal =
          conformance && placeOfCode(tip.buildDir) !== undefined && readTakeOut(tip.buildDir) !== undefined
            ? sealOldCode(tip.buildDir, ignoredOutputs(tip.buildDir))
            : () => undefined;
        // A conformance job is shown the memento whole - its test reqs and scenarios are its to write from. A code job works
        // to its step of it, and keeps the memento to the end of the chain the look read (`ahead`): the future, and the scenarios.
        const result = await withProfile(profile, () =>
          (conformance ? runConformance : run)(
            {
              plainFile: tip.plainFile,
              moduleName: tip.moduleName,
              buildDir: tip.buildDir,
              memento: conformance ? memento : { ...memento, tree: planned.step.tree },
              planned,
              model: state.model,
              cwd: options.cwd,
              ...(steering !== undefined ? { steering } : {}),
            },
            onDelta,
          ),
        ).finally(unseal);
        return pulseOutcome(result);
      },
    });
    state.pulses = (state.pulses ?? 0) + 1;
    state.running = { jobId: job.id, number: state.pulses, planned, from, after: planned.step.tree, ...(steering !== undefined ? { steering } : {}) };
    void options.registry.wait(job.id).then(
      (settled) => settle(state, settled),
      () => settle(state, undefined),
    );
  };
}
