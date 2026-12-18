import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  ACCEPTANCE_TESTS,
  BASE_FUNCTIONAL_SPECS,
  CONFORMANCE_TESTS,
  DEFAULT_CONCEPTS,
  DEFINITIONS,
  extractConceptsFromDefinition,
  extractConceptsFromSpecText,
  FUNCTIONAL_REQUIREMENTS,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_REQUIREMENTS,
  validateConcepts,
  type MarshalledPlainSource,
} from "../plain/index.ts";
import { ask, BEGIN, createExecutor } from "../agent/index.ts";
import { marksRegenerateAgain } from "../codebase/index.ts";
import { reportActivity, reportStage } from "../context/index.ts";
import { firstLine, record } from "../ledger/index.ts";
import {
  applyChanges,
  changesBetween,
  inconsistencies,
  layoutOf,
  makeStep,
  parseTree,
  serializeTree,
  type SpecChange,
  type SpecStep,
  type TestPlainPath,
} from "./spec-steps.ts";
import { renderPrompt } from "../prompts/index.ts";

/**
 * The queue's work, cut into jobs of a size worth rendering.
 *
 * A spec diff that renders the whole of a new spec is one job too big to build well, and a render per functional
 * spec, the first carrying every definition and req of the spec, is no better: most of the work lands in one job,
 * and the rest are a line each. So the work from what the code will be built from to the spec now is cut from the
 * functional specs outward, in three steps:
 *
 * 1. Which new functional specs go together - next to each other, as the spec orders them, at most
 *    `max-specs-per-pulse` in a job (MAX_SPECS_PER_JOB unset): what builds one feature goes together, and only what
 *    stands on its own goes alone. An agent judges it: "builds the same thing" is a judgement.
 * 2. The definitions each group uses: the concepts its functional specs name, and the concepts those
 *    definitions name in turn. A definition goes with the first group that uses it; later ones have it built.
 *    Code, not an agent: it is a lookup.
 * 3. Where each new implementation req goes - the group it is about, or the first, when it is about
 *    everything - and each new test req: the group whose conformance tests need it first. An agent judges it.
 *
 * Changes to what is built already - an item edited or taken out, a functional spec built changed - go where the
 * grouping agent places each: with the new work it is about, by default, or first, in a job of their own, when it
 * reshapes what the new work is built on or has nothing to do with it. Every answer is checked; one that does not hold goes back to its agent, twice at most, and then
 * the plan falls back to a functional spec a job. A job past `max-lines-per-pulse` (MAX_LINES_PER_JOB unset) is split. The plan is the queue
 * master's proposal: it reviews it, and may change it, held to the same checks.
 */

