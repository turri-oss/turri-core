import { mkdirSync } from "node:fs";
import { extname, basename, resolve, relative } from "node:path";
import {
  refuseIfModelIsBlind,
  confinedTools,
  createServiceTools,
  createExecutor,
  createWebTools,
  WEB_TOOLS,
  type TurnOptions,
  ask,
  BEGIN,
} from "../agent/index.ts";
import {
  type WorkStart,
  startWork,
  listFiles,
  sectionsOf,
  baseOfCodebase,
  readCodeMap,
  digestFiles,
  diffFiles,
  abandonWork,
  landWork,
  sameHistories,
} from "../codebase/index.ts";
import { reportStage, unitOf, reportSpec, reportLogNote, reportActivity, reportSpecConflict } from "../context/index.ts";
import { record, signatureHash } from "../ledger/index.ts";
import {
  type MarshalledPlainSource,
  PLAIN_SOURCE_FILE_EXTENSION,
  resolveTemplateDirs,
  plainFileParser,
  getFrids,
  getSpecificationsForFrid,
  type Specifications,
  FUNCTIONAL_REQUIREMENTS,
  CONFORMANCE_TESTS,
  ACCEPTANCE_TESTS,
  TEST_REQUIREMENTS,
  getInheritedFunctionalSpecs,
} from "../plain/index.ts";
import { type JobCases, misplacedConformanceTests, misplacedTestsPrompt } from "../plan/index.ts";
import {
  testsDirUnder,
  modulesRoot,
  placeOfCode,
  projectDirOf,
  testDirOf,
  defaultBuildDir,
  modelSpec,
  inheritModel,
  configForSpec,
  modelOnly,
  findTestScripts,
  projectRootFor,
  requireTestScripts,
  slashed,
  projectAgentsBlock,
  projectAgentsFiles,
  staticChecksOnly,
} from "../project/index.ts";
import { renderPrompt } from "../prompts/index.ts";
import {
  ATTEMPTS,
  specFolderOf,
  loadLinkedResources,
  resourceImages,
  buildConformancePrompt,
  sectionModules,
  createCopyResourceTool,
  workspaceBlock,
} from "../regenerate/index.ts";
import { type ReviewProblem, type SpecContext, reviewFeedbackPrompt } from "../review/index.ts";
import { missingToolchainError, toolchainError } from "../sandbox/index.ts";
import {
  type TestRun,
  type TestRemoval,
  withTestingScripts,
  type ScriptRun,
  recordNote,
  notesForSession,
  createLoopWatch,
  createWorkLedger,
  notesToRead,
  withNotes,
  SUBMIT_WORK_NOTE,
  createScriptTool,
  runConformanceScript,
  runUnitScript,
  createMyDiffTool,
  CONFORMANCE_COMPACTION,
  inventoryTests,
  findTestRemovals,
  removalChallengePrompt,
  failureSignature,
  scriptFailure,
  verifyUnitSuite,
  readNotes,
  unanswered,
  unansweredPrompt,
  reflectOnReview,
  NOTES_TURN,
  passedOutcome,
} from "../workbench/index.ts";
import {
  type ConflictScope,
  type RaisedConflict,
  createSpecConflictTool,
  sortedRefs,
  conflictKey,
  SPEC_CONFLICT_RAISES,
  specConflictRecheckPrompt,
} from "./spec-conflict.ts";
import { chooseTestsFolder } from "./tests-folder.ts";
import { buildingSpec, touchedFunctionalities, testedSpecOf, specText, plainFilesOf } from "./conformance-spec.ts";
import { suiteReview } from "./suite-review.ts";
import { labelIssue } from "./test-labels.ts";
import { failureTracker, debugSuite, stuckSuite, failureLine } from "./suite-failures.ts";

export { failureLine, IDLE_FIXES } from "./suite-failures.ts";

const DEFAULT_MAX_ROUNDS = ATTEMPTS.conformance;

/**
 * A module's conformance tests: one directory, `plain_modules/<module>/tests`, organised
 * however the tests are best organised. It holds the tests of the modules it requires too,
 * copied up with their code, so running it is the regression suite of the whole chain.
 */
export function conformanceDirFor(moduleName: string, root?: string): string {
  return testsDirUnder(root ?? modulesRoot(), moduleName);
}

/**
 * A codebase's conformance tests' folder, by the module at its tip: `plain_modules/<module>/tests` in its project - or,
 * for a `build-into:` folder, the one chosen in it (place.ts).
 */
export function conformanceDirOf(tip: { moduleName: string; plainFile: string; buildDir: string }): string {
  return placeOfCode(tip.buildDir)?.tests ?? conformanceDirFor(tip.moduleName, modulesRoot(projectDirOf(tip.plainFile)));
}

