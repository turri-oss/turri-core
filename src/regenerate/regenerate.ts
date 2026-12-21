import { mkdirSync, rmSync, readFileSync } from "node:fs";
import { resolve, relative } from "node:path";
import {
  getFrids,
  TEST_REQUIREMENTS,
  type MarshalledPlainSource,
  type Specifications,
  getSpecificationsForFrid,
  FUNCTIONAL_REQUIREMENTS,
  CONFORMANCE_TESTS,
  ACCEPTANCE_TESTS,
  resolveTemplateDirs,
  resourceFile,
  getInheritedFunctionalSpecs,
} from "../plain/index.ts";
import { confinedTools, createServiceTools, refuseIfModelIsBlind, createExecutor, createWebTools, WEB_TOOLS, ask, BEGIN } from "../agent/index.ts";
import {
  newlyBased,
  startWork,
  readRecord,
  codeTree,
  writeCodeRecord,
  landWork,
  listFiles,
  copyBaseCode,
  seedFromBaseFolder,
  readTakeOut,
  readCodeMap,
  specKey,
  ignoredOutputs,
  abandonWork,
  inheritedRecord,
  sectionsOf,
  inCodebaseOf,
  baseOfCodebase,
  codebaseMap,
  byFileText,
  withoutSpecs,
  digestFiles,
  wroteNothing,
  diffFiles,
} from "../codebase/index.ts";
import { reportStage, unitOf, reportLogNote } from "../context/index.ts";
import { type JobCases, sameSpec, summarizeDiff, changesBetween, serializeTree, misplacedConformanceTests, misplacedTestsPrompt } from "../plan/index.ts";
import {
  projectRootFor,
  type TestScripts,
  withoutConformance,
  findTestScripts,
  requireTestScripts,
  slashed,
  placeOfCode,
  sealOldCode,
  isWithin,
  configForSpec,
  projectAgentsBlock,
  projectAgentsFiles,
  modelSpec,
  inheritModel,
  modelOnly,
} from "../project/index.ts";
import { untilUnitTestsReviewed } from "../review/index.ts";
import {
  gapMark,
  type TestRun,
  createLoopWatch,
  notesForSession,
  createWorkLedger,
  createMyDiffTool,
  createCanItFailTool,
  withNotes,
  withTestingScripts,
  selfCheckNote,
  SUBMIT_WORK_NOTE,
  createScriptTool,
  runUnitScript,
  CODER_COMPACTION,
  type TestRemoval,
  inventoryTests,
  findTestRemovals,
  removalChallengePrompt,
  AGAIN_ASKS,
  againPrompt,
  DRAFT_ASKS,
  draftPrompt,
  SUBMIT_WORK_MISSING,
  NOTES_TURN,
  passedOutcome,
  gapsSince,
} from "../workbench/index.ts";
import { describeSpecChange, futureOf, scenarioContext, buildSpecDiffPrompt, sectionModules, reviewedSpec } from "./prompt.ts";
import { specFolderOf, loadLinkedResources, resourceImages, createCopyResourceTool } from "./resources.ts";
import { type JobSteering, waitingSteer, markTold } from "./steering.ts";
import { ATTEMPTS } from "./stop-report.ts";
import { takeOut } from "./take-out.ts";
import { unitFailures, type UnitBlock } from "./unit-failures.ts";
import { createUnitGate } from "./unit-gate.ts";
import { workspaceBlock } from "./workspace.ts";
import { type MementoSnapshot, applySpecDiff, snapshotMemento } from "./spec-diff.ts";
import type { regeneratePlainDiffResult } from "./plain-diff-result.ts";
import { landChange } from "./land-change.ts";

const MAX_FOLLOW_UPS = ATTEMPTS["unit tests"];

