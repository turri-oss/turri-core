import {
  ACCEPTANCE_TESTS,
  CONFORMANCE_TESTS,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  NON_FUNCTIONAL_REQUIREMENTS,
  REQUIRED_FUNCTIONAL_SPECS,
  TEST_REQUIREMENTS,
  type MarshalledPlainSource,
  type Specifications,
} from "../plain/spec.ts";
import { codeCopyOf, isCodeResource, type LoadedResource } from "./resources.ts";
import { conformanceLabel, scenarioLabel, scenariosOf, scenarioText, testedSpecsOf, type Scenario, type TestedSpec } from "./test-kinds.ts";
import { codeCasesBlock, conformanceCasesBlock } from "./cases.ts";
import { marksRegenerateAgain } from "./records.ts";
import type { JobCases } from "./drift.ts";
import type { RequiredSpec } from "./state.ts";
import { isMove, resourcesChanged, scenarioLines, type SpecChange } from "./spec-steps.ts";
import { renderPrompt } from "../prompts.ts";
import { byFileText, specKey, type CodeMap } from "./code-map.ts";

/**
 * Everything already in the code: the required modules' functional specs, bottom of the
 * chain first, then this module's own earlier ones. Null when there is nothing.
 *
 * Every agent that works on this codebase gets the same list, whatever its job. A render
 * that does not know what exists re-implements it; a test writer that does not know it
 * cannot set up what a functionality depends on; a fixer that does not know it breaks it.
 */