export interface RegenerateConformanceTestsOptions {
  /** What the job does to each functional spec (work.ts): its agent is told case by case. */
  cases?: JobCases;
  plainFile: string;
  funcId?: string;
  templateDirs?: string[];
  /** The regenerated code under test. Must exist and be non-empty. */
  buildDir?: string;
  /** Where the tests are written. Defaults to `<cwd>/plain_modules/<module>/tests`. */
  conformanceDir?: string;
  onDelta?: (delta: string) => void;
  onRun?: (command: string, exitCode: number) => void;
  /** Runs of the whole suite the harness makes before giving up. */
  maxRounds?: number;
  /** "provider/model-id". Omitted: whatever pi is configured to use. */
  model?: string;
  /** The test review's model. Omitted: the project's judge-model, else `model`. */
  judgeModel?: string;
  dryRun?: boolean;
  /** Update the tests for a spec change, given as a diff, rather than for one functionality. */
  diff?: string;
  /**
   * For a spec change: what the tests are written for once it lands - the tests record it writes. Every scenario in it
   * has a labelled test before a run counts, and a label naming nothing in it sends the agent back.
   */
  recorded?: MarshalledPlainSource;
  /** That change section by section, as the agent is shown it in place of the diff. */
  change?: string;
  /**
   * The memento parsed when that change was written. The file may already contain later changes by the time
   * the conformance tests are regenerated.
   */
  memento?: { moduleName: string; tree: MarshalledPlainSource };
  /**
   * This is a later step of work already under way, whose changes are not committed yet - a
   * spec diff's conformance step - so the module is not put back to its last commit first.
   */
  continuing?: boolean;
}

export interface RegenerateConformanceTestsResult {
  moduleName: string;
  funcId: string;
  buildDir: string;
  conformanceDir: string;
  prompt: string;
  response: string;
  files: string[];
  runs: TestRun[];
  /** Whether the harness's own run of the whole suite passed - and the unit tests with it. */
  passed: boolean;
  /** How many times the harness ran the conformance testing script: the rounds it judged. */
  rounds?: number;
  /** Whether the agent changed the code to make the tests pass. */
  codeChanged: boolean;
  /**
   * The code and the tests as they were at the harness's last green run - the whole suite and the unit tests passing -
   * file by file: what is still as it was then needs no run of the whole suite again.
   */
  green?: { code: Map<string, string>; tests: Map<string, string> };
  /** Conformance tests, and unit tests, that went missing mid-run and had to be justified. */
  testRemovals: TestRemoval[];
  /** What the debugger found, each time the suite kept failing the same way and it was asked. */
  diagnosed?: string[];
  /**
   * The spec contradicts itself: two functional specs that cannot both hold, raised by the conformance agent the times
   * it takes to count. The run stopped on it - nothing in the code or the tests can fix it.
   */
  specConflict?: { functionalities: Array<{ module: string; funcId: string }>; reason: string };
  /**
   * The run failed the same way round after round - and again after the debugger looked at it - or the agent's fixes
   * changed nothing. It stopped rather than spend its attempts on it.
   */
  stuck?: { failure: string; rounds: number; error: string; times: number; changedNothing?: boolean };
  /** The tests were sent back to be written and labelled, and never were: what was missing the last time. */
  unlabelled?: string[];
  /** The tests were optimised as far as the allowed reviews could take them: what the last one still suggested. */
  reviewWaived?: ReviewProblem[];
  /** The suite passed, but the tests never passed review: what the review last found. */
  review?: Array<{ file: string; test?: string; kind: "missing" | "bad"; what: string }>;
}

/**
 * Write black-box conformance tests for one functionality of a .plain specification - or bring them in line with a
 * spec change - and make the code pass them.
 *
 * One agent does it all: it writes the tests in the tests folder, reads the code for how the software is reached, and
 * fixes the code where a test shows it does not do what the spec says - its file tools and its shell reach both
 * folders. The harness decides when it is done: its own run of the whole conformance suite, and the unit tests with
 * it. A failure goes back to the agent; one that keeps coming back gets a debugger's fresh look.
 *
 * Runs after the functionality has been regenerated: the build directory is the subject,
 * and this refuses to start without one.
 */
export async function regenerateConformanceTests(options: RegenerateConformanceTestsOptions): Promise<RegenerateConformanceTestsResult> {
  const target = conformanceTargetOf(options);
  const { moduleName, funcId } = target;

  const workspace = await conformanceWorkspace(options, target);
  const { buildDir, conformanceDir, root, scripts } = workspace;
  const brief = await conformanceBrief(options, target, workspace);
  const { prompt } = brief;

  if (options.dryRun) {
    return {
      moduleName,
      funcId: funcId ?? "",
      buildDir,
      conformanceDir,
      prompt,
      response: "",
      files: listFiles(conformanceDir),
      runs: [],
      passed: false,
      codeChanged: false,
      testRemovals: [],
    };
  }
  mkdirSync(conformanceDir, { recursive: true });
  reportLogNote(`  conformance testing script: ${slashed(relative(root, scripts.conformance!))}`);
  reportActivity(`  the suite so far: ${listFiles(conformanceDir).length} files in ${relative(root, conformanceDir)}`);

  const run = prepareRun(options, target, workspace, brief);
  const agent = await openAgent(run);
  try {
    const outcome = await verifySuite(run, agent);
    return await finishRun(run, agent, outcome);
  } finally {
    agent.executor.dispose();
    run.review?.dispose();
    await agent.services.stopAll();
  }
}

type SuiteRun = ReturnType<typeof prepareRun>;
type SuiteAgent = Awaited<ReturnType<typeof openAgent>>;