/** What the planner cuts: the work from `base` to `current`, and the module's .plain file for how the diffs read. */
export interface PlanInput {
  /** What the work starts from: the record, or what the job running lands. */
  base: MarshalledPlainSource;
  /** What it ends on: the spec as the track sees it now. */
  current: MarshalledPlainSource;
  /** The module whose codebase it is: its own functional specs are given with it. */
  moduleName?: string;
  /** The module's .plain file, as the diffs name it, and its text - for the diffs' layout. */
  specFile: string;
  specText: string;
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

/** How big a pulse may be: how many functional specs, and how many lines of spec with the definitions they bring. */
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

/** The work the queue does: every change from the base to the spec as it is now, numbered. */
export function netChanges(base: MarshalledPlainSource, current: MarshalledPlainSource): SpecChange[] {
  return changesBetween(serializeTree(base), serializeTree(current));
}

/**
 * What is wrong with a reworked queue, or nothing: every change in exactly one job, no job without
 * one, and each job, applied after the ones before it, leaving a spec that holds together - the last
 * exactly the spec as it is now.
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
    problems.push(`No job makes ${missing.join(", ")} - every change has to be made, or the queue does not end on the spec as it is now.`);
  if (problems.length > 0) return problems;

  const base = serializeTree(input.base);
  const endpoints = new Set([...validateConcepts(input.base), ...validateConcepts(input.current)]);
  const sofar: SpecChange[] = [];
  for (const job of draft) {
    sofar.push(...job.changes.map((id) => byId.get(id)!));
    const wrong = inconsistencies(parseTree(applyChanges(base, sofar)), endpoints);
    if (wrong.length > 0) {
      problems.push(
        `After "${job.title}" the spec does not hold together - a later job defines what it uses:\n${wrong.map((error) => `  - ${error}`).join("\n")}`,
      );
      return problems;
    }
  }
  if (applyChanges(base, sofar) !== serializeTree(input.current)) {
    problems.push("Applied in order, the jobs do not end exactly on the spec as it is now.");
  }
  return problems;
}

/** A checked draft, as the queue runs it: each job's diff and the spec it leaves. */
export function stepsOf(input: PlanInput, draft: DraftJob[]): Array<DraftJob & { step: SpecStep }> {
  const byId = new Map(netChanges(input.base, input.current).map((change) => [change.id, change]));
  const layout = layoutOf(input.specText);
  let before = serializeTree(input.base);
  const sofar: SpecChange[] = [];
  return draft.map((job) => {
    const changes = job.changes.map((id) => byId.get(id)!);
    sofar.push(...changes);
    const after = applyChanges(serializeTree(input.base), sofar);
    const testPlain =
      input.track === "conformance" && input.testPlainPath !== undefined && input.moduleName !== undefined
        ? { module: input.moduleName, pathOf: input.testPlainPath }
        : undefined;
    const step = makeStep(job.title, job.reason, changes, before, after, input.specFile, layout, testPlain);
    before = after;
    return { ...job, step };
  });
}

export const MAX_SPECS_PER_JOB = 3;

/** The most a pulse's title is - in words, and in characters - however it was made: a host shows it as its heading. */
export const TITLE_WORDS = 10;
export const TITLE_CHARS = 70;

/** Whether a title is within `TITLE_WORDS` and `TITLE_CHARS`. */
function fitsTitle(title: string): boolean {
  return title.trim().split(/\s+/).length <= TITLE_WORDS && title.trim().length <= TITLE_CHARS;
}

/** Whether a title names the act of regenerating - "regenerate", "Regenerate the scenery" - rather than the change. */
function namesTheAct(title: string): boolean {
  return /^regenerat(e|es|ed|ing)\b/i.test(title.trim());
}

/** What is wrong with one title, or nothing: empty, too long, or naming the act rather than the change. */
function titleProblem(title: string, empty: string): string | undefined {
  if (title.trim() === "") return empty;
  if (!fitsTitle(title)) return `"${title}" is too long for a title: at most ${TITLE_WORDS} words and ${TITLE_CHARS} characters.`;
  if (namesTheAct(title)) return `"${title}" names the act of regenerating: say what the pulse changes in the software.`;
  return undefined;
}

/**
 * A title held to `TITLE_WORDS` and `TITLE_CHARS` - or less, for room beside it - cut at a word, with an ellipsis. Text
 * cut already is cut again without stacking a second: several first lines joined, each cut, end on one ellipsis.
 */
export function shortTitle(text: string, chars = TITLE_CHARS, words = TITLE_WORDS): string {
  const all = text
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  let cut = all.slice(0, words).join(" ");
  if (all.length <= words && cut.length <= chars) return cut;
  cut = cut.replace(/[\s,.;:…-]+$/, "");
  if (cut.length > chars - 1) cut = cut.slice(0, chars - 1).replace(/\s+\S*$/, "") || cut.slice(0, chars - 1);
  return `${cut.replace(/[\s,.;:…-]+$/, "")}…`;
}
export const MAX_LINES_PER_JOB = 120;
/** How often an answer that does not hold goes back to its agent before the plan falls back. */
const RETRIES = 2;

/**
 * A functional spec to build, for the grouping: the number the agent answers with, its text, and whether it is built
 * already and regenerated again. `id` and `module` say which it is: its func-id, unique in its module, and a codebase
 * regenerates again the functional specs of the modules it is built on too. No module: the codebase's own. `place` is
 * where it is among its module's functional specs - the ones next to it there are next to it. No place: its number.
 */
export interface NewSpec {
  number: number;
  text: string;
  again?: boolean;
  id?: string;
  module?: string;
  place?: number;
}

/**
 * A change to what is built already, for the grouping: the number the agent answers with, whether it is changed, taken
 * out or put in among what is built, what it is - a functional spec, a definition, a req - and its text. `id` and
 * `module` say which functional spec it is.
 */
export interface BuiltChange {
  number: number;
  kind: "changed" | "taken out" | "added";
  what: string;
  text: string;
  id?: string;
  module?: string;
}

export interface GroupAnswer {
  groups: Array<{ specs: number[]; title: string }>;
  /** Where each change to what is built goes: with a group, by its number, or "first" - a pulse of its own, before the new work. */
  built?: Array<{ change: number; to: number | "first" }>;
}

export interface PlaceInput {
  groups: Array<{ number: number; title: string; specs: string[]; definitions: string[] }>;
  /** What is built already changes too: a job for that goes first, and a req can go with it. */
  built: boolean;
  implementationReqs: Array<{ number: number; text: string }>;
  testReqs: Array<{ number: number; text: string }>;
}

/** Where a req goes: a group's number, "all" - the first job, it is about everything - or "built", with the changes to what is built. */
export type Target = number | "all" | "built";

export interface PlaceAnswer {
  implementationReqs: Array<{ req: number; to: Target }>;
  testReqs: Array<{ req: number; to: Target }>;
}

/**
 * A group to title: the number the agent answers with, and its functional specs' text - or, for a pulse that makes the
 * whole of an edit, `changes`: what the edit does to the ***plain the code is built from.
 */
export interface TitleGroup {
  number: number;
  specs: string[];
  changes?: TitleChange[];
}

/** A change a pulse makes, as the title agent is shown it: what it is, how it changes, its text now - and before, changed. */
export interface TitleChange {
  kind: "changed" | "taken out" | "added";
  what: string;
  text: string;
  before?: string;
}

export interface TitleAnswer {
  titles: Array<{ group: number; title: string }>;
}

/**
 * The judgements, each asked again with what was wrong with its answer - the last answer given, whether it holds
 * or not: the plan checks it again. Injectable, so the plan is testable without a model. `title` titles the groups no
 * agent titled - the conformance tests', and a grouping that fell back - for what each pulse does, rather than its
 * first functional spec's first line; without it, they keep that. It titles a pulse that makes the whole of an edit
 * too, shown the edit's changes; without it, that pulse is titled by `editTitle`.
 */
export interface ChunkAgents {
  group(specs: NewSpec[], check: (answer: GroupAnswer) => string[], maxSpecs?: number, built?: BuiltChange[]): Promise<GroupAnswer | undefined>;
  place(input: PlaceInput, check: (answer: PlaceAnswer) => string[]): Promise<PlaceAnswer | undefined>;
  title?(groups: TitleGroup[], check: (answer: TitleAnswer) => string[], track: "code" | "conformance"): Promise<TitleAnswer | undefined>;
}

/**
 * An item's text, from its serialized line: its markdown - a functional spec's body, its func-id given beside it - and
 * its scenarios, each under its scenario-id, where the tree has them: the conformance track's.
 */
function textOf(change: SpecChange): string {
  return textOfLine(change.after ?? change.before ?? "");
}

/** An item's text from its line in a tree: its markdown, and its scenarios, if any. */
function textOfLine(line: string): string {
  try {
    type Scenario = { id?: string; text?: string };
    const item = JSON.parse(line) as { markdown?: string; [CONFORMANCE_TESTS]?: Scenario[]; [ACCEPTANCE_TESTS]?: Scenario[] };
    const scenarios = [...(item[CONFORMANCE_TESTS] ?? []), ...(item[ACCEPTANCE_TESTS] ?? [])].map(
      (scenario) => `# ${scenario.id ?? ""}\n${scenario.text ?? ""}`,
    );
    return [item.markdown ?? "", ...scenarios].filter(Boolean).join("\n");
  } catch {
    return line;
  }
}

/** How many lines a change reads as: what a job's size is counted in. */
function linesOf(change: SpecChange): number {
  return textOf(change).split("\n").length;
}

/** The concepts a text names, reserved ones left out. */
function namedIn(text: string): string[] {
  return extractConceptsFromSpecText(text).filter((concept) => !DEFAULT_CONCEPTS.has(concept));
}

/** The concept a definition defines, from its text. */
function definedBy(text: string): string[] {
  return extractConceptsFromDefinition(text)[0];
}

/**
 * What is wrong with a grouping: every new functional spec once, in order, next to each other, none too big - and
 * every change to what is built placed once, with a group or first. A functional spec changed counts in its group: it
 * is built as the new ones are. One taken out builds nothing, and does not.
 */
export function groupProblems(specs: NewSpec[], answer: GroupAnswer, maxSpecs = MAX_SPECS_PER_JOB, built: BuiltChange[] = []): string[] {
  const problems = newSpecProblems(specs, answer, maxSpecs, built);
  const placed = new Map<number, number>();
  for (const entry of answer.built ?? []) {
    if (!built.some((change) => change.number === entry.change)) problems.push(`There is no change ${entry.change} to what is built.`);
    placed.set(entry.change, (placed.get(entry.change) ?? 0) + 1);
    const valid = entry.to === "first" || (Number.isInteger(entry.to) && entry.to >= 1 && entry.to <= answer.groups.length);
    if (!valid) problems.push(`Change ${entry.change} to what is built goes to ${entry.to}, which is no group: a group's number, or "first".`);
  }
  for (const change of built) {
    const times = placed.get(change.number) ?? 0;
    if (times === 0) problems.push(`change ${change.number} to what is built is not placed: every one goes with a group, or "first".`);
    if (times > 1) problems.push(`Change ${change.number} to what is built is placed ${times} times: once.`);
  }
  return problems;
}

/** How many functional specs a group builds: its new ones, and those changed that go with it. */
function builtIn(group: number, answer: GroupAnswer, built: BuiltChange[]): number {
  const changed = new Set(built.filter((change) => change.kind !== "taken out" && change.what === "functional spec").map((change) => change.number));
  return (answer.built ?? []).filter((entry) => entry.to === group && changed.has(entry.change)).length;
}

function newSpecProblems(specs: NewSpec[], answer: GroupAnswer, maxSpecs: number, built: BuiltChange[]): string[] {
  const problems: string[] = [];
  const numbers = specs.map((spec) => spec.number);
  const given = answer.groups.flatMap((group) => group.specs);
  if (given.join(",") !== numbers.join(","))
    problems.push(
      `The groups must hold every new functional spec once, in the order the spec has them: ${numbers.join(", ")}. They hold ${given.join(", ") || "none"}.`,
    );
  // Next to each other: in the same module, one in the place after the other there.
  const byNumber = new Map(specs.map((spec) => [spec.number, spec]));
  const nextTo = (a: number, b: number) => {
    const first = byNumber.get(a);
    const second = byNumber.get(b);
    if (first === undefined || second === undefined) return b === a + 1;
    return first.module === second.module && (second.place ?? second.number) === (first.place ?? first.number) + 1;
  };
  answer.groups.forEach((group, index) => {
    if (group.specs.length === 0) problems.push(`"${group.title}" has no functional spec.`);
    const changed = builtIn(index + 1, answer, built);
    if (group.specs.length + changed > maxSpecs) {
      problems.push(
        changed === 0
          ? `"${group.title}" has ${group.specs.length} functional specs - at most ${maxSpecs}.`
          : `"${group.title}" has ${group.specs.length + changed} functional specs to build - ${group.specs.length} new, ${changed} changed - at most ${maxSpecs}.`,
      );
    }
    for (let i = 1; i < group.specs.length; i += 1) {
      if (!nextTo(group.specs[i - 1]!, group.specs[i]!))
        problems.push(`"${group.title}" groups ${group.specs.join(", ")}: only functional specs next to each other in the same module go together.`);
    }
    const wrong = titleProblem(group.title, "Every group needs a title.");
    if (wrong !== undefined) problems.push(wrong);
  });
  return problems;
}

/** What is wrong with a titling: every group titled once, by its number, none empty, none too long, none naming the act. */
export function titleProblems(groups: TitleGroup[], answer: TitleAnswer): string[] {
  const problems: string[] = [];
  const numbers = groups.map((group) => group.number);
  const seen = new Map<number, number>();
  for (const entry of answer.titles) {
    if (!numbers.includes(entry.group)) problems.push(`There is no group ${entry.group}.`);
    seen.set(entry.group, (seen.get(entry.group) ?? 0) + 1);
    const wrong = titleProblem(entry.title, `Group ${entry.group} needs a title.`);
    if (wrong !== undefined) problems.push(wrong);
  }
  for (const number of numbers) {
    const times = seen.get(number) ?? 0;
    if (times === 0) problems.push(`Group ${number} has no title: every group is titled.`);
    if (times > 1) problems.push(`Group ${number} is titled ${times} times: once.`);
  }
  return problems;
}

/** What is wrong with a placement: every new req once, each where there is such a job. */
export function placeProblems(input: PlaceInput, answer: PlaceAnswer): string[] {
  const problems: string[] = [];
  const valid = (to: Target) => to === "all" || (to === "built" ? input.built : Number.isInteger(to) && to >= 1 && to <= input.groups.length);
  for (const [kind, reqs, placed] of [
    ["implementation req", input.implementationReqs, answer.implementationReqs],
    ["test req", input.testReqs, answer.testReqs],
  ] as const) {
    const numbers = reqs.map((req) => req.number);
    const seen = new Map<number, number>();
    for (const entry of placed) {
      if (!numbers.includes(entry.req)) problems.push(`There is no ${kind} ${entry.req}.`);
      seen.set(entry.req, (seen.get(entry.req) ?? 0) + 1);
      if (!valid(entry.to))
        problems.push(`${kind} ${entry.req} goes to ${entry.to}, which is no job: a group's number, "all"${input.built ? ', or "built"' : ""}.`);
    }
    for (const number of numbers) {
      const times = seen.get(number) ?? 0;
      if (times === 0) problems.push(`${kind} ${number} is not placed: every one goes somewhere.`);
      if (times > 1) problems.push(`${kind} ${number} is placed ${times} times: once.`);
    }
  }
  return problems;
}

/** Whether a change is to a functional spec marked to regenerate again: built, and regenerated again - cut into jobs as new work is. */
function regeneratesAgain(change: SpecChange): boolean {
  if ((change.section !== FUNCTIONAL_REQUIREMENTS && change.section !== BASE_FUNCTIONAL_SPECS) || change.kind !== "change" || change.before === undefined)
    return false;
  try {
    return marksRegenerateAgain(JSON.parse(change.before));
  } catch {
    return false;
  }
}

/** The functional specs added at the end: new work. One added anywhere else changes what is built on. */
function newSpecsOf(net: SpecChange[], current: MarshalledPlainSource): SpecChange[] {
  const count = ((current[FUNCTIONAL_REQUIREMENTS] as unknown[] | undefined) ?? []).length;
  const added = net.filter((change) => change.section === FUNCTIONAL_REQUIREMENTS && change.kind === "add").sort((a, b) => a.position - b.position);
  const tail: SpecChange[] = [];
  for (let at = count; at >= 1; at -= 1) {
    const change = added.find((candidate) => candidate.position === at);
    if (change === undefined) break;
    tail.unshift(change);
  }
  return tail;
}

/**
 * The functional specs of the modules below added at the end of each module's own: new work, built bottom first - as on a
 * first build in one folder (`build-into:`), where the whole chain is new to one codebase. One added anywhere else changes
 * what is built on.
 */
function newRequiredSpecsOf(net: SpecChange[], current: MarshalledPlainSource): SpecChange[] {
  const items = (current[BASE_FUNCTIONAL_SPECS] as Array<{ module?: string }> | undefined) ?? [];
  const added = new Map(net.filter((change) => change.section === BASE_FUNCTIONAL_SPECS && change.kind === "add").map((change) => [change.position, change]));
  const tail: SpecChange[] = [];
  // Each module's run of functional specs, positions from 1: the new ones at its end, back to the first that is built.
  let end = items.length;
  while (end >= 1) {
    const module = items[end - 1]?.module;
    let start = end;
    while (start > 1 && items[start - 2]?.module === module) start -= 1;
    for (let at = end; at >= start && added.has(at); at -= 1) tail.push(added.get(at)!);
    end = start - 1;
  }
  return tail.sort((a, b) => a.position - b.position);
}

interface Chunk {
  module?: string;
  title: string;
  specs: SpecChange[];
  definitions: SpecChange[];
  reqs: SpecChange[];
  /** The changes to what is built, for the job that goes first. */
  built?: SpecChange[];
  /** The changes to what is built that go with this group's new work. */
  joined?: SpecChange[];
}

/** The module a tree item came from in a requires chain (`item.module`, else `defaultModule`). */
function changeModuleOf(change: SpecChange, defaultModule: string | undefined): string | undefined {
  for (const side of [change.after, change.before]) {
    if (side === undefined) continue;
    try {
      const mod = (JSON.parse(side) as { module?: unknown }).module;
      if (typeof mod === "string" && mod !== "") return mod;
    } catch {
      /* not an object with a module tag */
    }
  }
  return defaultModule;
}

/**
 * The definitions each chunk uses, in order: the concepts its items name, and those its definitions name in turn -
 * each definition with the first chunk that uses it. Those nothing uses go with their own module's last chunk (else the last).
 */
function placeDefinitions(chunks: Chunk[], definitions: SpecChange[], defaultModule?: string): void {
  const byConcept = new Map<string, SpecChange>();
  for (const definition of definitions) for (const concept of definedBy(textOf(definition))) byConcept.set(concept, definition);
  const placed = new Set<SpecChange>();
  for (const chunk of chunks) {
    chunk.definitions = [];
    const queue = [...chunk.specs, ...chunk.reqs, ...(chunk.built ?? []), ...(chunk.joined ?? [])].flatMap((change) => namedIn(textOf(change)));
    for (let concept = queue.shift(); concept !== undefined; concept = queue.shift()) {
      const definition = byConcept.get(concept);
      if (definition === undefined || placed.has(definition)) continue;
      placed.add(definition);
      chunk.definitions.push(definition);
      queue.push(...namedIn(textOf(definition)));
    }
  }
  const left = definitions.filter((definition) => !placed.has(definition));
  if (left.length > 0 && chunks.length > 0) {
    for (const definition of left) {
      const mod = changeModuleOf(definition, defaultModule);
      const own = mod !== undefined ? [...chunks].reverse().find((chunk) => chunk.module === mod) : undefined;
      (own ?? chunks.at(-1)!).definitions.push(definition);
    }
  }
}

/**
 * The lines of a chunk that a split can move to a later job: its functional specs and the definitions they bring. Its
 * reqs stay with the first job of the split whatever happens, so they never decide one.
 */
function movableSize(chunk: Chunk): number {
  return [...chunk.specs, ...chunk.definitions].reduce((total, change) => total + linesOf(change), 0);
}

function sizeOf(chunk: Chunk): number {
  return [...chunk.specs, ...chunk.definitions, ...chunk.reqs, ...(chunk.built ?? []), ...(chunk.joined ?? [])].reduce(
    (total, change) => total + linesOf(change),
    0,
  );
}

/**
 * The draft a chunking is: a job per chunk, its changes in the order the net has them. A job runs as the queued job
 * whose own change it carries - the first of them not taken by an earlier one - so a job keeps its id, its notes and
 * its conformance job where the plan leaves its change where it was.
 */
function draftOf(chunks: Chunk[], net: SpecChange[]): DraftJob[] {
  return chunks
    .map((chunk) => {
      const ids = new Set([...chunk.specs, ...chunk.definitions, ...chunk.reqs, ...(chunk.built ?? []), ...(chunk.joined ?? [])].map((change) => change.id));
      return { chunk, changes: net.filter((change) => ids.has(change.id)).map((change) => change.id) };
    })
    .filter((entry) => entry.changes.length > 0)
    .map((entry) => ({
      // However the title was made - an agent's, a spec's first line, several joined - it is held to the limit.
      title: shortTitle(entry.chunk.title),
      reason:
        entry.chunk.built !== undefined
          ? "what is built already, changed"
          : entry.chunk.specs.length > 0 && entry.chunk.specs.every(regeneratesAgain)
            ? "functional specs regenerated again"
            : "new work, cut from its functional specs",
      changes: entry.changes,
    }));
}

/** A spec's first line, as a group's title when no agent gave one. */
function titleOf(change: SpecChange): string {
  return shortTitle(firstLineOf(change));
}

function firstLineOf(change: SpecChange): string {
  return textOf(change).split("\n")[0]!.replace(/^-\s*/, "");
}

const isFunctionalSpec = (change: SpecChange) => change.section === FUNCTIONAL_REQUIREMENTS || change.section === BASE_FUNCTIONAL_SPECS;

/**
 * The title of a pulse that makes the whole of an edit, when no agent gave one: the first line of the first functional
 * spec it changes - else of its first change - and how many more it makes. Never the bare word.
 */
export function editTitle(changes: SpecChange[]): string {
  const [first, ...rest] = [...changes.filter(isFunctionalSpec), ...changes.filter((change) => !isFunctionalSpec(change))];
  if (first === undefined) return "No change";
  const line = first.kind === "remove" ? `Takes out: ${firstLineOf(first)}` : firstLineOf(first);
  if (rest.length === 0) return shortTitle(line);
  const more = `, and ${rest.length} more`;
  return `${shortTitle(line, TITLE_CHARS - more.length, TITLE_WORDS - 3).replace(/[.,;:]+$/, "")}${more}`;
}

/**
 * The title of the pulse that changes what is built, first: what it changes, by name - the functional specs' func-ids,
 * else the kinds of item - so the person reads which, not "changes to what is built".
 */
export function builtTitle(changes: SpecChange[]): string {
  const ids = [
    ...new Set(
      changes
        .filter(isFunctionalSpec)
        .map(funcIdOf)
        .filter((id): id is string => id !== undefined),
    ),
  ];
  if (ids.length > 0) {
    const named = ids.slice(0, 2).join(", ");
    const others = changes.length - changes.filter(isFunctionalSpec).length;
    const more = ids.length - 2 + others;
    return `Changes to ${named}${more > 0 ? `, and ${more} more` : ""}`;
  }
  const kinds = [...new Set(changes.map((change) => WHAT[change.section] ?? change.section))].map((kind) => `${kind}s`);
  return `Changes to the ${kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} and ${kinds.at(-1)}` : kinds[0]}`;
}

/** A change as the title agent is shown it: what it is, how it changes, its text now - and before, for a change. */
function titleChangeOf(change: SpecChange): TitleChange {
  return {
    kind: change.kind === "change" ? "changed" : change.kind === "remove" ? "taken out" : "added",
    what: WHAT[change.section] ?? change.section,
    text: textOf(change),
    ...(change.kind === "change" && change.before !== undefined ? { before: textOfLine(change.before) } : {}),
  };
}

/**
 * Cut the queue's work - from `input.base` to `input.current` - into jobs, as the three steps say. Returns the draft
 * the work loop runs: checked (checkDraft), or, when nothing holds, the whole work as one job. `notes` is given where
 * the plan fell back - an answer that was not given or did not hold, a group split for its size - for the conversation
 * to say, rather than guess.
 */
/** A planner agent that failed: the plan falls back, and the ledger says why. */
function plannerFailed(step: "group" | "place" | "title", error: unknown): undefined {
  record({ kind: "planner.failed", step, error: firstLine(error instanceof Error ? error.message : String(error), 300) });
  return undefined;
}

export async function planChunks(input: PlanInput, agents?: ChunkAgents, notes?: string[]): Promise<DraftJob[]> {
  if (input.track !== "conformance") return cut(input, agents, notes);
  // The conformance tests are grouped by the harness, as one job as far as the guardrail lets: an agent only titles them.
  return anchored(await cut(input, agents, notes), netChanges(input.base, input.current));
}

/**
 * A conformance plan, every job of it testing a functional spec: a job that touches none - reqs or definitions alone -
 * goes into the next job that does, or, with none after it, the last before it. Work that touches no functional spec
 * at all - test reqs changed, say - stays as it is: it is mechanical, and nothing else.
 */
function anchored(draft: DraftJob[], net: SpecChange[]): DraftJob[] {
  const sectionOf = new Map(net.map((change) => [change.id, change.section]));
  const testsASpec = (job: DraftJob) => job.changes.some((id) => sectionOf.get(id) === FUNCTIONAL_REQUIREMENTS || sectionOf.get(id) === BASE_FUNCTIONAL_SPECS);
  if (!draft.some(testsASpec)) return draft;
  const jobs: DraftJob[] = [];
  let carried: string[] = [];
  for (const job of draft) {
    if (!testsASpec(job)) {
      carried.push(...job.changes);
      continue;
    }
    jobs.push({ ...job, changes: [...carried, ...job.changes] });
    carried = [];
  }
  if (carried.length > 0) jobs[jobs.length - 1] = { ...jobs.at(-1)!, changes: [...jobs.at(-1)!.changes, ...carried] };
  return jobs;
}

/**
 * How the conformance tests are cut, with no agent: every functional spec tested in one job - those of the modules below
 * and the codebase's own alike, the tip's suite holding the chain's - a new job begun where the next functional spec
 * would take the job's functional specs and the definitions they bring past `maxLines`; or, `separately`, a job a
 * functional spec, as the person asked.
 * `size`: the movable lines of the last group of a grouping, its definitions placed.
 */
function conformanceGroups(
  specs: NewSpec[],
  separately: boolean,
  maxLines: number,
  size: (groups: Array<{ specs: number[]; title: string }>) => number,
  titleOfSpec: (number: number) => string,
): Array<{ specs: number[]; title: string }> {
  const groups: Array<{ specs: number[] }> = [];
  for (const spec of specs) {
    const last = groups.at(-1);
    if (!separately && last !== undefined) {
      const trial = [...groups.slice(0, -1), { specs: [...last.specs, spec.number] }].map((group) => ({ ...group, title: "" }));
      if (size(trial) <= maxLines) {
        last.specs.push(spec.number);
        continue;
      }
    }
    groups.push({ specs: [spec.number] });
  }
  return groups.map((group) => ({ specs: group.specs, title: group.specs.map(titleOfSpec).join("; ") }));
}

/** What an item of a section is, in the words the grouping agent is told it in. */
const WHAT: Record<string, string> = {
  [FUNCTIONAL_REQUIREMENTS]: "functional spec",
  [BASE_FUNCTIONAL_SPECS]: "functional spec",
  [DEFINITIONS]: "definition",
  [NON_FUNCTIONAL_REQUIREMENTS]: "implementation req",
  [TEST_REQUIREMENTS]: "test req",
};

/** A change to what is built as the grouping agent is shown it: what it is, how it changes, and its text as it is now - or was, taken out. */
function builtChangeOf(change: SpecChange, number: number, moduleName: string | undefined): BuiltChange {
  const id = funcIdOf(change);
  const module = changeModuleOf(change, moduleName);
  return {
    number,
    kind: change.kind === "change" ? "changed" : change.kind === "remove" ? "taken out" : "added",
    what: WHAT[change.section] ?? change.section,
    text: textOf(change),
    ...(id !== undefined ? { id } : {}),
    ...(module !== undefined ? { module } : {}),
  };
}

/** A functional spec's func-id, as the tree it is in has it - or nothing when it says none. */
function funcIdOf(change: SpecChange): string | undefined {
  for (const side of [change.after, change.before]) {
    if (side === undefined) continue;
    try {
      const id = (JSON.parse(side) as { id?: unknown }).id;
      if (typeof id === "string" && id !== "") return id;
    } catch {
      // Not an item with an id.
    }
  }
  return undefined;
}

async function cut(input: PlanInput, agents?: ChunkAgents, notes?: string[]): Promise<DraftJob[]> {
  // How big a pulse may be: the config's, else the defaults.
  const { specs: maxSpecs, lines: maxLines } = input.limits ?? { specs: MAX_SPECS_PER_JOB, lines: MAX_LINES_PER_JOB };
  /** Where the plan fell back: in the activity, and in the notes. */
  const say = (text: string) => {
    reportActivity(`  ${text}`);
    notes?.push(text);
  };
  const net = netChanges(input.base, input.current);
  if (net.length === 0) return [];
  // What is grouped into jobs: the functional specs regenerated again - the modules' below first, as the codebase is
  // built on them - and the codebase's own, regenerated again or new at the end, in the spec's order.
  // The conformance tests are written on the code as built: every functional spec of the chain whose tests are added,
  // changed or taken out is tested alike, wherever it is - so one edit, however mixed, is one pulse.
  const testedIn = (section: string) => net.filter((change) => change.section === section).sort((a, b) => a.position - b.position);
  const below =
    input.track === "conformance"
      ? testedIn(BASE_FUNCTIONAL_SPECS)
      : [...net.filter((change) => regeneratesAgain(change) && change.section === BASE_FUNCTIONAL_SPECS), ...newRequiredSpecsOf(net, input.current)].sort(
          (a, b) => a.position - b.position,
        );
  const own =
    input.track === "conformance"
      ? testedIn(FUNCTIONAL_REQUIREMENTS)
      : [...net.filter((change) => regeneratesAgain(change) && change.section === FUNCTIONAL_REQUIREMENTS), ...newSpecsOf(net, input.current)].sort(
          (a, b) => a.position - b.position,
        );
  const specs = [...below, ...own];
  const inSpecs = new Set(specs);
  const isNew = (change: SpecChange, section: string) => change.section === section && change.kind === "add";
  const definitions = net.filter((change) => isNew(change, DEFINITIONS));
  const implementationReqs = net.filter((change) => isNew(change, NON_FUNCTIONAL_REQUIREMENTS));
  const testReqs = net.filter((change) => isNew(change, TEST_REQUIREMENTS));
  const placedByKind = new Set([...definitions, ...implementationReqs, ...testReqs]);
  // Added in another section - the required modules' functional specs of a first build: with the first job of the new work.
  const otherAdds = net.filter(
    (change) => change.kind === "add" && !inSpecs.has(change) && !placedByKind.has(change) && change.section !== FUNCTIONAL_REQUIREMENTS,
  );
  // Anything else changes what is built on - an edit, a removal, a functional spec built changed or put in among them.
  const builtChanges = net.filter((change) => !inSpecs.has(change) && !placedByKind.has(change) && !otherAdds.includes(change));
  // Shown to the grouping agent, which puts each with the new work it belongs with or first; unplaced, each goes first.
  const builtShown: BuiltChange[] = builtChanges.map((change, index) => builtChangeOf(change, index + 1, input.moduleName));
  /** Where each change to what is built goes: with the group holding a new functional spec - by that spec's number - or first. */
  const builtTo = new Map<SpecChange, number | "first">();
  /**
   * The whole of the work in one job - an edit that only changes what is built, or one no plan of holds together -
   * titled by what the edit does: by the title agent, shown every change, else by what it changes first.
   */
  const wholeJob = async (): Promise<DraftJob[]> => {
    const whole: DraftJob = { title: "", reason: "the whole of the work, in one job", changes: net.map((change) => change.id) };
    if (checkDraft(input, [whole]).length > 0) return [];
    const fallback = editTitle(net);
    if (agents?.title === undefined) return [{ ...whole, title: fallback }];
    reportStage("planning the queue: a title for the pulse");
    const toTitle: TitleGroup[] = [{ number: 1, specs: [], changes: net.map(titleChangeOf) }];
    const answer =
      (await agents
        .title(toTitle, (given) => titleProblems(toTitle, given), input.track === "conformance" ? "conformance" : "code")
        .catch((error: unknown) => plannerFailed("title", error))) ?? undefined;
    const problems = answer === undefined ? [] : titleProblems(toTitle, answer);
    if (answer !== undefined && problems.length === 0) return [{ ...whole, title: answer.titles[0]!.title.trim() }];
    record({ kind: "planner.fellBack", step: "title", why: answer === undefined ? "no title was given" : firstLine(problems.join(" "), 300) });
    say(
      answer === undefined
        ? `the title was not given - the pulse titled by what it changes first: "${fallback}"`
        : `the title did not hold (${problems.join(" ")}) - the pulse titled by what it changes first: "${fallback}"`,
    );
    return [{ ...whole, title: fallback }];
  };
  if (specs.length === 0) return wholeJob();

  // 1. Which functional specs go together.
  reportStage(`planning the queue: which of the ${specs.length} functional spec${specs.length === 1 ? "" : "s"} to build go together`);
  const numbered: NewSpec[] = specs.map((change, index) => {
    const required = change.section === BASE_FUNCTIONAL_SPECS ? (JSON.parse(change.after ?? change.before!) as { module?: string }) : undefined;
    return {
      number: index + 1,
      text: textOf(change),
      id: funcIdOf(change) ?? "",
      place: change.position,
      ...(required?.module !== undefined ? { module: required.module } : input.moduleName !== undefined ? { module: input.moduleName } : {}),
      ...(regeneratesAgain(change) ? { again: true } : {}),
    };
  });
  const bySpec = new Map(specs.map((change, index) => [index + 1, change]));
  const byNumbered = new Map(numbered.map((spec) => [spec.number, spec]));
  const firstBuilt = () => builtChanges.filter((change) => (builtTo.get(change) ?? "first") === "first");
  const chunksFor = (list: Array<{ specs: number[]; title: string }>): Chunk[] => [
    ...(firstBuilt().length > 0 ? [{ title: builtTitle(firstBuilt()), specs: [], definitions: [], reqs: [], built: firstBuilt() }] : []),
    ...list.map((group) => {
      const mod = group.specs[0] !== undefined ? (byNumbered.get(group.specs[0])?.module ?? input.moduleName) : input.moduleName;
      return {
        ...(mod !== undefined ? { module: mod } : {}),
        title: group.title,
        specs: group.specs.map((number) => bySpec.get(number)!),
        definitions: [],
        reqs: [],
        joined: builtChanges.filter((change) => group.specs.includes(builtTo.get(change) as number)),
      };
    }),
  ];

  // Whole-module mode (`pulse-mode: module` / `--pulse-per-module`): every functional spec of a module goes into one
  // pulse, with each module's own definitions and reqs kept in that module's pulse - never spilled into pulse 1.
  if (input.pulseMode === "module" && !(input.track === "conformance" && input.separately === true)) {
    const moduleGroups: Array<{ module: string; specs: number[]; title: string }> = [];
    for (const spec of numbered) {
      const mod = spec.module ?? input.moduleName ?? "";
      const last = moduleGroups.at(-1);
      if (last !== undefined && last.module === mod) last.specs.push(spec.number);
      else moduleGroups.push({ module: mod, specs: [spec.number], title: "" });
    }
    for (const group of moduleGroups) {
      group.title = editTitle(group.specs.map((number) => bySpec.get(number)!));
    }
    for (let index = 0; index < builtChanges.length; index += 1) {
      const change = builtChanges[index]!;
      const mod = builtShown[index]?.module;
      const target =
        (mod !== undefined ? moduleGroups.find((group) => group.module === mod) : undefined) ?? (moduleGroups.length === 1 ? moduleGroups[0] : undefined);
      if (target !== undefined) builtTo.set(change, target.specs[0]!);
    }
    const buildModuleDraft = (): DraftJob[] => {
      const moduleChunks = chunksFor(moduleGroups);
      const newModuleChunks = moduleChunks.filter((chunk) => chunk.built === undefined);
      const chunkForChange = (change: SpecChange): Chunk | undefined => {
        const mod = changeModuleOf(change, input.moduleName);
        return (mod !== undefined ? newModuleChunks.find((chunk) => chunk.module === mod) : undefined) ?? newModuleChunks[0] ?? moduleChunks[0];
      };
      for (const change of [...implementationReqs, ...testReqs, ...otherAdds]) {
        chunkForChange(change)?.reqs.push(change);
      }
      placeDefinitions(moduleChunks, definitions, input.moduleName);
      return draftOf(moduleChunks, net);
    };
    const moduleDraft = buildModuleDraft();
    if (checkDraft(input, moduleDraft).length === 0) return moduleDraft;
    builtTo.clear();
    const separatedBuiltDraft = buildModuleDraft();
    if (checkDraft(input, separatedBuiltDraft).length === 0) return separatedBuiltDraft;
    const whole: DraftJob = { title: editTitle(net), reason: "the whole of the work, in one job", changes: net.map((change) => change.id) };
    if (checkDraft(input, [whole]).length === 0) return [whole];
  }
  const conformance = input.track === "conformance";
  // The conformance tests are grouped and their reqs placed by the harness: their agents are only asked for titles.
  const planners = conformance ? undefined : agents;
  /**
   * Groups titled for what their pulses do, by the title agent: those no agent titled - the conformance tests', a
   * grouping that fell back. When it fails, or its answer does not hold, they keep their first lines.
   */
  const titled = async (list: Array<{ specs: number[]; title: string }>): Promise<Array<{ specs: number[]; title: string }>> => {
    if (agents?.title === undefined || list.length === 0) return list;
    const track = conformance ? "conformance" : "code";
    reportStage(`planning the queue: a title for each of the ${list.length} pulse${list.length === 1 ? "" : "s"}`);
    const toTitle: TitleGroup[] = list.map((group, index) => ({ number: index + 1, specs: group.specs.map((number) => textOf(bySpec.get(number)!)) }));
    const answer =
      (await agents.title(toTitle, (given) => titleProblems(toTitle, given), track).catch((error: unknown) => plannerFailed("title", error))) ?? undefined;
    const problems = answer === undefined ? [] : titleProblems(toTitle, answer);
    if (answer !== undefined && problems.length === 0)
      return list.map((group, index) => ({ ...group, title: answer.titles.find((entry) => entry.group === index + 1)!.title.trim() }));
    record({ kind: "planner.fellBack", step: "title", why: answer === undefined ? "no titles were given" : firstLine(problems.join(" "), 300) });
    say(
      answer === undefined
        ? "the titles were not given - each pulse titled by its functional specs' first lines"
        : `the titles did not hold (${problems.join(" ")}) - each pulse titled by its functional specs' first lines`,
    );
    return list;
  };
  const grouped = conformance
    ? undefined
    : ((await agents
        ?.group(numbered, (answer) => groupProblems(numbered, answer, maxSpecs, builtShown), maxSpecs, builtShown.length > 0 ? builtShown : undefined)
        .catch((error: unknown) => plannerFailed("group", error))) ?? undefined);
  const holds = grouped !== undefined && groupProblems(numbered, grouped, maxSpecs, builtShown).length === 0;
  // The grouping holds: each change to what is built goes where it was placed.
  if (holds) {
    for (const entry of grouped.built ?? []) {
      const change = builtChanges[entry.change - 1];
      if (change !== undefined) builtTo.set(change, entry.to === "first" ? "first" : grouped.groups[entry.to - 1]!.specs[0]!);
    }
  }
  const made = conformance
    ? conformanceGroups(
        numbered,
        input.separately === true,
        maxLines,
        (list) => {
          const trial = chunksFor(list);
          placeDefinitions(trial, definitions);
          return movableSize(trial.at(-1)!);
        },
        (number) => titleOf(bySpec.get(number)!),
      )
    : grouped !== undefined && holds
      ? grouped.groups
      : numbered.map((spec, index) => ({ specs: [spec.number], title: titleOf(specs[index]!) }));
  if (!conformance && agents !== undefined) {
    if (grouped === undefined) {
      record({ kind: "planner.fellBack", step: "group", why: "no grouping was given" });
      say("the grouping was not given - a functional spec a pulse");
    } else if (groupProblems(numbered, grouped, maxSpecs, builtShown).length > 0) {
      record({ kind: "planner.fellBack", step: "group", why: firstLine(groupProblems(numbered, grouped, maxSpecs, builtShown).join(" "), 300) });
      say(`the grouping did not hold (${groupProblems(numbered, grouped, maxSpecs, builtShown).join(" ")}) - a functional spec a pulse`);
    }
  }
  // Titled before the chunks are made of them: a group split for its size keeps its title, numbered.
  const groups = holds ? made : await titled(made);
  let chunks = chunksFor(groups);

  // 2. The definitions each group uses.
  placeDefinitions(chunks, definitions, input.moduleName);

  // 3. Where each implementation req and test req goes.
  const newChunks = () => chunks.filter((chunk) => chunk.built === undefined);
  const builtChunk = () => chunks.find((chunk) => chunk.built !== undefined);
  let placement: PlaceAnswer | undefined;
  if (implementationReqs.length + testReqs.length > 0) {
    reportStage(
      `planning the queue: where each of ${implementationReqs.length + testReqs.length} new req${implementationReqs.length + testReqs.length === 1 ? "" : "s"} goes`,
    );
    const placeInput: PlaceInput = {
      groups: newChunks().map((chunk, index) => ({
        number: index + 1,
        title: chunk.title,
        specs: chunk.specs.map(textOf),
        definitions: chunk.definitions.map(textOf),
      })),
      built: chunks.some((chunk) => chunk.built !== undefined),
      implementationReqs: implementationReqs.map((change, index) => ({ number: index + 1, text: textOf(change) })),
      testReqs: testReqs.map((change, index) => ({ number: index + 1, text: textOf(change) })),
    };
    const answer =
      (await planners?.place(placeInput, (given) => placeProblems(placeInput, given)).catch((error: unknown) => plannerFailed("place", error))) ?? undefined;
    placement = answer !== undefined && placeProblems(placeInput, answer).length === 0 ? answer : undefined;
    if (placement === undefined && planners !== undefined)
      record({
        kind: "planner.fellBack",
        step: "place",
        why: answer === undefined ? "no placement was given" : firstLine(placeProblems(placeInput, answer).join(" "), 300),
      });
    if (placement === undefined && planners !== undefined)
      say("the placement did not hold - every implementation req with the first pulse, every test req with the first conformance pulse");
  }
  /** A req's chunk: its group, the built job, or - for "all" - the first job of its own module's new work (else the first). */
  const firstChunkFor = (change: SpecChange): Chunk => {
    const mod = changeModuleOf(change, input.moduleName);
    return (mod !== undefined ? newChunks().find((chunk) => chunk.module === mod) : undefined) ?? newChunks()[0]!;
  };
  const chunkOf = (to: Target, change: SpecChange): Chunk => (to === "built" ? builtChunk()! : to === "all" ? firstChunkFor(change) : newChunks()[to - 1]!);
  const place = () => {
    for (const chunk of chunks) chunk.reqs = [];
    implementationReqs.forEach((change, index) =>
      chunkOf(placement?.implementationReqs.find((entry) => entry.req === index + 1)?.to ?? "all", change).reqs.push(change),
    );
    testReqs.forEach((change, index) => chunkOf(placement?.testReqs.find((entry) => entry.req === index + 1)?.to ?? "all", change).reqs.push(change));
    for (const change of otherAdds) firstChunkFor(change)?.reqs.push(change);
    // What the reqs name is defined with them, or before.
    placeDefinitions(chunks, definitions, input.moduleName);
  };
  place();

  // A group too big to render well is split - into as few pulses as fit, its functional specs kept together in runs as
  // long as the limit lets, rather than a functional spec a pulse: most of the grouping holds. Its reqs go with the first.
  if (newChunks().some((chunk) => chunk.specs.length > 1 && movableSize(chunk) > maxLines)) {
    /** The size of the group starting at `first` in a trial grouping, its definitions placed as they would be. */
    const sizeIn = (list: Array<{ specs: number[]; title: string }>, first: number): number => {
      const trial = chunksFor(list);
      placeDefinitions(trial, definitions, input.moduleName);
      const chunk = trial.find((candidate) => candidate.specs[0] === bySpec.get(first));
      return chunk !== undefined ? movableSize(chunk) : 0;
    };
    const split: Array<{ specs: number[]; title: string }> = [];
    groups.forEach((group, at) => {
      const chunk = newChunks().find((candidate) => candidate.specs[0] === bySpec.get(group.specs[0]!));
      if (chunk === undefined || chunk.specs.length < 2 || movableSize(chunk) <= maxLines) {
        split.push(group);
        return;
      }
      const after = groups.slice(at + 1);
      const runs: number[][] = [];
      let run: number[] = [group.specs[0]!];
      for (const next of group.specs.slice(1)) {
        const longer = [...run, next];
        const trial = [...split, ...runs.map((specs) => ({ specs, title: "" })), { specs: longer, title: "" }, ...after];
        if (sizeIn(trial, longer[0]!) <= maxLines) run = longer;
        else {
          runs.push(run);
          run = [next];
        }
      }
      runs.push(run);
      say(`"${group.title}" is past ${maxLines} lines with its definitions and reqs - split into ${runs.length} pulses`);
      runs.forEach((specs, index) =>
        split.push({
          specs,
          title: `${shortTitle(group.title, TITLE_CHARS - 9, TITLE_WORDS - 3)} (${index + 1} of ${runs.length})`,
        }),
      );
    });
    const before = placement;
    // A req placed with a group that split goes with the first functional spec of it.
    const groupOfSpec = new Map(split.map((group, index) => [group.specs[0]!, index + 1]));
    const remap = (to: Target): Target => (typeof to === "number" ? (groupOfSpec.get(groups[to - 1]!.specs[0]!) ?? to) : to);
    placement =
      before !== undefined
        ? {
            implementationReqs: before.implementationReqs.map((entry) => ({ ...entry, to: remap(entry.to) })),
            testReqs: before.testReqs.map((entry) => ({ ...entry, to: remap(entry.to) })),
          }
        : undefined;
    groups.splice(0, groups.length, ...split);
    chunks = chunksFor(groups);
    place();
  }
  // What is about everything, the first group cannot carry within the limit: a job of its own ahead of it, when it holds on its own.
  const first = newChunks()[0];
  if (first !== undefined && sizeOf(first) > maxLines) {
    const everything = implementationReqs.filter((_, index) => (placement?.implementationReqs.find((entry) => entry.req === index + 1)?.to ?? "all") === "all");
    const standalone = everything.filter((change) =>
      namedIn(textOf(change)).every((concept) => definitions.every((definition) => !definedBy(textOf(definition)).includes(concept))),
    );
    if (standalone.length > 0) {
      first.reqs = first.reqs.filter((change) => !standalone.includes(change));
      chunks.splice(chunks.indexOf(first), 0, { title: "What the whole of it is built with", specs: [], definitions: [], reqs: standalone });
    }
  }

  const draft = draftOf(chunks, net);
  const problems = checkDraft(input, draft);
  if (problems.length === 0) return draft;
  // It does not hold together: a functional spec a job, every req with the first.
  say(`the plan did not hold together (${problems[0]?.slice(0, 120)}) - a functional spec a pulse`);
  placement = undefined;
  builtTo.clear();
  groups.splice(0, groups.length, ...(await titled(numbered.map((spec, index) => ({ specs: [spec.number], title: titleOf(specs[index]!) })))));
  chunks = chunksFor(groups);
  place();
  const simple = draftOf(chunks, net);
  if (checkDraft(input, simple).length === 0) return simple;
  return wholeJob();
}