export interface regeneratePlainDiffOptions {
  /** A .plain file of the module the change regenerates code for. */
  plainFile: string;
  /** The change, as a git diff of the .plain files. */
  diff: string;
  /** Where the diff's paths are relative to. Default: the working directory. */
  cwd?: string;
  templateDirs?: string[];
  /** The codebase to regenerate, when modules built on this one branch. */
  inModule?: string;
  /**
   * The diff was already put in when it was written - how that went - and is not to be applied
   * again. Later changes may already be in the file, so the diff may no longer apply.
   */
  applied?: "applied" | "already applied";
  /** The memento parsed with the diff applied. If omitted, snapshot it after applying the diff. */
  memento?: MementoSnapshot;
  model?: string;
  /** Review the code and unit tests once they pass - that they do what the change says. Default: the config's `review:`, else false. */
  unitReview?: boolean;
  /** What the job does to each functional spec (work.ts): its agents are told case by case. Not given: in general. */
  cases?: JobCases;
  /** Build the coding agent's task and stop there: no agent is started. */
  dryRun?: boolean;
  /** The unit test review's model. Default: the project's judge-model, else `model`. */
  judgeModel?: string;
  onDelta?: (delta: string) => void;
  /** The loop's: steers the coding agent when the spec changes inside what it regenerates, and holds the record it lands. */
  steering?: JobSteering;
}

/**
 * Regenerate code from one ***plain diff. Starting from nothing is a diff that adds everything.
 * The code record follows the memento parsed with the diff, plus any steers, even if the files
 * have since changed again. The pulse lands on its unit tests; conformance is a separate job.
 */
export async function regeneratePlainDiff(options: regeneratePlainDiffOptions): Promise<regeneratePlainDiffResult> {
  // What a from-scratch rebuild sealed is opened again however the pulse ends.
  const unseal: Array<() => void> = [];
  try {
    return await regenerateCode(options, unseal);
  } finally {
    for (const open of unseal) open();
  }
}

type CodeTarget = ReturnType<typeof regenerationTarget>;
type CodingAgent = ReturnType<typeof codingAgent>;
type CodingBrief = ReturnType<typeof codingBrief>;
type Executor = Awaited<ReturnType<typeof createExecutor>>;
type Send = (text: string) => Promise<void>;

/** One coding pulse. Keep the starting record, the tests that justify landing and the final target together. */
async function regenerateCode(options: regeneratePlainDiffOptions, unseal: Array<() => void>): Promise<regeneratePlainDiffResult> {
  const target = regenerationTarget(options);
  const { applied, memento, tip, stage, dryRun } = target;
  const { moduleName, tree } = memento;
  const { buildDir } = tip;
  const restructured = recordRestructure(target, options.diff);
  if (restructured) return restructured;
  // Whether the change is done is the project's testing scripts: without them, nothing is built.
  stage("finding the project's testing scripts");
  const root = projectRootFor(tip.plainFile, buildDir);
  // The code is judged by its unit tests alone: the conformance testing script is the conformance job's.
  const scripts = withoutConformance(findTestScripts(root, tip.plainFile, buildDir));
  requireTestScripts(moduleName, scripts, { conformance: false });
  reportLogNote(`  unit testing script: ${slashed(relative(root, scripts.unit))}`);

  const { seen, source } = initialCodebase(memento, dryRun, stage);
  const rebuild = rebuildOf(buildDir, moduleName, options.cases);
  let takenOut: { account: string; tests: string } | undefined;
  if (rebuild && !dryRun) {
    unseal.push(sealOldCode(buildDir, ignoredOutputs(buildDir)));
    if (!rebuild.marker.takenOut) takenOut = await removeOldCode(target, rebuild, options);
  }

  const brief = codingBrief(options, target, seen, source, rebuild);
  const digestsBefore = digestFiles(buildDir);
  // The spec gaps its agents report from here on are told with the result.
  const gapsFrom = gapMark();
  const agent = codingAgent(options, target, brief, scripts, root);
  const { task, work, runs } = agent;
  if (dryRun) {
    return {
      moduleName,
      buildDir,
      diff: applied,
      response: "",
      runs: [],
      attempts: 0,
      testRemovals: [],
      files: { added: [], changed: [], removed: [] },
      passed: false,
      stoppedAt: null,
      task,
    };
  }

  const outcome = await implementChange({ options, target, brief, agent, digestsBefore, root, script: scripts.unit });
  const { steering } = options;
  const { verified, response, attempts, testRemovals, diagnosed } = outcome;
  const files = diffFiles(digestsBefore, digestFiles(buildDir));
  // The report is what the agent said it did, handed over with submit_work - not what it said along the way, which reads
  // as a plan ("next I'll check...") when its last words came before its last tool calls. Without an account, its words.
  const account = work.last()?.summary.trim();
  const base = {
    moduleName,
    buildDir,
    diff: applied,
    response: account !== undefined && account !== "" ? account : response,
    runs,
    attempts,
    testRemovals,
    files,
    ...(steering !== undefined && steering.steers > 0 ? { steered: [...steering.notes] } : {}),
    // A gap the agent met is the person's to decide, whether it landed or not.
    specGaps: gapsSince(gapsFrom, [buildDir]),
    diagnosed,
  };

  if (!verified) {
    undoCode(target, outcome);
    return { ...base, passed: false, stoppedAt: "unit tests", ...(outcome.staticOnly && !outcome.unitReviewStopped ? { staticChecks: true } : {}) };
  }
  stage("unit tests pass - landing the change on them");
  stage("recording what the code is built from, and committing it");
  landChange({
    buildDir,
    moduleName,
    before: brief.builtNow,
    target: steering?.target ?? tree,
    files,
    claims: work.changes(),
    cases: options.cases,
    diff: options.diff,
    ahead: memento.ahead,
    rebuilding: rebuild?.marker,
    takeOut: takenOut,
  });
  return { ...base, passed: true, stoppedAt: null };
}

