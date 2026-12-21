import { resolve, sep } from "node:path";
import { exportModule, listFiles } from "../codebase/index.ts";
import {
  brokenConfig,
  checkModule,
  CONFORMANCE_OFF_REFUSAL,
  conformanceTestsOn,
  formatCheckResults,
  inheritModel,
  isTurriError,
  modelOnly,
  formatModelChoice,
  MODULES_DIR,
  projectDirOf,
  projectModels,
  readProjectConfig,
  refuseTestPlainFile,
  ROLE_THINKING,
  parseModelChoice,
  TurriError,
  type ProjectConfig,
} from "../project/index.ts";
import { stopJob, whenBuildable } from "./buildable.ts";
import type { Job, JobRegistry } from "./jobs.ts";
import { FunctionalSpecNotFound, functionalityCompletion, TestingStepsMissing, type DriftReport, type ModuleStatus, type WorkLoop } from "./loop.ts";
import { startRunReport, type ModuleState } from "./run-report.ts";

/**
 * Work asked of the session's work loop - regenerating a module, or writing its conformance tests - as the chat's
 * regenerate and conform tools ask it and as a front end or an unattended run does: one path, so the two never differ.
 */

export type WorkKind = "regenerate" | "conform";

/** What is asked of the loop. */
export interface WorkRequest {
  /** The module's .plain file, absolute or from the session's folder. */
  plainFile: string;
  /**
   * regenerate: functional specs already built, each `module:func-id`, regenerated though their memento did not change.
   * conform: the functional specs to test (each with scenarios); one whose tests are written has them written again.
   */
  funcIds?: string[];
  /** Only when the person asks: the module's code - or tests, for conform - taken out and built again; `chain`, its whole requires chain. */
  fromScratch?: "module" | "chain";
  /** conform: a pulse a functional spec instead of one for all. */
  separately?: boolean;
  /** The coding model for this work alone, provider/model-id with an optional thinking level. Default: the module's. */
  model?: string;
}

/**
 * The work asked of the loop - the one call the chat's regenerate and conform tools and the session's `work` make, after
 * their checks. Returns what each codebase of the module's chain was planned to.
 */
export async function planWork(loop: WorkLoop, kind: WorkKind, request: WorkRequest): Promise<ModuleStatus[]> {
  const plainFile = resolve(request.plainFile);
  const model = request.model !== undefined ? { model: request.model } : {};
  if (kind === "conform") {
    return loop.conformance(plainFile, {
      ...(request.funcIds !== undefined ? { funcIds: request.funcIds } : {}),
      ...model,
      ...(request.separately === true ? { separately: true } : {}),
      ...(request.fromScratch !== undefined ? { fromScratch: request.fromScratch } : {}),
    });
  }
  if (request.fromScratch !== undefined) return loop.fromScratch(plainFile, { ...model, chain: request.fromScratch === "chain" });
  if ((request.funcIds ?? []).length > 0) return loop.regenerateAgain(plainFile, request.funcIds!, model);
  return loop.bringUp(plainFile, model);
}

/**
 * The work asked of the loop after the checks the chat's tools make, each refusal a TurriError: a test plain file, a
 * module that would be built with a config naming no unit testing script, one that does not parse, funcIds with
 * fromScratch, conformance tests turned off.
 */
export async function askLoop(loop: WorkLoop, kind: WorkKind, request: WorkRequest): Promise<ModuleStatus[]> {
  const plainFile = resolve(request.plainFile);
  try {
    refuseTestPlainFile(plainFile);
    whenBuildable(plainFile, () => undefined);
    if (kind === "conform") {
      if (!conformanceTestsOn(plainFile)) throw new TurriError("refused", CONFORMANCE_OFF_REFUSAL);
    } else {
      const check = checkModule(plainFile);
      // The parser's message as it gives it, a test plain file out of place, and turri's next step for the old syntax.
      if (!check.ok) throw new TurriError("refused", `${plainFile} does not parse, so nothing can be regenerated from it yet:\n${formatCheckResults([check])}`);
      if ((request.funcIds ?? []).length > 0 && request.fromScratch !== undefined)
        throw new TurriError("refused", "Name funcIds or set fromScratch, not both: from scratch regenerates every one of them.");
    }
  } catch (error) {
    throw isTurriError(error) ? error : new TurriError("refused", error instanceof Error ? error.message : String(error), { cause: error });
  }
  try {
    return await planWork(loop, kind, { ...request, plainFile });
  } catch (error) {
    throw loopRefusal(error);
  }
}