function alreadyImplemented(moduleName: string, own: string[], funcIds: string[], required: RequiredSpec[]): string | null {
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
 * How to read a ***plain specification: what each section is, and what the predefined concepts
 * mean. At the head of every prompt for an agent that builds, tests or judges from a spec - the
 * spec-writing agents have it from the authoring rules. Without it an agent reads
 * "- :Implementation: uses FastAPI." as a term it should have found in the definitions.
 *
 * `testReqs`: whether this agent is given the test reqs - the agents that write and judge the
 * conformance tests are, the ones that write code are not.
 * `context`: whether it is given what surrounds its change - <future> and <scenarios> - as the coding
 * agent of a pulse and its reviewer are.
 */
export function specPrimer(options: { testReqs: boolean; context?: boolean }): string {
  return `${renderPrompt("regenerate/spec-primer", { testReqs: options.testReqs, context: options.context === true })}\n`;
}

/** A section's tag - its name in every prompt: `<implementation reqs>`, `<acceptance tests>`. */
export function sectionTag(key: string): string {
  return key === ACCEPTANCE_TESTS ? "acceptance tests" : key === CONFORMANCE_TESTS ? "conformance tests" : key;
}

export function section(key: string, items: string[]): string | null {
  if (items.length === 0) return null;
  const tag = sectionTag(key);
  return `<${tag}>\n${items.join("\n\n")}\n</${tag}>`;
}

/**
 * The module each item of a spec's sections belongs to, in order, by section. A codebase is built from the spec of its
 * whole requires chain: an item of a module below carries that module's name (records.ts `chainTree`); the module's
 * own - and what it imports, which is its own - carry none, and are `moduleName`'s.
 */
export type SectionModules = Partial<Record<string, string[]>>;

export function sectionModules(tree: MarshalledPlainSource, moduleName: string): SectionModules {
  const of = (key: string) => ((tree[key] as Array<{ module?: string }> | undefined) ?? []).map((item) => item.module ?? moduleName);
  return { [DEFINITIONS]: of(DEFINITIONS), [NON_FUNCTIONAL_REQUIREMENTS]: of(NON_FUNCTIONAL_REQUIREMENTS), [TEST_REQUIREMENTS]: of(TEST_REQUIREMENTS) };
}

/**
 * A section of the spec, its items grouped under the module each belongs to - the modules in the order they are built on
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
  // where the agent reads it whole, read only - its copy in the spec folder.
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
  return renderPrompt("regenerate/base-folder", {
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
  if (whole.split("\n").length <= CODE_MAP_LINES) return renderPrompt("regenerate/code-map", { map: whole, cut: false });
  const focused = byFileText(map, focus);
  return focused === "" ? null : renderPrompt("regenerate/code-map", { map: focused, cut: true });
}

/** The functional specs a job touches by case, as the code map names them: `module:func-id`. */
export function touchedKeys(cases: JobCases | undefined, moduleName: string, which: Array<"add" | "patch" | "again" | "delete">): string[] {
  if (cases === undefined) return [];
  return which.flatMap((kind) => cases[kind].map((spec) => specKey(spec.module ?? moduleName, spec.funcId)));
}

export interface SpecDiffPromptInput {
  moduleName: string;
  /** Where the code of the codebase's functional specs is (code-map.ts), shown as `<code map>`: see `codeMapBlock`. */
  codeMap?: CodeMap;
  /**
   * Built again from scratch in a `build-into:` folder: what the take-out before it removed, file by file - the code
   * map's paths and what each pulse added there (code-map.ts `byFileText`).
   */
  takenOut?: string;
  /** The spec change, as a diff of the .plain files. */
  diff: string;
  /** The change item by item, from what the code is built from to the spec it ends on: shown section by section in place of the diff. */
  changes?: SpecChange[];
  /** The module's sections and its functional specs, as they stand after the change. */
  specifications: Specifications;
  /** The func-ids of its functional specs, in order. */
  funcIds: string[];
  /** Functional specs of the modules this one requires, as they stand after the change. */
  required: RequiredSpec[];
  linkedResources: LoadedResource[];
  codebase?: string | null;
  /** Nothing is built yet: the change is the whole spec. */
  empty: boolean;
  /** What the job does to each functional spec (work.ts): the agent is told case by case. Not given: in general. */
  cases?: JobCases;
  /** The module each definition and req belongs to: see `sectionModules`. */
  modules?: SectionModules;
  /** The base folder the codebase started from, and the files from it it has still (base-folder.ts). */
  base?: { folder: string; files: string[] };
  /** The codebase is a `build-into:` folder - the person's application, built on in place (place.ts). */
  buildInto?: boolean;
  /** The rest of the specification, up to the end of the chain (`futureOf`): `<future>`. */
  future?: FutureSpec;
  /** The scenarios of the functional specs, each marked with the part of the prompt its functional spec is in (`scenarioContext`). */
  scenarios?: ScenarioContext[];
}

/**
 * The spec of a chain that ends in a last module built on the codebase's (requires.ts `chainsToTheEnd`): that module's
 * name, and the spec of its whole requires chain, scenarios bound.
 */
export interface ChainEnd {
  module: string;
  tree: MarshalledPlainSource;
}

/**
 * The future: what the specification still holds, up to the end of the chain, that the prompt gives nowhere else - each
 * item with the module it belongs to, in the order the modules are built on one another.
 */
export interface FutureSpec {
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
  return [...itemsIn(tree, REQUIRED_FUNCTIONAL_SPECS), ...itemsIn(tree, FUNCTIONAL_REQUIREMENTS)].map((item) => ({
    module: moduleOf(item, own),
    funcId: typeof item === "string" ? "" : (item.id ?? ""),
    spec: textOf(item),
  }));
}

/**
 * The future, from the specification itself - never from the plan: the spec to the end of the chain (`ends`, one a
 * branch) less what the code is built from with this change in it (`step`, the spec the job records). What this module
 * still has to build, whatever order it is done in, and the modules to be built on its code, which are planned only as
 * they are built. A functional spec is in it when its text is not the step's - one still to change, as it will read; a
 * definition or req when the step does not have its text.
 */
export function futureOf(ends: ChainEnd[], step: MarshalledPlainSource, moduleName: string): FutureSpec {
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
export function futureBlock(future: FutureSpec | undefined, moduleName: string): string | null {
  if (future === undefined) return null;
  const grouped = (key: string, items: Array<{ module: string; text: string }>) =>
    moduleSection(key, items.map((item) => item.text), moduleName, { [key]: items.map((item) => item.module) });
  const parts = [
    grouped(DEFINITIONS, future.definitions),
    grouped(NON_FUNCTIONAL_REQUIREMENTS, future.reqs),
    future.functionalities.length > 0 ? `<functional specs>\n${functionalitiesByModule(future.functionalities, moduleName, "future")}\n</functional specs>` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? `<future>\n${parts.join("\n")}\n</future>` : null;
}

/**
 * A functional spec's scenarios, shown to the coding agent and its reviewer as context - never as tests to write. Its
 * status is the part of the prompt its functional spec is in: "implemented", in `<already implemented>` and untouched;
 * "now", in `<spec change>`; "future", in `<future>`.
 */
export interface ScenarioContext {
  module: string;
  funcId: string;
  status: "implemented" | "now" | "future";
  conformance: Scenario[];
  acceptance: Scenario[];
}

/** The functional specs a change touches, as `<module>:<func-id>` - the codebase's own are `moduleName`'s; one only moved, none. */
function touchedBy(changes: SpecChange[], moduleName: string): Set<string> {
  return new Set(
    changes
      .filter((change) => (change.section === FUNCTIONAL_REQUIREMENTS || change.section === REQUIRED_FUNCTIONAL_SPECS) && !isMove(change))
      .flatMap((change) => [change.before, change.after])
      .map((line) => parsed(line) as { id?: string; module?: string } | undefined)
      .filter((item): item is { id?: string; module?: string } => item !== undefined && item !== null && typeof item === "object")
      .map((item) => `${item.module ?? moduleName}:${item.id ?? ""}`),
  );
}

/**
 * The scenarios of every functional spec to the end of the chain that has any, in its order, each marked with the part
 * its functional spec is in: touched by this change (`now`), else in the future (`future`), else implemented. A
 * functional spec taken out has none: the spec no longer has it.
 */
export function scenarioContext(ends: ChainEnd[], moduleName: string, now: SpecChange[], future: FutureSpec): ScenarioContext[] {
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
  const kind = (tag: string, list: Scenario[]) => (list.length > 0 ? [`<${tag}>\n${list.map((scenario) => `# ${scenario.id}\n${scenario.text.trim()}`).join("\n\n")}\n</${tag}>`] : []);
  const entries = shown.map((spec) => ({
    module: spec.module,
    funcId: spec.funcId,
    status: spec.status,
    spec: [...kind("conformance tests", spec.conformance), ...kind("acceptance tests", spec.acceptance)].join("\n"),
  }));
  return `<scenarios>\n${functionalitiesByModule(entries, moduleName)}\n</scenarios>`;
}

/**
 * The specification a review of some work is given: laid out exactly as the coding agent had it - how to read a
 * ***plain spec, the definitions, the implementation reqs, what was already implemented - and then what is new, in
 * a block of its own: the change the work made, section by section - and, apart from it, the future and the scenarios,
 * as the coding agent had them too. The reviewer reads what the coding agent read, and knows
 * exactly what this work was.
 */
export function reviewedSpec(input: {
  moduleName: string;
  specifications: Specifications;
  /** The func-ids of its functional specs, in order. */
  funcIds: string[];
  /** Functional specs of the modules this one requires: already in the code. */
  required?: RequiredSpec[];
  /** The change, section by section. */
  change?: string;
  /** The module each definition and req belongs to: see `sectionModules`. */
  modules?: SectionModules;
  /** The base folder the codebase started from, and the files from it it has still (base-folder.ts). */
  base?: { folder: string; files: string[] };
  /** The codebase is a `build-into:` folder - the person's application, built on in place (place.ts). */
  buildInto?: boolean;
  /** The rest of the specification, as the coding agent had it: `<future>`. */
  future?: FutureSpec;
  /** The scenarios, as the coding agent had them: `<scenarios>`. */
  scenarios?: ScenarioContext[];
}): string {
  const { specifications } = input;
  const functionalities = specifications[FUNCTIONAL_REQUIREMENTS] ?? [];
  const required = input.required ?? [];
  const future = futureBlock(input.future, input.moduleName);
  const scenarios = scenariosSection(input.scenarios, input.moduleName);
  return [
    specPrimer({ testReqs: false, context: future !== null || scenarios !== null }),
    "",
    moduleSection(DEFINITIONS, specifications[DEFINITIONS] ?? [], input.moduleName, input.modules),
    moduleSection(NON_FUNCTIONAL_REQUIREMENTS, specifications[NON_FUNCTIONAL_REQUIREMENTS] ?? [], input.moduleName, input.modules),
    alreadyImplemented(input.moduleName, functionalities, input.funcIds, required),
    // What came from the base folder is the codebase's start, not this work: kept, it is neither scope crept in nor left over.
    ...(input.base !== undefined
      ? [
          baseFolderBlock(input.base),
          renderPrompt("regenerate/reviewed-base-folder"),
        ]
      : []),
    "<new in this work>",
    specChangeBlock(input.change ?? "(the change is not known)"),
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
export function specChangeBlock(change: string, scenarios = false): string {
  const raw = /^diff --git |^@@ |^[+-]{3} /m.test(change);
  const shown = raw && !scenarios ? withoutTestPlainFiles(change) : change;
  return `<spec change>\n${raw ? `${renderPrompt("regenerate/raw-change-note", { scenarios })}\n\n` : ""}${shown.trim()}\n</spec change>`;
}

/** The sections as the change is told, in the order a spec has them. Test reqs are the conformance tests', not the code's. */
const CHANGE_SECTIONS: Array<{ key: string; title: string }> = [
  { key: DEFINITIONS, title: "definitions" },
  { key: NON_FUNCTIONAL_REQUIREMENTS, title: "implementation reqs" },
  { key: FUNCTIONAL_REQUIREMENTS, title: "functional specs" },
  { key: "required functional specs", title: "functional specs of the modules this one requires" },
];

/** A changed item's text: its markdown - a functional spec's body, named above it - and its scenarios under it, where the tree has them. */
function itemText(serialized: string | undefined): string {
  if (serialized === undefined) return "";
  let item: unknown;
  try {
    item = JSON.parse(serialized);
  } catch {
    return serialized;
  }
  if (typeof item === "string") return item;
  const { markdown, [CONFORMANCE_TESTS]: conformance, [ACCEPTANCE_TESTS]: acceptance } = (item ?? {}) as { markdown?: string; [key: string]: unknown };
  type Scenario = { id?: string; text?: string };
  return [markdown ?? JSON.stringify(item), ...scenarioLines("conformance tests", conformance as Scenario[] | undefined), ...scenarioLines("acceptance tests", acceptance as Scenario[] | undefined)].join("\n");
}

const indent = (text: string, by: string) => text.split("\n").map((line) => `${by}${line}`).join("\n");

/** A changed item, read back: undefined when its line is not one. */
const parsed = (serialized: string | undefined): unknown => {
  try {
    return serialized === undefined ? undefined : JSON.parse(serialized);
  } catch {
    return undefined;
  }
};

/**
 * A spec change as an agent reads it: section by section, what was added, what changed - before and now - and what
 * was removed. A definition taken out and put back reworded, or moved, is one change to it, not two. Every item is
 * named so no other module's can be meant: a functional spec by its module and func-id, and a definition or req of a
 * module below by its module; `moduleName` is the module whose codebase it is - whose own items carry no module.
 */
export function describeSpecChange(changes: SpecChange[], moduleName?: string): string {
  const conceptOf = (text: string) => /^-\s+(:[^:\s]+:)/.exec(text)?.[1];
  const blocks: string[] = [];
  const known = new Set(CHANGE_SECTIONS.map((section) => section.key));
  const sections = [...CHANGE_SECTIONS, ...[...new Set(changes.map((change) => change.section))].filter((key) => !known.has(key) && key !== TEST_REQUIREMENTS).map((key) => ({ key, title: sectionTag(key) }))];
  for (const { key, title } of sections) {
    const here = changes.filter((change) => change.section === key);
    if (here.length === 0) continue;
    /** Which item it is: a functional spec by its module and func-id, a definition by its concept, and one of a module below with that module. */
    const labelOf = (change: SpecChange, line: string | undefined): string => {
      const item = parsed(line) as { module?: string; id?: string } | undefined;
      const below = item?.module !== undefined && item.module !== moduleName ? ` of module \`${item.module}\`` : "";
      if (key === FUNCTIONAL_REQUIREMENTS) return moduleName !== undefined ? functionalityOf(item?.id ?? "", moduleName) : `functional spec \`${item?.id ?? ""}\``;
      if (key === REQUIRED_FUNCTIONAL_SPECS) return item?.module !== undefined && item.id !== undefined ? functionalityOf(item.id, item.module) : `functional spec \`${item?.id ?? ""}\`${below}`;
      if (key === DEFINITIONS) return `${conceptOf(itemText(line)) ?? `item ${change.position}`}${below}`;
      return `item ${change.position}${below}`;
    };
    /** Whether an added or removed item is named above its text: a functional spec always, anything else of a module below. */
    const named = (line: string | undefined) =>
      key === FUNCTIONAL_REQUIREMENTS || key === REQUIRED_FUNCTIONAL_SPECS || (() => {
        const item = parsed(line) as { module?: string } | undefined;
        return item?.module !== undefined && item.module !== moduleName;
      })();
    const changed: Array<{ label: string; before: string; after: string; resources?: string[] }> = [];
    // A definition "changed" into another concept is one removed and another added: a definition is itself by its concept.
    const split = here.flatMap((change): SpecChange[] =>
      key === DEFINITIONS && change.kind === "change" && conceptOf(itemText(change.before)) !== conceptOf(itemText(change.after))
        ? [{ ...change, kind: "remove", after: undefined }, { ...change, kind: "add", before: undefined }]
        : [change],
    );
    let added = split.filter((change) => change.kind === "add");
    let removed = split.filter((change) => change.kind === "remove");
    // Marked to regenerate again: built, and regenerated again - what it says now, and what it said, where that changed too.
    const again = split.filter((change) => change.kind === "change" && marksRegenerateAgain(parsed(change.before)));
    for (const change of split.filter((item) => item.kind === "change" && !again.includes(item))) {
      const label = labelOf(change, change.after);
      const resources = resourcesChanged(change.before, change.after).map((resource) => resource.target);
      changed.push({ label, before: itemText(change.before), after: itemText(change.after), ...(resources.length > 0 ? { resources } : {}) });
    }
    // A definition removed and added again under the same concept is that definition changed.
    if (key === DEFINITIONS) {
      for (const out of [...removed]) {
        const concept = conceptOf(itemText(out.before));
        const back = concept === undefined ? undefined : added.find((change) => conceptOf(itemText(change.after)) === concept);
        if (back === undefined) continue;
        removed = removed.filter((change) => change !== out);
        added = added.filter((change) => change !== back);
        if (itemText(out.before) !== itemText(back.after)) changed.push({ label: labelOf(back, back.after), before: itemText(out.before), after: itemText(back.after) });
      }
    }
    const counts = [
      added.length > 0 ? `${added.length} added` : "",
      changed.length > 0 ? `${changed.length} changed` : "",
      again.length > 0 ? `${again.length} to regenerate again` : "",
      removed.length > 0 ? `${removed.length} removed` : "",
    ].filter(Boolean);
    if (counts.length === 0) continue;
    const lines = [`<${title} change="${counts.join(", ")}">`];
    if (changed.length > 0) {
      lines.push("Changed:");
      for (const change of changed) {
        // What a file it links holds changed: said, since its text may read as it did.
        const held = change.resources?.map((target) => `    ${renderPrompt("regenerate/resource-changed", { target })}`) ?? [];
        if (change.before === change.after && held.length > 0) lines.push(`  ${change.label}`, "    its text is as it was:", indent(change.after, "      "), ...held);
        else lines.push(`  ${change.label}`, "    before:", indent(change.before, "      "), "    now:", indent(change.after, "      "), ...held);
      }
    }
    if (again.length > 0) {
      lines.push("To regenerate again - built already, and regenerated again:");
      for (const change of again) {
        const label = labelOf(change, change.after);
        if (itemText(change.before) === itemText(change.after)) lines.push(`  ${label}:`, indent(itemText(change.after), "    "));
        else lines.push(`  ${label}`, "    before:", indent(itemText(change.before), "      "), "    now:", indent(itemText(change.after), "      "));
      }
    }
    if (added.length > 0) {
      lines.push("Added:");
      for (const change of added) {
        if (named(change.after)) lines.push(`  ${labelOf(change, change.after)}:`);
        lines.push(indent(itemText(change.after), "  "));
      }
    }
    if (removed.length > 0) {
      lines.push("Removed:");
      for (const change of removed) {
        if (named(change.before)) lines.push(`  ${labelOf(change, change.before)}:`);
        lines.push(indent(itemText(change.before), "  "));
      }
    }
    lines.push(`</${title}>`);
    blocks.push(lines.join("\n"));
  }
  return blocks.length > 0 ? blocks.join("\n\n") : renderPrompt("regenerate/spec-change-nothing");
}

/**
 * Build the prompt for rendering a change to the specs.
 *
 * The change is given as the person made it - a diff of the .plain files - and the specs as
 * they stand after it come with it, so the agent has both what moved and what it must add up
 * to. Additions, changes and removals, in any section, are one task: make the code match.
 */
export function buildSpecDiffPrompt(input: SpecDiffPromptInput): string {
  const { specifications } = input;
  const all = [
    ...input.required,
    ...specifications[FUNCTIONAL_REQUIREMENTS].map((spec, index) => ({
      module: input.moduleName,
      funcId: input.funcIds[index] ?? "",
      spec,
    })),
  ];
  const future = futureBlock(input.future, input.moduleName);
  const scenarios = scenariosSection(input.scenarios, input.moduleName);
  const spec = [
    moduleSection(DEFINITIONS, specifications[DEFINITIONS], input.moduleName, input.modules),
    moduleSection(NON_FUNCTIONAL_REQUIREMENTS, specifications[NON_FUNCTIONAL_REQUIREMENTS], input.moduleName, input.modules),
    all.length === 0 ? null : `<already implemented>\n${functionalitiesByModule(all, input.moduleName, "implemented")}\n</already implemented>`,
    input.codebase ? `<codebase>\n${input.codebase}\n</codebase>` : null,
    baseFolderBlock(input.base),
    input.takenOut !== undefined ? renderPrompt("regenerate/taken-out", { map: input.takenOut }).trim() : null,
    input.codeMap !== undefined ? codeMapBlock(input.codeMap, touchedKeys(input.cases, input.moduleName, ["patch", "again", "delete"])) : null,
    linkedResourcesSection(input.linkedResources),
    input.changes !== undefined && input.changes.length > 0
      ? specChangeBlock(describeSpecChange(input.changes, input.moduleName))
      : `<spec change>\n${renderPrompt("regenerate/raw-change-note", { scenarios: false })}\n\n${withoutTestPlainFiles(input.diff).trim()}\n</spec change>`,
    future,
    scenarios,
  ];
  return renderPrompt("regenerate/coding-agent", {
    testReqs: false,
    context: future !== null || scenarios !== null,
    module: input.moduleName,
    empty: input.empty,
    fromBase: input.base !== undefined && input.funcIds.length === 0 && input.required.length === 0,
    // A folder built into that holds the person's application: what is there is theirs, not built from the specification.
    inPlace: input.buildInto === true && !input.empty && input.funcIds.length === 0 && input.required.length === 0,
    implemented: specifications[DEFINITIONS].length + specifications[NON_FUNCTIONAL_REQUIREMENTS].length + all.length > 0,
    // With work after this change, this change is not the whole specification, even when nothing is built yet.
    future: future !== null,
    scenarios: scenarios !== null,
    spec: spec.filter((part): part is string => part !== null).join("\n"),
    byCase: input.cases !== undefined,
    cases: input.cases !== undefined ? codeCasesBlock(input.cases, input.base !== undefined, input.buildInto === true && !input.empty).join("\n") : "",
    base: input.base !== undefined,
    buildInto: input.buildInto === true,
    codebaseMap: Boolean(input.codebase),
    writesTests: input.cases?.mechanical !== true,
  });
}

export interface ConformancePromptInput {
  /** What the job does to each functional spec (work.ts): the agent is told case by case. Not given: in general. */
  cases?: JobCases;
  moduleName: string;
  /** The functional spec under test, by its func-id; for a spec change, the last there is - none before the first is written. */
  funcId?: string;
  specifications: Specifications;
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
  /** For a spec change: the functional specs it touches, with their scenarios - each carried out and labelled. */
  touched?: TestedSpec[];
  /** Tests already in the conformance directory, from an earlier version of the spec. */
  existingTests?: string[];
  /** Functional specs of the modules this one requires, transitively. */
  required?: RequiredSpec[];
  /**
   * A change to the specs, as a diff, instead of one functionality: the tests are brought in
   * line with the specs as they stand after it.
   */
  diff?: string;
  /** The module each definition and req belongs to: see `sectionModules`. */
  modules?: SectionModules;
  /** Where the code of the codebase's functional specs is (code-map.ts), shown as `<code map>`: see `codeMapBlock`. */
  codeMap?: CodeMap;
}

/**
 * Build the prompt for the conformance agent: one agent writes the conformance tests and makes the code pass them.
 *
 * The tests are black box: they invoke the built functionality from outside and check it does what the specification
 * says. The agent reads the code for how it is reached, and changes it where a test shows it does not do what the
 * specification says - but the prompt leads with the specification, because a test written from the code can only
 * ever agree with it.
 */
export function buildConformancePrompt(input: ConformancePromptInput): string {
  const { specifications } = input;
  const functionalities = specifications[FUNCTIONAL_REQUIREMENTS];
  const forChange = input.diff !== undefined;
  const target = functionalities[functionalities.length - 1];
  if (target === undefined && !forChange) throw new Error(`Functional spec ${input.funcId} has no specification text.`);

  const spec = [
    moduleSection(DEFINITIONS, specifications[DEFINITIONS], input.moduleName, input.modules),
    moduleSection(NON_FUNCTIONAL_REQUIREMENTS, specifications[NON_FUNCTIONAL_REQUIREMENTS], input.moduleName, input.modules),
    moduleSection(TEST_REQUIREMENTS, specifications[TEST_REQUIREMENTS], input.moduleName, input.modules),
    // Context, not the subject: what this functionality can rely on already existing - a
    // user registered before one logs in - so its tests can set that up through the same
    // public entry points. Only the functionality below is under test. For a diff, every
    // functionality is the spec as it now stands.
    alreadyImplemented(input.moduleName, input.diff !== undefined ? functionalities : functionalities.slice(0, -1), input.funcIds, input.required ?? []),
    // What came from the base folder the codebase started from: a fix of the code keeps it.
    baseFolderBlock(input.base),
    // Where the code is: what the tests reach, and what a failing test may show wrong.
    input.codeMap !== undefined
      ? codeMapBlock(input.codeMap, forChange ? touchedKeys(input.cases, input.moduleName, ["add", "patch", "again", "delete"]) : [specKey(input.moduleName, input.funcId ?? "")])
      : null,
    linkedResourcesSection(input.linkedResources),
    input.diff !== undefined
      ? specChangeBlock(input.diff, true)
      : `<functionality module="${input.moduleName}" id="${input.funcId}">\n${target}\n</functionality>`,
    input.diff !== undefined
      ? touchedScenarios(input.moduleName, input.touched ?? [])
      : scenariosBlock(input.moduleName, [{ funcId: input.funcId!, conformance: specifications[CONFORMANCE_TESTS] ?? [], acceptance: specifications[ACCEPTANCE_TESTS] ?? [] }]),
    `<files in the build>\n${input.manifest.join("\n")}\n</files in the build>`,
    input.existingTests && input.existingTests.length > 0 ? renderPrompt("regenerate/conformance-tests-here", { tests: input.existingTests.join("\n") }) : null,
  ];
  // What the tests are, and how they are labelled (see test-kinds.ts): for a spec change, the functional specs it touches.
  const labelled = forChange ? "<func-id>" : input.funcId!;
  return renderPrompt("regenerate/conformance-agent", {
    testReqs: true,
    context: false,
    module: input.moduleName,
    codeDir: input.codeDir,
    spec: spec.filter((part): part is string => part !== null).join("\n"),
    forChange,
    byCase: forChange && input.cases !== undefined,
    cases: forChange && input.cases !== undefined ? conformanceCasesBlock(input.cases, input.moduleName).join("\n") : "",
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
    specs.flatMap((spec) => scenariosOf(spec).filter((scenario) => scenario.kind === name).map((scenario) => scenarioText(spec.module ?? module, spec.funcId, scenario)));
  const conformance = kind("conformance");
  const acceptance = kind("acceptance");
  const blocks = [
    ...(conformance.length > 0 ? [`<conformance tests>\n${conformance.join("\n\n")}\n</conformance tests>`] : []),
    ...(acceptance.length > 0 ? [`<acceptance tests>\n${acceptance.join("\n\n")}\n</acceptance tests>`] : []),
  ];
  return blocks.length > 0 ? blocks.join("\n\n") : null;
}

/** For a spec change: the scenarios of the functional specs it touches - each carried out, and labelled as it is here. */
function touchedScenarios(module: string, touched: TestedSpec[]): string | null {
  const block = scenariosBlock(module, touched);
  if (block === null) return null;
  return renderPrompt("regenerate/touched-scenarios", { scenarios: block });
}
