import { type MarshalledPlainSource, validateConcepts } from "../plain/index.ts";
import {
  type TestPlainPath,
  type PlainChange,
  changesBetween,
  comparisonLines,
  serializeTree,
  inconsistencies,
  parseTree,
  applyChanges,
  type PlainStep,
  layoutOf,
  makeStep,
} from "./plain-steps.ts";

/** What the planner cuts: the work from `base` to `current`, and the module's .plain file for how the diffs read. */
export interface PlanInput {
  /** What the work starts from: the record, or what the job running lands. */
  base: MarshalledPlainSource;
  /** What it ends on: the memento as the track sees it now. */
  current: MarshalledPlainSource;
  /** The module whose codebase it is: its own functional specs are given with it. */
  moduleName?: string;
  /** The module's .plain file, as the diffs name it, and its text - for the diffs' layout. */
  plainFile: string;
  plainSourceText: string;
  /**
   * Which work it is. The conformance tests' is anchored on functional specs: a job of theirs tests at least one -
   * the definitions and reqs they are written against go with the functional specs whose tests need them.
   * Default: the code's.
   */
  track?: "code" | "conformance";
  /**
   * For the conformance tests: a job a functional spec, as the person asked. Otherwise every functional spec tested is
   * in one job, as far as the guardrail (`max-lines-per-pulse`) lets.
   */
  separately?: boolean;
  /** For the conformance tests: where each functional spec's test plain file is, as a step's ***plain diff names it. */
  testPlainPath?: TestPlainPath;
  /** How big a pulse may be - the config's `max-specs-per-pulse` and `max-lines-per-pulse`; unset, MAX_SPECS_PER_JOB and MAX_LINES_PER_JOB. */
  limits?: PulseLimits;
  /** `module`: one whole pulse per module, skipping the planner and the size limits. Default: `auto`. */
  pulseMode?: "auto" | "module";
}

/** How big a pulse may be: how many functional specs, and how many lines of memento with the definitions they bring. */
export interface PulseLimits {
  specs: number;
  lines: number;
}

/** One job of a plan: a title, why, and the changes it makes, by id. */
export interface DraftJob {
  title: string;
  reason: string;
  changes: string[];
}

/** The work the queue does: every change from the base to the memento as it is now, numbered. */
export function netChanges(base: MarshalledPlainSource, current: MarshalledPlainSource): PlainChange[] {
  return changesBetween(serializeTree(base), serializeTree(current));
}

/**
 * What is wrong with a reworked queue, or nothing: every change in exactly one job, no job without
 * one, and each job, applied after the ones before it, leaving a memento that holds together - the last
 * exactly the memento as it is now.
 */
export function checkDraft(input: PlanInput, draft: DraftJob[]): string[] {
  const net = netChanges(input.base, input.current);
  const byId = new Map(net.map((change) => [change.id, change]));
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const job of draft) {
    if (job.changes.length === 0) problems.push(`"${job.title}" makes no change - delete it, or give it changes.`);
    for (const id of job.changes) {
      if (!byId.has(id)) problems.push(`"${job.title}" names ${id}, which is not one of the changes.`);
      else if (seen.has(id)) problems.push(`${id} is in more than one job - "${job.title}" and an earlier one.`);
      seen.add(id);
    }
  }
  const missing = net.filter((change) => !seen.has(change.id)).map((change) => change.id);
  if (missing.length > 0)
    problems.push(`No job makes ${missing.join(", ")} - every change has to be made, or the queue does not end on the memento as it is now.`);
  if (problems.length > 0) return problems;

  const base = serializeTree(input.base);
  const endpoints = new Set([...validateConcepts(input.base), ...validateConcepts(input.current)]);
  const sofar: PlainChange[] = [];
  for (const job of draft) {
    sofar.push(...job.changes.map((id) => byId.get(id)!));
    const wrong = inconsistencies(parseTree(applyChanges(base, sofar)), endpoints);
    if (wrong.length > 0) {
      problems.push(
        `After "${job.title}" the memento does not hold together - a later job defines what it uses:\n${wrong.map((error) => `  - ${error}`).join("\n")}`,
      );
      return problems;
    }
  }
  if (comparisonLines(applyChanges(base, sofar)) !== comparisonLines(serializeTree(input.current))) {
    problems.push("Applied in order, the jobs do not end exactly on the memento as it is now.");
  }
  return problems;
}

/** A checked draft, as the queue runs it: each job's diff and the memento it leaves. */
export function stepsOf(input: PlanInput, draft: DraftJob[]): Array<DraftJob & { step: PlainStep }> {
  const byId = new Map(netChanges(input.base, input.current).map((change) => [change.id, change]));
  const layout = layoutOf(input.plainSourceText);
  let before = serializeTree(input.base);
  const sofar: PlainChange[] = [];
  return draft.map((job) => {
    const changes = job.changes.map((id) => byId.get(id)!);
    sofar.push(...changes);
    const after = applyChanges(serializeTree(input.base), sofar);
    const testPlain =
      input.track === "conformance" && input.testPlainPath !== undefined && input.moduleName !== undefined
        ? { module: input.moduleName, pathOf: input.testPlainPath }
        : undefined;
    const step = makeStep(job.title, job.reason, changes, before, after, input.plainFile, layout, testPlain);
    before = after;
    return { ...job, step };
  });
}