interface CodingJob {
  options: regeneratePlainDiffOptions;
  target: CodeTarget;
  brief: CodingBrief;
  agent: CodingAgent;
  digestsBefore: Map<string, string>;
  root: string;
  script: string;
}

/** Review fixes and late steers return to the same unit checks before the agent hands the work over. */
async function implementChange(job: CodingJob): Promise<CodeOutcome> {
  const {
    options,
    agent,
    digestsBefore,
    target: { tip, stage },
  } = job;
  const { buildDir } = tip;
  const { work } = agent;
  const executor = await agent.open();

  const { steering } = options;
  try {
    const turns = codingTurns(executor, options, stage);
    stage("turri is implementing the spec change");
    const draft = draftChecks(buildDir, digestsBefore, options.cases?.again ?? [], stage);
    await turns.send(BEGIN);
    const checks = unitChecks(job, turns, draft);
    let verified = await checks.untilPassing();
    let unitReviewStopped = false;
    if (verified && (options.unitReview ?? configForSpec(tip.plainFile).review) === true) {
      verified = await reviewCode(job, turns.send, checks.untilPassing);
      unitReviewStopped = !verified;
    }
    // A steer that came during the review: the agent's turn, and the tests until they pass - within its rounds.
    while (verified && steering !== undefined && waitingSteer(steering) !== undefined) verified = await checks.untilPassing();

    // The code map is the account's: work that lands has handed one over - asked for once, when it has not.
    if (verified && work.count() === 0) {
      stage("asking the coding agent to hand the work over");
      await turns.send(SUBMIT_WORK_MISSING);
    }

    // Notes are kept only with work that lands: work that does not is rolled back, notes and all.
    if (verified) {
      stage("checking the working notes were left");
      await agent.notes.ensureWritten((next) => ask(executor, next, options.onDelta, NOTES_TURN), passedOutcome("unit testing script"));
    }
    return { verified, unitReviewStopped, response: turns.response(), ...checks.progress };
  } finally {
    if (steering !== undefined) steering.deliver = undefined;
    executor.dispose();
    await agent.services.stopAll();
  }
}

function recordRestructure(target: CodeTarget, diff: string): regeneratePlainDiffResult | undefined {
  const {
    tip,
    memento: { tree, moduleName },
    dryRun,
    stage,
    applied,
  } = target;
  // Only laid out differently - definitions moved to a common module, specs moved between modules
  // of the chain: the code already is what the spec says. Nothing to regenerate; the spec is recorded
  // as it is now laid out.
  const builtBefore = readRecord(tip.buildDir, { onDisk: true });
  if (builtBefore !== null && sameSpec(builtBefore, codeTree(tree)) && !dryRun) {
    stage("the specs were only restructured - nothing to regenerate; recording the spec as it is now laid out");
    writeCodeRecord(tip.buildDir, tree);
    landWork(tip.buildDir, `spec restructured: ${summarizeDiff(diff)}`, diff);
    return {
      moduleName,
      buildDir: tip.buildDir,
      diff: applied,
      response: "The specs were only restructured: the code is already built from the same spec, so nothing was regenerated.",
      runs: [],
      attempts: 0,
      testRemovals: [],
      files: { added: [], changed: [], removed: [] },
      passed: true,
      stoppedAt: null,
      restructured: true,
    };
  }
  return undefined;
}