// ---------------------------------------------------------------------------------------------
// The agents.

export function groupPrompt(specs: NewSpec[], maxSpecs = MAX_SPECS_PER_JOB, built: BuiltChange[] = []): string {
  return renderPrompt("regenerate/chunk-plan-group", {
    maxSpecs: String(maxSpecs),
    titleWords: String(TITLE_WORDS),
    titleChars: String(TITLE_CHARS),
    again: specs.some((spec) => spec.again === true),
    specs: specs
      .map(
        (spec) =>
          `<functional spec number="${spec.number}"${spec.module !== undefined ? ` module="${spec.module}"` : ""} id="${spec.id ?? spec.number}"${spec.place !== undefined ? ` place="${spec.place}"` : ""}${spec.again === true ? ' again="true"' : ""}>\n${spec.text.trim()}\n</functional spec>`,
      )
      .join("\n"),
    built: built.length > 0,
    changes: built
      .map(
        (change) =>
          `<change number="${change.number}" kind="${change.kind}" what="${change.what}"${change.module !== undefined ? ` module="${change.module}"` : ""}${change.id !== undefined ? ` id="${change.id}"` : ""}>\n${change.text.trim()}\n</change>`,
      )
      .join("\n"),
  });
}

export function placePrompt(input: PlaceInput): string {
  return renderPrompt("regenerate/chunk-plan-place", {
    built: input.built,
    groups: input.groups
      .map((group) =>
        [
          // A title that is only its first spec's first line is not said twice.
          group.specs[0] !== undefined && group.specs[0].includes(group.title.trim().replace(/\.$/, ""))
            ? `<group number="${group.number}">`
            : `<group number="${group.number}" title="${group.title}">`,
          ...group.specs.map((spec) => `<functional spec>\n${spec.trim()}\n</functional spec>`),
          ...group.definitions.map((definition) => `<definition>\n${definition.trim()}\n</definition>`),
          "</group>",
        ].join("\n"),
      )
      .join("\n"),
    anyImplementationReqs: input.implementationReqs.length > 0,
    implementationReqs: input.implementationReqs
      .map((req) => `<implementation req number="${req.number}">\n${req.text.trim()}\n</implementation req>`)
      .join("\n"),
    anyTestReqs: input.testReqs.length > 0,
    testReqs: input.testReqs.map((req) => `<test req number="${req.number}">\n${req.text.trim()}\n</test req>`).join("\n"),
  });
}

