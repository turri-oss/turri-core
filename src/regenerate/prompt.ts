import {
  ACCEPTANCE_TESTS,
  CONFORMANCE_TESTS,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  NON_FUNCTIONAL_REQUIREMENTS,
  BASE_FUNCTIONAL_SPECS,
  TEST_REQUIREMENTS,
  getFrids,
  getInheritedFunctionalSpecs,
  mementoForFunction,
  type MarshalledPlainSource,
  type MementoSections,
} from "../plain/index.ts";
import { agentProfile } from "../profiles/index.ts";
import { byFileText, marksRegenerateAgain, sectionsOf, specKey, type BaseSpec, type CodeMap } from "../codebase/index.ts";
import { relevantDefinitions, snapshotBrief } from "./memento-search.ts";
import {
  codeCasesBlock,
  conformanceCasesBlock,
  conformanceLabel,
  isMove,
  resourcesChanged,
  scenarioLabel,
  scenarioLines,
  scenariosOf,
  scenarioText,
  sectionTag,
  testedSpecsOf,
  type JobCases,
  type Scenario,
  type PlainChange,
  type TestedSpec,
} from "../plan/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import { codeCopyOf, isCodeResource, type LoadedResource } from "./resources.ts";

/**
 * Everything already in the code: the required modules' functional specs, bottom of the
 * chain first, then this module's own earlier ones. Null when there is nothing.
 *
 * Every agent that works on this codebase gets the same list, whatever its job. A coding agent
 * that does not know what exists re-implements it; a test writer that does not know it
 * cannot set up what a functionality depends on; a fixer that does not know it breaks it.
 */
function alreadyImplemented(moduleName: string, own: string[], funcIds: string[], required: BaseSpec[]): string | null {
  if (own.length === 0 && required.length === 0) return null;
  const entries = [...required, ...own.map((spec, index) => ({ module: moduleName, funcId: funcIds[index] ?? "", spec }))];
  return `<already implemented>\n${functionalitiesByModule(entries, moduleName, "implemented")}\n</already implemented>`;
}

/**
 * Functional specs grouped by the module they belong to - in the order the modules are built on
 * one another, the current module marked - and each tagged with its module and its func-id there. A codebase holds the
 * functionalities of every module it is built on, and a func-id is unique only in its module, so a func-id alone can
 * be ambiguous: `base` and `app` may each have an `export`.
 * (the reference implementation's implemented functional requirements prompt section, as tags.)
 */
export function functionalitiesByModule(
  entries: Array<{ module: string; funcId: string; spec: string; status?: string }>,
  currentModule: string,
  status?: string,
): string {
  // In the order given: the bottom of the chain first. A regeneration in a later module's
  // codebase has modules built on the current one after it, so "current" is marked, never assumed last.
  const modules = [...new Set(entries.map((entry) => entry.module))];
  return modules
    .map((module) => {
      const items = entries
        .filter((entry) => entry.module === module)
        .map((entry) => {
          const its = entry.status ?? status;
          return `<functionality module="${entry.module}" id="${entry.funcId}"${its !== undefined ? ` status="${its}"` : ""}>\n${entry.spec}\n</functionality>`;
        });
      return `<module name="${module}"${module === currentModule ? ' role="current"' : ""}>\n${items.join("\n\n")}\n</module>`;
    })
    .join("\n\n");
}

/** "functional spec `app:add-task`": a functional spec, named so that no other module's can be meant. */
export function functionalityOf(funcId: string, moduleName: string): string {
  return `functional spec \`${moduleName}:${funcId}\``;
}

/**
 * How to read a memento written in ***plain: what each section is, and what the predefined concepts
 * mean. At the head of every prompt for an agent that builds, tests or judges from a memento - the
 * memento-writing agents have it from the authoring rules. Without it an agent reads
 * "- :Implementation: uses FastAPI." as a term it should have found in the definitions.
 *
 * `testReqs`: whether this agent is given the test reqs - the agents that write and judge the
 * conformance tests are, the ones that write code are not.
 * `context`: whether it is given what surrounds its change - <future> and <scenarios> - as the coding
 * agent of a pulse and its reviewer are.
 */
export function mementoPrimer(options: { testReqs: boolean; context?: boolean }): string {
  return `${formatPrompt("regenerate/memento-primer", { testReqs: options.testReqs, context: options.context === true })}\n`;
}

export function section(key: string, items: string[]): string | null {
  if (items.length === 0) return null;
  const tag = sectionTag(key);
  return `<${tag}>\n${items.join("\n\n")}\n</${tag}>`;
}

/**
 * The module each item of a memento's sections belongs to, in order, by section. A codebase is built from the memento of its
 * whole requires chain: an item of a module below carries that module's name (records.ts `chainTree`); the module's
 * own - and what it imports, which is its own - carry none, and are `moduleName`'s.
 */
export type SectionModules = Partial<Record<string, string[]>>;

export function sectionModules(tree: MarshalledPlainSource, moduleName: string): SectionModules {
  const of = (key: string) => ((tree[key] as Array<{ module?: string }> | undefined) ?? []).map((item) => item.module ?? moduleName);
  return { [DEFINITIONS]: of(DEFINITIONS), [NON_FUNCTIONAL_REQUIREMENTS]: of(NON_FUNCTIONAL_REQUIREMENTS), [TEST_REQUIREMENTS]: of(TEST_REQUIREMENTS) };
}