function prepareRun(options: RegenerateConformanceTestsOptions, target: ConformanceTarget, workspace: ConformanceWorkspace, brief: ConformanceBrief) {
  const { moduleName, tree, forChange, funcId, funcIds } = target;
  const { buildDir, conformanceDir, stage, specifications, judgeModel } = workspace;
  const { required, touched } = brief;
  const runs: TestRun[] = [];
  const unitRuns: TestRun[] = [];
  const testRemovals: TestRemoval[] = [];
  const codeBefore = digestFiles(buildDir);
  const codeChanged = () => {
    const diff = diffFiles(codeBefore, digestFiles(buildDir));
    return diff.added.length + diff.changed.length + diff.removed.length > 0;
  };

  const label = `${moduleName} ${options.diff !== undefined ? "spec change" : funcId}`;
  // The scenarios the run's tests carry out: those of every functionality the change touches, or of the one under test.
  const carriedOut = forChange ? touched : [testedSpecOf(specifications, funcId!)];
  // The spec as the reviewer and the debugger read it.
  const specContext: SpecContext = {
    moduleName,
    text: specText(specifications, moduleName, funcIds, required, carriedOut, options.change ?? options.diff, sectionModules(tree, moduleName)),
  };
  // Any functionality of the codebase - this module's, and those of the modules it requires. A
  // functionality's run may raise a spec conflict only with that functionality; a spec diff's, between any two.
  const own = (forChange ? funcIds : funcIds.slice(0, funcIds.indexOf(funcId!) + 1)).map((id) => ({ module: moduleName, funcId: id }));
  const scope: ConflictScope = {
    functionalities: [...required.map((spec) => ({ module: spec.module, funcId: spec.funcId })), ...own],
    ...(forChange ? { touchedModules: [...new Set(touched.map((item) => item.module ?? moduleName))] } : { tested: { module: moduleName, funcId: funcId! } }),
  };
  const trackConflict = conflictTracker(options.plainFile, target, workspace, brief, label);
  /** A spec conflict the agent raised in its last turn, not yet counted - set by its tool, mid-turn. */
  const raised: { conflict?: RaisedConflict } = {};
  const projectConfig = configForSpec(options.plainFile);
  const review =
    projectConfig.review === true
      ? suiteReview(
          {
            ...(options.cases !== undefined ? { cases: options.cases } : {}),
            buildDir,
            conformanceDir,
            spec: specContext,
            functionalities: carriedOut,
            forChange,
            label,
            model: judgeModel,
            onDelta: options.onDelta,
          },
          stage,
        )
      : undefined;

  return {
    options,
    target,
    workspace,
    brief,
    runs,
    unitRuns,
    testRemovals,
    codeChanged,
    label,
    carriedOut,
    specContext,
    scope,
    trackConflict,
    raised,
    projectConfig,
    review,
  };
}

function attemptJournal({ workspace: { buildDir, conformanceDir }, label }: SuiteRun) {
  /**
   * One attempt at the failing run, written into the notes' pitfalls - what the agent reads first after a compaction,
   * and the next run starts from - as cause and effect: what failed, and what was changed; the next attempt's line shows
   * what came of it. Numbered in the line itself: two attempts that went the same way are two lines, not one.
   */
  const recordAttempt = (attempt: number, run: ScriptRun | string, files: string[]) => {
    const changed = files.length === 0 ? "nothing" : `${files.slice(0, 6).join(", ")}${files.length > 6 ? ` and ${files.length - 6} more` : ""}`;
    recordNote(
      conformanceDir,
      "pitfalls",
      `attempt ${attempt}: ${typeof run === "string" ? run : `failed with ${failureLine(run)}`} → the conformance agent changed ${changed}`,
      `${label} conformance attempt ${attempt}`,
    );
  };
  /** Run a turn, and say which files of the code and the tests it changed. */
  const changing = async <T>(work: () => Promise<T>): Promise<{ result: T; files: string[] }> => {
    const code = digestFiles(buildDir);
    const tests = digestFiles(conformanceDir);
    const result = await work();
    const named = (prefix: string, diff: { added: string[]; changed: string[]; removed: string[] }) => [
      ...diff.added.map((file) => `${prefix}/${file} (added)`),
      ...diff.changed.map((file) => `${prefix}/${file}`),
      ...diff.removed.map((file) => `${prefix}/${file} (removed)`),
    ];
    return { result, files: [...named("code", diffFiles(code, digestFiles(buildDir))), ...named("tests", diffFiles(tests, digestFiles(conformanceDir)))] };
  };

  return { recordAttempt, changing };
}