/**
 * What the loop refused, as a TurriError: a step of adding tests still to take (`testing-steps`, with the steps), a
 * functional spec named that is not there (`not-found`), else `refused` - the loop refuses with a plain Error. Anything
 * else is a fault of turri's own, not a refusal, and is thrown as it is.
 */
function loopRefusal(error: unknown): unknown {
  if (isTurriError(error)) return error;
  if (error instanceof TestingStepsMissing) {
    return new TurriError("testing-steps", error.message, { cause: error, testingSteps: { module: error.module, steps: [...error.steps] } });
  }
  if (error instanceof FunctionalSpecNotFound) return new TurriError("not-found", error.message, { cause: error });
  if (error instanceof Error && Object.getPrototypeOf(error) === Error.prototype) return new TurriError("refused", error.message, { cause: error });
  return error;
}

/** A start over put to whoever answers it for a run: what would be started over, and why, in turri's words. */
export interface StartOverQuestion {
  /** The question, a few words: "Start over?" */
  title: string;
  /** Why each codebase cannot be brought up by changing its code, and what starting over does. */
  body: string;
  /** The codebases that would be started over. */
  codebases: string[];
}

/** How a run of work goes on past what it planned. */
export interface WorkRunOptions {
  /**
   * A codebase built without a module it now requires - or before functional specs had func-ids - cannot be brought up
   * by changing its code: it is started over only when this says so. The answer: `true`, started over; `false`, not -
   * the rest of the chain is regenerated, and the run ends incomplete with those codebases unfinished; `"ask"`, the
   * person is asked through the front end; a function, it is asked, for this run alone, and answers `true`, `false`, or
   * undefined for no answer. Absent, or no answer: the run ends incomplete at once, saying why.
   */
  startOver?: boolean | "ask" | ((question: StartOverQuestion) => Promise<boolean | undefined>);
  /** A run report written to this file as the run goes (run-report.ts). */
  report?: string;
  /** The command, as the report gives it. */
  command?: string[];
  /** The furthest-built codebase's last commit exported into this folder as the run ends, however it ends. */
  exportTo?: string;
  /** Aborted: the run's modules halted - running pulses stopped, nothing more started - and `done` resolves `stopped`. */
  signal?: AbortSignal;
}

/** What the session gives a run. */
export interface WorkContext {
  loop: WorkLoop;
  jobs: JobRegistry;
  /** Each job's end, as the registry tells it. Returns what stops hearing. */
  onFinish(listener: (job: Job) => void): () => void;
  /** A yes or no put to the person; undefined when nobody can answer. */
  ask?(title: string, body: string): Promise<boolean | undefined>;
}

/** A run of work started: what it planned, and how it ends. */
export interface WorkRun {
  /** What each codebase of the module's chain was planned to - again after a start over. */
  planned: ModuleStatus[];
  /** Resolves when nothing more can start: the verdict. Never rejects. */
  done: Promise<WorkResult>;
}

/** How a run of work ended. */
export interface WorkResult {
  /** `completed`: nothing failed and every codebase is regenerated from the memento as it is, its conformance tests too. */
  status: "completed" | "failed" | "incomplete" | "stopped";
  plainFile: string;
  /** Every job of the session's registry, in the order they were queued. */
  jobs: Job[];
  failed: Job[];
  /** The codebases not regenerated from the memento as it is, its conformance tests too - and why. */
  unfinished: ModuleState[];
  /** Why the run ended before it was drained: a start over nobody agreed to. */
  reason?: string;
  /** With `exportTo`: what was exported, or why nothing was. */
  exported?: ExportResult;
}

export type ExportResult = { exported: true; dir: string; module: string; commit: string; files: number } | { exported: false; dir: string; why: string };

type RunVerdict = Omit<WorkResult, "plainFile" | "exported">;

/**
 * Start a run of work: ask the loop, settle a start over, and drain - the work run until nothing more can start, the
 * verdict in `done`. What the session's chats ask meanwhile runs in the same loop and drains with it.
 */