/**
 * A section of the memento, its items grouped under the module each belongs to - the modules in the order they are built on
 * one another, the current one marked - as the functional specs are (`functionalitiesByModule`). Without `modules`, or
 * when they do not match the items one for one, every item is the current module's.
 */
export function moduleSection(key: string, items: string[], moduleName: string, modules?: SectionModules): string | null {
  if (items.length === 0) return null;
  const given = modules?.[key];
  const owners = given !== undefined && given.length === items.length ? given : items.map(() => moduleName);
  const groups = [...new Set(owners)].map(
    (module) =>
      `<module name="${module}"${module === moduleName ? ' role="current"' : ""}>\n${items.filter((_, index) => owners[index] === module).join("\n\n")}\n</module>`,
  );
  const tag = sectionTag(key);
  return `<${tag}>\n${groups.join("\n\n")}\n</${tag}>`;
}

function linkedResourcesSection(resources: LoadedResource[]): string | null {
  if (resources.length === 0) return null;
  // An image is not text: the prompt says where it is - attached to the first message, by number - and what type.
  // A text resource has one home in the codebase, should the code need it: its path, made relative to the codebase. And
  // where the agent reads it whole, read only - its copy in the resource folder.
  const rendered = resources.map(
    (resource) =>
      `<resource name="${resource.text}" path="${resource.target}"${resource.image !== undefined ? ` type="${resource.image.mimeType}"` : ""}${resource.inCodebase !== undefined ? ` in-codebase="${resource.inCodebase}"` : resource.image !== undefined ? "" : isCodeResource(resource.target) ? ' kind="code"' : ` code-copy="${codeCopyOf(resource.target)}"`}${resource.whole !== undefined && resource.inCodebase === undefined ? ` whole="${resource.whole}"` : ""}>\n${resource.content}\n</resource>`,
  );
  return `<linked resources>\n${rendered.join("\n\n")}\n</linked resources>`;
}

/** How many files of the base folder a coding agent is shown by name: the rest are counted. */
const BASE_LISTING = 200;

/**
 * The base folder a codebase started from, for its coding agents (base-folder.ts): that it did, and the files that came
 * from it - code to build on, files to use, or both: the block says neither, for it may be either.
 */
export function baseFolderBlock(base: { folder: string; files: string[] } | undefined): string | null {
  if (base === undefined) return null;
  const shown = base.files.slice(0, BASE_LISTING);
  const more = base.files.length - shown.length;
  return formatPrompt("regenerate/base-folder", {
    folder: base.folder,
    files: [...shown.map((file) => `- ${file}`), ...(more > 0 ? [`- ... and ${more} more`] : [])].join("\n"),
  });
}

/** The most lines of the code map a prompt shows whole: past it, only the files of the job's functional specs. */
const CODE_MAP_LINES = 150;

/**
 * The code map as an agent is shown it, file by file (code-map.ts): whole, or - past `CODE_MAP_LINES` - only the files
 * of `focus`, the functional specs the job touches (`module:func-id`). Null when there is nothing to show.
 */
export function codeMapBlock(map: CodeMap, focus: string[]): string | null {
  const whole = byFileText(map);
  if (whole === "") return null;
  if (whole.split("\n").length <= CODE_MAP_LINES) return formatPrompt("regenerate/code-map", { map: whole, cut: false });
  const focused = byFileText(map, focus);
  return focused === "" ? null : formatPrompt("regenerate/code-map", { map: focused, cut: true });
}

/** The functional specs a job touches by case, as the code map names them: `module:func-id`. */
export function touchedKeys(cases: JobCases | undefined, moduleName: string, which: Array<"add" | "patch" | "again" | "delete">): string[] {
  if (cases === undefined) return [];
  return which.flatMap((kind) => cases[kind].map((spec) => specKey(spec.module ?? moduleName, spec.funcId)));
}

export interface PlainDiffPromptInput {
  search?: SearchSnapshot;
  moduleName: string;
  /** Where the code of the codebase's functional specs is (code-map.ts), shown as `<code map>`: see `codeMapBlock`. */
  codeMap?: CodeMap;
  /**
   * Built again from scratch in a `build-into:` folder: what the take-out before it removed, file by file - the code
   * map's paths and what each pulse added there (code-map.ts `byFileText`).
   */
  takenOut?: string;
  /** The memento change, as a diff of the .plain files. */
  diff: string;
  /** The change item by item, from what the code is built from to the memento it ends on: shown section by section in place of the diff. */
  changes?: PlainChange[];
  /** The module's sections and its functional specs, as they stand after the change. */
  mementoSections: MementoSections;
  /** The func-ids of its functional specs, in order. */
  funcIds: string[];
  /** Functional specs of the modules this one requires, as they stand after the change. */
  required: BaseSpec[];
  linkedResources: LoadedResource[];
  codebase?: string | null;
  /** Nothing is built yet: the change is the whole memento. */
  empty: boolean;
  /** What the job does to each functional spec (work.ts): the agent is told case by case. Not given: in general. */
  cases?: JobCases;
  /** The module each definition and req belongs to: see `sectionModules`. */
  modules?: SectionModules;
  /** The base folder the codebase started from, and the files from it it has still (base-folder.ts). */
  base?: { folder: string; files: string[] };
  /** The codebase is a `build-into:` folder - the person's application, built on in place (place.ts). */
  buildInto?: boolean;
  /** The rest of the memento, up to the end of the chain (`futureOf`): `<future>`. */
  future?: FutureMemento;
  /** The scenarios of the functional specs, each marked with the part of the prompt its functional spec is in (`scenarioContext`). */
  scenarios?: ScenarioContext[];
}