function codingTurns(executor: Executor, options: regeneratePlainDiffOptions, stage: CodeTarget["stage"]) {
  let response = "";
  const send: Send = async (text) => {
    response = await ask(executor, text, options.onDelta);
  };
  const steering = options.steering;
  // The loop reaches the agent in its turn while there is one; between turns a steer waits for the next.
  if (steering !== undefined) {
    steering.deliver = (text) => {
      if (!executor.isStreaming) return false;
      void Promise.resolve(executor.steer(text)).catch(() => undefined);
      stage("the spec changed inside what it regenerates - the coding agent is told, in its turn");
      return true;
    };
  }
  /** A steer the agent has not had yet, given as its next turn: true when there was one. */
  const steerIfWaiting = async (): Promise<boolean> => {
    const text = steering !== undefined ? waitingSteer(steering) : undefined;
    if (text === undefined) return false;
    markTold(steering!);
    stage("the spec changed inside what it regenerates - the coding agent is told");
    await send(text);
    return true;
  };
  return { send, steerIfWaiting, response: () => response };
}

/** Inventory removals and draft requests share the pulse's budget, including after a review. */
function draftChecks(buildDir: string, digestsBefore: Map<string, string>, again: JobCases["again"], stage: CodeTarget["stage"]) {
  let inventory = inventoryTests(buildDir);
  const testRemovals: TestRemoval[] = [];
  let draftAsks = 0;
  function check(): { prompt: string } | "unchanged" | undefined {
    const current = inventoryTests(buildDir);
    const removals = findTestRemovals(inventory, current);
    if (removals.length > 0) {
      // A removed functional spec takes its tests with it; the agent says which and why, as always.
      testRemovals.push(...removals);
      inventory = current;
      stage(`justifying ${removals.length} removed test${removals.length === 1 ? "" : "s"}`);
      return { prompt: removalChallengePrompt(removals, "unit tests") };
    }
    // Conformance tests are the conformance step's, in the tests folder: none of them here.
    const misplaced = misplacedConformanceTests(buildDir);
    if (misplaced.length > 0) {
      stage(`conformance tests in the code folder - sending ${misplaced.length === 1 ? "it" : "them"} back`);
      return { prompt: misplacedTestsPrompt(misplaced, buildDir) };
    }
    // Regenerating functional specs again, nothing written is never the answer: sent back to build them anew, and
    // still nothing, the work does not land.
    if (again.length > 0 && wroteNothing(buildDir, digestsBefore)) {
      if (draftAsks >= AGAIN_ASKS) {
        stage("the coding agent regenerated nothing again - undoing the change");
        return "unchanged";
      }
      draftAsks += 1;
      stage("the coding agent has changed nothing yet - sending it back to build what it regenerates again anew");
      return { prompt: againPrompt(again) };
    }
    // Nothing written - a turn spent planning - leaves nothing to test or review: ask for a best-guess draft, or why none.
    if (draftAsks < DRAFT_ASKS && wroteNothing(buildDir, digestsBefore)) {
      draftAsks += 1;
      stage("the coding agent has changed nothing yet - asking for a best-guess draft, or why the change needs no code");
      return { prompt: draftPrompt() };
    }

    return undefined;
  }
  return { check, testRemovals };
}

interface UnitProgress {
  attempts: number;
  testRemovals: TestRemoval[];
  diagnosed: string[];
  unchanged: boolean;
  staticOnly: boolean;
  blocked?: UnitBlock;
}
interface CodeOutcome extends UnitProgress {
  verified: boolean;
  unitReviewStopped: boolean;
  response: string;
}