async function openAgent(run: SuiteRun) {
  const {
    options,
    target: { moduleName },
    workspace: { buildDir, conformanceDir, stage, scripts },
    brief: { prompt, specFolder, linkedResources },
    label,
    scope,
    raised,
    runs,
    unitRuns,
  } = run;
  // The conformance agent: its file tools and its shell read and write the tests folder and the code alike - it writes
  // the tests, and fixes the code where they show it wrong. The full outputs of test runs come through read_output.
  const fence = confinedTools({
    workdir: conformanceDir,
    read: [conformanceDir, buildDir, specFolder],
    write: [conformanceDir, buildDir],
    reportsEnvironment: true,
  });
  // Its notes are the tests' own, beside them: what it learns of black-box testing this module is no coding agent's to
  // read. It reads the code's too.
  const notes = notesForSession(conformanceDir, `${label} conformance`);
  // Its own runs of the suite, watched for a loop - edits that go back and forth, in the code or the tests, while the failure stays.
  const loop = createLoopWatch(buildDir, conformanceDir);
  // What it starts to try the code - a server - stopped when the run ends.
  const services = createServiceTools({ dir: buildDir, read: [buildDir, conformanceDir], write: [buildDir, conformanceDir] });
  // What it hands over at the end of a turn, for its reviewer.
  const work = createWorkLedger();
  const codeNotes = notesToRead(buildDir);
  const task = [
    withNotes(prompt, conformanceDir),
    ...(codeNotes !== ""
      ? [
          "",
          renderPrompt("regenerate/conformance-code-notes", {
            notes: codeNotes.replace("<notes from earlier agents>", "<notes on the code>").replace("</notes from earlier agents>", "</notes on the code>"),
          }),
        ]
      : []),
    "",
    ...SUBMIT_WORK_NOTE,
  ].join("\n");
  stage(`starting the conformance agent${options.model ? ` (${options.model})` : ""}`);
  // One session for the whole run: its task is its instructions, its work compacted as it gets longer.
  const executor = await createExecutor({
    cwd: conformanceDir,
    customTools: [
      notes.tool,
      notes.gapTool,
      work.tool,
      ...createWebTools(),
      ...fence.tools,
      createScriptTool({
        kind: "conformance",
        script: scripts.conformance,
        run: () => runConformanceScript(buildDir, [conformanceDir], scripts),
        runs,
        onRun: options.onRun,
        watch: loop,
      }),
      createScriptTool({ kind: "unit", script: scripts.unit, run: () => runUnitScript(buildDir, scripts.unit!), runs: unitRuns }),
      createMyDiffTool({ dir: conformanceDir, what: "tests" }, { dir: buildDir, what: "code" }),
      ...services.tools,
      createSpecConflictTool({ moduleName, scope, onRaise: (conflict) => void (raised.conflict = conflict) }),
      createCopyResourceTool({ resources: linkedResources, dir: conformanceDir }),
    ],
    tools: [
      ...fence.names,
      "run_conformance_tests",
      "run_unit_tests",
      "my_diff",
      ...services.names,
      "update_notes",
      "report_spec_gap",
      "report_spec_conflict",
      "submit_work",
      "copy_resource",
      ...WEB_TOOLS,
    ],
    model: options.model,
    label: `${label} conformance agent`,
    role: "conformance",
    system: [fence.note, workspaceBlock({ dir: conformanceDir, hasMyDiff: true }), projectAgentsBlock(projectAgentsFiles(conformanceDir), { code: true })]
      .filter((part) => part !== "")
      .join("\n\n"),
    task,
    compaction: { instructions: CONFORMANCE_COMPACTION },
    checkEnvironment: { run: () => runConformanceScript(buildDir, [conformanceDir], scripts), script: scripts.conformance!, kind: "conformance" },
    images: resourceImages(linkedResources),
  });

  let response = "";
  /** A turn of the conformance agent. */
  const askAgent = async (text: string, turn?: TurnOptions): Promise<string> => {
    response = await ask(executor, text, options.onDelta, turn);
    return response;
  };

  return { executor, services, askAgent, notes, loop, work, response: () => response };
}

interface Outcome {
  verified: boolean;
  rounds: number;
  diagnosed: string[];
  green?: RegenerateConformanceTestsResult["green"];
  lastReview?: ReviewProblem[];
  specConflict?: RegenerateConformanceTestsResult["specConflict"];
  stuck?: RegenerateConformanceTestsResult["stuck"];
  unlabelled?: string[];
}

function startingStage({ options, carriedOut }: SuiteRun): string {
  if (options.diff !== undefined) return "turri is bringing the conformance tests in line with the spec change";
  const scenarios = carriedOut.reduce((count, item) => count + item.conformance.length + item.acceptance.length, 0);
  return `turri is writing the conformance tests of its ${scenarios} scenario${scenarios === 1 ? "" : "s"}`;
}

/** The turn budget includes label repairs and conflict checks. Only a harness run counts as a round. */
async function verifySuite(run: SuiteRun, agent: SuiteAgent): Promise<Outcome> {
  const { stage, buildDir, conformanceDir } = run.workspace;
  const { askAgent } = agent;
  const { testsAtStart, check } = suiteChecks(run);
  stage(startingStage(run));
  await askAgent(BEGIN);

  const outcome: Outcome = { verified: false, rounds: 0, diagnosed: [] };
  const maxRounds = run.options.maxRounds ?? DEFAULT_MAX_ROUNDS;
  const failures = suiteRepairs(run, agent, outcome, maxRounds);
  for (let turn = 0; turn < maxRounds; turn++) {
    const issue = check();
    if (issue) {
      if (!("ask" in issue)) return { ...outcome, ...issue };
      await askAgent(issue.ask);
      continue;
    }
    outcome.rounds += 1;
    const result = await runSuite(run, outcome.rounds, maxRounds);
    if (result.signature !== undefined) {
      outcome.stuck = await failures.repair(result.recheck, result.signature);
      if (outcome.stuck) break;
      continue;
    }
    failures.passed();
    if (!(await unitsPass(run, agent, outcome.rounds))) continue;
    outcome.green = { code: digestFiles(buildDir), tests: digestFiles(conformanceDir) };
    outcome.lastReview = await reviewSuite(run, agent, testsAtStart, outcome.rounds);
    if (outcome.lastReview === undefined) return { ...outcome, verified: true };
  }
  return outcome;
}

async function runSuite(run: SuiteRun, rounds: number, maxRounds: number) {
  const {
    options,
    runs,
    target: { moduleName },
    workspace: { stage, buildDir, conformanceDir, scripts, start },
  } = run;
  stage(`running the conformance testing script on the whole suite (attempt ${rounds} of ${maxRounds})`);
  const recheck = await runConformanceScript(buildDir, [conformanceDir], scripts);
  runs.push({ command: recheck.command, exitCode: recheck.exitCode });
  options.onRun?.(recheck.command, recheck.exitCode);
  const signature = recheck.exitCode !== 0 ? failureSignature(recheck) : undefined;
  record({
    kind: "gate.round",
    gate: "conformance",
    round: rounds,
    of: maxRounds,
    ...(signature !== undefined ? { signature: signatureHash(signature) } : {}),
  });
  // The script cannot find its toolchain: the machine lacks it, and no change to the tests or the code would pass it.
  // The pulse stops - rolled back by the loop - and the person is told; the agent is not sent to work around it.
  const lacking = recheck.exitCode !== 0 ? missingToolchainError(recheck, { moduleName, script: scripts.conformance!, kind: "conformance" }) : undefined;
  if (lacking !== undefined) {
    if (start !== undefined) abandonWork(start, moduleName, "the conformance testing script could not run");
    throw lacking;
  }

  return { recheck, signature };
}