/**
 * The memento of a chain that ends in a last module built on the codebase's (requires.ts `chainsToTheEnd`): that module's
 * name, and the memento of its whole requires chain, scenarios bound.
 */
export interface ChainEnd {
  module: string;
  tree: MarshalledPlainSource;
}

/**
 * The future: what the memento still holds, up to the end of the chain, that the prompt gives nowhere else - each
 * item with the module it belongs to, in the order the modules are built on one another.
 */
export interface FutureMemento {
  definitions: Array<{ module: string; text: string }>;
  reqs: Array<{ module: string; text: string }>;
  functionalities: Array<{ module: string; funcId: string; spec: string }>;
}

/** An item of a tree as `futureOf` reads it: a definition or req may be its text alone. */
type TreeItem = string | { markdown?: string; module?: string; id?: string };

const itemsIn = (tree: MarshalledPlainSource, key: string): TreeItem[] => (tree[key] as TreeItem[] | undefined) ?? [];
const textOf = (item: TreeItem): string => (typeof item === "string" ? item : (item.markdown ?? "")).trim();
const moduleOf = (item: TreeItem, own: string): string => (typeof item === "string" ? own : (item.module ?? own));

/** The functional specs of a tree, each by `<module>:<func-id>` - its own are `own`'s - with its text, the modules below first. */
function functionalSpecsIn(tree: MarshalledPlainSource, own: string): Array<{ module: string; funcId: string; spec: string }> {
  return [...itemsIn(tree, BASE_FUNCTIONAL_SPECS), ...itemsIn(tree, FUNCTIONAL_REQUIREMENTS)].map((item) => ({
    module: moduleOf(item, own),
    funcId: typeof item === "string" ? "" : (item.id ?? ""),
    spec: textOf(item),
  }));
}

/**
 * The future, from the memento itself - never from the plan: the memento to the end of the chain (`ends`, one a
 * branch) less what the code is built from with this change in it (`step`, the memento the job records). What this module
 * still has to build, whatever order it is done in, and the modules to be built on its code, which are planned only as
 * they are built. A functional spec is in it when its text is not the step's - one still to change, as it will read; a
 * definition or req when the step does not have its text.
 */
export function futureOf(ends: ChainEnd[], step: MarshalledPlainSource, moduleName: string): FutureMemento {
  const section = (key: string): Array<{ module: string; text: string }> => {
    const seen = new Set(itemsIn(step, key).map(textOf));
    const out: Array<{ module: string; text: string }> = [];
    for (const end of ends) {
      for (const item of itemsIn(end.tree, key)) {
        const text = textOf(item);
        if (text === "" || seen.has(text)) continue;
        seen.add(text);
        out.push({ module: moduleOf(item, end.module), text });
      }
    }
    return out;
  };
  const built = new Map(functionalSpecsIn(step, moduleName).map((spec) => [`${spec.module}:${spec.funcId}`, spec.spec]));
  const seen = new Set<string>();
  const functionalities = ends.flatMap((end) =>
    functionalSpecsIn(end.tree, end.module).filter((spec) => {
      const key = `${spec.module}:${spec.funcId}`;
      if (seen.has(key) || built.get(key) === spec.spec) return false;
      seen.add(key);
      return true;
    }),
  );
  return { definitions: section(DEFINITIONS), reqs: section(NON_FUNCTIONAL_REQUIREMENTS), functionalities };
}

/**
 * The future in its tag: its definitions, implementation reqs and functional specs, each section grouped by module as
 * the rest of the prompt is, every functional spec marked status="future". Null when nothing is left.
 */
