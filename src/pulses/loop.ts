import { existsSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import {
  adoptDigests,
  baseFolderDrift,
  baseOfCodebase,
  builtTips,
  codeTree,
  commitNotes,
  CONFORM_AGAIN,
  conformanceTarget,
  copyBaseCode,
  copyBaseTests,
  followLastModule,
  identityOf,
  ignoredOutputs,
  inheritedRecord,
  isOneCodebase,
  lastCommit,
  newlyBased,
  notBuilt,
  readCodeMap,
  readRecord,
  readTakeOut,
  recordHistory,
  REGENERATE_AGAIN,
  resetToLastCommit,
  seedFromBaseFolder,
  startFromScratch,
  takeOutTests,
  writeCodeRecord,
  writeTestsRecord,
} from "../codebase/index.ts";
import { conformanceDirOf } from "../conformance/index.ts";
import { reportActivity, reportStage, withPlace } from "../context/index.ts";
import { firstLine, record } from "../ledger/index.ts";
import {
  BASE_FUNCTIONAL_SPECS,
  FUNCTIONAL_REQUIREMENTS,
  hasScenarios,
  keptForParse,
  TEST_REQUIREMENTS,
  testedFuncIds,
  withParseCache,
  type MarshalledPlainSource,
} from "../plain/index.ts";
import {
  agentChanges,
  casesOf,
  changeDiffInFiles,
  changesBetween,
  codeWork,
  itemKey,
  llmChunkAgents,
  makeRenames,
  MAX_LINES_PER_JOB,
  MAX_SPECS_PER_JOB,
  parseTree,
  planChunks,
  pureRenames,
  renameText,
  serializeTree,
  stepsOf,
  stillWanted,
  whyNotWanted,
  type ChunkAgents,
  type PlanInput,
  type SpecChange,
} from "../plan/index.ts";
import {
  BASE_RECORD_FILE,
  configForSpec,
  configModuleFor,
  conformanceTestsOn,
  findTestScripts,
  moduleConfigsOf,
  NOTES_FILE,
  placeOfCode,
  projectDirOf,
  projectRootFor,
  projectRootOf,
  RECORD_FILE,
  recordDirOf,
  resolveBaseChain,
  sealOldCode,
  slashed,
  testingGap,
  withConfigModule,
  type ChainEntry,
  type ScriptKind,
} from "../project/index.ts";
import { createSteering, markTold, MAX_STEERS, steer, waitingSteer, type ChainEnd, type JobSteering, type SpecSnapshot } from "../regenerate/index.ts";
import { recordPulse } from "../workbench/index.ts";
import { formatDuration, pulseModule, type Job, type JobDetails, type JobRegistry } from "./jobs.ts";
import { moduleLanes } from "./lanes.ts";
import { onScriptRunEnded, scriptBeingWritten } from "./scripts-being-written.ts";
import {
  FunctionalSpecNotFound,
  TestingStepsMissing,
  type DriftReport,
  type JobRunner,
  type MapCodebase,
  type MapPlan,
  type MapPulse,
  type ModuleCompletion,
  type ModuleStatus,
  type PlannedJob,
  type PlannedPulse,
  type Track,
  type WorkLoop,
} from "./loop-types.ts";
import {
  belowOf,
  chainSpec,
  chainsFor,
  codebaseCompletion,
  codebasesOf,
  conformanceAskedIn,
  conformanceRefusal,
  funcIdsNamed,
  functionalityCompletion,
  futureDoesNotParse,
  modifiedAt,
  namesOf,
  OLD_RECORDS_WHY,
  oldCodebases,
  promptOf,
  refsOf,
  specToTheEnd,
  started,
  testPlainPathOf,
  tipOf,
  toBuild,
  UNTIL_IT_PARSES,
  whereInFiles,
} from "./loop-chain.ts";
import {
  bringUpOrRegenerateAgain,
  casesText,
  describeDrift,
  describeModules,
  isUpToDate,
  LOOK_AGAIN,
  LOOKED_AHEAD,
  LOOKED_AHEAD_NOTE,
  NO_OWN_SCRIPT,
  NO_PLAN,
  SCRIPT_BEING_WRITTEN,
  takeOutNote,
  UP_TO_DATE,
} from "./loop-describe.ts";
import { codeStory, defaultConformanceRunner, defaultRunner, pulseCases, skipsReview } from "./loop-runners.ts";

export {
  bringUpOrRegenerateAgain,
  chainSpec,
  codebaseCompletion,
  codeStory,
  conformanceRefusal,
  describeDrift,
  describeModules,
  funcIdsNamed,
  FunctionalSpecNotFound,
  functionalityCompletion,
  futureDoesNotParse,
  isUpToDate,
  namesOf,
  pulseCases,
  skipsReview,
  specToTheEnd,
  takeOutNote,
  TestingStepsMissing,
  UP_TO_DATE,
  type DriftReport,
  type JobRunner,
  type MapCodebase,
  type MapPlan,
  type MapPulse,
  type ModuleCompletion,
  type ModuleStatus,
  type PlannedJob,
  type PlannedPulse,
  type Track,
  type WorkLoop,
};

const heldUntilItParses = (state: ModuleState) =>
  state.why !== undefined && (state.why.startsWith("its spec does not parse: ") || state.why.startsWith(UNTIL_IT_PARSES));

interface ModuleState {
  /** The module's requires chain, bottom first: the module itself last. */
  chain: ChainEntry[];
  model?: string;
  /**
   * The module whose config file it is built with (`configModuleFor`) - none, the project's config alone - worked out
   * each time it is tracked: its plans, pulses and testing scripts read the config with it.
   */
  configModule?: { name: string | undefined };
  /** The code's plan: planned again when the spec or where it starts from changes. */
  plan?: { specKey: string; from: string; jobs: PlannedJob[]; notes: string[] };
  /** The conformance tests' plan, apart from the code's: planned from what they are written for. */
  /** `codeKey`: the code record it was planned against - what the tests are written for follows the code; it changed, the plan is made again. */
  conformancePlan?: { specKey: string; from: string; codeKey: string; jobs: PlannedJob[] };
  running?: {
    jobId: string;
    /** Its number among the module's pulses this session, from 1: what the regeneration calls it. */
    number: number;
    planned: PlannedJob;
    from: MarshalledPlainSource;
    after: MarshalledPlainSource;
    stopping?: boolean;
    /** Running on although the spec moved on from it - allow-to-stop-jobs is false - and why: said once a reason. */
    keptDespite?: string;
    /** A code job's steering: what it lands, what its agent is told, and how many times it was steered. */
    steering?: JobSteering;
    /** Stopped for the conformance tests of a module below - asked for by the person - and why: its codebase is deleted once it settles. */
    discard?: string;
  };
  /** The conformance tests a job a functional spec, as the person asked when they asked for them - not one job for all. */
  conformanceSeparately?: boolean;
  /**
   * The functional specs conform named, when it named some (by identity, records.ts `identityOf`): the conformance track
   * writes their tests alone, the others' left as they are - behind, as drift says - until the module is asked for again
   * or conform names none. Each functional spec as it read then: one whose text or scenarios change after joins them.
   */
  conformanceOnly?: { specs: Set<string>; read: Map<string, string> };
  /** The track being planned into jobs now, nothing running: what is next is shown while it is. */
  planning?: Track;
  /** When the planning now going on began: what the live panel counts from. */
  planningSince?: number;
  /** The conformance tests halted, the code going on: until the spec or the code changes from `key`, or they are asked for again. */
  conformanceHalted?: { why: string; key: string; scripts: string };
  /**
   * Nothing runs here until the spec changes from `specKey`, or it is asked for again. `pulse`: the one that did not
   * land - its number, and the trees it went between - for the regeneration to say which items it was regenerating.
   */
  halted?: { why: string; specKey: string; scripts?: string; pulse?: { number: number; before: string; after: string }; cause?: string };
  /** Halted by the person (`WorkLoop.halt`): nothing runs here until it is asked for again - a spec change does not start it. */
  held?: { why: string };
  /**
   * Planned by a look ahead (`WorkLoop.lookAhead`) and held there - apart from the person's halt (`held`) and a pulse's
   * (`halted`): its plans are kept, nothing starts and nothing is written here, and it is planned again only by the next
   * look ahead, until regenerate, conform or /regenerate asks for it.
   */
  lookedAhead?: true;
  /** Its base folder (`base-folder:` in config.turri.yaml) as the status says it, and what it was read at - the two records' times: read again only when either moves. */
  baseFolder?: { at: string; baseFolder: ModuleStatus["baseFolder"] };
  /** How many pulses have started here this session: the next is numbered one more. */
  pulses?: number;
  /** The spec as the last look read it. */
  seen?: SpecSnapshot;
  /** Why the last look started nothing here. */
  why?: string;
  /** The module below it that it waits for, while it does: not planned until that one is built. */
  waitsFor?: string;
  /** Its code has to be started over on modules it was not built on - see `ModuleStatus.startOver`. */
  startOver?: ModuleStatus["startOver"];
}

export function createWorkLoop(options: {
  registry: JobRegistry;
  cwd: string;
  /** The model a job renders on, asked when a module is brought up. */
  modelFor?: (plainFile: string) => string | undefined;
  /** The planner's agents. false: none - a functional spec a job. Default: the LLM ones, on `plannerModel`. */
  planner?: ChunkAgents | false;
  /** The planner's model, read afresh each plan for the module it plans - the chat's, in a conversation. */
  plannerModel?: string | ((plainFile: string) => string | undefined);
  /** Renders a job. Default: a spec diff render that lands on its unit tests. */
  run?: JobRunner;
  /** Writes and runs a conformance job's tests. Default: a spec diff's conformance run, the whole suite with it. */
  runConformance?: JobRunner;
  /**
   * A pulse landed: its codebase's commit, once its line is in the notes - the commit what is built on it builds on.
   * Called before the codebase's next pulse starts; what it does - a launch, under launch-after-pulse - runs on its own.
   */
  landed?: (input: { job: Job; plainFile: string; moduleName: string; commit: string; title: string }) => void;
}): WorkLoop {
  const modules = new Map<string, ModuleState>();
  const order: string[] = [];
  const run: JobRunner = options.run ?? defaultRunner;
  const runConformance: JobRunner = options.runConformance ?? defaultConformanceRunner;
  // One tick at a time: each reads the records and the spec, and decides.
  let ticking: Promise<void> = Promise.resolve();

  const tipEntry = (state: ModuleState) => tipOf(state.chain);
  /** Where what the loop decides for a module is recorded: its tip's project, the module and the pulse it is about. */
  const loopPlace = (state: ModuleState, job: string) => {
    const tip = tipEntry(state);
    return { project: projectRootOf(tip.buildDir), module: tip.moduleName, job };
  };
  /** `work` with the codebase's config pinned - its module's own file, or one it requires - once it is worked out. */
  const withModuleConfig = <T>(state: ModuleState, work: () => T): T =>
    state.configModule !== undefined ? withConfigModule(state.configModule.name, work) : work();
  const keyOf = (spec: SpecSnapshot) => serializeTree(codeTree(spec.tree));

  /** What a codebase is built from: its record, or - nothing built - what it starts from, the code of the module it requires. */
  const builtOf = (state: ModuleState): MarshalledPlainSource => {
    const tip = tipEntry(state);
    const record = readRecord(tip.buildDir);
    if (record !== null) return codeTree(record);
    const below = state.chain.find((entry) => entry.moduleName === tip.base);
    const source = below === undefined ? null : readRecord(below.buildDir);
    return source === null ? {} : codeTree(inheritedRecord(source, below!.moduleName));
  };

  /** Where a codebase's conformance tests are: the module's tests folder. */
  const testsDirOf = (state: ModuleState) => {
    const tip = tipEntry(state);
    return conformanceDirOf(tip);
  };

  /** What the conformance tests are written for, by their record - nothing, when there is none. */
  const testedOf = (state: ModuleState): MarshalledPlainSource => readRecord(testsDirOf(state)) ?? {};

  /** What the code is built from, as a key: a conformance plan made against other code is made again. */
  const codeKeyOf = (state: ModuleState): string => serializeTree(readRecord(tipEntry(state).buildDir) ?? {});

  /**
   * What the conformance tests are to be written for now: of what the code is built from, the functional specs with
   * scenarios, with the test reqs as the spec has them. `from`: the tests the work starts from - what a running pulse will land, when the work
   * after it is planned ahead - else the tests record as it is. Read from the record alone, a pulse still writing a
   * functional spec's tests would not count them: one whose code is behind the spec would be planned out, its tests
   * taken out again once they landed.
   */
  const conformanceOf = (state: ModuleState, spec: SpecSnapshot, from?: MarshalledPlainSource, narrowed = true): MarshalledPlainSource => {
    const tests = from ?? readRecord(testsDirOf(state));
    const whole = conformanceTarget(readRecord(tipEntry(state).buildDir), tests, spec.tree);
    const target = narrowed ? onlyNamed(state, whole, tests, spec.tree) : whole;
    // No functional spec to test, and none tested: nothing to write - the reqs alone are no conformance job.
    const specsIn = (tree: MarshalledPlainSource | null) =>
      ((tree?.[FUNCTIONAL_REQUIREMENTS] as unknown[] | undefined) ?? []).length + ((tree?.[BASE_FUNCTIONAL_SPECS] as unknown[] | undefined) ?? []).length;
    return specsIn(target) === 0 && specsIn(tests) === 0 ? (tests ?? {}) : target;
  };

  /**
   * Whether a codebase's conformance tests are written: with test reqs to write them by, and code to test. What they are
   * written for is the functional specs with scenarios (conformanceOf): a scenario added, changed or taken out, the
   * functional spec's text changed, regenerated again or taken out - the tests of each are behind, and are written.
   */
  const conformanceWanted = (state: ModuleState, spec: SpecSnapshot): boolean =>
    conformanceTestsOn(tipEntry(state).plainFile) &&
    ((spec.tree[TEST_REQUIREMENTS] as unknown[] | undefined) ?? []).length > 0 &&
    readRecord(tipEntry(state).buildDir) !== null &&
    gapOf(state, spec) === undefined;

  /**
   * The step of adding tests a codebase skipped - its functional specs have scenarios, and it has no test reqs or no
   * conformance testing script: no conformance pulse of it starts, in the loop or from conform, and it
   * waits on that step until the spec or the scripts change.
   */
  const gapOf = (state: ModuleState, spec: SpecSnapshot) => {
    const tip = tipEntry(state);
    return testingGap({ moduleName: tip.moduleName, plainFile: tip.plainFile, tree: spec.tree, buildDir: tip.buildDir });
  };

  /**
   * Whether a testing script of this kind is being written for a codebase now - one it lacks, or one written over: it waits
   * for it, rather than fail for want of it or run against the old one, and is looked at again once the run ends.
   */
  const awaitsScript = (state: ModuleState, kind: ScriptKind): boolean => {
    const tip = tipEntry(state);
    const root = projectRootFor(tip.plainFile, tip.buildDir);
    // Lacking the script, or with one being written over: a pulse started now would run without it, or against the old one.
    return scriptBeingWritten(root, kind, configModuleFor(tip.plainFile));
  };

  /**
   * Why a codebase waits for a unit testing script of its own, or undefined: the project's modules name their scripts in
   * config files of their own - each its own stack's - and none applies to it, nor names a script it could run. Its
   * script is still to come: a pulse started now would stop for want of one. Looked at again when a script run ends, or
   * the module is asked for again.
   */
  const lacksOwnScript = (state: ModuleState): string | undefined => {
    const tip = tipEntry(state);
    const root = projectRootFor(tip.plainFile, tip.buildDir);
    if (configModuleFor(tip.plainFile) !== undefined || moduleConfigsOf(root).length === 0) return undefined;
    const found = withModuleConfig(state, () => findTestScripts(root, tip.plainFile, tip.buildDir));
    return found.unit !== undefined ? undefined : `${NO_OWN_SCRIPT}${found.notes?.unit !== undefined ? ` ${found.notes.unit}` : ""}`;
  };

  /**
   * The base folder a codebase started from, as its status says it. Counting the files still there looks at each, and the
   * status is read often: so it is read again only when the base record or the code record moved - a pulse landed.
   */
  const baseFolderOfState = (state: ModuleState): ModuleStatus["baseFolder"] => {
    const dir = tipEntry(state).buildDir;
    const at = [BASE_RECORD_FILE, RECORD_FILE].map((name) => modifiedAt(join(recordDirOf(dir), name))).join(":");
    if (state.baseFolder?.at !== at) {
      const started = baseOfCodebase(dir);
      state.baseFolder = { at, baseFolder: started !== undefined ? { folder: started.folder, files: started.files.length } : undefined };
    }
    return state.baseFolder.baseFolder;
  };

  /**
   * What the conformance tests are to be written for, as conform narrowed it to the functional specs it named: every other
   * functional spec as the tests are written for it now - its tests neither written, changed nor taken out. One whose text
   * or scenarios changed since joins those named: a change to it is work again.
   */
  const onlyNamed = (
    state: ModuleState,
    target: MarshalledPlainSource,
    tests: MarshalledPlainSource | null,
    tree: MarshalledPlainSource,
  ): MarshalledPlainSource => {
    const only = state.conformanceOnly;
    if (only === undefined) return target;
    for (const section of [FUNCTIONAL_REQUIREMENTS, BASE_FUNCTIONAL_SPECS]) {
      for (const item of (tree[section] as Array<{ id?: string; module?: string }> | undefined) ?? []) {
        const key = identityOf(item);
        if (!only.specs.has(key) && only.read.get(key) !== JSON.stringify(item)) only.specs.add(key);
      }
    }
    const narrowed: MarshalledPlainSource = { ...target };
    for (const section of [FUNCTIONAL_REQUIREMENTS, BASE_FUNCTIONAL_SPECS]) {
      const tested = new Map(((tests?.[section] as Array<{ id?: string; module?: string }> | undefined) ?? []).map((item) => [identityOf(item), item]));
      const wanted = ((target[section] as Array<{ id?: string; module?: string }> | undefined) ?? []).flatMap((item) => {
        if (only.specs.has(identityOf(item))) return [item];
        // Not named: as its tests are written for it now, or - none written - not at all.
        const kept = tested.get(identityOf(item));
        return kept !== undefined ? [kept] : [];
      });
      // Taken out of the target and not named: its tests are kept, as they are.
      const inTarget = new Set(wanted.map(identityOf));
      for (const [key, item] of tested) if (!only.specs.has(key) && !inTarget.has(key)) wanted.push(item);
      if (wanted.length > 0) narrowed[section] = wanted;
      else delete narrowed[section];
    }
    return narrowed;
  };

  /**
   * The functional specs conform named - func-ids of `module` - and every functional spec as it reads now, to tell a
   * change to one after. In a codebase built on `module`, they are among the functional specs it requires.
   */
  const namedOnly = (state: ModuleState, funcIds: string[], module: string): NonNullable<ModuleState["conformanceOnly"]> => {
    const tree = chainSpec(state.chain).tree;
    const read = new Map<string, string>();
    for (const section of [FUNCTIONAL_REQUIREMENTS, BASE_FUNCTIONAL_SPECS]) {
      for (const item of (tree[section] as Array<{ id?: string; module?: string }> | undefined) ?? []) read.set(identityOf(item), JSON.stringify(item));
    }
    const own = tipEntry(state).moduleName === module;
    return { specs: new Set(funcIds.map((id) => identityOf(own ? { id } : { id, module }))), read };
  };

  /**
   * Conformance tests written already, to be written again as conform names them - their code untouched: the functional
   * specs named, func-ids of `self`, marked in the tests record of every codebase where its code lives - the tips of its
   * chains, whose suite holds the chain's tests, among the functional specs required there for a module below - each
   * committed. Refused while a pulse runs in one it marks. Says which functional specs were marked.
   */
  const conformAgain = (file: string, self: ChainEntry, funcIds: string[]): string[] => {
    const codebases = [
      ...new Map(
        chainsFor(file)
          .map(tipOf)
          .map((entry) => [entry.buildDir, entry]),
      ).values(),
    ];
    // What is marked, worked out before anything is: a codebase that has none of them is not touched, nor refused.
    const touching = codebases.flatMap((entry) => {
      const testsDir = conformanceDirOf(entry);
      const tests = readRecord(testsDir);
      if (tests === null) return [];
      const section = entry.moduleName === self.moduleName ? FUNCTIONAL_REQUIREMENTS : BASE_FUNCTIONAL_SPECS;
      const items = (tests[section] as Array<{ module?: string; id?: string }> | undefined) ?? [];
      const funcIdOf = (item: { module?: string; id?: string }) =>
        section === FUNCTIONAL_REQUIREMENTS || item.module === self.moduleName ? (item.id ?? "") : "";
      const taken = items.flatMap((item) => (funcIds.includes(funcIdOf(item)) ? [funcIdOf(item)] : []));
      if (taken.length === 0) return [];
      const marked = items.map((item) => (funcIds.includes(funcIdOf(item)) ? { ...item, [CONFORM_AGAIN]: true } : item));
      return [{ entry, testsDir, taken, record: { ...tests, [section]: marked } }];
    });
    for (const { entry } of touching) {
      if (modules.get(entry.buildDir)?.running !== undefined)
        throw new Error(`${entry.moduleName} has a pulse running: halt it, or ask again once it is done. Nothing was started.`);
    }
    const found = new Set<string>();
    for (const { entry, testsDir, taken, record } of touching) {
      writeTestsRecord(testsDir, record);
      recordHistory(entry.buildDir, `the conformance tests of ${namesOf(self.moduleName, taken)} to write again`);
      for (const funcId of taken) found.add(funcId);
      const state = modules.get(entry.buildDir);
      if (state === undefined) continue;
      state.conformancePlan = undefined;
      state.conformanceHalted = undefined;
    }
    return [...found];
  };

  /**
   * A module's conformance tests from scratch, where its code lives - the tip of each chain it is built in, as
   * `fromScratch` regenerates its code there, never a codebase in the middle - the code untouched: each tip's tests folder
   * taken out whole, committed so its history keeps it; then, `fromBelow`, the tests of the module the tip requires copied
   * in, as the codebase started from them - its own tests written anew on them, those it inherits brought up to date.
   * Without, nothing: every functional spec of the chain is written anew there. Nothing below a tip is touched. Refused
   * while a pulse runs in one. Says which codebases' tests were taken out.
   */
  const testsFromScratch = (file: string, fromBelow: boolean): string[] => {
    const chains = chainsFor(file);
    const tips = [...new Map(chains.map((chain) => [tipOf(chain).buildDir, chain])).values()].flatMap((chain) => {
      const tip = tipOf(chain);
      const testsDir = conformanceDirOf(tip);
      // Nothing built and no tests: there is nothing to start again - they are written once the code is.
      return started(tip) || existsSync(testsDir) ? [{ chain, tip, testsDir }] : [];
    });
    for (const { tip } of tips) {
      if (modules.get(tip.buildDir)?.running !== undefined)
        throw new Error(`${tip.moduleName} has a pulse running: halt it, or ask again once it is done. Nothing was started.`);
    }
    for (const { chain, tip, testsDir } of tips) {
      takeOutTests(testsDir);
      const below = fromBelow ? belowOf(chain).find((entry) => entry.moduleName === tip.base) : undefined;
      if (below !== undefined) copyBaseTests(below.buildDir, tip.buildDir, below.moduleName);
      const why =
        below !== undefined
          ? `asked to be written again from scratch, starting from ${below.moduleName}'s`
          : "asked to be written again from scratch, with its whole chain's";
      recordHistory(tip.buildDir, `conformance tests from scratch: ${why}`);
      reportActivity(`  ${tip.moduleName}: its conformance tests are taken out${below !== undefined ? `, and ${below.moduleName}'s copied in` : ""} - ${why}`);
      const state = modules.get(tip.buildDir);
      if (state === undefined) continue;
      state.conformancePlan = undefined;
      state.conformanceHalted = undefined;
    }
    return tips.map(({ tip }) => tip.moduleName);
  };

  /** The work of a track, from where it is built from to what it is to be - for the conformance tests, as conform narrowed them unless `narrowed` is false. */
  const workOf = (track: Track, from: MarshalledPlainSource, state: ModuleState, spec: SpecSnapshot, narrowed = true) =>
    track === "code" ? codeWork(from, spec.tree) : changesBetween(serializeTree(from), serializeTree(conformanceOf(state, spec, from, narrowed)));

  /** The codebases brought up in this look: one left behind is never waited for. */
  let looking = new Set<ModuleState>();

  /**
   * The module below this one that it waits for, and why: one with a job running, code left to build, or conformance
   * tests wanted and not yet written and passing - a codebase starts from the code and the conformance tests below it,
   * so they pass before anything is built on them. Conformance tests below that did not pass hold it until they do.
   */
  const waitingOn = (state: ModuleState): { module: string; why: string } | undefined => {
    for (const entry of belowOf(state.chain)) {
      const below = modules.get(entry.buildDir);
      if (below === undefined || (!looking.has(below) && below.running === undefined)) continue;
      const waiting = (why: string) => ({ module: entry.moduleName, why: `waiting for ${entry.moduleName}: ${why}` });
      if (below.running !== undefined)
        return waiting(below.running.planned.track === "conformance" ? "its conformance tests are being written" : "the code it is built on is not built yet");
      if (below.held !== undefined) return waiting("you halted it - nothing is built on it until it is asked for again");
      const spec = chainSpec(below.chain);
      if (codeWork(builtOf(below), spec.tree).length > 0) return waiting("the code it is built on is not built yet");
      if (below.conformanceHalted !== undefined) return waiting(`its conformance tests did not pass - ${below.conformanceHalted.why}`);
      if (conformanceWanted(below, spec) && workOf("conformance", testedOf(below), below, spec).length > 0)
        return waiting("its conformance tests are not written yet");
    }
    return undefined;
  };

  /**
   * Steer the running code job when the spec moved on inside what it regenerates: its target moved to the spec as it
   * now is there, its agent told - now, in its turn, or when the step it is at ends - its view in the panel moved too.
   * Whatever else changed is the next job's. True when it was steered: not a third time, unless into a steer still
   * waiting.
   */
  const trySteer = (state: ModuleState, spec: SpecSnapshot, own: SpecChange[], work: SpecChange[]): boolean => {
    const running = state.running;
    const steering = running?.steering;
    if (running === undefined || steering === undefined || running.planned.track !== "code") return false;
    const waiting = waitingSteer(steering) !== undefined;
    if (steering.steers >= MAX_STEERS && !waiting) return false;
    const moved = steer(steering, running.from, own, (tree) => workOf("code", tree, state, spec));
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
    const job = options.registry.get(running.jobId);
    if (job !== undefined) {
      const mod = job.cases !== undefined ? pulseModule({ module: tip.moduleName, cases: job.cases }) : undefined;
      const entry = (mod !== undefined ? state.chain.find((candidate) => candidate.moduleName === mod) : undefined) ?? tip;
      const shown = changeDiffInFiles(
        agentChanges(changesBetween(serializeTree(running.from), serializeTree(steering.agent)), "code"),
        slashed(relative(projectDirOf(entry.plainFile), entry.plainFile)) || basename(entry.plainFile),
        (diff) => whereInFiles(diff, state.chain),
      );
      options.registry.setDiff(job.id, shown.diff, shown.where);
    }
    reportActivity(`  ⇢ steered pulse ${running.jobId} (${steering.steers} of ${MAX_STEERS}): ${why}`);
    return true;
  };

  const plan = async (
    state: ModuleState,
    spec: SpecSnapshot,
    from: MarshalledPlainSource,
    track: Track = "code",
  ): Promise<{ jobs: PlannedJob[]; notes: string[] }> => {
    const tip = tipEntry(state);
    const current = track === "code" ? codeTree(spec.tree) : conformanceOf(state, spec, from);
    const specFile = slashed(relative(options.cwd, tip.plainFile));
    let specText = "";
    try {
      specText = readFileSync(tip.plainFile, "utf8");
    } catch {
      /* the layout is only for how the diffs read */
    }
    const separately = track === "conformance" && state.conformanceSeparately === true;
    // How big a pulse may be: the module's config, else the defaults.
    const config = configForSpec(tip.plainFile);
    const limits = { specs: config.maxSpecsPerPulse ?? MAX_SPECS_PER_JOB, lines: config.maxLinesPerPulse ?? MAX_LINES_PER_JOB };
    const testPlainPath = track === "conformance" ? testPlainPathOf(spec.tree, tip.moduleName, tip.plainFile, dirname(specFile)) : undefined;
    // A pure rename is turri's to make before the next pulse, not a delete and an add: the work is planned from the code as renamed.
    const renamed = track === "code" ? pureRenames(from, readRecord(testsDirOf(state)), spec.tree, tip.moduleName) : undefined;
    const base = renamed !== undefined && renamed.renames.length > 0 && renamed.code !== null ? codeTree(renamed.code) : from;
    const pulseMode = config.pulseMode;
    const input: PlanInput = {
      base,
      current,
      specFile,
      specText,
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
      // Its cases from its own change: the spec before it to the spec after it - the plan's changes are numbered from where the plan starts.
      const cases = casesOf(parseTree(job.step.before), changesBetween(job.step.before, job.step.after), {
        fresh: fresh && index === 0,
        module: tip.moduleName,
      });
      return { title: job.title, reason: job.reason, cases, step: job.step, track };
    });
    return { jobs, notes };
  };

  /** Plan a track: while the planner works, the codebase says so rather than showing nothing - or, a job running, the old plan. */
  const planIdle = async (
    state: ModuleState,
    spec: SpecSnapshot,
    from: MarshalledPlainSource,
    track: Track,
  ): Promise<{ jobs: PlannedJob[]; notes: string[] }> => {
    state.planning = track;
    state.planningSince = Date.now();
    // Planning takes a while - the planner is an agent: what shows the work says so at once, not when the first pulse starts.
    options.registry.notify?.();
    try {
      return await plan(state, spec, from, track);
    } finally {
      state.planning = undefined;
      state.planningSince = undefined;
      options.registry.notify?.();
    }
  };

  const startJob = (state: ModuleState, spec: SpecSnapshot, from: MarshalledPlainSource, planned: PlannedJob) => {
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
    // A code job can be steered while it regenerates: its target moves with the spec, inside what it regenerates.
    const steering = conformance ? undefined : createSteering(planned.step.tree, tip.moduleName);
    // Shown as its agent is given it: the job's own items, from whichever file they are written in - its imports too, and
    // for the conformance tests the test plain files of the functional specs whose scenarios it carries out.
    const cases = pulseCases(planned.cases, tip.moduleName);
    const pulseMod = pulseModule({ module: tip.moduleName, cases });
    const pulseEntry = (pulseMod !== undefined ? state.chain.find((entry) => entry.moduleName === pulseMod) : undefined) ?? tip;
    const moduleFile = slashed(relative(projectDirOf(pulseEntry.plainFile), pulseEntry.plainFile)) || basename(pulseEntry.plainFile);
    const tipFile = slashed(relative(projectDirOf(tip.plainFile), tip.plainFile)) || basename(tip.plainFile);
    const shown = changeDiffInFiles(
      agentChanges(planned.step.changes, planned.track),
      moduleFile,
      (diff) => whereInFiles(diff, state.chain),
      conformance ? { module: tip.moduleName, pathOf: testPlainPathOf(spec.tree, tip.moduleName, tip.plainFile, dirname(tipFile)) } : undefined,
    );
    const job: Job = options.registry.start({
      kind: conformance ? "conformance" : "regenerate",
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
      ...(state.model !== undefined ? { model: state.model } : {}),
      lanes: [...moduleLanes(tip.plainFile)],
      rerun: `turri regenerate ${relative(options.cwd, tip.plainFile) || basename(tip.plainFile)}`,
      run: async (onDelta) => {
        // The guardrail: a conformance job tests only code that is built - the code record, read as the job starts, has every functional spec it tests as it tests it.
        if (conformance) {
          const testing = [...planned.cases.add, ...planned.cases.patch, ...planned.cases.again];
          const missing = notBuilt(readRecord(tip.buildDir), planned.step.tree, testing, tip.moduleName);
          if (missing.length > 0) {
            const record = slashed(relative(options.cwd, join(recordDirOf(tip.buildDir), RECORD_FILE)));
            const notBuiltText = `${refsOf(tip.moduleName, missing)} ${missing.length === 1 ? "is" : "are"} not built`;
            return {
              report:
                `Not started: this conformance pulse is to test ${refsOf(tip.moduleName, testing)}, and ${notBuiltText} - ` +
                `${record} does not have ${missing.length === 1 ? "it" : "them"} as the spec has ${missing.length === 1 ? "it" : "them"}. ` +
                "No conformance test is written for code that is not built. Tell the user, and see with drift which code pulse regenerates it.",
              details: { passed: false, landed: false, notBuilt: notBuiltText },
            };
          }
        }
        // Nothing here yet: the codebase starts as a copy of the one it is built on, recorded as what it inherits - but a
        // chain built in one folder is one codebase, nothing below it to copy.
        if (tip.base !== null && !isOneCodebase(state.chain) && !started(tip)) {
          const below = state.chain.find((entry) => entry.moduleName === tip.base);
          const source = below === undefined ? null : readRecord(below.buildDir);
          if (below !== undefined && source !== null) {
            // Its conformance tests come with the code, and what they are written for, as what it inherits.
            copyBaseCode(below.buildDir, tip.buildDir, below.moduleName);
          }
        }
        // Nothing here yet, and nothing below: the codebase starts from its base folder, when the config names one.
        if (tip.base === null && !started(tip)) withModuleConfig(state, () => seedFromBaseFolder(tip.buildDir, tip.plainFile, tip.moduleName));
        // A conformance job is shown the spec whole - its test reqs and scenarios are its to write from. A code job works
        // to its step of it, and keeps the spec to the end of the chain the look read (`ahead`): the future, and the scenarios.
        // A rebuild from scratch under way in a `build-into:` folder: the old code is out of every pulse's reach, the
        // conformance agent's too, until its last pulse lands (a code pulse seals it itself, as it builds).
        const unseal =
          conformance && placeOfCode(tip.buildDir) !== undefined && readTakeOut(tip.buildDir) !== undefined
            ? sealOldCode(tip.buildDir, ignoredOutputs(tip.buildDir))
            : () => undefined;
        const result = await (conformance ? runConformance : run)(
          {
            plainFile: tip.plainFile,
            moduleName: tip.moduleName,
            buildDir: tip.buildDir,
            spec: conformance ? spec : { ...spec, tree: planned.step.tree },
            planned,
            model: state.model,
            cwd: options.cwd,
            ...(steering !== undefined ? { steering } : {}),
          },
          onDelta,
        ).finally(unseal);
        return {
          report: result.report,
          details: {
            passed: result.landed,
            landed: result.landed,
            ...(result.story !== undefined ? { story: result.story } : {}),
            // The spec gaps its agents met, for a headless run to say - in the chat the report puts them to the person.
            ...(result.specGaps !== undefined && result.specGaps.length > 0 ? { specGaps: result.specGaps } : {}),
            // Where its gate stopped it - the cause said of a pulse that did not land.
            ...(result.stoppedAt !== undefined ? { stoppedAt: result.stoppedAt } : {}),
          } satisfies JobDetails,
        };
      },
    });
    state.pulses = (state.pulses ?? 0) + 1;
    state.running = { jobId: job.id, number: state.pulses, planned, from, after: planned.step.tree, ...(steering !== undefined ? { steering } : {}) };
    void options.registry.wait(job.id).then(
      (settled) => settle(state, settled),
      () => settle(state, undefined),
    );
  };

  const clearPlansAndHalts = (buildDir: string) => {
    const state = modules.get(buildDir);
    if (state === undefined) return;
    state.plan = undefined;
    state.conformancePlan = undefined;
    state.halted = undefined;
    state.conformanceHalted = undefined;
    state.startOver = undefined;
  };
  // A codebase taken back to nothing, and what the loop held of it - plans, halts - with it: built again from the start.
  const startAgain = (entry: ChainEntry, why: string) => {
    startFromScratch(entry, why);
    clearPlansAndHalts(entry.buildDir);
  };
  // A codebase built on a module whose conformance tests the person asked for: disposable - deleted whole, its history with
  // it - and what the loop held of it, so it is regenerated from the start, on the module once its tests pass.
  const discard = (entry: ChainEntry, why: string) => {
    // A `build-into:` folder is the person's: never deleted.
    if (placeOfCode(entry.buildDir) !== undefined) return;
    rmSync(dirname(entry.buildDir), { recursive: true, force: true });
    reportActivity(`  ${entry.moduleName}: its codebase is deleted - ${why}`);
    clearPlansAndHalts(entry.buildDir);
  };
  /** A pulse as a halt keeps it: its number, and the trees it went between. */
  const pulseOf = (running: NonNullable<ModuleState["running"]>) => ({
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

  const settle = (state: ModuleState, settled: Job | undefined) => {
    const running = state.running;
    state.running = undefined;
    const landed = settled?.status === "succeeded" && settled.details?.landed === true;
    if (running !== undefined && !landed && running.planned.track === "conformance") {
      // Conformance tests that did not pass - nor the code fixes they made - are gone, and they halt: the code goes on.
      resetToLastCommit(tipEntry(state).buildDir);
      state.conformancePlan = undefined;
      if (running.stopping !== true) {
        const unbuilt = settled?.details?.notBuilt;
        const why =
          settled?.status === "stopped"
            ? `pulse ${running.jobId} was stopped`
            : unbuilt !== undefined
              ? `conformance pulse ${running.jobId} ("${running.planned.title}") did not start: ${unbuilt}`
              : `conformance pulse ${running.jobId} ("${running.planned.title}") did not pass`;
        const scripts = scriptsKey(state);
        state.conformanceHalted = {
          why: `${why} - its conformance tests are written again once the spec, the code or its testing scripts change, or they are asked for again`,
          key: conformanceKey(state),
          scripts,
        };
        // Nothing more is built on code whose conformance tests did not pass: its code halts too, and what is above waits.
        let key = "";
        try {
          key = keyOf(chainSpec(state.chain));
        } catch {
          /* a spec that does not parse halts it all the same */
        }
        state.halted = {
          why: `${why} - nothing more is built on it until its conformance tests pass`,
          specKey: key,
          scripts,
          pulse: pulseOf(running),
          ...(settled?.status === "stopped" ? {} : causeOf(settled)),
        };
        record({ kind: "loop.halted", why: firstLine(state.halted.why, 300), track: "conformance" }, loopPlace(state, running.jobId));
      }
    } else if (running !== undefined && !landed) {
      // What it wrote and never committed is gone: code, tests and record agree again.
      resetToLastCommit(tipEntry(state).buildDir);
      state.plan = undefined;
      // Stopped for the conformance tests of a module below: the codebase is deleted, and regenerated from it after.
      if (running.discard !== undefined) discard(tipEntry(state), running.discard);
      if (running.stopping !== true) {
        let key = "";
        try {
          key = keyOf(chainSpec(state.chain));
        } catch {
          /* a spec that does not parse halts it all the same */
        }
        const why = settled?.status === "stopped" ? `pulse ${running.jobId} was stopped` : `pulse ${running.jobId} ("${running.planned.title}") did not land`;
        state.halted = {
          why: `${why} - it runs again once the spec or its testing scripts change, or the module is asked for again`,
          specKey: key,
          scripts: scriptsKey(state),
          pulse: pulseOf(running),
          ...(settled?.status === "stopped" ? {} : causeOf(settled)),
        };
        record({ kind: "loop.halted", why: firstLine(state.halted.why, 300), track: "code" }, loopPlace(state, running.jobId));
      }
    } else {
      const own = running?.planned.track === "conformance" ? state.conformancePlan : state.plan;
      if (own !== undefined) {
        own.jobs.shift();
        if (running !== undefined) own.from = serializeTree(running.after);
      }
    }
    // What it did, in the notes every agent after reads - once anything it did not land is rolled back, so the line stays.
    if (running !== undefined) notePulse(state, running, settled, landed);
    // Landed: the commit it ends on, its line in the notes amended in - told before the codebase's next pulse starts.
    if (running !== undefined && settled !== undefined && landed) {
      const tip = tipEntry(state);
      const commit = lastCommit(tip.buildDir);
      if (commit !== undefined) {
        settled.details = { ...settled.details, commit };
        try {
          options.landed?.({ job: settled, plainFile: tip.plainFile, moduleName: tip.moduleName, commit, title: running.planned.title });
        } catch {
          /* what is done with a landing is not the loop's to fail on */
        }
      }
    }
    void tick();
  };

  /**
   * A pulse's line in the notes, written as it ends: what it regenerated, whether it landed, how it went - the rounds,
   * the test runs, what the debugger found - and where its log is, for whoever wants the whole of it. Committed
   * with it.
   */
  const notePulse = (state: ModuleState, running: NonNullable<ModuleState["running"]>, settled: Job | undefined, landed: boolean) => {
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

  /**
   * A record written before linked resources were hashed has the hashes of the files as they are now - committed, with
   * nothing running there - so the code is taken to be built from them, rather than everything linking one built again.
   */
  const hashResources = (state: ModuleState, spec: SpecSnapshot) => {
    // A look ahead only reads.
    if (state.lookedAhead === true) return;
    const code = tipEntry(state).buildDir;
    for (const dir of [code, testsDirOf(state)]) {
      const record = readRecord(dir);
      const hashed = adoptDigests(record, spec.tree);
      if (record === null || hashed === null || serializeTree(hashed) === serializeTree(record)) continue;
      (dir === code ? writeCodeRecord : writeTestsRecord)(dir, hashed);
      recordHistory(dir, "the record's linked resources hashed, as their files are now");
    }
  };

  /**
   * The testing scripts a codebase runs - unit, conformance and prepare - each by its path and what it holds now: a halt
   * keeps it, and is lifted once it changes - a script fixed, or another one named.
   */
  const scriptsKey = (state: ModuleState): string => {
    const tip = tipEntry(state);
    try {
      const found = withModuleConfig(state, () => findTestScripts(projectRootFor(tip.plainFile, tip.buildDir), tip.plainFile, tip.buildDir));
      return [found.unit, found.conformance, found.prepare]
        .map((path) => (path !== undefined && existsSync(path) ? `${path}\n${readFileSync(path, "utf8")}` : ""))
        .join("\0");
    } catch {
      return "";
    }
  };

  /** What a conformance halt holds for: the spec and what the code is built from, as they are. */
  const conformanceKey = (state: ModuleState): string => {
    try {
      return `${serializeTree(chainSpec(state.chain).tree)}\n${serializeTree(readRecord(tipEntry(state).buildDir) ?? {})}`;
    } catch {
      return "";
    }
  };

  /** Look at every codebase once, bottom of each chain first, and start what can start. */
  const tick = (): Promise<void> => {
    ticking = ticking
      .then(() => withParseCache(() => lookAll()))
      .catch((error: unknown) => reportActivity(`  the work loop: ${error instanceof Error ? error.message : String(error)}`));
    return ticking;
  };
  // A testing script written in the background, or not - or one written or fixed in a chat: what waited for it, or halted
  // on it, is looked at again - started, or failed for want of it.
  onScriptRunEnded(() => {
    if (asked.size > 0 || ahead.size > 0) void tick();
  });

  /** The files asked for, each with how: what the loop brings up, worked out again each look. */
  const asked = new Map<string, { model?: string }>();
  /** The files looked ahead at and not asked for since: their codebases are looked at, their pulses held. */
  const ahead = new Map<string, { model?: string }>();
  /** The codebases a look ahead is planning now: the only looks that plan a codebase held for one. */
  const planningAhead = new Set<ModuleState>();

  /**
   * The modules asked for whose plan is not made yet - their code being deleted, what is left being worked out, the
   * planner not started - by name, with since when: each shows as being planned from the moment it is asked for, not
   * only once the planner runs, so the person never looks at nothing.
   */
  const preparing = new Map<string, { since: number; plainFile: string }>();
  const preparingFor = async <T>(plainFile: string, work: () => Promise<T>): Promise<T> => {
    const name = basename(plainFile).replace(/\.plain$/, "");
    if (preparing.has(name)) return work();
    preparing.set(name, { since: Date.now(), plainFile: resolve(options.cwd, plainFile) });
    options.registry.notify?.();
    // A frame to draw it in before what follows: deleting a codebase and committing it hold the event loop.
    await new Promise((resolve) => setTimeout(resolve, 20));
    try {
      return await work();
    } finally {
      preparing.delete(name);
      options.registry.notify?.();
    }
  };

  /**
   * The codebases the requests bring up now - where each module's code lives, and what is to be built on it - those
   * asked for and, unless `requests` names others, those looked ahead at.
   */
  const active = (requests: Iterable<[string, { model?: string }]> = [...asked, ...ahead]): Set<ModuleState> => {
    const states = new Set<ModuleState>();
    for (const [file, request] of requests) {
      let chains: ChainEntry[][];
      try {
        chains = chainsFor(file);
      } catch {
        continue;
      }
      for (const chain of chains) for (const entry of toBuild(chain)) states.add(track(chain.slice(0, chain.indexOf(entry) + 1), request));
    }
    return states;
  };

  /** A codebase the loop no longer looks after: nothing of it is shown, planned or waited for. */
  const forget = (state: ModuleState) => {
    const key = tipEntry(state).buildDir;
    modules.delete(key);
    order.splice(order.indexOf(key), 1);
  };

  const lookAll = async () => {
    // A .plain file taken out of the project is asked for no more, and a codebase whose module's file is gone is
    // forgotten - nothing running there - rather than shown waiting for a plan it will never have.
    for (const file of [...asked.keys()]) if (!existsSync(file)) asked.delete(file);
    for (const file of [...ahead.keys()]) if (!existsSync(file)) ahead.delete(file);
    for (const key of [...order]) {
      const state = modules.get(key)!;
      if (state.running === undefined && !existsSync(tipEntry(state).plainFile)) forget(state);
    }
    const now = active();
    looking = now;
    // Why each codebase stands as it does, before this look: one that changed is told, as a plan that changed is - a
    // module that starts or stops waiting moves no job, and would otherwise go unseen until something else did.
    const whyBefore = new Map([...modules.values()].map((state) => [state, state.why]));
    try {
      for (const key of order) {
        const state = modules.get(key)!;
        // A codebase left behind - built on since - is not looked at, unless a job of it is still running; what it had
        // planned, or waited for, is no longer shown.
        if (now.has(state) || state.running !== undefined) await withModuleConfig(state, () => look(state));
        else {
          state.why = "left behind: the code is built on further up the chain, where changes to it are made";
          state.waitsFor = undefined;
          state.plan = undefined;
          state.conformancePlan = undefined;
        }
      }
    } finally {
      if ([...modules.values()].some((state) => state.why !== whyBefore.get(state))) options.registry.notify?.();
    }
  };

  const look = async (state: ModuleState) => {
    const tip = tipEntry(state);
    let spec: SpecSnapshot;
    try {
      spec = chainSpec(state.chain);
    } catch (error) {
      state.why = `its spec does not parse: ${error instanceof Error ? error.message : String(error)}`;
      // Not planned from a spec that does not parse: what it waited for, and the plan, were the spec's before.
      state.waitsFor = undefined;
      if (state.running === undefined) {
        state.plan = undefined;
        state.conformancePlan = undefined;
      }
      return;
    }
    // The future its coding agents are shown, to the end of the chain: a module to be built on it that does not parse
    // holds it as its own spec would - nothing planned or started here until it parses, a running pulse left to finish.
    // Its plan is kept: the codebase's own spec did not change, and what was planned starts once the module parses.
    try {
      spec = { ...spec, ahead: specToTheEnd(spec) };
    } catch (error) {
      state.why = futureDoesNotParse(error instanceof Error ? error.message : String(error));
      return;
    }
    const specKey = keyOf(spec);
    state.seen = spec;

    if (state.running !== undefined) {
      if (state.running.stopping === true) return;
      // The stop rule: every change the running job makes is still part of the work, measured from the same record.
      const track = state.running.planned.track;
      const own = changesBetween(serializeTree(state.running.from), serializeTree(state.running.after));
      let work = workOf(track, state.running.from, state, spec);
      // A change inside what it regenerates steers it, rather than stopping it or leaving it to the next job.
      if (!stillWanted(own, work) && trySteer(state, spec, own, work)) work = workOf(track, state.running.from, state, spec);
      const ownNow = changesBetween(serializeTree(state.running.from), serializeTree(state.running.after));
      if (!stillWanted(ownNow, work)) {
        const why = whyNotWanted(ownNow, work);
        // The project may have it run to its end instead: what it lands, the next job regenerates the change on top of.
        if (configForSpec(tip.plainFile).allowToStopJobs === false) {
          if (state.running.keptDespite !== why) {
            state.running.keptDespite = why;
            reportActivity(
              `  ${tip.moduleName}: pulse ${state.running.jobId} runs on although ${why} - allow-to-stop-jobs is false: the change is regenerated on top of what it lands`,
            );
          }
        } else {
          state.running.stopping = true;
          state.why = `pulse ${state.running.jobId} was stopped: ${why}, which it was regenerating from`;
          record({ kind: "loop.stopped", why: firstLine(why, 300) }, loopPlace(state, state.running.jobId));
          reportActivity(`  ${tip.moduleName}: ${state.why}`);
          options.registry.stop(
            state.running.jobId,
            `Stopped by turri, not by you: ${why}, which it was regenerating from. What it had done is rolled back, and the spec as it is now is regenerated instead. To have a running pulse finish first and the change regenerated on top of it, set allow-to-stop-jobs: false in config.turri.yaml.`,
          );
          return;
        }
      }
      // Still wanted: what comes after it is planned now, from what it will land - not once it has.
      const planOf = track === "code" ? state.plan : state.conformancePlan;
      if (planOf === undefined || planOf.specKey !== specKey) {
        const running = state.running;
        // Shown as being planned on the regeneration; the status goes on showing the running job.
        const rest = workOf(track, running.after, state, spec).length === 0 ? { jobs: [], notes: [] } : await planIdle(state, spec, running.after, track);
        const next = { specKey, from: serializeTree(running.from), jobs: [running.planned, ...rest.jobs] };
        if (state.running === running) {
          if (track === "code") state.plan = { ...next, notes: rest.notes };
          else state.conformancePlan = { ...next, codeKey: codeKeyOf(state) };
        }
      }
      return;
    }
    // Built in one folder, its records follow the chain's last module: nothing is regenerated for a module put on top.
    const moved = followLastModule(state.chain);
    if (moved !== undefined)
      reportActivity(`  ${tip.moduleName}: the last module of the chain now, not ${moved.from} - the records say so, nothing regenerated for it`);
    hashResources(state, spec);
    if (state.held !== undefined) {
      state.why = state.held.why;
      state.waitsFor = undefined;
      return;
    }
    if (state.halted !== undefined) {
      // Held while neither the spec nor - for a pulse's halt - the testing scripts it ran have changed: a script fixed after
      // the pulse stopped for it lifts the halt, as a spec change does.
      if (state.halted.specKey === specKey && (state.halted.scripts === undefined || state.halted.scripts === scriptsKey(state))) {
        state.why = state.halted.why;
        return;
      }
      state.halted = undefined;
    }
    state.startOver = undefined;
    // Built when functional specs were numbered, before func-ids: nothing is built on it - its chain starts over.
    const old = oldCodebases(state.chain);
    if (old.length > 0) {
      state.startOver = { base: [], codebases: old.map((entry) => entry.moduleName), old: true };
      state.why = OLD_RECORDS_WHY(old.map((entry) => entry.moduleName));
      return;
    }
    const fresh = newlyBased(state.chain);
    if (fresh !== undefined && fresh.rebuild.some((entry) => entry.buildDir === tip.buildDir)) {
      const codebases = fresh.rebuild.map((entry) => entry.moduleName);
      state.startOver = { base: fresh.modules, codebases };
      state.why =
        `it now builds on ${fresh.modules.join(", ")}, which its code was not built on: it is built only once ` +
        `${codebases.join(", ")} ${codebases.length === 1 ? "is" : "are"} started over - code and conformance tests taken out, kept in the history, and built again on ${fresh.modules.join(", ")}`;
      return;
    }
    const below = waitingOn(state);
    state.waitsFor = below?.module;
    if (below !== undefined) {
      state.why = below.why;
      return;
    }
    // A func-id or a scenario-id renamed, and nothing else with it: turri renames it in the records and relabels the tests
    // itself, as one unit of work - no pulse, the code untouched. Failing, it is rolled back whole, and the codebase halts
    // rather than build the functional spec anew.
    // Looked ahead, they are not made - a look ahead writes nothing - and the code is planned from as they would leave it.
    const renamed =
      readRecord(tip.buildDir) === null ? undefined : pureRenames(readRecord(tip.buildDir), readRecord(testsDirOf(state)), spec.tree, tip.moduleName);
    const pending = state.lookedAhead === true && renamed !== undefined && renamed.renames.length > 0 && renamed.code !== null ? renamed.code : undefined;
    if (renamed !== undefined && renamed.renames.length > 0 && state.lookedAhead !== true) {
      const made = makeRenames({
        buildDir: tip.buildDir,
        testsDir: testsDirOf(state),
        moduleName: tip.moduleName,
        renamed,
        place: { project: projectRootOf(tip.buildDir), module: tip.moduleName },
      });
      if (!made) {
        state.halted = {
          why: `renaming ${renamed.renames.map(renameText).join(", ")} failed, and was rolled back - it is tried again once the spec changes, or the module is asked for again`,
          specKey,
        };
        state.why = state.halted.why;
        record({ kind: "loop.halted", why: firstLine(state.halted.why, 300), track: "code" }, { project: projectRootOf(tip.buildDir), module: tip.moduleName });
        return;
      }
    }
    // The module's code first, every job of it; then its conformance tests - once, for the module as built, with one
    // conformance agent and one run of the whole suite - and only then is anything built on it (waitingOn).
    const from = pending !== undefined ? codeTree(pending) : builtOf(state);
    const codeLeft = codeWork(from, spec.tree).length > 0;
    // Held for a look ahead, a codebase is planned by a look ahead alone: a plan that no longer fits is dropped, not made again.
    const mayPlan = state.lookedAhead !== true || planningAhead.has(state);
    if (
      state.conformanceHalted !== undefined &&
      (state.conformanceHalted.key !== conformanceKey(state) || state.conformanceHalted.scripts !== scriptsKey(state))
    )
      state.conformanceHalted = undefined;
    if (!codeLeft && conformanceWanted(state, spec) && state.conformanceHalted === undefined) {
      const tested = testedOf(state);
      if (workOf("conformance", tested, state, spec).length > 0) {
        const testedKey = serializeTree(tested);
        const existing = state.conformancePlan;
        // Made again when the spec, the tests or the code it was planned against moved: what the tests are written for
        // follows the code, and a plan made before a code pulse landed would test it as it was.
        if (
          existing === undefined ||
          existing.specKey !== specKey ||
          existing.from !== testedKey ||
          existing.codeKey !== codeKeyOf(state) ||
          existing.jobs.length === 0
        ) {
          if (!mayPlan) {
            state.conformancePlan = undefined;
            state.why = LOOK_AGAIN;
            return;
          }
          state.conformancePlan = { specKey, from: testedKey, codeKey: codeKeyOf(state), jobs: (await planIdle(state, spec, tested, "conformance")).jobs };
        }
        const next = state.conformancePlan!.jobs[0];
        if (next !== undefined) {
          state.why = undefined;
          startJob(state, spec, tested, next);
          return;
        }
      } else {
        state.conformancePlan = undefined;
      }
    }
    if (!codeLeft) {
      state.plan = undefined;
      // Its scenarios untested for a step of adding tests it skipped: no conformance pulse starts - it waits on that step.
      const gap = state.conformanceHalted === undefined && readRecord(tip.buildDir) !== null ? gapOf(state, spec) : undefined;
      state.why =
        state.conformanceHalted?.why ??
        (gap === undefined
          ? UP_TO_DATE
          : gap.step === "conformance testing script" && awaitsScript(state, "conformance")
            ? SCRIPT_BEING_WRITTEN("conformance testing script")
            : `waiting for its ${gap.step}: ${gap.text}`);
      return;
    }
    const fromKey = serializeTree(from);
    if (state.plan === undefined || state.plan.specKey !== specKey || state.plan.from !== fromKey || state.plan.jobs.length === 0) {
      if (!mayPlan) {
        state.plan = undefined;
        state.why = LOOK_AGAIN;
        return;
      }
      const { jobs, notes } = await planIdle(state, spec, from, "code");
      state.plan = { specKey, from: fromKey, jobs, notes };
      if (jobs.length === 0) {
        state.why = NO_PLAN;
        return;
      }
    }
    if (awaitsScript(state, "unit")) {
      state.why = SCRIPT_BEING_WRITTEN("unit testing script");
      return;
    }
    const lacking = lacksOwnScript(state);
    if (lacking !== undefined) {
      state.why = lacking;
      return;
    }
    state.why = undefined;
    startJob(state, spec, from, state.plan.jobs[0]!);
  };

  const statusOf = (state: ModuleState): ModuleStatus => describe(state).status;

  /** A planned row's codebase and its place there, from its id - `planned-<module>-N`, the longest module name it starts with, as a name may hold a hyphen. */
  const rowOf = (rowId: string): { state: ModuleState; index: number } | undefined => {
    const state = order
      .map((key) => modules.get(key)!)
      .filter((candidate) => rowId.startsWith(`planned-${tipEntry(candidate).moduleName}-`))
      .sort((a, b) => tipEntry(b).moduleName.length - tipEntry(a).moduleName.length)[0];
    if (state === undefined) return undefined;
    const rest = rowId.slice(`planned-${tipEntry(state).moduleName}-`.length);
    return /^[1-9]\d*$/.test(rest) ? { state, index: Number(rest) } : undefined;
  };

  /** The modules asked for that the loop holds nothing of yet - turri just opened, say: their code being planned all the same. */
  const preparingAlone = (): Array<ModuleStatus & { since: number }> => {
    const held = new Set(order.map((key) => tipEntry(modules.get(key)!).moduleName));
    return [...preparing]
      .filter(([name]) => !held.has(name))
      .map(([name, { since, plainFile }]) => ({
        module: name,
        plainFile,
        planned: [
          {
            title: "the work",
            cases: { fresh: false, add: [], patch: [], again: [], delete: [], mechanical: false },
            track: "code" as const,
            planning: true as const,
          },
        ],
        since,
      }));
  };

  /** A codebase's status, and beside each job it lists as planned, the planned job it is - none for one being planned or scheduled. */
  const describe = (state: ModuleState): ReturnType<typeof describeIn> => withModuleConfig(state, () => describeIn(state));
  const describeIn = (
    state: ModuleState,
  ): { status: ModuleStatus; jobs: Array<PlannedJob | undefined>; ahead: Array<{ title: string; specs: string[] } | undefined> } => {
    // What runs next: the code's jobs, then the conformance tests' - the module's, once its code is built - the running job first.
    const running = state.running?.planned;
    const own = (jobs: PlannedJob[] | undefined) => (jobs ?? []).filter((job) => job !== running);
    // A track being planned again shows as that, not as its plan before - and a module asked for, from that moment, as
    // its code being planned: its code deleted, what is left worked out, before the planner runs.
    // One waiting for a module below it is shown waiting, asked for or not: nothing plans it until that one is built -
    // nor one held until a spec parses.
    const planningTrack =
      state.running === undefined
        ? (state.planning ?? (preparing.has(tipEntry(state).moduleName) && state.waitsFor === undefined && !heldUntilItParses(state) ? "code" : undefined))
        : undefined;
    const replanning = planningTrack;
    const jobs = [
      ...(running !== undefined ? [running] : []),
      ...(replanning === "code" ? [] : own(state.plan?.jobs)),
      ...(replanning === "conformance" ? [] : own(state.conformancePlan?.jobs)),
    ];
    const lastCode = jobs.findLastIndex((job) => job.track === "code");
    const planningNow: ModuleStatus["planned"] =
      planningTrack !== undefined
        ? [
            {
              title: planningTrack === "conformance" ? "the conformance tests" : "the work",
              cases: { fresh: false, add: [], patch: [], again: [], delete: [], mechanical: false },
              track: planningTrack,
              planning: true,
            },
          ]
        : [];
    // The conformance tests that follow the code still to build - of its functional specs with scenarios whose tests
    // are not written for them as they read now: planned once the code is built, shown now.
    const codeToBuild = lastCode !== -1 || planningTrack === "code";
    const seen = state.seen?.tree;
    // Not with a step of adding tests skipped: they are not planned until it is taken. Nor with conformance tests off:
    // none is ever planned.
    const testReqs =
      conformanceTestsOn(tipEntry(state).plainFile) &&
      ((seen?.[TEST_REQUIREMENTS] as unknown[] | undefined) ?? []).length > 0 &&
      codeToBuild &&
      testingGap({ moduleName: tipEntry(state).moduleName, plainFile: tipEntry(state).plainFile, tree: seen!, buildDir: tipEntry(state).buildDir }) ===
        undefined;
    // Those of the modules below too: the tip's suite holds the chain's.
    const tested = testedOf(state);
    const sections = [BASE_FUNCTIONAL_SPECS, FUNCTIONAL_REQUIREMENTS];
    // Compared keys sorted: the record is read back from disk, its keys not in the order the parser gives them.
    const written = new Set(sections.flatMap((section) => ((tested[section] as unknown[] | undefined) ?? []).map(itemKey)));
    const behind = sections.flatMap((section) =>
      ((seen?.[section] as Array<{ id: string; module?: string }> | undefined) ?? []).filter((item) => hasScenarios(item) && !written.has(itemKey(item))),
    );
    const afterCode: ModuleStatus["planned"] =
      codeToBuild && testReqs && behind.length > 0 && state.conformanceHalted === undefined && !jobs.some((job) => job.track === "conformance")
        ? [
            {
              title: "conformance tests",
              cases: { fresh: false, add: [], patch: [], again: [], delete: [], mechanical: false },
              track: "conformance",
              afterCode: true,
              specs: behind.map((item) => `${item.module ?? tipEntry(state).moduleName}:${item.id}`),
            },
          ]
        : [];
    const listed: Array<{ entry: ModuleStatus["planned"][number]; job?: PlannedJob }> = [
      ...planningNow.map((entry) => ({ entry })),
      ...jobs.map((job) => ({ entry: { title: job.title, cases: job.cases, track: job.track }, job })),
      ...afterCode.map((entry) => ({ entry })),
    ];
    const planned = listed.map((item) => item.entry);
    const tip = tipEntry(state);
    // While a pulse runs, the renames made once it ends: shown as renames, never as a functional spec taken out and one added.
    const renames =
      state.running !== undefined && state.running.planned.track === "code" && seen !== undefined
        ? pureRenames(readRecord(tip.buildDir), readRecord(testsDirOf(state)), seen, tip.moduleName).renames
        : [];
    const baseFolder = baseFolderOfState(state);
    const status: ModuleStatus = {
      module: tip.moduleName,
      plainFile: tip.plainFile,
      ...(baseFolder !== undefined ? { baseFolder } : {}),
      ...(renames.length > 0 ? { renames: renames.map(renameText) } : {}),
      ...(state.configModule?.name !== undefined ? { configModule: state.configModule.name } : {}),
      ...(state.running !== undefined
        ? {
            running: {
              jobId: state.running.jobId,
              title: state.running.planned.title,
              ...(state.running.steering !== undefined && state.running.steering.steers > 0 ? { steered: [...state.running.steering.notes] } : {}),
            },
          }
        : {}),
      planned: state.running !== undefined ? planned.slice(1) : planned,
      ...(replanning !== "code" && (state.plan?.notes.length ?? 0) > 0 ? { planNotes: [...state.plan!.notes] } : {}),
      ...(state.running === undefined && state.why !== undefined ? { why: state.why } : {}),
      ...(state.running === undefined && state.startOver !== undefined ? { startOver: state.startOver } : {}),
    };
    const shown = state.running !== undefined ? listed.slice(1) : listed;
    return {
      status,
      jobs: shown.map((item) => item.job),
      ahead: shown.map((item) => (item.entry.afterCode === true ? { title: item.entry.title, specs: item.entry.specs ?? [] } : undefined)),
    };
  };

  /**
   * Look after a codebase - its chain up to it - from now on; says its state. Its config is worked out again - its tip's
   * (`configModuleFor`): `asked`, one that cannot be told refuses the ask; otherwise it keeps the one it had.
   */
  const track = (chain: ChainEntry[], request: { model?: string }, asked = false): ModuleState => {
    const tip = tipOf(chain);
    let state = modules.get(tip.buildDir);
    if (state === undefined) {
      state = { chain };
      modules.set(tip.buildDir, state);
      // Bottom of the chain first: a codebase is looked at after those it is built on.
      const at = order.findIndex((key) => modules.get(key)!.chain.some((entry) => entry.buildDir === tip.buildDir));
      if (at === -1) order.push(tip.buildDir);
      else order.splice(at, 0, tip.buildDir);
    }
    state.chain = chain;
    try {
      state.configModule = { name: configModuleFor(tip.plainFile) };
    } catch (error) {
      if (asked) throw error;
    }
    // Its model as its config has it: a module's own file can name a coding model of its own.
    const model = request.model ?? withModuleConfig(state, () => options.modelFor?.(tip.plainFile));
    if (model !== undefined) state.model = model;
    return state;
  };

  /**
   * The codebases `plainFile` is built in, asked for and looked at once: each planned and started, or told why not.
   * Their statuses are read by the caller once it is no longer preparing them - read before, a codebase with nothing
   * to build would still show as being planned.
   */
  const bringUpStates = async (plainFile: string, given: { model?: string }): Promise<ModuleState[]> => {
    const files = codebasesOf(resolve(options.cwd, plainFile));
    for (const file of files) {
      asked.set(file, { ...ahead.get(file), ...asked.get(file), ...given });
      ahead.delete(file);
    }
    // Asked for, its config is worked out - its own file, or one of a module it requires - and pinned to its pulses.
    const states = withParseCache(() =>
      files.flatMap((file) => chainsFor(file).flatMap((chain) => toBuild(chain).map((entry) => track(chain.slice(0, chain.indexOf(entry) + 1), given, true)))),
    );
    // Asked again, a halted codebase is tried again - one the person halted too. Looked ahead at, its kept plan starts.
    for (const state of states) {
      state.halted = undefined;
      state.held = undefined;
      state.lookedAhead = undefined;
      // Asked for again: its conformance tests are written for every functional spec with scenarios, not only those conform named.
      state.conformanceOnly = undefined;
      // A module below it not built at all: it waits for that one, said at once - the looks go bottom first, each the
      // planner's time, and until its own it would show as being planned. Its look says it again, or moves it on.
      const below = state.running === undefined ? belowOf(state.chain).find((entry) => modules.has(entry.buildDir) && !started(entry)) : undefined;
      if (below !== undefined && state.waitsFor === undefined) {
        state.waitsFor = below.moduleName;
        state.why = `waiting for ${below.moduleName}: the code it is built on is not built yet`;
      }
    }
    await tick();
    return [...new Set(states)];
  };

  const loop: WorkLoop = {
    async bringUp(plainFile, given = {}) {
      // Asked for, it shows as being planned at once; once looked at, it is said as it is - one up to date as that.
      const states = await preparingFor(plainFile, () => bringUpStates(plainFile, given));
      return states.map(statusOf);
    },
    async lookAhead(plainFile, given = {}) {
      // Being planned, it shows so at once; what is planned is said once it is - not as being planned.
      const states = await preparingFor(plainFile, async () => {
        const files = codebasesOf(resolve(options.cwd, plainFile));
        for (const file of files) if (!asked.has(file)) ahead.set(file, { ...ahead.get(file), ...given });
        // Its config pinned as an ask pins it: the plan is made, and its pulses run, with the config regenerate would use.
        const tracked = withParseCache(() =>
          files.flatMap((file) =>
            chainsFor(file).flatMap((chain) => toBuild(chain).map((entry) => track(chain.slice(0, chain.indexOf(entry) + 1), given, true))),
          ),
        );
        // A chain with a pulse running is being built as asked, and goes on; every other codebase is held - one asked for
        // earlier too, which would otherwise start the work the look ahead plans.
        const building = (state: ModuleState) => state.chain.some((entry) => modules.get(entry.buildDir)?.running !== undefined);
        for (const state of tracked) {
          if (!building(state)) state.lookedAhead = true;
          planningAhead.add(state);
        }
        try {
          await tick();
        } finally {
          for (const state of tracked) planningAhead.delete(state);
        }
        return tracked;
      });
      return [...new Set(states)].map(statusOf);
    },
    async plannedPulse(rowId) {
      const found = rowOf(rowId);
      if (found === undefined) return undefined;
      const { state, index } = found;
      const { status, jobs } = describe(state);
      const entry = status.planned[index - 1];
      if (entry === undefined) return undefined;
      const tip = tipEntry(state);
      const pulse: PlannedPulse = {
        id: rowId,
        module: tip.moduleName,
        plainFile: tip.plainFile,
        title: entry.title,
        track: entry.track,
        cases: entry.cases,
        index,
        lookedAhead: state.lookedAhead === true,
      };
      const job = jobs[index - 1];
      const why = (text: string): PlannedPulse => ({ ...pulse, why: text });
      if (entry.planning === true) return why("It is being planned now: its prompt is built once the plan is made.");
      if (entry.afterCode === true || job === undefined)
        return why(
          "It is not planned yet: the conformance tests are planned into pulses once the module's code is built, and their prompt is built from that code.",
        );
      if (state.running !== undefined)
        return why(`Pulse ${state.running.jobId} is running in this codebase: what this pulse is given depends on what that one lands.`);
      if (index > 1)
        return why(
          `It follows ${index - 1} planned pulse${index === 2 ? "" : "s"} here: its prompt depends on what ${index === 2 ? "that one lands" : "they land"}, and is built when it starts.`,
        );
      if (job.track === "conformance")
        return why("A conformance pulse's prompt is built from what the code it tests holds once it is built: it is not shown before.");
      // The plan as kept, and only while it fits the ***plain as it is now - else regenerate would plan again.
      let spec: SpecSnapshot;
      try {
        spec = chainSpec(state.chain);
      } catch (error) {
        return why(`Its ***plain does not parse now: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (state.plan === undefined || !state.plan.jobs.includes(job) || state.plan.specKey !== keyOf(spec)) {
        return why("The ***plain changed since it was planned: regenerate would plan it again. Look ahead again to see the new plan.");
      }
      let ahead: ChainEnd[];
      try {
        ahead = specToTheEnd(spec);
      } catch (error) {
        return why(`Its codebase is ${futureDoesNotParse(error instanceof Error ? error.message : String(error))}`);
      }
      const task = await withModuleConfig(state, () => promptOf({ plainFile: tip.plainFile, spec: { ...spec, tree: job.step.tree, ahead }, planned: job }));
      return task !== undefined ? { ...pulse, task } : why("It has no prompt to show.");
    },
    async regenerateAgain(plainFile, given, request = {}) {
      const states = await preparingFor(plainFile, async () => {
        const asked = resolve(options.cwd, plainFile);
        const own = resolveBaseChain(asked, [], undefined, { allowNoFunctionalities: true });
        const module = tipOf(own).moduleName;
        const funcIds = funcIdsNamed(module, [...new Set(Array.isArray(given) ? given : [given])], tipOf(own).funcIds);
        const chains = chainsFor(asked);
        for (const chain of chains) {
          const tip = tipOf(chain);
          if (modules.get(tip.buildDir)?.running !== undefined) throw new Error(`${tip.moduleName} has a pulse running: ask again once it is done.`);
        }
        const found = new Set<string>();
        for (const chain of chains) {
          const tip = tipOf(chain);
          const record = readRecord(tip.buildDir);
          if (record === null) continue;
          const section = tip.moduleName === module ? FUNCTIONAL_REQUIREMENTS : BASE_FUNCTIONAL_SPECS;
          const items = (record[section] as Array<{ module?: string; id?: string }> | undefined) ?? [];
          const named = (item: { module?: string; id?: string }) => (section === FUNCTIONAL_REQUIREMENTS || item.module === module ? (item.id ?? "") : "");
          const taken = items.flatMap((item) => (funcIds.includes(named(item)) ? [named(item)] : []));
          if (taken.length === 0) continue;
          for (const funcId of taken) found.add(funcId);
          const marked = items.map((item) => (funcIds.includes(named(item)) ? { ...item, [REGENERATE_AGAIN]: true } : item));
          writeCodeRecord(tip.buildDir, { ...record, [section]: marked });
          // Its conformance tests were written against the code being replaced: marked with it, in the tests record of the
          // same codebase - the tip's suite holds the chain's - they are written again, checked against the new code, and
          // rewritten where they relied on what the old code chose, once it lands.
          const testsDir = conformanceDirOf(tip);
          const tests = readRecord(testsDir);
          const tested = (tests?.[section] as Array<{ module?: string; id?: string }> | undefined) ?? [];
          if (tested.some((item) => taken.includes(named(item)))) {
            const again = tested.map((item) => (taken.includes(named(item)) ? { ...item, [REGENERATE_AGAIN]: true } : item));
            writeTestsRecord(testsDir, { ...tests, [section]: again });
          }
          recordHistory(tip.buildDir, `${namesOf(module, taken)} to regenerate again`);
        }
        const missing = funcIds.filter((funcId) => !found.has(funcId));
        if (found.size === 0)
          throw new Error(
            `${namesOf(module, missing)} ${missing.length === 1 ? "is" : "are"} not built anywhere, so there is nothing to regenerate again: regenerate builds what is not built.`,
          );
        const brought = await bringUpStates(plainFile, request);
        if (missing.length > 0)
          reportActivity(`  ${namesOf(module, missing)} ${missing.length === 1 ? "is" : "are"} not built anywhere - nothing to regenerate again there`);
        return brought;
      });
      return states.map(statusOf);
    },
    drift(plainFile) {
      const file = resolve(options.cwd, plainFile);
      return withParseCache(() =>
        chainsFor(file).flatMap((chain) =>
          toBuild(chain).map((entry): DriftReport => {
            const codebase = chain.slice(0, chain.indexOf(entry) + 1);
            const tip = tipOf(codebase);
            // The codebase as the loop knows it, or - never asked for - as its records have it.
            const state = modules.get(tip.buildDir) ?? { chain: codebase };
            // Once for a parse scope: a codebase is in the chain of every module above it, and each one's drift reports it.
            return keptForParse(`drift\0${tip.buildDir}\0${codebase.map((each) => each.plainFile).join("\0")}`, () =>
              withModuleConfig(state, (): DriftReport => {
                const report: DriftReport = {
                  module: tip.moduleName,
                  plainFile: tip.plainFile,
                  code: undefined,
                  conformance: undefined,
                  ...(conformanceTestsOn(tip.plainFile) ? {} : { conformanceOff: true as const }),
                };
                let spec: SpecSnapshot;
                try {
                  spec = chainSpec(codebase);
                } catch (error) {
                  return { ...report, why: `its spec does not parse: ${error instanceof Error ? error.message : String(error)}` };
                }
                // A pure rename is no work: shown as one, and the work worked out as though it were made.
                const record = readRecord(tip.buildDir);
                const renamed = record === null ? undefined : pureRenames(record, readRecord(testsDirOf(state)), spec.tree, tip.moduleName);
                if (renamed !== undefined && renamed.renames.length > 0) report.renames = renamed.renames.map(renameText);
                const from = renamed?.code !== undefined && renamed.code !== null ? codeTree(renamed.code) : builtOf(state);
                const fresh = tip.base === null && !started(tip);
                // A codebase with no base module starts from its base folder: one changed since, or missing, is said.
                const base = tip.base === null ? baseFolderDrift(tip.buildDir, tip.plainFile) : undefined;
                if (base !== undefined) report.baseFolder = base;
                const code = codeWork(from, spec.tree);
                report.code = code.length === 0 ? null : casesOf(from, code, { fresh, module: tip.moduleName });
                if (conformanceWanted(state, spec)) {
                  const tested = renamed?.tests ?? testedOf(state);
                  // Against the code record as renamed, when a rename is to be made: the tests follow it.
                  const tests =
                    renamed !== undefined && renamed.renames.length > 0
                      ? changesBetween(serializeTree(tested), serializeTree(conformanceTarget(renamed.code, tested, spec.tree)))
                      : workOf("conformance", tested, state, spec, false);
                  report.conformance = tests.length === 0 ? null : casesOf(tested, tests, { module: tip.moduleName });
                  // Narrowed by conform to the functional specs it named: the others wait, and why is said.
                  const only = state.conformanceOnly;
                  if (only !== undefined && tests.length > 0)
                    report.conformanceOnly = [...only.specs].map((key) => (key.startsWith(":") ? `${tip.moduleName}${key}` : key));
                }
                if (state.running !== undefined) report.running = { jobId: state.running.jobId, title: state.running.planned.title };
                const map = readCodeMap(tip.buildDir);
                const mapped = Object.keys(map).sort();
                if (mapped.length > 0)
                  report.codeMap = mapped.map((key) => ({ spec: key, files: Object.entries(map[key]!).map(([file, what]) => ({ file, what })) }));
                const rebuilding = placeOfCode(tip.buildDir) !== undefined ? readTakeOut(tip.buildDir) : undefined;
                if (rebuilding !== undefined) {
                  report.takingOut = rebuilding.specs;
                  if (rebuilding.takenOut) report.takenOut = true;
                }
                const halted = state.held?.why ?? state.halted?.why ?? state.conformanceHalted?.why;
                if (halted !== undefined) report.why = halted;
                else {
                  // Its scenarios untested for a step of adding tests it skipped: said, as the loop says it.
                  const gap = gapOf(state, spec);
                  if (gap !== undefined) report.why = `waiting for its ${gap.step}: ${gap.text}`;
                }
                if (state.startOver !== undefined) report.startOver = state.startOver;
                // Worked out from the records as the loop's look works it out, so a drift no session has looked at says it
                // too: a codebase built without a module it now requires, or when functional specs were numbered.
                const old = oldCodebases(codebase);
                if (old.length > 0) report.startOver = { base: [], codebases: old.map((entry) => entry.moduleName), old: true };
                else if (state.running === undefined) {
                  const fresh = newlyBased(codebase);
                  if (fresh !== undefined && fresh.rebuild.some((entry) => entry.buildDir === tip.buildDir))
                    report.startOver = { base: fresh.modules, codebases: fresh.rebuild.map((entry) => entry.moduleName) };
                }
                return report;
              }),
            );
          }),
        ),
      );
    },
    async conformance(plainFile, request = {}) {
      const file = resolve(options.cwd, plainFile);
      asked.set(file, { ...ahead.get(file), ...asked.get(file), ...(request.model !== undefined ? { model: request.model } : {}) });
      ahead.delete(file);
      const own = resolveBaseChain(file, [], undefined, { allowNoFunctionalities: true });
      const self = tipOf(own);
      // What the person asks for comes first. Its tests are written in its own codebase, before anything is built on it:
      // a codebase built on it - by a module above - is disposable, and is deleted, a pulse running there stopped first;
      // the module above is regenerated from it once they pass. Only when there are tests to write: asked again for tests
      // it has, nothing is touched.
      if (!conformanceTestsOn(self.plainFile)) {
        throw new Error(
          `Conformance tests are off for ${self.moduleName} (conformance-tests: false, or unset): nothing is conformance tested. ` +
            "/conform in the chat turns them on, or conformance-tests: true in config.turri.yaml. Nothing was started.",
        );
      }
      // Refused before anything is touched: a functional spec not there, nothing to test, or a step of adding tests skipped.
      const { named, withScenarios } = conformanceAskedIn(own, request.funcIds);
      const scratch = request.fromScratch;
      if (scratch !== undefined && named !== undefined && named.length > 0) {
        throw new Error(
          "Name functional specs or ask for the conformance tests from scratch, not both: from scratch writes every one of them again. Nothing was started.",
        );
      }
      // Written already, and asked for again: the named ones written anew where they are tested; from scratch, the module's
      // tests folder taken out - and started again from the module it requires, unless the whole chain's are asked for.
      const again = named !== undefined && named.length > 0 ? conformAgain(file, self, named) : [];
      if (scratch !== undefined) testsFromScratch(file, scratch === "module");
      const tested = new Set(
        ((readRecord(conformanceDirOf(self))?.[FUNCTIONAL_REQUIREMENTS] as Array<{ id?: string }> | undefined) ?? []).map((item) => item.id),
      );
      const toWrite = (named !== undefined && named.length > 0 ? named : withScenarios).some((funcId) => !tested.has(funcId));
      let wentBack = false;
      // From scratch, the tests are written again at the tips, where they were: nothing built on the module is touched.
      if (scratch === undefined && readRecord(self.buildDir) !== null && toWrite) {
        const why = `${self.moduleName}'s conformance tests were asked for, and they come before anything is built on it`;
        // Built in one folder, the chain is one codebase: nothing is built on the module apart from it.
        for (const chain of builtTips(file).filter((built) => !isOneCodebase(built))) {
          const above = chain.slice(chain.findIndex((entry) => entry.buildDir === self.buildDir) + 1);
          if (above.length === 0) continue;
          wentBack = true;
          for (const entry of above) {
            const running = modules.get(entry.buildDir)?.running;
            if (running === undefined) {
              if (started(entry)) discard(entry, why);
              continue;
            }
            if (running.stopping === true && running.discard !== undefined) continue;
            running.stopping = true;
            running.discard = why;
            reportActivity(`  ${entry.moduleName}: pulse ${running.jobId} is stopped and its codebase deleted - ${why}`);
            options.registry.stop(
              running.jobId,
              `Stopped because you asked for ${self.moduleName}'s conformance tests: they come before anything is built on it. ` +
                `${entry.moduleName}'s codebase is deleted, and it is regenerated from ${self.moduleName} once they pass.`,
            );
          }
        }
      }
      const tracked = withParseCache(() =>
        (wentBack ? [own] : chainsFor(file)).flatMap((chain) => toBuild(chain).map((entry) => track(chain.slice(0, chain.indexOf(entry) + 1), request, true))),
      );
      // The module asked for, in its own codebase - and those below it: never the codebases built on it.
      const asking = tracked.find((state) => tipEntry(state).buildDir === self.buildDir);
      const states = asking !== undefined ? tracked.filter((state) => own.some((entry) => entry.buildDir === tipEntry(state).buildDir)) : tracked;
      const tip = asking ?? states.at(-1);
      // Asked for: what a look ahead held here goes on - the modules below with it, or the module waits for them for ever.
      for (const state of tracked) state.lookedAhead = undefined;
      const asks = named !== undefined && named.length > 0 ? named : undefined;
      // Its tests are written already, and a codebase built on it holds its code: nothing to write, nothing touched.
      if (asking === undefined && asks !== undefined && tip !== undefined && again.length === 0) {
        throw new Error(`${self.moduleName}'s conformance tests for ${namesOf(self.moduleName, asks)} are written already. Nothing was started.`);
      }
      // Only the module asked for: one job for all of its tests, or one a functional spec, as this request asks; a halt cleared.
      for (const state of tip !== undefined ? [tip] : []) {
        const separately = request.separately === true;
        if ((state.conformanceSeparately === true) !== separately) state.conformancePlan = undefined;
        state.conformanceSeparately = separately;
        // Named: their tests alone - the others left as they are until the module is asked for again, or conform names none.
        state.conformanceOnly = asks !== undefined ? namedOnly(state, asks, self.moduleName) : undefined;
        state.conformancePlan = undefined;
        state.conformanceHalted = undefined;
        state.halted = undefined;
        state.held = undefined;
      }
      await tick();
      return [...new Set(states)].map((state) => {
        const status = statusOf(state);
        const writing = status.running !== undefined || status.planned.some((job) => job.track === "conformance");
        if (state !== tip || writing) return status;
        return {
          ...status,
          conformanceNote:
            asks !== undefined
              ? `the conformance tests of ${namesOf(status.module, asks)} are written for ${asks.length === 1 ? "it" : "them"} as built: there is nothing to write`
              : `the conformance tests of ${status.module} are written for every functional spec with scenarios, as built: there is nothing to write`,
        };
      });
    },
    async startOver(plainFile, request = {}) {
      const file = resolve(options.cwd, plainFile);
      const own = resolveBaseChain(file, [], undefined, { allowNoFunctionalities: true });
      const rebuild = new Map<string, { entry: ChainEntry; base: string[] }>();
      for (const chain of [...chainsFor(file), own]) {
        const fresh = newlyBased(chain);
        for (const entry of fresh?.rebuild ?? []) rebuild.set(entry.buildDir, { entry, base: fresh!.modules });
      }
      if (rebuild.size === 0) {
        // Built when functional specs were numbered: the whole chain is regenerated from scratch.
        if ([...chainsFor(file), own].some((chain) => oldCodebases(chain).length > 0)) return loop.fromScratch(plainFile, { ...request, chain: true });
        throw new Error(`Nothing of ${tipOf(own).moduleName} has to be started over: its code is built on every base module in its chain.`);
      }
      for (const { entry } of rebuild.values()) {
        if (modules.get(entry.buildDir)?.running !== undefined) throw new Error(`${entry.moduleName} has a pulse running: ask again once it is done.`);
      }
      for (const { entry, base } of rebuild.values()) startAgain(entry, `it now builds on ${base.join(", ")}, which its code was not built on`);
      return loop.bringUp(plainFile, request);
    },
    async fromScratch(plainFile, { chain, ...request } = {}) {
      const states = await preparingFor(plainFile, async () => {
        const file = resolve(options.cwd, plainFile);
        // Where its code lives: the tips its module is built in, or - none built yet - its own codebase. The whole chain:
        // every codebase in those chains, bottom first - a tip taken back to nothing is otherwise started from a copy of
        // the code below it.
        const chains = chainsFor(file);
        const codebases = [...new Map((chain === true ? chains.flat() : chains.map(tipOf)).map((entry) => [entry.buildDir, entry])).values()];
        for (const entry of codebases) {
          if (modules.get(entry.buildDir)?.running !== undefined)
            throw new Error(`${entry.moduleName} has a pulse running: halt it, or ask again once it is done.`);
        }
        const why = chain === true ? "asked to be regenerated from scratch, with its whole chain" : "asked to be regenerated from scratch";
        for (const entry of codebases) if (started(entry)) startAgain(entry, why);
        return bringUpStates(plainFile, request);
      });
      return states.map(statusOf);
    },
    halt(target, reason) {
      const named = target.trim();
      // A planned row's module - the longest name its id starts with, as a name may hold a hyphen - or a module by its name.
      const state = order
        .map((key) => modules.get(key)!)
        .filter((candidate) => {
          const name = tipEntry(candidate).moduleName;
          return named === name || named.startsWith(`planned-${name}-`);
        })
        .sort((a, b) => tipEntry(b).moduleName.length - tipEntry(a).moduleName.length)[0];
      if (state === undefined) return undefined;
      const tip = tipEntry(state);
      if (state.running === undefined && !existsSync(tip.plainFile)) {
        forget(state);
        asked.delete(tip.plainFile);
        return `${tip.moduleName} is no longer in the project - ${basename(tip.plainFile)} is gone - so nothing was to be built there: it is dropped from the regeneration.`;
      }
      const planned = statusOf(state).planned.length;
      const said = reason !== undefined && reason.trim() !== "" ? ` (${reason.trim()})` : "";
      state.held = { why: `you halted it${said} - nothing runs here until it is asked for again` };
      state.why = state.held.why;
      state.waitsFor = undefined;
      state.plan = undefined;
      state.conformancePlan = undefined;
      const running = state.running;
      if (running !== undefined && running.stopping !== true) {
        running.stopping = true;
        options.registry.stop(
          running.jobId,
          `Halted by you${said}: what it had done is rolled back, and nothing more runs in ${tip.moduleName} until it is asked for again.`,
          "person",
        );
      }
      const above = order
        .map((key) => modules.get(key)!)
        .filter((other) => other !== state && looking.has(other) && other.chain.some((entry) => entry.buildDir === tip.buildDir))
        .map((other) => tipEntry(other).moduleName);
      void tick();
      return [
        `Halted ${tip.moduleName}${said}:`,
        running !== undefined ? ` its running pulse ${running.jobId} is being stopped, and what it had done rolled back;` : "",
        planned > 0 ? ` its ${planned} planned pulse${planned === 1 ? "" : "s"} will not start.` : " nothing more is planned there.",
        " Pulses that landed stay.",
        above.length > 0 ? ` ${above.join(", ")} ${above.length === 1 ? "waits" : "wait"} for it.` : "",
        ` It runs again only when asked for - regenerate ${basename(tip.plainFile)} - a spec change does not start it.`,
      ].join("");
    },
    status() {
      return [...order.map((key) => statusOf(modules.get(key)!)), ...preparingAlone().map(({ since: _since, ...status }) => status)];
    },
    planned() {
      const now = Date.now();
      let sequence = Number.MAX_SAFE_INTEGER;
      // The last job - running or planned - of each module, by name: what a module waiting for it waits behind.
      const lastOf = new Map<string, string>();
      // A module asked for that the loop holds nothing of yet: being planned, from the moment it was asked for.
      const early = preparingAlone().map(({ module: name, since }): Job => ({
        id: `planned-${name}-preparing`,
        kind: "regenerate",
        summary: `${name}.plain - being planned`,
        module: name,
        note: "Being planned into pulses now. The first starts as soon as the plan is made.",
        status: "queued",
        sequence: sequence--,
        queuedAt: since,
        startedAt: since,
        waitingOn: [],
        tail: "",
        activity: [],
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
        agents: [],
        transcript: [],
        planning: { since },
      }));
      return [
        ...early,
        ...order.flatMap((key) => {
          const state = modules.get(key)!;
          const tip = tipEntry(state);
          const { status, jobs } = describe(state);
          let before = status.running?.jobId;
          let next = state.running?.number ?? state.pulses ?? 0;
          if (before !== undefined) lastOf.set(tip.moduleName, before);
          // Looked ahead at: every row of it says it waits for the module to be asked for.
          const held = state.lookedAhead === true && state.running === undefined;
          const row = (id: string, summary: string, note: string, waitingOn: string[], conformance = false): Job => ({
            id,
            kind: conformance ? "conformance" : "regenerate",
            summary,
            module: tip.moduleName,
            note: held ? `${LOOKED_AHEAD_NOTE} ${note}` : note,
            ...(held ? { lookedAhead: true as const } : {}),
            ...(state.model !== undefined ? { model: state.model } : {}),
            status: "queued",
            sequence: sequence--,
            queuedAt: now,
            startedAt: now,
            waitingOn,
            tail: "",
            activity: [],
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
            agents: [],
            transcript: [],
          });
          // Waiting for the module below it: not planned yet, but in the queue all the same - behind what it waits for.
          if (state.running === undefined && state.waitsFor !== undefined) {
            const behind = lastOf.get(state.waitsFor);
            const id = `planned-${tip.moduleName}-waiting`;
            lastOf.set(tip.moduleName, id);
            return [
              row(
                id,
                `${basename(tip.plainFile)} - waits for ${state.waitsFor}`,
                `Not planned yet: its work is planned into pulses once ${state.waitsFor} is built - the code it is built on.`,
                behind !== undefined ? [behind] : [],
              ),
            ];
          }
          const moduleFile = slashed(relative(projectDirOf(tip.plainFile), tip.plainFile)) || basename(tip.plainFile);
          return status.planned.map((job, index): Job => {
            const plannedJob = jobs[index];
            const planned = row(
              `planned-${tip.moduleName}-${index + 1}`,
              `${basename(tip.plainFile)} ${job.track === "conformance" ? "conformance: " : ""}${job.title}`,
              job.afterCode === true
                ? `Not planned yet: the conformance tests${job.specs !== undefined && job.specs.length > 0 ? ` of ${job.specs.join(", ")}` : ""} are planned into pulses once the module's code is built.`
                : job.planning === true
                  ? `Being planned into pulses now: ${job.title}. The first starts as soon as the plan is made.`
                  : `Planned, not started: ${casesText(job.cases)}. It is planned again whenever the spec changes or a pulse before it ends.`,
              before !== undefined ? [before] : [],
              job.track === "conformance",
            );
            if (job.planning === true) {
              planned.planning = { since: state.planningSince ?? preparing.get(tip.moduleName)?.since ?? now };
            } else {
              planned.pulse = next += 1;
              if (job.afterCode === true && job.specs !== undefined && job.specs.length > 0) {
                planned.cases = {
                  add: job.specs.map((spec) => {
                    const colon = spec.indexOf(":");
                    return colon === -1 ? { module: tip.moduleName, funcId: spec } : { module: spec.slice(0, colon), funcId: spec.slice(colon + 1) };
                  }),
                  patch: [],
                  again: [],
                  delete: [],
                };
              } else {
                const cases = pulseCases(job.cases, tip.moduleName);
                planned.cases = cases;
                const specCount = cases.add.length + cases.patch.length + cases.again.length + cases.delete.length;
                if (specCount === 0 && plannedJob !== undefined) {
                  const shown = changeDiffInFiles(agentChanges(plannedJob.step.changes, plannedJob.track), moduleFile, (diff) =>
                    whereInFiles(diff, state.chain),
                  );
                  planned.diff = shown.diff;
                  planned.diffWhere = shown.where;
                }
              }
            }
            before = planned.id;
            lastOf.set(tip.moduleName, planned.id);
            return planned;
          });
        }),
      ];
    },
    mapPlan() {
      return {
        files: [...asked.keys(), ...[...ahead.keys()].filter((file) => !asked.has(file))],
        codebases: order.map((key): MapCodebase => {
          const state = modules.get(key)!;
          const tip = tipEntry(state);
          const { jobs, ahead } = describe(state);
          const running = state.running;
          let next = running?.number ?? state.pulses ?? 0;
          const pulses: MapPulse[] = [
            ...(running !== undefined
              ? [
                  {
                    number: running.number,
                    title: running.planned.title,
                    track: running.planned.track,
                    running: true,
                    rowId: running.jobId,
                    before: serializeTree(running.from),
                    after: serializeTree(running.after),
                  },
                ]
              : []),
            ...jobs.flatMap((job, index): MapPulse[] => {
              const rowId = `planned-${tip.moduleName}-${index + 1}`;
              // The conformance tests that follow the code still to build: numbered among the rest, their functional specs by name.
              const following = ahead[index];
              if (following !== undefined)
                return [
                  { number: (next += 1), title: following.title, track: "conformance", running: false, rowId, before: "", after: "", specs: following.specs },
                ];
              return job === undefined
                ? []
                : [{ number: (next += 1), title: job.title, track: job.track, running: false, rowId, before: job.step.before, after: job.step.after }];
            }),
          ];
          const gaveUp = running === undefined && state.why === NO_PLAN ? { why: NO_PLAN } : undefined;
          const stuck =
            running === undefined && state.halted !== undefined
              ? {
                  why: state.halted.why,
                  ...(state.halted.pulse !== undefined ? { pulse: state.halted.pulse } : {}),
                  ...(state.halted.cause !== undefined ? { cause: state.halted.cause } : {}),
                }
              : gaveUp;
          return {
            module: tip.moduleName,
            plainFile: tip.plainFile,
            buildDir: tip.buildDir,
            pulses,
            conformance: testedFuncIds(state.seen?.tree).length > 0,
            ...(state.planning !== undefined ? { planning: state.planning } : {}),
            ...(running === undefined && state.waitsFor !== undefined ? { waitsFor: state.waitsFor } : {}),
            ...(running === undefined && state.why !== undefined ? { why: state.why } : {}),
            ...(stuck !== undefined ? { stuck } : {}),
          };
        }),
      };
    },
    async drain() {
      for (;;) {
        // A pulse that settles meanwhile ticks again: its next pulse is started by that tick, so it is waited for too.
        const looking = ticking;
        await looking;
        if (looking !== ticking) continue;
        const running = order.map((key) => modules.get(key)!.running?.jobId).filter((id): id is string => id !== undefined);
        if (running.length === 0) return;
        await Promise.all(running.map((id) => options.registry.wait(id).catch(() => undefined)));
        // Its settling ticks: let it start what comes next before looking again.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    },
  };
  return loop;
}