/** A single follow-up budget spans the initial work, review fixes and late steers. A pass spends no follow-up. */
function unitChecks({ options, target, agent, brief }: CodingJob, turns: ReturnType<typeof codingTurns>, draft: ReturnType<typeof draftChecks>) {
  const {
    tip,
    stage,
    memento: { moduleName },
  } = target;
  // The debugger's model: its own role's, when the config names one, else a stronger one than the agent it helps -
  // the judge model when the config sets it, else the harness model.
  const projectConfig = configForSpec(tip.plainFile);
  const debuggerModel = modelSpec(inheritModel(projectConfig.judgeModel, inheritModel(projectConfig.harnessModel, modelOnly(options.model))));

  const failures = unitFailures({
    moduleName,
    buildDir: tip.buildDir,
    stage,
    loop: agent.loop,
    changeForReview: brief.changeForReview,
    debuggerModel,
    onDelta: options.onDelta,
  });
  const progress: UnitProgress = { attempts: 0, testRemovals: draft.testRemovals, diagnosed: failures.diagnosed, unchanged: false, staticOnly: false };
  let followUp = 0;
  async function untilPassing(): Promise<boolean> {
    for (; followUp < MAX_FOLLOW_UPS; followUp++) {
      if (await turns.steerIfWaiting()) continue;
      const issue = draft.check();
      if (issue === "unchanged") {
        progress.unchanged = true;
        return false;
      }
      if (issue) {
        await turns.send(issue.prompt);
        continue;
      }
      stage(`running the unit testing script (attempt ${progress.attempts + 1})`);
      progress.attempts++;
      const verdict = await agent.gate.verify(agent.runs);
      if (verdict.ok) {
        progress.staticOnly = false;
        stage(`unit tests pass (attempt ${progress.attempts})`);
        // A steer received during the test run invalidates its pass.
        if (await turns.steerIfWaiting()) continue;
        return true;
      }
      progress.staticOnly = verdict.staticOnly;
      const fix = await failures.repair(verdict, followUp + 1);
      if ("blocked" in fix) {
        progress.blocked = fix.blocked;
        return false;
      }
      await turns.send(fix.prompt);
    }
    return false;
  }
  return { untilPassing, progress };
}

async function reviewCode(input: CodingJob, send: Send, untilPassing: () => Promise<boolean>) {
  const { options, target, brief, agent, digestsBefore, root, script } = input;
  const {
    stage,
    tip,
    memento: { moduleName },
  } = target;
  const { buildDir } = tip;
  const { reviewContext, changeForReview, startedFrom } = brief;
  const { mutationTesting, work } = agent;
  const reviewed = await untilUnitTestsReviewed({
    buildDir,
    atStart: digestsBefore,
    what: `the spec change to module \`${moduleName}\``,
    // As the coding agent had it: the memento the code was built from, and the change.
    // Steered before the review, the change as the agent has it now.
    spec: reviewedSpec({
      moduleName,
      ...reviewContext,
      change: changeForReview(),
      ...(startedFrom !== undefined ? { base: startedFrom } : {}),
    }),
    forChange: true,
    ...(options.cases !== undefined ? { cases: options.cases } : {}),
    label: `${moduleName} spec change`,
    ...(mutationTesting ? { unitScript: script } : {}),
    testingScript: { path: slashed(relative(root, script)), content: readFileSync(script, "utf8") },
    model: options.judgeModel ?? modelSpec(inheritModel(configForSpec(tip.plainFile).judgeModel, modelOnly(options.model))),
    send,
    untilPassing,
    stage,
    onDelta: options.onDelta,
    work,
  });
  stage(`the review took ${reviewed.reviews} review${reviewed.reviews === 1 ? "" : "s"}`);
  return reviewed.passed;
}

function undoCode(target: CodeTarget, outcome: CodeOutcome) {
  const {
    stage,
    unit,
    memento: { moduleName },
  } = target;
  const { unchanged, unitReviewStopped, blocked, staticOnly } = outcome;
  if (!unchanged)
    stage(unitReviewStopped ? "the unit tests pass but still leave the change untested - undoing the change" : "unit tests NOT passing - undoing the change");
  const why = unchanged
    ? "regenerating again, the coding agent built nothing anew"
    : (blocked?.why ?? (staticOnly ? "the spec change did not pass its static checks" : "the spec change did not pass its unit tests"));
  abandonWork(unit, moduleName, why);
  if (blocked) throw blocked.error;
}

/** A dry run reads its base in place. Only real work may seed or copy code. */
function initialCodebase({ chain, moduleName }: MementoSnapshot, dryRun: boolean, stage: (text: string) => void) {
  const tip = chain.at(-1)!;
  const buildDir = tip.buildDir;
  // From scratch there is no build directory yet, and everything the agent runs runs in it.
  if (!dryRun) mkdirSync(buildDir, { recursive: true });
  const empty = listFiles(buildDir).length === 0;
  const source = empty && tip.base !== null ? chain.find((entry) => entry.moduleName === tip.base) : undefined;
  if (source !== undefined && !dryRun) {
    stage(`no code here yet - starting from ${source.moduleName}'s code`);
    copyBaseCode(source.buildDir, buildDir, source.moduleName);
  }
  // A codebase with no base module starts from its base folder, when the config names one: code to build on, files to use.
  if (empty && tip.base === null && !dryRun) {
    const seeded = seedFromBaseFolder(buildDir, tip.plainFile, moduleName);
    if (seeded !== undefined)
      stage(`no code here yet - starting from the base folder ${seeded.folder}, ${seeded.files.length} file${seeded.files.length === 1 ? "" : "s"}`);
  }
  // What the agent is shown it starts from: a dry run copies nothing, and reads the code it would start from where it is.
  const seen = dryRun && source !== undefined ? source.buildDir : buildDir;

  return { seen, source };
}

