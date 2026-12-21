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
  truncateOutput,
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
import { debugFailure, diagnosisText } from "../healing/index.ts";
import { record, signatureHash, healing } from "../ledger/index.ts";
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
import { missingToolchainError, timeLimitError, runEnvironmentError, scriptFaultError, toolchainError } from "../sandbox/index.ts";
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
  STUCK_ROUNDS,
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

export interface RenderConformanceTestsOptions {
  /** What the job does to each functional spec (work.ts): its agent is told case by case. */
  cases?: JobCases;
  plainFile: string;
  funcId?: string;
  templateDirs?: string[];
  /** The rendered code under test. Must exist and be non-empty. */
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
   * The spec as parsed when that change was written. A change rendered from a queue runs after
   * later ones went into the file, so the file is not what this change is about.
   */
  spec?: { moduleName: string; tree: MarshalledPlainSource };
  /**
   * This is a later step of work already under way, whose changes are not committed yet - a
   * spec diff's conformance step - so the module is not put back to its last commit first.
   */
  continuing?: boolean;
}

export interface RenderConformanceTestsResult {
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
 * Runs after the functionality has been rendered: the build directory is the subject,
 * and this refuses to start without one.
 */
export async function renderConformanceTests(options: RenderConformanceTestsOptions): Promise<RenderConformanceTestsResult> {
  const target = conformanceTargetOf(options);
  const { templateDirs, moduleName, tree, forChange, funcId, funcIds } = target;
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

  const runs: TestRun[] = [];
  const unitRuns: TestRun[] = [];
  const testRemovals: TestRemoval[] = [];
  const codeBefore = digestFiles(buildDir);
  // The code and the tests at the last green run: the whole suite and the unit tests passing on them.
  let green: { code: Map<string, string>; tests: Map<string, string> } | undefined;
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
  /** How many times each spec conflict has been raised in this run, by the two functionalities it names. */
  const conflicts = new Map<string, string[]>();
  /** A spec conflict the agent raised in its last turn, not yet counted - set by its tool, mid-turn. */
  const raised: { conflict?: RaisedConflict } = {};
  /**
   * How many times each failure has come back in this run - in a row or not: a run that swings
   * between two failures, each fix undoing the other, is as stuck as one that repeats one.
   */
  const seenFailures = new Map<string, number>();
  /** The debugger has looked at this run's failure: the next time one keeps coming back, the run stops. */
  let debugged = false;
  /** What the debugger found, each time it was asked. */
  const diagnosed: string[] = [];
  let stuck: RenderConformanceTestsResult["stuck"];
  /** What the review last found, while it has not passed. */
  let lastReview: ReviewProblem[] | undefined;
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
  let specConflict: RenderConformanceTestsResult["specConflict"];
  /** How many fixes in a row changed no file, in the code or the tests: an agent that will not, or cannot, act on the failure. */
  let idleFixes = 0;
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

  try {
    const { testsAtStart, missingTests, movedOut } = watchTestFiles(conformanceDir, buildDir);
    const scenarios = carriedOut.reduce((count, item) => count + item.conformance.length + item.acceptance.length, 0);
    stage(
      options.diff !== undefined
        ? "turri is bringing the conformance tests in line with the spec change"
        : `turri is writing the conformance tests of its ${scenarios} scenario${scenarios === 1 ? "" : "s"}`,
    );
    await askAgent(BEGIN);

    const maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS;
    // The debugger's model: its own role's, when the config names one, else a stronger one than the agent it helps -
    // the judge model when the config sets it, else the harness model.
    const debuggerModel = modelSpec(inheritModel(projectConfig.judgeModel, inheritModel(projectConfig.harnessModel, modelOnly(options.model))));
    let verified = false;
    let rounds = 0;
    let labelAsks = 0;
    let unlabelled: string[] | undefined;
    for (let round = 0; round < maxRounds; round += 1) {
      // A spec conflict the agent raised: counted by the two functional specs it names, and it stops the run once the
      // same two are raised often enough. Until then, the agent checks both once more.
      if (raised.conflict !== undefined) {
        const conflict = raised.conflict;
        raised.conflict = undefined;
        const pair = sortedRefs(conflict.functionalities);
        const key = conflictKey(pair);
        const said = [...(conflicts.get(key) ?? []), conflict.reason];
        conflicts.set(key, said);
        reportActivity(`  the spec, ${key} (raised ${said.length} of ${SPEC_CONFLICT_RAISES}): ${conflict.reason.split("\n")[0]!.slice(0, 160)}`);
        if (said.length >= SPEC_CONFLICT_RAISES) {
          stage(`the spec contradicts itself: ${key} cannot both hold - stopping`);
          specConflict = { functionalities: pair, reason: conflict.reason };
          // For the person, whole: both functional specs as their modules have them, and every time it was raised.
          const ownSpecs = specifications[FUNCTIONAL_REQUIREMENTS];
          const files = plainFilesOf(options.plainFile, templateDirs);
          reportSpecConflict({
            moduleName,
            plainFile: options.plainFile,
            specs: pair.map((ref) => ({
              ...ref,
              plainFile: files.get(ref.module) ?? options.plainFile,
              text:
                ref.module === moduleName
                  ? (ownSpecs[funcIds.indexOf(ref.funcId)] ?? "")
                  : (required.find((spec) => spec.module === ref.module && spec.funcId === ref.funcId)?.spec ?? ""),
            })),
            reasons: said,
          });
          recordNote(conformanceDir, "pitfalls", `${key} of the spec conflict: ${conflict.reason.replace(/\s+/g, " ").slice(0, 300)}`, `${label} conformance`);
          break;
        }
        stage(`a spec conflict between ${key} is recorded (${said.length} of ${SPEC_CONFLICT_RAISES}) - the conformance agent checks both once more`);
        await askAgent(specConflictRecheckPrompt(key, conflict.reason));
        continue;
      }

      const removed = missingTests();
      if (removed) {
        const { kind, removals } = removed;
        stage(`justifying ${removals.length} removed ${kind} test${removals.length === 1 ? "" : "s"}`);
        testRemovals.push(...removals);
        await askAgent(removalChallengePrompt(removals, `${kind} tests`));
        continue;
      }

      // All kinds of label repair share one retry budget, checked before the suite runs.
      const issue = labelIssue(conformanceDir, moduleName, carriedOut, forChange ? undefined : funcId, options.recorded);
      if (issue !== undefined) {
        if (labelAsks >= LABEL_ASKS) {
          stage(`the tests were sent back ${LABEL_ASKS} times to be written and labelled, and still are not - stopping`);
          unlabelled = issue.problems;
          break;
        }
        labelAsks += 1;
        const repair = issue.repair();
        stage(repair.stage);
        await askAgent(repair.prompt);
        continue;
      }

      // The suite is the tests folder: a conformance test in the code folder is in the wrong place.
      const misplaced = misplacedConformanceTests(buildDir);
      for (const file of misplaced) movedOut.add(file);
      if (misplaced.length > 0) {
        stage(`conformance tests in the code folder - the conformance agent moves ${misplaced.length === 1 ? "it" : "them"} to the tests folder`);
        await askAgent(misplacedTestsPrompt(misplaced, buildDir, conformanceDir));
        continue;
      }

      // Whether it is done is the harness's run of the project's conformance testing script, on
      // every functionality's tests - and the code's unit testing script.
      stage(`running the conformance testing script on the whole suite (attempt ${rounds + 1} of ${maxRounds})`);
      rounds += 1;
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
      if (recheck.exitCode !== 0) {
        // The same failure, round after round - counted in a row or not - or the agent going round in circles in its
        // own runs, or a run the time limit stopped: a debugger looks at it with fresh eyes, once a run. When a failure
        // keeps coming back after that, the run stops rather than spend its attempts on it.
        const seen = (seenFailures.get(signature!) ?? 0) + 1;
        seenFailures.set(signature!, seen);
        const circling = loop.stuck;
        const timedOut = recheck.timedOut === true;
        if (debugged && seen >= STUCK_ROUNDS) {
          stuck = { failure: truncateOutput(recheck.output, undefined).slice(-4000), rounds, error: failureLine(recheck), times: seen };
          stage(`the same failure ${seen} times again, after the debugger looked at it - stopping`);
          recordNote(
            conformanceDir,
            "pitfalls",
            `stuck after ${rounds} attempts: failed with ${failureLine(recheck)} ${seen} times, before and after the debugger looked at it`,
            `${label} conformance`,
          );
          break;
        }
        let failure = scriptFailure(recheck, "conformance testing");
        if (!debugged && (circling || timedOut || seen >= STUCK_ROUNDS)) {
          debugged = true;
          const times = circling ? Math.max(seen, loop.failing) : seen;
          seenFailures.clear();
          loop.reset();
          stage(
            circling
              ? `the conformance agent is going round in circles - ${times} failing runs - a debugger looks at it with fresh eyes`
              : timedOut && seen < STUCK_ROUNDS
                ? `the conformance testing script did not finish in ${Math.round(recheck.timeoutMs / 1000)}s - a debugger works out whether something hangs`
                : `the same failure ${seen} times - a debugger looks at it with fresh eyes`,
          );
          const found = await healing(
            "debugger",
            () =>
              debugFailure({
                buildDir,
                testsDir: conformanceDir,
                failure: recheck.output,
                times,
                task: specContext.text,
                script: scripts.conformance,
                run: recheck,
                label,
                ...(debuggerModel !== undefined ? { model: debuggerModel } : {}),
                onDelta: options.onDelta,
              }),
            (finding) => finding?.rootCause,
          );
          // Nothing hangs: the suite needs more time than a test run may take, and no agent can give it that.
          if (found?.tooSlow === true) {
            stage(`the conformance testing script needs more than the ${Math.round(recheck.timeoutMs / 1000)}s a test run may take - stopping`);
            if (start !== undefined) abandonWork(start, moduleName, "the conformance testing script needs more time than a test run may take");
            throw timeLimitError(recheck, { moduleName, script: scripts.conformance!, kind: "conformance", reason: found.rootCause });
          }
          // Not the code's nor the tests': no round would pass the script, and the agent may change neither it, this
          // machine, nor what the run is given. The pulse stops - rolled back, no retry - and the person is told.
          if (found?.atFault !== undefined) {
            const what =
              found.atFault === "script"
                ? "the conformance testing script itself is wrong"
                : found.atFault === "machine"
                  ? "this machine lacks what the conformance testing script runs"
                  : "the conformance tests' run lacks what only the person can provide";
            stage(`the debugger finds ${what} - no change to the code or the tests would pass it - stopping`);
            if (start !== undefined) abandonWork(start, moduleName, what);
            throw found.atFault === "environment"
              ? runEnvironmentError({ moduleName, script: scripts.conformance!, reason: found.rootCause, fix: found.fix })
              : scriptFaultError(found.atFault, { moduleName, script: scripts.conformance!, kind: "conformance", reason: found.rootCause, fix: found.fix });
          }
          if (found !== undefined) {
            const cause = found.rootCause.split("\n")[0]!.slice(0, 240);
            reportActivity(`  the debugger: ${cause.slice(0, 160)}`);
            diagnosed.push(cause);
            // A lesson that cost a debugger to learn is kept for every agent after - not left to the agent to write down.
            recordNote(
              conformanceDir,
              "pitfalls",
              `the debugger, after ${times} failing runs: ${cause} - the fix: ${found.fix.split("\n")[0]!.slice(0, 200)}`,
              `${label} conformance`,
            );
            failure = renderPrompt("regenerate/conformance-debugged", {
              failure,
              circling,
              timedOut,
              times: String(times),
              diagnosis: diagnosisText(found),
            });
          }
        } else if (circling) {
          loop.reset();
        }
        stage(
          staticChecksOnly(recheck)
            ? "the conformance tests pass, and their static checks do not - back to the conformance agent"
            : `conformance tests failing - the conformance agent works out whether the code or the tests are wrong (round ${rounds} of ${maxRounds})`,
        );
        const fixed = await changing(() => askAgent(failure));
        recordAttempt(rounds, recheck, fixed.files);
        // A fix that changed no file leaves the next run as this one: IDLE_FIXES of them in a row, and nothing will change.
        // A turn that ended on a spec conflict changed nothing for a reason of its own: counted at the top of the loop.
        if (raised.conflict === undefined) idleFixes = fixed.files.length === 0 ? idleFixes + 1 : 0;
        if (idleFixes >= IDLE_FIXES) {
          stuck = {
            failure: truncateOutput(recheck.output, undefined).slice(-4000),
            rounds,
            error: failureLine(recheck),
            times: idleFixes,
            changedNothing: true,
          };
          stage(`${IDLE_FIXES} fixes in a row changed nothing - stopping`);
          recordNote(
            conformanceDir,
            "pitfalls",
            `stuck after ${rounds} attempts: failed with ${failureLine(recheck)}, and ${IDLE_FIXES} fixes in a row changed nothing`,
            `${label} conformance`,
          );
          break;
        }
        continue;
      }
      idleFixes = 0;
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
        continue;
      }
      stage("unit tests pass too");
      green = { code: digestFiles(buildDir), tests: digestFiles(conformanceDir) };
      // Reviews can request fixes, but never substitute for a green run of both suites.
      if (review) {
        const { added, changed } = diffFiles(testsAtStart, digestFiles(conformanceDir));
        lastReview = await review.assess([...added, ...changed], work);
        if (lastReview !== undefined) {
          const problems = lastReview;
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
          continue;
        }
      }
      verified = true;
      break;
    }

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

    // The report is what the agent said it did, handed over with submit_work - not what it said along the way.
    const reviewWaived = review?.waived();
    const account = work.last()?.summary.trim();
    return {
      moduleName,
      funcId: funcId ?? "",
      buildDir,
      conformanceDir,
      prompt,
      response: account !== undefined && account !== "" ? account : response,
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
  } finally {
    executor.dispose();
    review?.dispose();
    await services.stopAll();
  }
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

/** How many fixes in a row that change no file - in the code or the tests - is nothing changing. */
export const IDLE_FIXES = 2;

/** What a failing run failed with, in one line as it said it: its first line that says what went wrong. */
export function failureLine(run: ScriptRun): string {
  if (run.timedOut === true) return "the time limit - the run did not finish";
  const lines = run.output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  // The error itself - `AssertionError: …`, `ConnectException: …` - says more than a summary line: up to two, each once.
  const errors = [...new Set(lines.filter((line) => /\w(Error|Exception)\b[^\n]*:/.test(line)))];
  const telling = errors.length > 0 ? errors : lines.filter((line) => /error|exception|fail|refused|cannot|unable|not found|denied/i.test(line));
  const picked = telling.length > 0 ? telling.slice(0, 2) : [lines.at(-1) ?? `exit ${run.exitCode}`];
  return picked.map((line) => `"${line.length > 160 ? `${line.slice(0, 159)}…` : line}"`).join(" and ");
}

/** Resolve the module and check the requested id before touching a codebase. */
function conformanceTargetOf(options: RenderConformanceTestsOptions) {
  if (extname(options.plainFile) !== PLAIN_SOURCE_FILE_EXTENSION) {
    throw new Error(`Expected a ${PLAIN_SOURCE_FILE_EXTENSION} file, got '${options.plainFile}'.`);
  }

  const templateDirs = resolveTemplateDirs(options.plainFile, options.templateDirs);
  const [moduleName, tree] = options.spec
    ? [options.spec.moduleName, options.spec.tree]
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

function specificationsToTest({ funcId, tree, forChange, moduleName }: ReturnType<typeof conformanceTargetOf>) {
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
        `Add a ${TEST_REQUIREMENTS} section saying how conformance tests are written and run, or render ` +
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