function suiteRepairs(run: SuiteRun, agent: SuiteAgent, outcome: Outcome, maxRounds: number) {
  const {
    options,
    projectConfig,
    label,
    specContext,
    raised,
    workspace: { stage, buildDir, conformanceDir, scripts, start },
  } = run;
  const { loop, askAgent } = agent;
  const { changing, recordAttempt } = attemptJournal(run);
  const tracker = failureTracker();
  // The debugger's model: its own role's, when the config names one, else a stronger one than the agent it helps -
  // the judge model when the config sets it, else the harness model.
  const debuggerModel = modelSpec(inheritModel(projectConfig.judgeModel, inheritModel(projectConfig.harnessModel, modelOnly(options.model))));

  const context = {
    moduleName: run.target.moduleName,
    buildDir,
    conformanceDir,
    script: scripts.conformance!,
    start,
    label,
    task: specContext.text,
    debuggerModel,
    onDelta: options.onDelta,
    stage,
  };
  async function repair(recheck: ScriptRun, signature: string) {
    const { rounds, diagnosed } = outcome;
    const decision = tracker.failed(signature, recheck.timedOut === true, loop);
    if (decision.kind === "stop") return stuckSuite(context, recheck, rounds, decision);
    let failure = scriptFailure(recheck, "conformance testing");
    if (decision.kind === "debug") failure = await debugSuite(context, recheck, decision, failure, diagnosed);
    stage(
      staticChecksOnly(recheck)
        ? "the conformance tests pass, and their static checks do not - back to the conformance agent"
        : `conformance tests failing - the conformance agent works out whether the code or the tests are wrong (round ${rounds} of ${maxRounds})`,
    );
    const fixed = await changing(() => askAgent(failure));
    recordAttempt(rounds, recheck, fixed.files);

    const result = raised.conflict !== undefined ? "conflict" : fixed.files.length > 0 ? "changed" : "idle";
    if (tracker.repaired(result)) return stuckSuite(context, recheck, rounds, { kind: "idle" });
    return undefined;
  }
  return { repair, passed: tracker.passed };
}

async function unitsPass(run: SuiteRun, agent: SuiteAgent, rounds: number) {
  const {
    unitRuns,
    target: { moduleName },
    workspace: { stage, scripts, start, buildDir },
  } = run;
  const { askAgent } = agent;
  stage(`conformance tests pass (attempt ${rounds})`);
  // Done is both: the conformance suite passing, and the unit tests with it - whether or not
  // the code looks changed. Conformance passing on code whose unit tests fail is not done.
  stage("running the unit testing script too");
  const unit = await verifyUnitSuite(buildDir, unitRuns, scripts.unit!);
  if (!unit.ok && unit.missing !== undefined) {
    if (start !== undefined) abandonWork(start, moduleName, "the unit testing script could not run");
    throw toolchainError(unit.missing, { moduleName, script: scripts.unit!, kind: "unit" });
  }
  if (!unit.ok) {
    stage("unit tests NOT passing - back to the conformance agent");
    await askAgent(renderPrompt("regenerate/conformance-unit-tests-fail", { failure: unit.prompt }));
    return false;
  }
  stage("unit tests pass too");

  return true;
}

/** Reviews can request fixes, but never substitute for a green run of both suites. */
async function reviewSuite(run: SuiteRun, agent: SuiteAgent, testsAtStart: Map<string, string>, rounds: number) {
  const {
    review,
    workspace: { conformanceDir },
  } = run;
  if (!review) return undefined;
  const { work, askAgent } = agent;
  const { changing, recordAttempt } = attemptJournal(run);
  const { added, changed } = diffFiles(testsAtStart, digestFiles(conformanceDir));
  const problems = await review.assess([...added, ...changed], work);
  if (problems === undefined) return undefined;
  const pitfalls = readNotes(conformanceDir).pitfalls;
  const fixed = await changing(async () => {
    const answered = await askAgent(reviewFeedbackPrompt(problems));
    // Every problem answered - fixed, or declined and why - so the reviewer knows what became of each: sent back once.
    const missing = unanswered(work.peek(), problems.length);
    return missing.length > 0 ? askAgent(unansweredPrompt(missing)) : answered;
  });
  // The lesson, left for the agents after it: the next functionality's conformance tests start from it.
  await reflectOnReview(conformanceDir, pitfalls, (next) => askAgent(next));
  recordAttempt(
    rounds,
    "passed, but the review found " +
      problems
        .map((problem) => `${problem.kind} ${problem.file}: ${problem.what}`)
        .join("; ")
        .slice(0, 220),
    fixed.files,
  );
  return problems;
}