function startingRecord(buildDir: string, seen: string, source: MementoSnapshot["chain"][number] | undefined): MarshalledPlainSource {
  if (seen === buildDir || !source) return readRecord(buildDir, { onDisk: true }) ?? {};
  const below = readRecord(seen);
  return below === null ? {} : inheritedRecord(below, source.moduleName);
}

/** Read the old map before removing anything. Show the coder only the specs this pulse will rebuild. */
function rebuildOf(buildDir: string, moduleName: string, cases: JobCases | undefined) {
  const place = placeOfCode(buildDir);
  if (!place) return undefined;
  const marker = readTakeOut(buildDir);
  if (!marker) return undefined;
  const map = readCodeMap(buildDir);
  const specs = cases ? new Set([...cases.add, ...cases.patch, ...cases.again].map((spec) => specKey(spec.module ?? moduleName, spec.funcId))) : undefined;
  const here = specs ? marker.specs.filter((key) => specs.has(key)) : marker.specs;
  return { marker, map, tests: place.tests, description: byFileText(map, here) };
}

/** The first pulse removes the old implementation. Its tests' record changes only when the rebuild lands. */
async function removeOldCode(target: CodeTarget, rebuild: NonNullable<ReturnType<typeof rebuildOf>>, options: regeneratePlainDiffOptions) {
  const {
    tip: { buildDir },
    memento: { moduleName },
    unit,
    stage,
  } = target;
  try {
    const out = await takeOut({
      buildDir,
      moduleName,
      specs: rebuild.marker.specs,
      map: rebuild.map,
      ...(options.model !== undefined ? { model: options.model } : {}),
      onDelta: options.onDelta,
    });
    if (out.timedOut) stage("the take-out's time is up - the build goes on from what it left");
    if (isWithin(rebuild.tests, buildDir)) rmSync(rebuild.tests, { recursive: true, force: true });
    return { account: out.response.trim(), tests: rebuild.tests };
  } catch (error) {
    abandonWork(unit, moduleName, "the take-out failed");
    throw error;
  }
}

/** The coder and reviewer see the same starting memento. A steer changes the diff the reviewer sees. */
function codingContext(memento: MementoSnapshot, builtNow: MarshalledPlainSource, options: regeneratePlainDiffOptions) {
  const { moduleName, tree } = memento;
  // The change as it is to the code - from what it is built from to the memento this job records - section by section:
  // what every agent of this change is shown, in place of the raw diff.
  const changes = changesBetween(serializeTree(builtNow), serializeTree(tree));
  const changeText = changes.length > 0 ? describeSpecChange(changes, moduleName) : undefined;
  // The coding agent's view of the change leaves its test reqs out: they say how the conformance tests are written -
  // the conformance job's to read, from the whole change (`changeText`), not the code's.
  const codingChanges = changes.filter((change) => change.section !== TEST_REQUIREMENTS);
  const codingText = codingChanges.length > 0 ? describeSpecChange(codingChanges, moduleName) : undefined;
  /** Steered, the change as its agent has it now: from what the code is built from to what it was steered to. */
  const steeredChange = (): string | undefined => {
    if (options.steering === undefined || options.steering.steers === 0) return undefined;
    const now = changesBetween(serializeTree(builtNow), serializeTree(options.steering.agent)).filter((change) => change.section !== TEST_REQUIREMENTS);
    return now.length > 0 ? describeSpecChange(now, moduleName) : undefined;
  };
  // The future - the memento to the end of the chain, less what the code is built from with this change in it - and the
  // scenarios of every functional spec: context for the coding agent and its reviewer, kept apart from the change.
  const ahead = memento.ahead ?? [{ module: moduleName, tree }];
  const future = futureOf(ahead, tree, moduleName);
  const scenarios = scenarioContext(ahead, moduleName, codingChanges, future);
  const builtFuncIds = [...getFrids(builtNow)];
  const specificationsBefore: Specifications =
    builtFuncIds.length > 0
      ? getSpecificationsForFrid(builtNow, builtFuncIds.at(-1)!)[0]
      : { ...sectionsOf(builtNow), [FUNCTIONAL_REQUIREMENTS]: [], [CONFORMANCE_TESTS]: [], [ACCEPTANCE_TESTS]: [] };
  return {
    codingChanges,
    changeForReview: () => steeredChange() ?? codingText ?? changeText ?? options.diff,
    reviewContext: {
      specifications: specificationsBefore,
      funcIds: builtFuncIds,
      modules: sectionModules(builtNow, moduleName),
      required: getInheritedFunctionalSpecs(builtNow),
      future,
      scenarios,
    },
  };
}

