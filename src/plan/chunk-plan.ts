import {
  CONFORMANCE_TESTS,
  ACCEPTANCE_TESTS,
  extractConceptsFromSpecText,
  DEFAULT_CONCEPTS,
  extractConceptsFromDefinition,
  FUNCTIONAL_REQUIREMENTS,
  BASE_FUNCTIONAL_SPECS,
  type MarshalledPlainSource,
  DEFINITIONS,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_REQUIREMENTS,
} from "../plain/index.ts";
import { marksRegenerateAgain } from "../codebase/index.ts";
import { reportActivity, reportStage } from "../context/index.ts";
import { record, firstLine } from "../ledger/index.ts";
import type { SpecChange as PlainChange } from "./spec-steps.ts";
import { type DraftJob, type PlanInput, netChanges, checkDraft } from "./chunk-draft.ts";
import {
  shortTitle,
  TITLE_CHARS,
  TITLE_WORDS,
  type TitleChange,
  type ChunkAgents,
  type NewSpec,
  type BuiltChange,
  MAX_SPECS_PER_JOB,
  MAX_LINES_PER_JOB,
  type TitleGroup,
  titleProblems,
  groupProblems,
  type GroupAnswer,
  type PlaceAnswer,
  type PlaceInput,
  placeProblems,
  type Target,
} from "./chunk-answers.ts";

/**
 * Cut a ***plain diff into pulses, starting with the functional specs in module order. Putting
 * every definition and requirement in the first pulse would leave most of the work there.
 * Instead, plan outwards from the functional specs in three steps:
 *
 * 1. Which new functional specs go together - next to each other, in order, at most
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

/**
 * An item's text, from its serialized line: its markdown - a functional spec's body, its func-id given beside it - and
 * its scenarios, each under its scenario-id, where the tree has them: the conformance track's.
 */