export function futureBlock(future: FutureMemento | undefined, moduleName: string): string | null {
  if (future === undefined) return null;
  const grouped = (key: string, items: Array<{ module: string; text: string }>) =>
    moduleSection(
      key,
      items.map((item) => item.text),
      moduleName,
      { [key]: items.map((item) => item.module) },
    );
  const parts = [
    grouped(DEFINITIONS, future.definitions),
    grouped(NON_FUNCTIONAL_REQUIREMENTS, future.reqs),
    future.functionalities.length > 0
      ? `<functional specs>\n${functionalitiesByModule(future.functionalities, moduleName, "future")}\n</functional specs>`
      : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? `<future>\n${parts.join("\n")}\n</future>` : null;
}

/**
 * A functional spec's scenarios, shown to the coding agent and its reviewer as context - never as tests to write. Its
 * status is the part of the prompt its functional spec is in: "implemented", in `<already implemented>` and untouched;
 * "now", in `<memento change>`; "future", in `<future>`.
 */
export interface ScenarioContext {
  module: string;
  funcId: string;
  status: "implemented" | "now" | "future";
  conformance: Scenario[];
  acceptance: Scenario[];
}

/** The functional specs a change touches, as `<module>:<func-id>` - the codebase's own are `moduleName`'s; one only moved, none. */
function touchedBy(changes: PlainChange[], moduleName: string): Set<string> {
  return new Set(
    changes
      .filter((change) => (change.section === FUNCTIONAL_REQUIREMENTS || change.section === BASE_FUNCTIONAL_SPECS) && !isMove(change))
      .flatMap((change) => [change.before, change.after])
      .map((line) => parsed(line) as { id?: string; module?: string } | undefined)
      .filter((item): item is { id?: string; module?: string } => item !== undefined && item !== null && typeof item === "object")
      .map((item) => `${item.module ?? moduleName}:${item.id ?? ""}`),
  );
}

/**
 * The scenarios of every functional spec to the end of the chain that has any, in its order, each marked with the part
 * its functional spec is in: touched by this change (`now`), else in the future (`future`), else implemented. A
 * functional spec taken out has none: the memento no longer has it.
 */
export function scenarioContext(ends: ChainEnd[], moduleName: string, now: PlainChange[], future: FutureMemento): ScenarioContext[] {
  const touchedNow = touchedBy(now, moduleName);
  const later = new Set(future.functionalities.map((spec) => `${spec.module}:${spec.funcId}`));
  const seen = new Set<string>();
  return ends.flatMap((end) =>
    testedSpecsOf(end.tree).flatMap((spec): ScenarioContext[] => {
      const module = spec.module ?? end.module;
      const key = `${module}:${spec.funcId}`;
      if (seen.has(key) || spec.conformance.length + spec.acceptance.length === 0) return [];
      seen.add(key);
      const status = touchedNow.has(key) ? "now" : later.has(key) ? "future" : "implemented";
      return [{ module, funcId: spec.funcId, status, conformance: spec.conformance, acceptance: spec.acceptance }];
    }),
  );
}

/** The scenarios as context, grouped by module as the functional specs are, each functional spec's under its tag with its status. */
export function scenariosSection(scenarios: ScenarioContext[] | undefined, moduleName: string): string | null {
  const shown = (scenarios ?? []).filter((spec) => spec.conformance.length + spec.acceptance.length > 0);
  if (shown.length === 0) return null;
  const kind = (tag: string, list: Scenario[]) =>
    list.length > 0 ? [`<${tag}>\n${list.map((scenario) => `# ${scenario.id}\n${scenario.text.trim()}`).join("\n\n")}\n</${tag}>`] : [];
  const entries = shown.map((spec) => ({
    module: spec.module,
    funcId: spec.funcId,
    status: spec.status,
    spec: [...kind("conformance tests", spec.conformance), ...kind("acceptance tests", spec.acceptance)].join("\n"),
  }));
  return `<scenarios>\n${functionalitiesByModule(entries, moduleName)}\n</scenarios>`;
}

/**
 * The memento a review of some work is given: laid out exactly as the coding agent had it - how to read a
 * ***plain module, the definitions, the implementation reqs, what was already implemented - and then what is new, in
 * a block of its own: the change the work made, section by section - and, apart from it, the future and the scenarios,
 * as the coding agent had them too. The reviewer reads what the coding agent read, and knows
 * exactly what this work was.
 */
export function reviewedMemento(input: {
  moduleName: string;
  mementoSections: MementoSections;
  /** The func-ids of its functional specs, in order. */
  funcIds: string[];
  /** Functional specs of the modules this one requires: already in the code. */
  required?: BaseSpec[];
  /** The change, section by section. */
  change?: string;
  /** The module each definition and req belongs to: see `sectionModules`. */
  modules?: SectionModules;
  /** The base folder the codebase started from, and the files from it it has still (base-folder.ts). */
  base?: { folder: string; files: string[] };
  /** The codebase is a `build-into:` folder - the person's application, built on in place (place.ts). */
  buildInto?: boolean;
  /** The rest of the memento, as the coding agent had it: `<future>`. */
  future?: FutureMemento;
  /** The scenarios, as the coding agent had them: `<scenarios>`. */
  scenarios?: ScenarioContext[];
}): string {
  const { mementoSections } = input;
  const functionalities = mementoSections[FUNCTIONAL_REQUIREMENTS] ?? [];
  const required = input.required ?? [];
  const future = futureBlock(input.future, input.moduleName);
  const scenarios = scenariosSection(input.scenarios, input.moduleName);
  return [
    mementoPrimer({ testReqs: false, context: future !== null || scenarios !== null }),
    "",
    moduleSection(DEFINITIONS, mementoSections[DEFINITIONS] ?? [], input.moduleName, input.modules),
    moduleSection(NON_FUNCTIONAL_REQUIREMENTS, mementoSections[NON_FUNCTIONAL_REQUIREMENTS] ?? [], input.moduleName, input.modules),
    alreadyImplemented(input.moduleName, functionalities, input.funcIds, required),
    // What came from the base folder is the codebase's start, not this work: kept, it is neither scope crept in nor left over.
    ...(input.base !== undefined ? [baseFolderBlock(input.base), formatPrompt("regenerate/reviewed-base-folder")] : []),
    "<new in this work>",
    mementoChangeBlock(input.change ?? "(the change is not known)"),
    "</new in this work>",
    future,
    scenarios,
  ]
    .filter((part): part is string => part !== null)
    .join("\n");
}

/**
 * A raw diff of the .plain files without the hunks of test plain files: a coding agent sees scenarios only in
 * `<scenarios>`, as context - they are the conformance tests'. A test plain file is told by its own frontmatter -
 * `func_id:` - since its folder is the project's to name.
 */
export function withoutTestPlainFiles(diff: string): string {
  return diff
    .split(/^(?=diff --git )/m)
    .filter((file) => !/^[ +-]func_id:/m.test(file))
    .join("");
}

/** A change in its tag: told section by section, or - when it could not be - the raw diff, with which tag each heading is. */
export function mementoChangeBlock(change: string, scenarios = false): string {
  const raw = /^diff --git |^@@ |^[+-]{3} /m.test(change);
  const shown = raw && !scenarios ? withoutTestPlainFiles(change) : change;
  return `<memento change>\n${raw ? `${formatPrompt("regenerate/raw-change-note", { scenarios })}\n\n` : ""}${shown.trim()}\n</memento change>`;
}

/** The sections as the change is told, in the order a memento has them. Test reqs are the conformance tests', not the code's. */
const CHANGE_SECTIONS: Array<{ key: string; title: string }> = [
  { key: DEFINITIONS, title: "definitions" },
  { key: NON_FUNCTIONAL_REQUIREMENTS, title: "implementation reqs" },
  { key: FUNCTIONAL_REQUIREMENTS, title: "functional specs" },
  { key: BASE_FUNCTIONAL_SPECS, title: "functional specs of the base modules" },
];

/** A changed item, read back: undefined when its line is not one. */
const parsed = (serialized: string | undefined): unknown => {
  try {
    return serialized === undefined ? undefined : JSON.parse(serialized);
  } catch {
    return undefined;
  }
};

type ChangeItem = {
  id?: string;
  module?: string;
  markdown?: string;
  [CONFORMANCE_TESTS]?: Scenario[];
  [ACCEPTANCE_TESTS]?: Scenario[];
};

/** The scenarios belong under the item's body, not in its label. Keep raw lines readable too. */
function itemText(item: ChangeItem | string | null | undefined, line: string | undefined): string {
  if (item === undefined) return line ?? "";
  if (typeof item === "string") return item;
  return [
    item?.markdown ?? JSON.stringify(item),
    ...scenarioLines("conformance tests", item?.[CONFORMANCE_TESTS]),
    ...scenarioLines("acceptance tests", item?.[ACCEPTANCE_TESTS]),
  ].join("\n");
}

interface DisplayItem {
  text: string;
  label: string;
  named: boolean;
  concept?: string;
  again: boolean;
}

/** A revision always carries a label. Additions and removals only need one for functional specs and inherited items. */
function displayItem(change: PlainChange, line: string | undefined, moduleName?: string): DisplayItem {
  const raw = parsed(line) as ChangeItem | string | null | undefined;
  const text = itemText(raw, line);
  const item = typeof raw === "object" && raw !== null ? raw : {};
  const again = marksRegenerateAgain(item);
  const inherited = item.module !== undefined && item.module !== moduleName;
  const below = inherited ? ` of module \`${item.module}\`` : "";
  const id = item.id ?? "";
  if (change.section === FUNCTIONAL_REQUIREMENTS) {
    const label = moduleName === undefined ? `functional spec \`${id}\`` : functionalityOf(id, moduleName);
    return { text, label, named: true, again };
  }
  if (change.section === BASE_FUNCTIONAL_SPECS) {
    const label = item.module !== undefined && item.id !== undefined ? functionalityOf(item.id, item.module) : `functional spec \`${id}\`${below}`;
    return { text, label, named: true, again };
  }
  const concept = change.section === DEFINITIONS ? /^-\s+(:[^:\s]+:)/.exec(text)?.[1] : undefined;
  return { text, label: `${concept ?? `item ${change.position}`}${below}`, named: inherited, concept, again };
}

interface Revision {
  before: string;
  after: DisplayItem;
  resources: string[];
}

interface SectionChanges {
  added: DisplayItem[];
  removed: DisplayItem[];
  changed: Revision[];
  again: Revision[];
}

/** Pair by concept in removal order. A definition moved unchanged disappears from the report. */
function pairDefinitions(group: SectionChanges): void {
  const unmatched: DisplayItem[] = [];
  for (const old of group.removed) {
    const index = old.concept === undefined ? -1 : group.added.findIndex((item) => item.concept === old.concept);
    if (index < 0) {
      unmatched.push(old);
      continue;
    }
    const after = group.added.splice(index, 1)[0]!;
    if (old.text !== after.text) group.changed.push({ before: old.text, after, resources: [] });
  }
  group.removed = unmatched;
}

function groupChanges(section: string, changes: PlainChange[], moduleName?: string): SectionChanges {
  const group: SectionChanges = { added: [], removed: [], changed: [], again: [] };
  for (const change of changes) {
    if (change.kind === "add") {
      group.added.push(displayItem(change, change.after, moduleName));
      continue;
    }
    const before = displayItem(change, change.before, moduleName);
    if (change.kind === "remove") {
      group.removed.push(before);
      continue;
    }
    const after = displayItem(change, change.after, moduleName);
    if (before.concept !== after.concept) {
      // Replacing one concept with another is a removal and an addition, not a revision.
      group.removed.push(before);
      group.added.push(after);
    } else if (before.again) {
      group.again.push({ before: before.text, after, resources: [] });
    } else {
      const resources = resourcesChanged(change.before, change.after).map((resource) => resource.target);
      group.changed.push({ before: before.text, after, resources });
    }
  }
  if (section === DEFINITIONS) pairDefinitions(group);
  return group;
}

const indent = (text: string, by: string) =>
  text
    .split("\n")
    .map((line) => `${by}${line}`)
    .join("\n");

function revisionLines({ before, after, resources }: Revision, kind: "changed" | "again"): string[] {
  const label = `  ${after.label}`;
  if (kind === "again" && before === after.text) return [`${label}:`, indent(after.text, "    ")];
  const held = resources.map((target) => `    ${formatPrompt("regenerate/resource-changed", { target })}`);
  if (before === after.text && held.length) return [label, "    its text is as it was:", indent(after.text, "      "), ...held];
  return [label, "    before:", indent(before, "      "), "    now:", indent(after.text, "      "), ...held];
}

function itemLines(item: DisplayItem): string[] {
  const body = indent(item.text, "  ");
  return item.named ? [`  ${item.label}:`, body] : [body];
}

function sectionChange(title: string, { added, changed, again, removed }: SectionChanges): string {
  const counts = [
    added.length > 0 ? `${added.length} added` : "",
    changed.length > 0 ? `${changed.length} changed` : "",
    again.length > 0 ? `${again.length} to regenerate again` : "",
    removed.length > 0 ? `${removed.length} removed` : "",
  ].filter(Boolean);
  if (!counts.length) return "";
  return [
    `<${title} change="${counts.join(", ")}">`,
    ...(changed.length ? ["Changed:", ...changed.flatMap((change) => revisionLines(change, "changed"))] : []),
    ...(again.length ? ["To regenerate again - built already, and regenerated again:", ...again.flatMap((change) => revisionLines(change, "again"))] : []),
    ...(added.length ? ["Added:", ...added.flatMap(itemLines)] : []),
    ...(removed.length ? ["Removed:", ...removed.flatMap(itemLines)] : []),
    `</${title}>`,
  ].join("\n");
}

/** Show sections in memento order, then any extra sections in the order the diff introduced them. */
export function describeMementoChange(changes: PlainChange[], moduleName?: string): string {
  const sections = new Map<string, { title: string; items: PlainChange[] }>(CHANGE_SECTIONS.map(({ key, title }) => [key, { title, items: [] }]));
  for (const change of changes) {
    if (change.section === TEST_REQUIREMENTS) continue;
    const section = sections.get(change.section);
    if (section) section.items.push(change);
    else sections.set(change.section, { title: sectionTag(change.section), items: [change] });
  }
  const blocks: string[] = [];
  for (const [key, { title, items }] of sections) {
    if (!items.length) continue;
    const block = sectionChange(title, groupChanges(key, items, moduleName));
    if (block) blocks.push(block);
  }
  return blocks.length ? blocks.join("\n\n") : formatPrompt("regenerate/memento-change-nothing");
}

interface SearchSnapshot {
  folder: string;
  tree: MarshalledPlainSource;
}

function searchContext(input: PlainDiffPromptInput | ConformancePromptInput, tree: MarshalledPlainSource, future: string | null) {
  const { moduleName, linkedResources } = input;
  const conformance = "codeDir" in input;
  return {
    scenarios: conformance ? scenariosBlock(moduleName, testedSpecsOf(tree)) : scenariosSection(input.scenarios, moduleName),
    future,
    resources: linkedResourcesSection(linkedResources),
    map: input.codeMap,
    files: [...(input.base?.files ?? []), ...(conformance ? [...input.manifest, ...(input.existingTests ?? [])] : [input.codebase ?? ""])],
  };
}

/** Always include the actual change and case obligations. Move context, never scope, out of the prompt. */
function focusedMemento(
  input: PlainDiffPromptInput | ConformancePromptInput,
  search: SearchSnapshot,
  change: string,
  scenarios: string | null,
  future: string | null = null,
) {
  const { tree, folder } = search;
  const { moduleName, linkedResources } = input;
  const ids = [...getFrids(tree)];
  const last = ids.at(-1);
  const sections = last ? mementoForFunction(tree, last)[0] : { ...sectionsOf(tree), [FUNCTIONAL_REQUIREMENTS]: [] };
  const owners = sectionModules(tree, moduleName);
  const specs = [
    ...getInheritedFunctionalSpecs(tree),
    ...ids.map((funcId, index) => ({ module: moduleName, funcId, spec: sections[FUNCTIONAL_REQUIREMENTS][index]! })),
  ];
  const conformance = "codeDir" in input;
  const reqs = moduleSection(NON_FUNCTIONAL_REQUIREMENTS, sections[NON_FUNCTIONAL_REQUIREMENTS], moduleName, owners);
  const tests = moduleSection(TEST_REQUIREMENTS, sections[TEST_REQUIREMENTS], moduleName, owners);
  const definitions = sections[DEFINITIONS];
  const directory = snapshotBrief(folder, {
    sections: [moduleSection(DEFINITIONS, definitions, moduleName, owners), reqs, tests],
    specs,
    ...searchContext(input, tree, future),
  });
  const affected = new Set(touchedKeys(input.cases, moduleName, ["add", "patch", "again"]));
  if (conformance) for (const item of input.touched ?? []) affected.add(specKey(item.module ?? moduleName, item.funcId));
  // The coding diff already contains directly changed bodies. Concept-only patches need the unchanged body too.
  const direct = conformance ? new Set<string>() : touchedBy(input.changes ?? [], moduleName);
  const bodies = specs.filter((item) => affected.has(specKey(item.module, item.funcId)) && !direct.has(specKey(item.module, item.funcId)));
  const required = alreadyImplemented(moduleName, [], [], bodies);
  const relevant = relevantDefinitions(definitions, [change, scenarios, reqs, conformance ? tests : null, required].join("\n"));
  const selected = definitions.filter((text) => relevant.has(text));
  const modules = owners[DEFINITIONS]?.filter((_, i) => relevant.has(definitions[i]!)) ?? [];
  return [
    directory,
    moduleSection(DEFINITIONS, selected, moduleName, { [DEFINITIONS]: modules }),
    reqs,
    conformance ? tests : null,
    required,
    linkedResourcesSection(linkedResources.filter((r) => r.image)),
    !conformance && input.takenOut ? formatPrompt("regenerate/taken-out", { map: input.takenOut }).trim() : null,
    change,
    scenarios,
  ];
}

function codingChange(input: PlainDiffPromptInput) {
  return input.changes !== undefined && input.changes.length > 0
    ? mementoChangeBlock(describeMementoChange(input.changes, input.moduleName))
    : `<memento change>\n${formatPrompt("regenerate/raw-change-note", { scenarios: false })}\n\n${withoutTestPlainFiles(input.diff).trim()}\n</memento change>`;
}

function codingScenarios(input: PlainDiffPromptInput) {
  if (!input.search) return scenariosSection(input.scenarios, input.moduleName);
  const affected = new Set(touchedKeys(input.cases, input.moduleName, ["add", "patch", "again"]));
  return scenariosSection(
    input.scenarios?.filter((s) => s.status === "now" || affected.has(specKey(s.module, s.funcId))),
    input.moduleName,
  );
}

/**
 * Build the prompt for regenerating code after a memento change.
 *
 * The change is given as the person made it - a diff of the .plain files - and the memento as
 * it stands after it come with it, so the agent has both what moved and what it must add up
 * to. Additions, changes and removals, in any section, are one task: make the code match.
 */
export function buildPlainDiffPrompt(input: PlainDiffPromptInput): string {
  const { mementoSections } = input;
  const all = [
    ...input.required,
    ...mementoSections[FUNCTIONAL_REQUIREMENTS].map((spec, index) => ({
      module: input.moduleName,
      funcId: input.funcIds[index] ?? "",
      spec,
    })),
  ];
  const future = futureBlock(input.future, input.moduleName);
  const scenarios = codingScenarios(input);
  const change = codingChange(input);
  const memento = input.search
    ? focusedMemento(input, input.search, change, scenarios, future)
    : [
        moduleSection(DEFINITIONS, mementoSections[DEFINITIONS], input.moduleName, input.modules),
        moduleSection(NON_FUNCTIONAL_REQUIREMENTS, mementoSections[NON_FUNCTIONAL_REQUIREMENTS], input.moduleName, input.modules),
        all.length === 0 ? null : `<already implemented>\n${functionalitiesByModule(all, input.moduleName, "implemented")}\n</already implemented>`,
        input.codebase ? `<codebase>\n${input.codebase}\n</codebase>` : null,
        baseFolderBlock(input.base),
        input.takenOut !== undefined ? formatPrompt("regenerate/taken-out", { map: input.takenOut }).trim() : null,
        input.codeMap !== undefined ? codeMapBlock(input.codeMap, touchedKeys(input.cases, input.moduleName, ["patch", "again", "delete"])) : null,
        linkedResourcesSection(input.linkedResources),
        change,
        future,
        scenarios,
      ];
  return agentProfile().coding({
    module: input.moduleName,
    empty: input.empty,
    fromBase: input.base !== undefined && input.funcIds.length === 0 && input.required.length === 0,
    // A folder built into that holds the person's application: what is there is theirs, not built from the memento.
    inPlace: input.buildInto === true && !input.empty && input.funcIds.length === 0 && input.required.length === 0,
    implemented: mementoSections[DEFINITIONS].length + mementoSections[NON_FUNCTIONAL_REQUIREMENTS].length + all.length > 0,
    // With work after this change, this change is not the whole memento, even when nothing is built yet.
    future: future !== null,
    scenarios: scenarios !== null,
    memento: memento.filter((part): part is string => part !== null).join("\n"),
    byCase: input.cases !== undefined,
    cases:
      input.cases !== undefined
        ? codeCasesBlock(input.cases, input.base !== undefined, input.buildInto === true && !input.empty, agentProfile().agentTesting).join("\n")
        : "",
    base: input.base !== undefined,
    buildInto: input.buildInto === true,
    codebaseMap: !input.search && Boolean(input.codebase),
    writesTests: input.cases?.mechanical !== true,
  });
}

export interface ConformancePromptInput {
  search?: SearchSnapshot;
  /** What the job does to each functional spec (work.ts): the agent is told case by case. Not given: in general. */
  cases?: JobCases;
  moduleName: string;
  /** The functional spec under test, by its func-id; for a memento change, the last there is - none before the first is written. */
  funcId?: string;
  mementoSections: MementoSections;
  /** The func-ids of its functional specs, in order. */
  funcIds: string[];
  linkedResources: LoadedResource[];
  /** File names in the build directory. */
  manifest: string[];
  /** Where the code is: the agent reads it for how the software is reached, and fixes it where a test shows it wrong. */
  codeDir: string;
  /** The base folder the codebase started from, and the files from it it has still (base-folder.ts): a fix keeps them. */
  base?: { folder: string; files: string[] };
  /** The codebase is a `build-into:` folder - the person's application, built on in place (place.ts). */
  buildInto?: boolean;
  /** For a memento change: the functional specs it touches, with their scenarios - each carried out and labelled. */
  touched?: TestedSpec[];
  /** Tests already in the conformance directory, from an earlier version of the memento. */
  existingTests?: string[];
  /** Functional specs of the modules this one requires, transitively. */
  required?: BaseSpec[];
  /**
   * A change to the memento, as a diff, instead of one functionality: the tests are brought in
   * line with the memento as it stands after it.
   */
  diff?: string;
  /** The module each definition and req belongs to: see `sectionModules`. */
  modules?: SectionModules;
  /** Where the code of the codebase's functional specs is (code-map.ts), shown as `<code map>`: see `codeMapBlock`. */
  codeMap?: CodeMap;
}

function fullConformanceMemento(input: ConformancePromptInput, change: string, scenarios: string | null) {
  const { mementoSections } = input;
  const functionalities = mementoSections[FUNCTIONAL_REQUIREMENTS];
  const forChange = input.diff !== undefined;
  return [
    moduleSection(DEFINITIONS, mementoSections[DEFINITIONS], input.moduleName, input.modules),
    moduleSection(NON_FUNCTIONAL_REQUIREMENTS, mementoSections[NON_FUNCTIONAL_REQUIREMENTS], input.moduleName, input.modules),
    moduleSection(TEST_REQUIREMENTS, mementoSections[TEST_REQUIREMENTS], input.moduleName, input.modules),
    // Context, not the subject: what this functionality can rely on already existing - a
    // user registered before one logs in - so its tests can set that up through the same
    // public entry points. Only the functionality below is under test. For a diff, every
    // functionality is the memento as it now stands.
    alreadyImplemented(input.moduleName, input.diff !== undefined ? functionalities : functionalities.slice(0, -1), input.funcIds, input.required ?? []),
    // What came from the base folder the codebase started from: a fix of the code keeps it.
    baseFolderBlock(input.base),
    // Where the code is: what the tests reach, and what a failing test may show wrong.
    input.codeMap !== undefined
      ? codeMapBlock(
          input.codeMap,
          forChange ? touchedKeys(input.cases, input.moduleName, ["add", "patch", "again", "delete"]) : [specKey(input.moduleName, input.funcId ?? "")],
        )
      : null,
    linkedResourcesSection(input.linkedResources),
    change,
    scenarios,
    `<files in the build>\n${input.manifest.join("\n")}\n</files in the build>`,
    input.existingTests && input.existingTests.length > 0 ? formatPrompt("regenerate/conformance-tests-here", { tests: input.existingTests.join("\n") }) : null,
  ];
}

/**
 * Build the prompt for the conformance agent: one agent writes the conformance tests and makes the code pass them.
 *
 * The tests are black box: they invoke the built functionality from outside and check it does what the memento
 * says. The agent reads the code for how it is reached, and changes it where a test shows it does not do what the
 * memento says - but the prompt leads with the memento, because a test written from the code can only
 * ever agree with it.
 */
export function buildConformancePrompt(input: ConformancePromptInput): string {
  const { mementoSections } = input;
  const functionalities = mementoSections[FUNCTIONAL_REQUIREMENTS];
  const forChange = input.diff !== undefined;
  const target = functionalities[functionalities.length - 1];
  if (target === undefined && !forChange) throw new Error(`Functional spec ${input.funcId} has no text.`);

  const change =
    input.diff !== undefined
      ? mementoChangeBlock(input.diff, true)
      : `<functionality module="${input.moduleName}" id="${input.funcId}">\n${target}\n</functionality>`;
  const scenarios =
    input.diff !== undefined
      ? touchedScenarios(input.moduleName, input.touched ?? [])
      : scenariosBlock(input.moduleName, [
          { funcId: input.funcId!, conformance: mementoSections[CONFORMANCE_TESTS] ?? [], acceptance: mementoSections[ACCEPTANCE_TESTS] ?? [] },
        ]);
  const memento = input.search ? focusedMemento(input, input.search, change, scenarios) : fullConformanceMemento(input, change, scenarios);
  // What the tests are, and how they are labelled (see test-kinds.ts): for a memento change, the functional specs it touches.
  const labelled = forChange ? "<func-id>" : input.funcId!;
  return agentProfile().conformance({
    module: input.moduleName,
    codeDir: input.codeDir,
    memento: memento.filter((part): part is string => part !== null).join("\n"),
    forChange,
    byCase: forChange && input.cases !== undefined,
    cases: forChange && input.cases !== undefined ? conformanceCasesBlock(input.cases, input.moduleName, agentProfile().agentTesting).join("\n") : "",
    functionality: forChange ? "" : functionalityOf(input.funcId!, input.moduleName),
    fileLabel: conformanceLabel(input.moduleName, labelled),
    conformanceLabel: scenarioLabel("conformance", "<scenario-id>", input.moduleName, labelled),
    acceptanceLabel: scenarioLabel("acceptance", "<scenario-id>", input.moduleName, labelled),
    base: input.base !== undefined,
    buildInto: input.buildInto === true,
  });
}

/**
 * Functional specs' scenarios as the conformance agent carries them out: each under its label, the conformance
 * scenarios and then the acceptance ones, in the tag of each kind.
 */
export function scenariosBlock(module: string, specs: TestedSpec[]): string | null {
  const kind = (name: "conformance" | "acceptance") =>
    specs.flatMap((spec) =>
      scenariosOf(spec)
        .filter((scenario) => scenario.kind === name)
        .map((scenario) => scenarioText(spec.module ?? module, spec.funcId, scenario)),
    );
  const conformance = kind("conformance");
  const acceptance = kind("acceptance");
  const blocks = [
    ...(conformance.length > 0 ? [`<conformance tests>\n${conformance.join("\n\n")}\n</conformance tests>`] : []),
    ...(acceptance.length > 0 ? [`<acceptance tests>\n${acceptance.join("\n\n")}\n</acceptance tests>`] : []),
  ];
  return blocks.length > 0 ? blocks.join("\n\n") : null;
}

/** For a memento change: the scenarios of the functional specs it touches - each carried out, and labelled as it is here. */
function touchedScenarios(module: string, touched: TestedSpec[]): string | null {
  const block = scenariosBlock(module, touched);
  if (block === null) return null;
  return formatPrompt("regenerate/touched-scenarios", { scenarios: block });
}