function regenerationTarget(options: regeneratePlainDiffOptions) {
  const cwd = resolve(options.cwd ?? process.cwd());
  const templateDirs = options.templateDirs ?? [];
  const applied = options.applied ?? applySpecDiff(options.diff, cwd);
  const memento = options.memento ?? snapshotMemento(options.plainFile, { cwd, templateDirs, inModule: options.inModule });
  const { moduleName, chain } = memento;

  const tip = chain.at(-1)!;
  const stage = (label: string) => reportStage(`${unitOf(moduleName)}: ${label}`);
  // A base module added now that the code was not built on is not something a change to the code can
  // bring in: the code has to start again, on that module's.
  const fresh = newlyBased(chain);
  if (fresh !== undefined) {
    throw new Error(
      `${tip.moduleName} now builds on ${fresh.modules.join(", ")}, which its code was not built on, so a spec diff cannot bring the change in. ` +
        `Its code has to be started over on it - ${fresh.rebuild.map((entry) => entry.moduleName).join(", ")} taken out, kept in the history, and built ` +
        `again from the bottom of the chain: regenerate it from scratch in the chat, once the user agrees, or turri regenerate ${relative(cwd, tip.plainFile)} --start-over.`,
    );
  }
  stage(
    `the spec diff is ${applied === "applied" ? "applied to the .plain files" : "already in the .plain files"} - regenerating it in ${moduleName}'s codebase`,
  );
  // The change is made to the codebase's last known good state, not to what an interrupted
  // run left half-written.
  // A dry run only reads: another job may be at work in the codebase.
  const dryRun = options.dryRun === true;
  if (!dryRun) stage("starting from the codebase's last commit");
  // The change is one unit - its code and its unit tests - landed whole, with the memento it was built from, or
  // undone whole. Its conformance tests are a job of their own, after it (docs/regenerating.md).
  const unit = dryRun ? undefined : startWork([tip.buildDir], moduleName);

  return { templateDirs, applied, memento, tip, stage, dryRun, unit };
}

function codingBrief(
  options: regeneratePlainDiffOptions,
  target: CodeTarget,
  seen: string,
  source: ReturnType<typeof initialCodebase>["source"],
  rebuild: ReturnType<typeof rebuildOf>,
) {
  const { memento, tip, stage, templateDirs } = target;
  const { moduleName, tree } = memento;
  const { buildDir } = tip;
  const lastFuncId = [...getFrids(tree)].at(-1);
  stage("mapping the codebase and writing the prompt");
  const builtNow = startingRecord(buildDir, seen, source);
  const { codingChanges, reviewContext, changeForReview } = codingContext(memento, builtNow, options);
  const resourceDirs = resolveTemplateDirs(tip.plainFile, templateDirs);
  // A linked file the base folder held, in the codebase still, is used from there: its path is said, and it is not copied.
  // Each linked file whole, read only, where the agent can read and search it: the prompt shows a long one cut short.
  const specFolder = specFolderOf(buildDir);
  const linkedResources = loadLinkedResources(tree, lastFuncId ?? null, resourceDirs, specFolder).map((resource) => {
    const file = resourceFile(resource.target, resourceDirs);
    const inCodebase = file === null ? undefined : inCodebaseOf(file, seen, tip.plainFile);
    return inCodebase !== undefined ? { ...resource, inCodebase } : resource;
  });
  const startedFrom = baseOfCodebase(seen);
  const prompt = buildSpecDiffPrompt({
    moduleName,
    diff: options.diff,
    // The change as it is to the code: from what it is built from to the memento this job records, section by section.
    changes: codingChanges,
    ...reviewContext,
    linkedResources,
    codebase: codebaseMap(seen),
    empty: listFiles(seen).length === 0,
    ...(rebuild?.description ? { takenOut: rebuild.description } : {}),
    // Where each functional spec's code is - a rebuild's taken out already, and shown apart as taken out.
    codeMap: withoutSpecs(readCodeMap(seen), rebuild?.marker.specs ?? []),
    ...(options.cases !== undefined ? { cases: options.cases } : {}),
    ...(startedFrom !== undefined ? { base: startedFrom } : {}),
    ...(placeOfCode(seen) !== undefined ? { buildInto: true } : {}),
  });

  return { builtNow, reviewContext, changeForReview, specFolder, linkedResources, startedFrom, prompt };
}