function textOf(change: PlainChange): string {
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
function linesOf(change: PlainChange): number {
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

/** Whether a change is to a functional spec marked to regenerate again: built, and regenerated again - cut into jobs as new work is. */
function regeneratesAgain(change: PlainChange): boolean {
  if ((change.section !== FUNCTIONAL_REQUIREMENTS && change.section !== BASE_FUNCTIONAL_SPECS) || change.kind !== "change" || change.before === undefined)
    return false;
  try {
    return marksRegenerateAgain(JSON.parse(change.before));
  } catch {
    return false;
  }
}

/** The functional specs added at the end: new work. One added anywhere else changes what is built on. */
function newSpecsOf(net: PlainChange[], current: MarshalledPlainSource): PlainChange[] {
  const count = ((current[FUNCTIONAL_REQUIREMENTS] as unknown[] | undefined) ?? []).length;
  const added = net.filter((change) => change.section === FUNCTIONAL_REQUIREMENTS && change.kind === "add").sort((a, b) => a.position - b.position);
  const tail: PlainChange[] = [];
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
function newRequiredSpecsOf(net: PlainChange[], current: MarshalledPlainSource): PlainChange[] {
  const items = (current[BASE_FUNCTIONAL_SPECS] as Array<{ module?: string }> | undefined) ?? [];
  const added = new Map(net.filter((change) => change.section === BASE_FUNCTIONAL_SPECS && change.kind === "add").map((change) => [change.position, change]));
  const tail: PlainChange[] = [];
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
  specs: PlainChange[];
  definitions: PlainChange[];
  reqs: PlainChange[];
  /** The changes to what is built, for the job that goes first. */
  built?: PlainChange[];
  /** The changes to what is built that go with this group's new work. */
  joined?: PlainChange[];
}

/** The module a tree item came from in a requires chain (`item.module`, else `defaultModule`). */
function changeModuleOf(change: PlainChange, defaultModule: string | undefined): string | undefined {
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
function placeDefinitions(chunks: Chunk[], definitions: PlainChange[], defaultModule?: string): void {
  const byConcept = new Map<string, PlainChange>();
  for (const definition of definitions) for (const concept of definedBy(textOf(definition))) byConcept.set(concept, definition);
  const placed = new Set<PlainChange>();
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
  const last = chunks.at(-1);
  if (!last) return;
  for (const definition of definitions) {
    if (placed.has(definition)) continue;
    const mod = changeModuleOf(definition, defaultModule);
    const own = mod === undefined ? undefined : chunks.findLast((chunk) => chunk.module === mod);
    (own ?? last).definitions.push(definition);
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
function draftOf(chunks: Chunk[], net: PlainChange[]): DraftJob[] {
  return chunks
    .map((chunk) => {
      const ids = new Set([...chunk.specs, ...chunk.definitions, ...chunk.reqs, ...(chunk.built ?? []), ...(chunk.joined ?? [])].map((change) => change.id));
      return { chunk, changes: net.filter((change) => ids.has(change.id)).map((change) => change.id) };
    })
    .filter((entry) => entry.changes.length > 0)
    .map((entry) => ({
      // However the title was made - an agent's, a functional spec's first line, several joined - it is held to the limit.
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

/** A functional spec's first line, as a group's title when no agent gave one. */
function titleOf(change: PlainChange): string {
  return shortTitle(firstLineOf(change));
}

function firstLineOf(change: PlainChange): string {
  return textOf(change).split("\n")[0]!.replace(/^-\s*/, "");
}

const isFunctionalSpec = (change: PlainChange) => change.section === FUNCTIONAL_REQUIREMENTS || change.section === BASE_FUNCTIONAL_SPECS;

/**
 * The title of a pulse that makes the whole of an edit, when no agent gave one: the first line of the first functional
 * spec it changes - else of its first change - and how many more it makes. Never the bare word.
 */
export function editTitle(changes: PlainChange[]): string {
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
export function builtTitle(changes: PlainChange[]): string {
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
function titleChangeOf(change: PlainChange): TitleChange {
  return {
    kind: change.kind === "change" ? "changed" : change.kind === "remove" ? "taken out" : "added",
    what: WHAT[change.section] ?? change.section,
    text: textOf(change),
    ...(change.kind === "change" && change.before !== undefined ? { before: textOfLine(change.before) } : {}),
  };
}

/** A planner agent that failed: the plan falls back, and the ledger says why. */
function plannerFailed(step: "group" | "place" | "title", error: unknown): undefined {
  record({ kind: "planner.failed", step, error: firstLine(error instanceof Error ? error.message : String(error), 300) });
  return undefined;
}

/**
 * Cut the queue's work - from `input.base` to `input.current` - into jobs, as the three steps say. Returns the draft
 * the work loop runs: checked (checkDraft), or, when nothing holds, the whole work as one job. `notes` is given where
 * the plan fell back - an answer that was not given or did not hold, a group split for its size - for the conversation
 * to say, rather than guess.
 */
export async function planChunks(input: PlanInput, agents?: ChunkAgents, notes?: string[]): Promise<DraftJob[]> {
  const net = netChanges(input.base, input.current);
  if (net.length === 0) return [];
  const draft = await draftPulsePlan(input, net, agents, notes);
  return input.track === "conformance" ? anchored(draft, net) : draft;
}

/**
 * A conformance plan, every job of it testing a functional spec: a job that touches none - reqs or definitions alone -
 * goes into the next job that does, or, with none after it, the last before it. Work that touches no functional spec
 * at all - test reqs changed, say - stays as it is: it is mechanical, and nothing else.
 */
function anchored(draft: DraftJob[], net: PlainChange[]): DraftJob[] {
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
 */
function conformanceGroups(work: PlanningWork, separately: boolean, maxLines: number): Group[] {
  // Only the last group grows. Charge it for definitions not already used by an earlier group.
  const size = (trial: Group[]) => {
    const chunks = chunksFor(work, trial);
    placeDefinitions(chunks, work.definitions);
    return movableSize(chunks.at(-1)!);
  };
  const groups: Array<{ specs: number[] }> = [];
  for (const spec of work.numbered) {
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
  return groups.map((group) => ({ specs: group.specs, title: group.specs.map((number) => titleOf(work.specs[number - 1]!)).join("; ") }));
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
function builtChangeOf(change: PlainChange, number: number, moduleName: string | undefined): BuiltChange {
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
function funcIdOf(change: PlainChange): string | undefined {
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

/** Partition the diff before any planner runs. Base modules come first. */
function classifyChanges(input: PlanInput, net: PlainChange[]) {
  function specsIn(section: string, additions: typeof newSpecsOf) {
    const relevant = net.filter((change) => change.section === section);
    const specs = input.track === "conformance" ? relevant : [...relevant.filter(regeneratesAgain), ...additions(net, input.current)];
    return specs.sort((a, b) => a.position - b.position);
  }
  const specs = [...specsIn(BASE_FUNCTIONAL_SPECS, newRequiredSpecsOf), ...specsIn(FUNCTIONAL_REQUIREMENTS, newSpecsOf)];
  const inSpecs = new Set(specs);
  const isNew = (change: PlainChange, section: string) => change.section === section && change.kind === "add";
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
  return { specs, definitions, implementationReqs, testReqs, otherAdds, builtChanges, builtShown };
}

type Group = GroupAnswer["groups"][number];
/** An edit joins the group containing this functional spec number, or precedes all new work. */
type BuiltTargets = Map<PlainChange, number | "first">;
type Say = (text: string) => void;
type PlanningWork = ReturnType<typeof classifyChanges> & { moduleName?: string; numbered: NewSpec[] };

async function draftPulsePlan(input: PlanInput, net: PlainChange[], agents?: ChunkAgents, notes?: string[]): Promise<DraftJob[]> {
  // How big a pulse may be: the config's, else the defaults.
  const { specs: maxSpecs, lines: maxLines } = input.limits ?? { specs: MAX_SPECS_PER_JOB, lines: MAX_LINES_PER_JOB };
  /** Where the plan fell back: in the activity, and in the notes. */
  const say = (text: string) => {
    reportActivity(`  ${text}`);
    notes?.push(text);
  };
  const changes = classifyChanges(input, net);
  if (!changes.specs.length) return wholeJob(input, net, agents, say);
  const work: PlanningWork = { ...changes, moduleName: input.moduleName, numbered: numberSpecs(changes.specs, input.moduleName) };
  const conformance = input.track === "conformance";
  if (input.pulseMode === "module" && !(conformance && input.separately)) {
    const draft = modulePlan(work, input, net);
    if (draft) return draft;
  }

  // Conformance grouping and placement are deterministic. Only titles may come from an agent.
  const grouping = conformance ? undefined : await codeGroups(work, agents, maxSpecs, say);
  const titleGroups = (groups: Group[]) => titled(groups, work, agents, conformance, say);
  const groups = grouping?.groups ?? (await titleGroups(conformance ? conformanceGroups(work, input.separately === true, maxLines) : singleGroups(work)));
  const builtTo = grouping?.builtTo;
  let chunks = chunksFor(work, groups, builtTo);
  placeDefinitions(chunks, work.definitions, input.moduleName);
  let placement = await askPlacement(work, chunks, conformance ? undefined : agents, say);
  placeRequirements(work, chunks, placement);

  // A split changes group numbers. Reattach each requirement to the first part of its original group.
  if (chunks.some((chunk) => chunk.specs.length > 1 && movableSize(chunk) > maxLines)) {
    const split = splitGroups(work, { groups, builtTo, chunks }, maxLines, say);
    placement = remapPlacement(placement, groups, split);
    chunks = chunksFor(work, split, builtTo);
    placeRequirements(work, chunks, placement);
  }
  standaloneRequirements(work, chunks, placement, maxLines);
  const draft = draftOf(chunks, net);
  const problems = checkDraft(input, draft);
  if (problems.length === 0) return draft;
  // It does not hold together: a functional spec a job, every req with the first.
  say(`the plan did not hold together (${problems[0]?.slice(0, 120)}) - a functional spec a pulse`);
  const simpleGroups = await titleGroups(singleGroups(work));
  const simpleChunks = chunksFor(work, simpleGroups);
  placeRequirements(work, simpleChunks);
  const simple = draftOf(simpleChunks, net);
  if (checkDraft(input, simple).length === 0) return simple;
  return wholeJob(input, net, agents, say);
}

/**
 * The whole of the work in one job - an edit that only changes what is built, or one no plan of holds together -
 * titled by what the edit does: by the title agent, shown every change, else by what it changes first.
 */
async function wholeJob(input: PlanInput, net: PlainChange[], agents: ChunkAgents | undefined, say: Say): Promise<DraftJob[]> {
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
}

function numberSpecs(specs: PlainChange[], moduleName?: string): NewSpec[] {
  reportStage(`planning the queue: which of the ${specs.length} functional spec${specs.length === 1 ? "" : "s"} to build go together`);
  return specs.map((change, index) => {
    const required = change.section === BASE_FUNCTIONAL_SPECS ? (JSON.parse(change.after ?? change.before!) as { module?: string }) : undefined;
    return {
      number: index + 1,
      text: textOf(change),
      id: funcIdOf(change) ?? "",
      place: change.position,
      ...(required?.module !== undefined ? { module: required.module } : moduleName !== undefined ? { module: moduleName } : {}),
      ...(regeneratesAgain(change) ? { again: true } : {}),
    };
  });
}

function chunksFor(work: PlanningWork, groups: Group[], builtTo: BuiltTargets = new Map()): Chunk[] {
  const { builtChanges, numbered, specs, moduleName } = work;
  const built = builtChanges.filter((change) => (builtTo.get(change) ?? "first") === "first");
  const chunks: Chunk[] = [];
  if (built.length) chunks.push({ title: builtTitle(built), specs: [], definitions: [], reqs: [], built });
  for (const group of groups) {
    const first = group.specs[0];
    const mod = first === undefined ? moduleName : (numbered[first - 1]?.module ?? moduleName);
    chunks.push({
      ...(mod !== undefined ? { module: mod } : {}),
      title: group.title,
      specs: group.specs.map((n) => specs[n - 1]!),
      definitions: [],
      reqs: [],
      joined: builtChanges.filter((change) => {
        const to = builtTo.get(change);
        return typeof to === "number" && group.specs.includes(to);
      }),
    });
  }
  return chunks;
}

/** Keep adjacent functional specs of a module together, even when they exceed the ordinary size limits. */
function modulePlan(work: PlanningWork, input: PlanInput, net: PlainChange[]): DraftJob[] | undefined {
  const { builtChanges, builtShown, numbered, specs } = work;
  const builtTo: BuiltTargets = new Map();
  const moduleGroups: Array<Group & { module: string }> = [];
  for (const spec of numbered) {
    const mod = spec.module ?? input.moduleName ?? "";
    const last = moduleGroups.at(-1);
    if (last?.module === mod) last.specs.push(spec.number);
    else moduleGroups.push({ module: mod, specs: [spec.number], title: "" });
  }
  for (const group of moduleGroups) {
    group.title = editTitle(group.specs.map((number) => specs[number - 1]!));
  }
  const onlyModule = moduleGroups.length === 1 ? moduleGroups[0] : undefined;
  for (let index = 0; index < builtChanges.length; index += 1) {
    const change = builtChanges[index]!;
    const mod = builtShown[index]?.module;
    const target = moduleGroups.find((group) => group.module === mod) ?? onlyModule;
    if (target !== undefined) builtTo.set(change, target.specs[0]!);
  }
  // First join edits to their own modules. If that fails, try a separate pulse for those edits.
  for (const targets of [builtTo, undefined]) {
    const chunks = chunksFor(work, moduleGroups, targets);
    placeRequirements(work, chunks);
    const draft = draftOf(chunks, net);
    if (checkDraft(input, draft).length === 0) return draft;
  }
  const whole: DraftJob = { title: editTitle(net), reason: "the whole of the work, in one job", changes: net.map((change) => change.id) };
  if (checkDraft(input, [whole]).length === 0) return [whole];
  return undefined;
}

/**
 * Groups titled for what their pulses do, by the title agent: those no agent titled - the conformance tests', a
 * grouping that fell back. When it fails, or its answer does not hold, they keep their first lines.
 */
async function titled(list: Group[], work: PlanningWork, agents: ChunkAgents | undefined, conformance: boolean, say: Say): Promise<Group[]> {
  if (agents?.title === undefined || list.length === 0) return list;
  const track = conformance ? "conformance" : "code";
  reportStage(`planning the queue: a title for each of the ${list.length} pulse${list.length === 1 ? "" : "s"}`);
  const toTitle: TitleGroup[] = list.map((group, index) => ({ number: index + 1, specs: group.specs.map((number) => textOf(work.specs[number - 1]!)) }));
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
}

function singleGroups({ numbered, specs }: PlanningWork): Group[] {
  return numbered.map((spec, index) => ({ specs: [spec.number], title: titleOf(specs[index]!) }));
}

async function codeGroups(work: PlanningWork, agents: ChunkAgents | undefined, maxSpecs: number, say: Say) {
  if (!agents) return undefined;
  const { numbered, builtShown, builtChanges } = work;
  const check = (answer: GroupAnswer) => groupProblems(numbered, answer, maxSpecs, builtShown);
  const grouped = await agents
    .group(numbered, check, maxSpecs, builtShown.length ? builtShown : undefined)
    .catch((error: unknown) => plannerFailed("group", error));
  if (!grouped) {
    record({ kind: "planner.fellBack", step: "group", why: "no grouping was given" });
    say("the grouping was not given - a functional spec a pulse");
    return undefined;
  }
  const groupingErrors = check(grouped);
  if (groupingErrors.length) {
    record({ kind: "planner.fellBack", step: "group", why: firstLine(groupingErrors.join(" "), 300) });
    say(`the grouping did not hold (${groupingErrors.join(" ")}) - a functional spec a pulse`);
    return undefined;
  }
  const builtTo: BuiltTargets = new Map();
  for (const entry of grouped.built ?? []) {
    const change = builtChanges[entry.change - 1];
    if (change !== undefined) builtTo.set(change, entry.to === "first" ? "first" : grouped.groups[entry.to - 1]!.specs[0]!);
  }
  return { groups: grouped.groups, builtTo };
}

async function askPlacement(work: PlanningWork, chunks: Chunk[], planners: ChunkAgents | undefined, say: Say): Promise<PlaceAnswer | undefined> {
  const { implementationReqs, testReqs } = work;
  if (!implementationReqs.length && !testReqs.length) return undefined;
  reportStage(
    `planning the queue: where each of ${implementationReqs.length + testReqs.length} new req${implementationReqs.length + testReqs.length === 1 ? "" : "s"} goes`,
  );
  const placeInput: PlaceInput = {
    groups: chunks
      .filter((chunk) => chunk.built === undefined)
      .map((chunk, index) => ({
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
  const errors = answer === undefined ? [] : placeProblems(placeInput, answer);
  const placement = errors.length === 0 ? answer : undefined;
  if (placement === undefined && planners !== undefined) {
    record({
      kind: "planner.fellBack",
      step: "place",
      why: answer === undefined ? "no placement was given" : firstLine(errors.join(" "), 300),
    });
    say("the placement did not hold - every implementation req with the first pulse, every test req with the first conformance pulse");
  }
  return placement;
}

/** Attach requirements before recomputing definitions, since a requirement may be a concept's first use. */
function placeRequirements(work: PlanningWork, chunks: Chunk[], placement?: PlaceAnswer) {
  const { implementationReqs, testReqs, otherAdds, definitions, moduleName } = work;
  const newChunks = chunks.filter((chunk) => chunk.built === undefined);
  const builtChunk = chunks.find((chunk) => chunk.built !== undefined);
  /** A req's chunk: its group, the built job, or - for "all" - the first job of its own module's new work (else the first). */
  const firstChunkFor = (change: PlainChange): Chunk => {
    const mod = changeModuleOf(change, moduleName);
    return (mod !== undefined ? newChunks.find((chunk) => chunk.module === mod) : undefined) ?? newChunks[0]!;
  };
  const chunkOf = (to: Target, change: PlainChange): Chunk => (to === "built" ? builtChunk! : to === "all" ? firstChunkFor(change) : newChunks[to - 1]!);
  implementationReqs.forEach((change, index) =>
    chunkOf(placement?.implementationReqs.find((entry) => entry.req === index + 1)?.to ?? "all", change).reqs.push(change),
  );
  testReqs.forEach((change, index) => chunkOf(placement?.testReqs.find((entry) => entry.req === index + 1)?.to ?? "all", change).reqs.push(change));
  for (const change of otherAdds) firstChunkFor(change)?.reqs.push(change);
  // What the reqs name is defined with them, or before.
  placeDefinitions(chunks, definitions, moduleName);
}

/** Split into the fewest runs that fit. Count definitions where each trial would first need them. */
function splitGroups(
  work: PlanningWork,
  { groups, builtTo, chunks }: { groups: Group[]; builtTo: BuiltTargets | undefined; chunks: Chunk[] },
  maxLines: number,
  say: Say,
): Group[] {
  const { definitions, moduleName } = work;
  /** The size of the group starting at `first` in a trial grouping, its definitions placed as they would be. */
  const sizeIn = (list: Group[], first: number): number => {
    const trial = chunksFor(work, list, builtTo);
    placeDefinitions(trial, definitions, moduleName);
    const chunk = trial.find((candidate) => candidate.specs[0] === work.specs[first - 1]);
    return chunk !== undefined ? movableSize(chunk) : 0;
  };
  const split: Group[] = [];
  groups.forEach((group, at) => {
    const chunk = chunks.find((candidate) => candidate.specs[0] === work.specs[group.specs[0]! - 1]);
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
  return split;
}

function remapPlacement(before: PlaceAnswer | undefined, groups: Group[], split: Group[]): PlaceAnswer | undefined {
  if (!before) return undefined;
  // A req placed with a group that split goes with the first functional spec of it.
  const groupOfSpec = new Map(split.map((group, index) => [group.specs[0]!, index + 1]));
  const remap = (to: Target): Target => (typeof to === "number" ? (groupOfSpec.get(groups[to - 1]!.specs[0]!) ?? to) : to);
  return {
    implementationReqs: before.implementationReqs.map((entry) => ({ ...entry, to: remap(entry.to) })),
    testReqs: before.testReqs.map((entry) => ({ ...entry, to: remap(entry.to) })),
  };
}

function standaloneRequirements(work: PlanningWork, chunks: Chunk[], placement: PlaceAnswer | undefined, maxLines: number) {
  const { implementationReqs, definitions } = work;
  // Only global requirements independent of new definitions can precede an oversized first group.
  const first = chunks.find((chunk) => chunk.built === undefined);
  if (!first || sizeOf(first) <= maxLines) return;
  const everything = implementationReqs.filter((_, index) => (placement?.implementationReqs.find((entry) => entry.req === index + 1)?.to ?? "all") === "all");
  const standalone = everything.filter((change) =>
    namedIn(textOf(change)).every((concept) => definitions.every((definition) => !definedBy(textOf(definition)).includes(concept))),
  );
  if (standalone.length > 0) {
    first.reqs = first.reqs.filter((change) => !standalone.includes(change));
    chunks.splice(chunks.indexOf(first), 0, { title: "What the whole of it is built with", specs: [], definitions: [], reqs: standalone });
  }
}