async function finishRun(run: SuiteRun, agent: SuiteAgent, outcome: Outcome): Promise<RegenerateConformanceTestsResult> {
  const {
    options,
    target: { moduleName, funcId },
    workspace: { stage, start, buildDir, conformanceDir },
    codeChanged,
  } = run;
  const { verified, unlabelled } = outcome;
  const { notes, askAgent } = agent;
  // Notes are kept only with work that lands: work that does not is rolled back, notes and all.
  if (verified) {
    stage("checking the working notes were left");
    await notes.ensureWritten((next) => askAgent(next, NOTES_TURN), passedOutcome("conformance testing script"));
  }
  const changed = codeChanged();
  if (verified) {
    // The tests, and the code when it changed: one commit if they share a module folder.
    const subject = `conformance ${moduleName} ${options.diff !== undefined ? "for a spec change" : `fs ${funcId}`}${changed ? " (code changed)" : ""}`;
    stage(`committing the conformance tests${changed ? " and the code changes" : ""}`);
    landWork(conformanceDir, subject);
    if (!sameHistories(buildDir, conformanceDir)) landWork(buildDir, subject);
  } else if (start !== undefined) {
    const why = notLandedWhy(options.diff !== undefined ? "for the spec change" : `of functionality ${funcId}`, unlabelled);
    stage(`${why} - undoing them`);
    abandonWork(start, moduleName, why);
  }

  return suiteReport(run, agent, outcome, changed);
}

function suiteReport(run: SuiteRun, agent: SuiteAgent, outcome: Outcome, changed: boolean): RegenerateConformanceTestsResult {
  const {
    target: { moduleName, funcId },
    workspace: { buildDir, conformanceDir },
    brief: { prompt },
    runs,
    testRemovals,
    review,
  } = run;
  const { verified, green, rounds, lastReview, diagnosed, specConflict, stuck, unlabelled } = outcome;
  const { work } = agent;
  // The report is what the agent said it did, handed over with submit_work - not what it said along the way.
  const reviewWaived = review?.waived();
  const account = work.last()?.summary.trim();
  return {
    moduleName,
    funcId: funcId ?? "",
    buildDir,
    conformanceDir,
    prompt,
    response: account !== undefined && account !== "" ? account : agent.response(),
    files: listFiles(conformanceDir),
    runs,
    passed: verified,
    rounds,
    codeChanged: changed,
    testRemovals,
    ...(diagnosed.length > 0 ? { diagnosed } : {}),
    ...(specConflict !== undefined ? { specConflict } : {}),
    ...(stuck !== undefined ? { stuck } : {}),
    ...(unlabelled !== undefined ? { unlabelled } : {}),
    ...(reviewWaived !== undefined ? { reviewWaived } : {}),
    ...(verified && green !== undefined ? { green } : {}),
    ...(!verified && lastReview !== undefined ? { review: lastReview } : {}),
  };
}

/**
 * Why conformance tests did not land, in a line. Tests sent back to be labelled and never labelled may well pass: the
 * line says so, rather than that they failed.
 */
export function notLandedWhy(what: string, unlabelled?: string[]): string {
  if (unlabelled === undefined) return `the conformance tests ${what} do not pass`;
  return `the conformance tests ${what} were not written and labelled after ${LABEL_ASKS} requests - still missing: ${unlabelled.join("; ")} - whatever the test runs said`;
}

/** How many times the tests are sent back to be written and labelled before the run stops. */
export const LABEL_ASKS = 3;

/** Resolve the module and check the requested id before touching a codebase. */
function conformanceTargetOf(options: RegenerateConformanceTestsOptions) {
  if (extname(options.plainFile) !== PLAIN_SOURCE_FILE_EXTENSION) {
    throw new Error(`Expected a ${PLAIN_SOURCE_FILE_EXTENSION} file, got '${options.plainFile}'.`);
  }

  const templateDirs = resolveTemplateDirs(options.plainFile, options.templateDirs);
  const [moduleName, tree] = options.memento
    ? [options.memento.moduleName, options.memento.tree]
    : plainFileParser(basename(options.plainFile), templateDirs, { testDir: testDirOf(options.plainFile) });

  // For a spec change, the tests follow the change, whatever it touches - a definition, a req -
  // with or without a functional spec yet; for one functionality, they are that functionality's.
  const forChange = options.diff !== undefined;
  const funcIds = [...getFrids(tree)];
  const funcId = options.funcId ?? (forChange ? funcIds.at(-1) : funcIds[0]);
  if (funcId === undefined && !forChange) throw new Error(`Module '${moduleName}' has no functionalities.`);
  if (funcId !== undefined && !funcIds.includes(funcId)) {
    throw new Error(`Functionality ${funcId} does not exist. Available: ${funcIds.join(", ")}.`);
  }

  return { templateDirs, moduleName, tree, forChange, funcId, funcIds };
}

function specificationsToTest({ funcId, tree, forChange, moduleName }: ConformanceTarget) {
  // The spec as it stands: every section, and the functional specs - none, for a change made
  // before any was written.
  const specifications: Specifications =
    funcId !== undefined
      ? getSpecificationsForFrid(tree, funcId)[0]
      : { ...sectionsOf(tree), [FUNCTIONAL_REQUIREMENTS]: [], [CONFORMANCE_TESTS]: [], [ACCEPTANCE_TESTS]: [] };

  // Conformance tests are written from the test reqs: they say how the suite is built and
  // run. Without them there is nothing to write tests against, and an agent asked anyway
  // would invent a convention that nothing else in the project shares.
  if (specifications[TEST_REQUIREMENTS].length === 0) {
    throw new Error(
      `Module '${moduleName}' has no ${TEST_REQUIREMENTS}, so conformance tests cannot be written. ` +
        `Add a ${TEST_REQUIREMENTS} section saying how conformance tests are written and run, or regenerate ` +
        "with conformance turned off.",
    );
  }

  // A functional spec's tests are its scenarios': one with none - no test plain file - has nothing to test.
  if (!forChange && (specifications[CONFORMANCE_TESTS] ?? []).length + (specifications[ACCEPTANCE_TESTS] ?? []).length === 0) {
    throw new Error(
      `${moduleName}:${funcId} has no scenarios - no test plain file - so there is nothing to test: write its conformance or ` + "acceptance scenarios first.",
    );
  }

  return specifications;
}