export function titlePrompt(groups: TitleGroup[], track: "code" | "conformance"): string {
  return renderPrompt("regenerate/chunk-plan-title", {
    conformance: track === "conformance",
    titleWords: String(TITLE_WORDS),
    titleChars: String(TITLE_CHARS),
    changes: groups.some((group) => group.changes !== undefined),
    groups: groups
      .map((group) =>
        [
          `<group number="${group.number}">`,
          ...group.specs.map((spec) => `<functional spec>\n${spec.trim()}\n</functional spec>`),
          ...(group.changes ?? []).map((change) =>
            change.before !== undefined
              ? `<change kind="${change.kind}" what="${change.what}">\n<before>\n${change.before.trim()}\n</before>\n<now>\n${change.text.trim()}\n</now>\n</change>`
              : `<change kind="${change.kind}" what="${change.what}">\n${change.text.trim()}\n</change>`,
          ),
          "</group>",
        ].join("\n"),
      )
      .join("\n"),
  });
}

const TargetSchema = Type.Union([Type.Number(), Type.Literal("all"), Type.Literal("built")]);

/** Ask one step of an agent, and ask again with what was wrong, until it holds or the retries are spent. */
async function askStep<A>(options: {
  cwd: string;
  model?: string;
  label: string;
  task: string;
  tool: (take: (answer: A) => void) => ToolDefinition;
  check: (answer: A) => string[];
}): Promise<A | undefined> {
  let answer: A | undefined;
  const tool = options.tool((given) => (answer = given));
  const session = await createExecutor({
    cwd: options.cwd,
    customTools: [tool],
    tools: [tool.name],
    model: options.model,
    label: options.label,
    role: "planner",
    task: options.task,
    budget: { calls: 4, finish: [tool.name] },
  });
  try {
    await ask(session, BEGIN);
    for (let again = 0; again < RETRIES; again += 1) {
      if (answer !== undefined && options.check(answer).length === 0) return answer;
      const problems = answer === undefined ? [`You did not call ${tool.name}.`] : options.check(answer);
      answer = undefined;
      await ask(session, renderPrompt("agent/answer-does-not-hold", { problems: problems.join("\n- "), submit: tool.name }));
    }
    return answer;
  } finally {
    session.dispose();
  }
}

