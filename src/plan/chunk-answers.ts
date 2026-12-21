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
      `The groups must hold every new functional spec once, in the order the memento has them: ${numbers.join(", ")}. They hold ${given.join(", ") || "none"}.`,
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