/** Challenge conformance removals first. A test moved out of code on our request was never a unit test. */
function watchTestFiles(conformanceDir: string, buildDir: string) {
  let inventory = inventoryTests(conformanceDir);
  const testsAtStart = digestFiles(conformanceDir);
  let unitInventory = inventoryTests(buildDir);
  const movedOut = new Set<string>();
  function missingTests(): { kind: "conformance" | "unit"; removals: TestRemoval[] } | undefined {
    const current = inventoryTests(conformanceDir);
    const removals = findTestRemovals(inventory, current);
    if (removals.length) {
      inventory = current;
      return { kind: "conformance", removals };
    }
    const unitNow = inventoryTests(buildDir);
    const unitRemovals = findTestRemovals(unitInventory, unitNow).filter((removal) => !movedOut.has(removal.file));
    unitInventory = unitNow;
    return unitRemovals.length ? { kind: "unit", removals: unitRemovals } : undefined;
  }
  return { testsAtStart, missingTests, movedOut };
}

type ConformanceTarget = ReturnType<typeof conformanceTargetOf>;
type ConformanceWorkspace = Awaited<ReturnType<typeof conformanceWorkspace>>;
type ConformanceBrief = Awaited<ReturnType<typeof conformanceBrief>>;

async function conformanceWorkspace(options: RegenerateConformanceTestsOptions, target: ConformanceTarget) {
  const { moduleName, tree, forChange, funcId, funcIds } = target;
  const buildDir = resolve(options.buildDir ?? defaultBuildDir(moduleName, projectDirOf(options.plainFile)));
  // The review gives a verdict, and may run on a stronger model than the agent.
  const judgeModel = options.judgeModel ?? modelSpec(inheritModel(configForSpec(options.plainFile).judgeModel, modelOnly(options.model)));
  let conformanceDir = resolve(options.conformanceDir ?? conformanceDirOf({ moduleName, plainFile: options.plainFile, buildDir }));
  const stage = (label: string) => {
    if (!options.dryRun) reportStage(`${forChange ? unitOf(moduleName) : unitOf(moduleName, funcId)}: ${label}`);
  };
  // A `build-into:` folder's conformance tests have no folder until the first are written: one is chosen in it, once.
  const place = placeOfCode(buildDir);
  if (place !== undefined && !place.testsChosen && conformanceDir === place.tests && !options.dryRun) {
    stage("choosing where the conformance tests go in the codebase");
    conformanceDir = await chooseTestsFolder({
      place,
      unitScript: findTestScripts(place.project, options.plainFile, buildDir).unit,
      ...(options.model !== undefined ? { model: options.model } : {}),
      label: moduleName,
      ...(options.onDelta !== undefined ? { onDelta: options.onDelta } : {}),
    });
  }
  stage(options.diff !== undefined ? "conformance tests for the spec change" : `conformance tests for functionality ${funcId}`);
  if (!options.dryRun && !forChange) reportSpec(buildingSpec(moduleName, funcId!, funcIds.length, getSpecificationsForFrid(tree, funcId!)[0]));
  // From the last known good state, unless this step continues work not yet committed.
  // On its own it is one unit - its tests, and any change to the code - landed whole or undone
  // whole. Continuing work already under way, it is part of that work's unit instead.
  let start: WorkStart | undefined;
  if (!options.dryRun && options.continuing !== true) {
    stage("starting from the codebase's last commit");
    start = startWork([buildDir, conformanceDir], moduleName);
  }
  const manifest = listFiles(buildDir);
  if (manifest.length === 0) {
    throw new Error(
      `Nothing to test: ${buildDir} is empty or missing. ` + `Build the code first: turri regenerate ${relative(process.cwd(), options.plainFile)}.`,
    );
  }

  const specifications = specificationsToTest(target);

  // Whether the tests pass is the project's conformance testing script - and, as the code may change, its unit testing
  // script: without them, nothing is written.
  stage("finding the project's testing scripts");
  const root = projectRootFor(options.plainFile, buildDir);
  const scripts = findTestScripts(root, options.plainFile, buildDir);
  if (!options.dryRun) requireTestScripts(moduleName, scripts, { conformance: true });

  return { buildDir, judgeModel, conformanceDir, stage, place, start, manifest, specifications, root, scripts };
}