/** The chunking's agents, on a model - fresh for every plan. */
export function llmChunkAgents(options: { cwd: string; model?: string; label?: string }): ChunkAgents {
  const label = options.label ?? "queue planner";
  return {
    group: (specs, check, maxSpecs, built) =>
      askStep<GroupAnswer>({
        cwd: options.cwd,
        model: options.model,
        label: `${label} grouping`,
        task: groupPrompt(specs, maxSpecs, built),
        check,
        tool: (take) =>
          defineTool({
            name: "submit_groups",
            label: "Submit the groups",
            description: `The new functional specs in groups, in order: each group's spec numbers and a title of at most ${TITLE_WORDS} words and ${TITLE_CHARS} characters.`,
            executionMode: "sequential",
            parameters: Type.Object({
              groups: Type.Array(
                Type.Object({
                  specs: Type.Array(Type.Number()),
                  title: Type.String({ description: `What the group builds: at most ${TITLE_WORDS} words and ${TITLE_CHARS} characters.` }),
                }),
              ),
              built: Type.Optional(
                Type.Array(Type.Object({ change: Type.Number(), to: Type.Union([Type.Number(), Type.Literal("first")]) }), {
                  description: 'Where each change to what is built goes: with a group, by its number, or "first" - a pulse of its own, before the new work.',
                }),
              ),
            }),
            async execute(_id, params) {
              take(params);
              return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
            },
          }) as ToolDefinition,
      }),
    place: (input, check) =>
      askStep<PlaceAnswer>({
        cwd: options.cwd,
        model: options.model,
        label: `${label} placement`,
        task: placePrompt(input),
        check,
        tool: (take) =>
          defineTool({
            name: "submit_placement",
            label: "Submit the placement",
            description: 'Where each new req goes: a group\'s number, "all", or "built".',
            executionMode: "sequential",
            parameters: Type.Object({
              implementation_reqs: Type.Array(Type.Object({ req: Type.Number(), to: TargetSchema })),
              test_reqs: Type.Array(Type.Object({ req: Type.Number(), to: TargetSchema })),
            }),
            async execute(_id, params) {
              const given = params;
              take({ implementationReqs: given.implementation_reqs, testReqs: given.test_reqs });
              return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
            },
          }) as ToolDefinition,
      }),
    title: (groups, check, track) =>
      askStep<TitleAnswer>({
        cwd: options.cwd,
        model: options.model,
        label: `${label} titles`,
        task: titlePrompt(groups, track),
        check,
        tool: (take) =>
          defineTool({
            name: "submit_titles",
            label: "Submit the titles",
            description: `A title for every group, by its number: at most ${TITLE_WORDS} words and ${TITLE_CHARS} characters each.`,
            executionMode: "sequential",
            parameters: Type.Object({
              titles: Type.Array(
                Type.Object({
                  group: Type.Number(),
                  title: Type.String({
                    description: `What the group's pulse ${track === "conformance" ? "tests" : "builds"}: at most ${TITLE_WORDS} words and ${TITLE_CHARS} characters.`,
                  }),
                }),
              ),
            }),
            async execute(_id, params) {
              take(params);
              return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
            },
          }) as ToolDefinition,
      }),
  };
}