export async function runWork(context: WorkContext, kind: WorkKind, request: WorkRequest & WorkRunOptions): Promise<WorkRun> {
  const plainFile = resolve(request.plainFile);
  const { report, exportTo } = prepareRun(plainFile, kind, request);
  const { loop, jobs } = context;
  let exported: ExportResult | undefined;
  /** Planned and not finished: what a signal ends. */
  let underWay = false;
  report?.attach({
    jobs: () => jobs.list(),
    modules: () => moduleStates(loop.drift(plainFile)),
    completion: () => functionalityCompletion(plainFile),
    // A run a signal ended - SIGTERM, SIGHUP - exits before it finishes: its code is exported as the process exits, from
    // the last commit, as a run that finished has it. The export reads the history, never the working tree a pulse was
    // writing.
    atExit: () => {
      if (exportTo !== undefined && underWay && exported === undefined) exported = exportCode(plainFile, exportTo);
      return exported !== undefined ? { build_dir_export: exported } : undefined;
    },
  });
  const stopHearing = report !== undefined ? context.onFinish(() => report.write()) : () => {};
  const finish = (result: RunVerdict): WorkResult => {
    stopHearing();
    underWay = false;
    if (exportTo !== undefined) exported = exportCode(plainFile, exportTo);
    report?.end(result.status === "stopped" ? "interrupted" : result.status, result.reason);
    // Written as the run ends, not as the process does: a session outlives its runs.
    report?.write();
    return { plainFile, ...result, ...(exported !== undefined ? { exported } : {}) };
  };

  let planned: ModuleStatus[];
  try {
    planned = await askLoop(loop, kind, { ...request, plainFile });
    underWay = true;
  } catch (error) {
    stopHearing();
    // Refused - a functional spec named wrongly, a module that does not parse - is no crash of turri's.
    if (isTurriError(error)) report?.end("refused", error.message);
    else report?.crashed(error);
    report?.write();
    throw error;
  }

  // A codebase built without a base module it now builds on is started over only when the person says so.
  const proposal = startOverProposal(planned);
  if (proposal !== undefined) {
    const { why, question } = proposal;
    const answer = startOverAnswer(context, request.startOver, question);
    const agreed = answer === undefined || typeof answer === "boolean" ? answer : await answer;
    if (agreed === true) planned = await loop.startOver(plainFile, request.model !== undefined ? { model: request.model } : {});
    else if (agreed === undefined) {
      const reason = `${why}\nNobody answered whether to start over: run again with startOver true to start over, or false to regenerate the rest of the chain without it.`;
      return {
        planned,
        done: Promise.resolve(finish({ status: "incomplete", jobs: jobs.list(), failed: [], unfinished: moduleStates(loop.drift(plainFile)), reason })),
      };
    }
  }

  return { planned, done: drainRun({ loop, jobs }, plainFile, planned, request, finish) };
}

/** Validate the project and export destination before opening a report or asking the loop. */
function prepareRun(plainFile: string, kind: WorkKind, request: WorkRequest & WorkRunOptions) {
  const projectDir = projectDirOf(plainFile);
  // A config that does not parse is read as empty: refused, rather than every pulse run on defaults - pi's model among them.
  const broken = brokenConfig(projectDir);
  if (broken !== undefined) throw new TurriError("config-invalid", `Nothing was started: ${broken}`);
  const exportTo = request.exportTo !== undefined ? resolve(request.exportTo) : undefined;
  if (exportTo !== undefined) {
    const problem = exportDirProblem(exportTo, projectDir);
    if (problem !== undefined) throw new TurriError("refused", problem);
  }
  const project = readProjectConfig(projectDir);
  const report =
    request.report !== undefined
      ? startRunReport({
          file: request.report,
          command: request.command ?? [kind, plainFile],
          plainFile,
          projectDir,
          ...(exportTo !== undefined ? { buildDir: exportTo } : {}),
          review: project.review === true,
          mutationTesting: project.mutationTesting !== false,
          models: reportModels(project, request.model ?? formatModelChoice(projectModels(project).coding)),
        })
      : undefined;
  return { report, exportTo };
}

function startOverProposal(planned: ModuleStatus[]) {
  const toStartOver = planned.map((status) => status.startOver).filter((change) => change !== undefined);
  if (toStartOver.length === 0) return undefined;
  const why = toStartOver
    .map((startOver) =>
      startOver.old === true
        ? `${startOver.codebases.join(", ")} was built when functional specs were numbered, before they had func-ids: nothing more can be built on it.`
        : `${startOver.codebases.join(", ")} was built without ${startOver.base.join(", ")}, which it now builds on: no change to its code can bring it in.`,
    )
    .join("\n");
  const question: StartOverQuestion = {
    title: "Start over?",
    body: `${why}\nStarting over takes its code and conformance tests out - they stay in its history - and builds it again from the bottom of the chain.`,
    codebases: [...new Set(toStartOver.flatMap((startOver) => startOver.codebases))],
  };
  return { why, question };
}

function startOverAnswer(context: WorkContext, answer: WorkRunOptions["startOver"], question: StartOverQuestion) {
  if (typeof answer === "function") return answer(question);
  if (answer === "ask") return context.ask?.(question.title, question.body);
  return answer;
}