async function conformanceBrief(options: RegenerateConformanceTestsOptions, target: ConformanceTarget, workspace: ConformanceWorkspace) {
  const { templateDirs, moduleName, tree, forChange, funcId, funcIds } = target;
  const { buildDir, conformanceDir, place, manifest, specifications, root, scripts } = workspace;
  // Each linked file whole, read only, where the agent can read and search it: the prompt shows a long one cut short.
  const specFolder = specFolderOf(buildDir);
  const linkedResources = loadLinkedResources(tree, forChange ? null : funcId!, templateDirs, specFolder);
  // The spec's images need a model that reads them: refused before the agent starts.
  if (!options.dryRun) await refuseIfModelIsBlind(options.model, resourceImages(linkedResources).length);
  const required = getInheritedFunctionalSpecs(tree);
  // For a spec change: the functionalities it touches, whose scenarios are carried out, labelled, checked and reviewed.
  const touched = forChange ? touchedFunctionalities(tree, funcIds, options.diff!, moduleName, options.cases) : [];
  // What came from the base folder the codebase started from: a fix of the code keeps it.
  const startedFrom = baseOfCodebase(buildDir);
  const prompt = withTestingScripts(
    buildConformancePrompt({
      ...(options.cases !== undefined ? { cases: options.cases } : {}),
      moduleName,
      funcId,
      specifications,
      funcIds,
      modules: sectionModules(tree, moduleName),
      linkedResources,
      manifest,
      codeDir: buildDir,
      existingTests: listFiles(conformanceDir),
      required,
      diff: options.change ?? options.diff,
      touched,
      ...(startedFrom !== undefined ? { base: startedFrom } : {}),
      ...(place !== undefined ? { buildInto: true } : {}),
      codeMap: readCodeMap(buildDir),
    }),
    scripts,
    ["conformance", "unit"],
    root,
  );

  return { specFolder, linkedResources, required, touched, prompt };
}

function conflictTracker(plainFile: string, target: ConformanceTarget, workspace: ConformanceWorkspace, brief: ConformanceBrief, label: string) {
  const { templateDirs, moduleName, funcIds } = target;
  const { stage, specifications, conformanceDir } = workspace;
  const { required } = brief;
  /** How many times each spec conflict has been raised in this run, by the two functionalities it names. */
  const conflicts = new Map<string, string[]>();

  return (conflict: RaisedConflict): SuiteIssue => {
    const pair = sortedRefs(conflict.functionalities);
    const key = conflictKey(pair);
    const said = [...(conflicts.get(key) ?? []), conflict.reason];
    conflicts.set(key, said);
    reportActivity(`  the spec, ${key} (raised ${said.length} of ${SPEC_CONFLICT_RAISES}): ${conflict.reason.split("\n")[0]!.slice(0, 160)}`);
    if (said.length >= SPEC_CONFLICT_RAISES) {
      stage(`the spec contradicts itself: ${key} cannot both hold - stopping`);

      // For the person, whole: both functional specs as their modules have them, and every time it was raised.
      const ownSpecs = specifications[FUNCTIONAL_REQUIREMENTS];
      const files = plainFilesOf(plainFile, templateDirs);
      reportSpecConflict({
        moduleName,
        plainFile,
        specs: pair.map((ref) => ({
          ...ref,
          plainFile: files.get(ref.module) ?? plainFile,
          text:
            ref.module === moduleName
              ? (ownSpecs[funcIds.indexOf(ref.funcId)] ?? "")
              : (required.find((spec) => spec.module === ref.module && spec.funcId === ref.funcId)?.spec ?? ""),
        })),
        reasons: said,
      });
      recordNote(conformanceDir, "pitfalls", `${key} of the spec conflict: ${conflict.reason.replace(/\s+/g, " ").slice(0, 300)}`, `${label} conformance`);

      return { specConflict: { functionalities: pair, reason: conflict.reason } };
    }
    stage(`a spec conflict between ${key} is recorded (${said.length} of ${SPEC_CONFLICT_RAISES}) - the conformance agent checks both once more`);

    return { ask: specConflictRecheckPrompt(key, conflict.reason) };
  };
}

type SuiteIssue = { ask: string } | { unlabelled: string[] } | { specConflict: NonNullable<Outcome["specConflict"]> };

function suiteChecks(run: SuiteRun) {
  const {
    workspace,
    target,
    carriedOut,
    options: { recorded },
    testRemovals,
    raised,
    trackConflict,
  } = run;
  const { buildDir, conformanceDir, stage } = workspace;
  const { moduleName, forChange, funcId } = target;
  const { testsAtStart, missingTests, movedOut } = watchTestFiles(conformanceDir, buildDir);

  let labelAsks = 0;

  function check(): SuiteIssue | undefined {
    // Resolve a conflict before challenging the tests the agent left while reporting it.
    if (raised.conflict !== undefined) {
      const conflict = raised.conflict;
      raised.conflict = undefined;
      return trackConflict(conflict);
    }
    const removed = missingTests();
    if (removed) {
      const { kind, removals } = removed;
      stage(`justifying ${removals.length} removed ${kind} test${removals.length === 1 ? "" : "s"}`);
      testRemovals.push(...removals);
      return { ask: removalChallengePrompt(removals, `${kind} tests`) };
    }

    // All kinds of label repair share one retry budget, checked before the suite runs.
    const issue = labelIssue(conformanceDir, moduleName, carriedOut, forChange ? undefined : funcId, recorded);
    if (issue !== undefined) {
      if (labelAsks >= LABEL_ASKS) {
        stage(`the tests were sent back ${LABEL_ASKS} times to be written and labelled, and still are not - stopping`);
        return { unlabelled: issue.problems };
      }
      labelAsks += 1;
      const repair = issue.repair();
      stage(repair.stage);
      return { ask: repair.prompt };
    }

    // The suite is the tests folder: a conformance test in the code folder is in the wrong place.
    const misplaced = misplacedConformanceTests(buildDir);
    for (const file of misplaced) movedOut.add(file);
    if (misplaced.length > 0) {
      stage(`conformance tests in the code folder - the conformance agent moves ${misplaced.length === 1 ? "it" : "them"} to the tests folder`);
      return { ask: misplacedTestsPrompt(misplaced, buildDir, conformanceDir) };
    }

    return undefined;
  }
  return { testsAtStart, check };
}