function codingAgent(options: regeneratePlainDiffOptions, target: CodeTarget, brief: CodingBrief, scripts: TestScripts & { unit: string }, root: string) {
  const {
    tip,
    stage,
    memento: { moduleName },
  } = target;
  const { buildDir } = tip;
  const { specFolder, linkedResources, prompt } = brief;
  const runs: TestRun[] = [];
  // Its own runs of the unit tests, watched for a loop - edits that go back and forth while the failure stays.
  const loop = createLoopWatch(buildDir);
  const fence = confinedTools({ workdir: buildDir, read: [buildDir, specFolder], write: [buildDir], reportsEnvironment: true });
  const notes = notesForSession(buildDir, `${moduleName} spec change`);
  // What it hands over at the end of a turn, for its reviewer.
  const work = createWorkLedger();
  // What it checks its own work with: the diff its reviewer is shown, and whether a test catches a bug - neither decides anything.
  const gate = createUnitGate(buildDir, scripts.unit);
  // can_it_fail, for the coding agent and its reviewer: on unless mutation-testing says otherwise.
  const mutationTesting = configForSpec(tip.plainFile).mutationTesting !== false;
  const selfChecks = [createMyDiffTool({ dir: buildDir, what: "code" }), ...(mutationTesting ? [createCanItFailTool({ buildDir, script: scripts.unit })] : [])];
  // A server it built, it can start and try from outside - stopped when it is done.
  const services = createServiceTools({ dir: buildDir });
  // The script its work is judged by.
  const task = [
    withNotes(withTestingScripts(prompt, scripts, ["unit"], root), buildDir),
    "",
    ...selfCheckNote([...selfChecks.map((tool) => tool.name), "start_service"]),
    ...SUBMIT_WORK_NOTE,
  ].join("\n");

  async function open() {
    // The memento's images need a model that reads them: refused before the agent starts.
    await refuseIfModelIsBlind(options.model, resourceImages(linkedResources).length);
    stage(`starting the coding agent${options.model ? ` (${options.model})` : ""}`);
    // One session for the whole change: its task is its instructions, its work compacted as it gets longer.
    return createExecutor({
      cwd: buildDir,
      customTools: [
        notes.tool,
        notes.gapTool,
        work.tool,
        ...createWebTools(),
        createScriptTool({ kind: "unit", script: scripts.unit, run: () => runUnitScript(buildDir, scripts.unit), runs, watch: loop }),
        ...selfChecks,
        ...services.tools,
        ...fence.tools,
        createCopyResourceTool({ resources: linkedResources, dir: buildDir }),
      ],
      tools: [
        ...fence.names,
        "run_unit_tests",
        ...selfChecks.map((tool) => tool.name),
        ...services.names,
        "update_notes",
        "report_spec_gap",
        "submit_work",
        "copy_resource",
        ...WEB_TOOLS,
      ],
      model: options.model,
      label: `${moduleName} spec change coding agent`,
      role: "coding",
      system: [fence.note, workspaceBlock({ dir: buildDir, hasMyDiff: true }), projectAgentsBlock(projectAgentsFiles(buildDir), { code: true })]
        .filter((part) => part !== "")
        .join("\n\n"),
      task,
      compaction: { instructions: CODER_COMPACTION },
      images: resourceImages(linkedResources),
      checkEnvironment: { run: () => runUnitScript(buildDir, scripts.unit), script: scripts.unit, kind: "unit" },
    });
  }
  return { task, open, gate, loop, notes, services, work, runs, mutationTesting };
}