async function drainRun(
  { loop, jobs }: Pick<WorkContext, "loop" | "jobs">,
  plainFile: string,
  planned: ModuleStatus[],
  request: WorkRunOptions,
  finish: (result: RunVerdict) => WorkResult,
): Promise<WorkResult> {
  // Stopped from outside: the run's modules halted, so the drain ends with what was running rolled back.
  let stopped = false;
  const halt = () => {
    stopped = true;
    for (const status of planned) {
      try {
        stopJob(jobs, status.module, "stopped", loop);
      } catch {
        /* a module with nothing of its own to halt */
      }
    }
  };
  if (request.signal?.aborted === true) halt();
  else request.signal?.addEventListener("abort", halt, { once: true });

  try {
    // Until nothing more starts: a choice is made inside the pulse it follows, so draining waits for it.
    await loop.drain();
  } finally {
    request.signal?.removeEventListener("abort", halt);
  }
  const ended = jobs.list();
  const failed = ended.filter((job) => job.status === "failed");
  const unfinished = moduleStates(loop.drift(plainFile)).filter((module) => module.state !== "complete");
  const status = stopped ? "stopped" : failed.length > 0 ? "failed" : unfinished.length > 0 ? "incomplete" : "completed";
  return finish({ status, jobs: ended, failed, unfinished });
}

/** How each codebase stands, from what is left to regenerate there. */
export function moduleStates(reports: DriftReport[]): ModuleState[] {
  return reports.map((report): ModuleState => {
    const state: ModuleState["state"] =
      report.running !== undefined
        ? "running"
        : report.startOver !== undefined
          ? "start_over_needed"
          : report.why !== undefined
            ? "halted"
            : report.code === null && (report.conformance === null || report.conformance === undefined)
              ? "complete"
              : "incomplete";
    const why =
      state === "start_over_needed"
        ? report.startOver!.old === true
          ? "built when functional specs were numbered, before they had func-ids: start it over to regenerate its chain from scratch"
          : `built without ${report.startOver!.base.join(", ")}, which it now builds on: start it over`
        : state === "incomplete"
          ? report.code !== null && report.code !== undefined
            ? "its code is not regenerated from the memento as it is"
            : "its conformance tests are not written for what is built"
          : report.why;
    return { module: report.module, state, ...(why !== undefined ? { why } : {}) };
  });
}

/**
 * Why code cannot be exported into a folder - one the export would wipe something in: the project, a folder holding it,
 * or one inside plain_modules - or undefined when it can. Anything else is the export's own, its contents replaced.
 */
export function exportDirProblem(dir: string, projectDir: string): string | undefined {
  const within = (inner: string, of: string) => inner === of || inner.startsWith(`${of}${sep}`);
  const why = within(projectDir, dir)
    ? "it holds the project, and the export replaces what is in it"
    : within(dir, resolve(projectDir, MODULES_DIR))
      ? `it is inside ${MODULES_DIR}, which turri regenerates in`
      : undefined;
  if (why === undefined) return undefined;
  return `${dir} cannot be exported into: ${why}. Name a folder of its own - the code is exported there as the run ends.`;
}

/** The furthest-built codebase's last commit, exported into `dir` - or why nothing was. */
export function exportCode(plainFile: string, dir: string): ExportResult {
  try {
    const code = exportModule(plainFile, { into: dir });
    const files = listFiles(dir).length;
    // Its history began, and nothing landed in it yet: only the harness's own files, which are left out.
    if (files === 0) return { exported: false, dir, why: `nothing has landed in ${code.moduleName} yet: its codebase holds no code` };
    return { exported: true, dir, module: code.moduleName, commit: code.short, files };
  } catch (error) {
    return { exported: false, dir, why: error instanceof Error ? error.message : String(error) };
  }
}

/** The models of the three roles as a run uses them: the coding model given, the others as they fall back - each with the level it thinks at. */
export function reportModels(project: ProjectConfig, model: string | undefined): Record<"harness" | "coding" | "judge", { model?: string; thinking?: string }> {
  const coding = parseModelChoice(model);
  const harness = projectModels(project).harness ?? modelOnly(model);
  // judge-model as the reviews find it: its own, else the coding model's.
  const judge = inheritModel(project.judgeModel, modelOnly(model)) ?? {};
  const choice = (given: { model?: string; thinking?: string }, fallback: string | undefined) => ({
    ...(given.model !== undefined ? { model: given.model } : {}),
    ...((given.thinking ?? fallback) !== undefined ? { thinking: given.thinking ?? fallback } : {}),
  });
  return {
    harness: choice(harness, ROLE_THINKING.planner),
    coding: choice(coding, ROLE_THINKING.coding),
    judge: choice(judge, ROLE_THINKING.reviewer),
  };
}
