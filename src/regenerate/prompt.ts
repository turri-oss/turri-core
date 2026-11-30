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
  return [
    "<how to read the specification>",
    "The specification is written in ***plain. It reaches you in tags, one for each section, and every section is called",
    "by its tag's name wherever this prompt mentions it:",
    "- <definitions>: the concepts the rest of the specification uses, each written :LikeThis:. Wherever such a term",
    "  appears, it means exactly what its definition says.",
    "- <implementation reqs>: how the system is built and the constraints it meets - language, frameworks, storage,",
    "  conventions, how the unit tests are written. They say how, not what the system does, and they bind the whole",
    "  codebase: every functionality, not just the one at hand.",
    options.testReqs
      ? "- <test reqs>: how the conformance tests are written and run."
      : "- <test reqs>: how the conformance tests are written and run. They are not given to you: the conformance tests\n" +
        "  are written apart from the code, from the specification.",
    "- <functional specs>: what the system does, one functionality at a time, in order, each built on the ones before",
    '  it. Each functional spec is a <functionality module="..." id="...">, its id the func-id it has in its module; those',
    "  in <already implemented> are in the code.",
    "- Modules: a ***plain specification is split into modules, each a .plain file of its own. Modules are how the",
    "  specification is written, in ***plain's own syntax - not how the code is laid out. A module can require others:",
    "  it is built on their code, in one codebase with them, so the codebase holds their definitions, implementation",
    "  reqs and functionalities as well as its own. A module can also import others: those hold only definitions and",
    "  reqs - shared ones, never functional specs or code of their own - and what a module imports is its own. Every",
    "  section reaches you grouped under the module each item belongs to - <module name=\"...\">, the modules in the",
    "  order they are built on one another, the current one marked role=\"current\". A func-id is unique only in its",
    "  module, so a functional spec is always given with its module and its func-id there, `<module>:<func-id>`:",
    "  `base:export` and `app:export` are two different functionalities.",
    "- You work only in the codebase of the current module: it is all you can reach, and it already holds the code of",
    "  every module it requires. Organise and write the code as the <implementation reqs> say - its layout, its",
    "  structure, its conventions - never by the ***plain modules: they say where the specification puts an item,",
    "  not where its code goes.",
    ...(options.testReqs
      ? [
          "- <conformance tests> and <acceptance tests>: under a functional spec, its scenarios, each under its",
          "  `# <scenario-id>`: what its conformance tests check, and the checks its implementation must pass end to end.",
          "  They carry the same authority as the functional spec itself.",
        ]
      : []),
    "- <linked resources>: files the specification refers to as `[resource]name`. They are part of the specification.",
    "  A linked resource is not in your workspace. When the code needs what one holds while it runs - a schema it",
    "  validates against, a version it reports - it keeps exactly one copy, at the path its code-copy names in the",
    "  codebase (or where the <implementation reqs> put such files), and reads it from there; otherwise it copies none.",
    "  copy_resource makes that copy, whole and byte for byte - never type a resource out. A long one is shown cut",
    "  short: copy it to read the whole of it. A resource that is code - a source file or a build manifest, with no",
    "  code-copy - is code that lives elsewhere, linked so you know what your code plugs into: build on it as the",
    "  specification says, and never copy it, nor recreate it or what it belongs to.",
    "  An image among them is attached to your first message, numbered in the order they are listed: look at it.",
    "  One marked in-codebase is in your codebase already, at that path - it came from the base folder: use it from",
    "  there, and never copy it or make another.",
    "- <spec change>: a change to the specification, section by section, each section in its own tag - what it adds,",
    "  what it changes (before and now), and what it removes.",
    ...(options.context === true
      ? [
          "- <future>: the rest of the specification as it stands now, to the last module to be built on this one: its",
          "  <definitions>, <implementation reqs> and <functional specs> still to be implemented after this change, in",
          "  this module and in the modules to be built on its code, each section grouped by module as the rest are. It is",
          "  the specification, not a plan: what is built next, and in what order, may change. None of it is built now,",
          "  and none of it holds yet: it is there so the code is built knowing where it is going.",
          "- <scenarios>: under a functional spec, its conformance and acceptance scenarios, each under its",
          "  `# <scenario-id>`: the checks the conformance tests - black box, written apart from the code - make of it,",
          "  end to end. They are examples of what the functional spec says, with the same authority: the inputs, outputs,",
          "  messages and formats it expects. They are not unit tests: no unit test carries one out.",
        ]
      : []),
    "",
    "Predefined concepts - used in every specification without being defined in it:",
    "- :Implementation: - the system that implements :plainFunctionality:.",
    "- :plainImplementationCode: - the code of :Implementation:.",
    "- :UnitTests: - the unit tests of individual parts of :plainImplementationCode:, written with the code.",
    "- :ConformanceTests: - black-box tests that check :plainImplementationCode: conforms to :plainFunctionality:,",
    "  written apart from it and following :plainTestReqs:.",
    "- :AcceptanceTest: - one acceptance test: how some aspect of :plainImplementationCode: must be checked against",
    "  the specification. :AcceptanceTests: are a functional spec's collection of them.",
    "- :plainDefinitions:, :plainImplementationReqs:, :plainFunctionality:, :plainTestReqs: - how the specification's own",
    "  text names <definitions>, <implementation reqs>, <functional specs> and <test reqs>.",
    'So "- :Implementation: uses FastAPI." is an implementation req on the whole system, and "- :UnitTests: use',
    'pytest." says how the unit tests are written.',
    "</how to read the specification>",
    "",
  ].join("\n");
}

/**
 * How a failure is fixed without being hidden - for every agent that fixes code or tests. The
 * point of a failing test is the failure: a fix that makes it go away without making the software
 * right leaves the defect in, and the test unable to catch it again.
 */
export const INTEGRITY_RULES = [
  "- Fix the real cause of a failure. Never change test data or an expected value just so a test passes, never",
  "  mock or stub the system under test to hide a failure, and never skip, suppress or silence a failing test -",
  "  a known issue included: it keeps failing until the software does what the specification says.",
  "- A partial fix that makes real progress - a syntax error, a configuration problem, a test that could not run",
  "  at all - is fine, and so is adding diagnostic logging to find the cause.",
  "- Never make the code behave differently when a test runs it - for a test's input, name, id or environment -",
  "  than it would for anyone else.",
];

/**
 * How a failure is fixed - for every agent sent back with one: understand it, reproduce it, fix the
 * cause, check the fix the way the harness will. A fix made from the last line of the output alone
 * fixes the symptom, if anything, and comes back next round.
 */
export function fixMethod(options: { what: "unit tests" | "conformance tests"; fixes: "code" | "tests" | "code or tests"; runTool: string }): string[] {
  const runOne =
    options.what === "unit tests"
      ? "run just that test with bash - one file, one case - and watch it fail the same way"
      : `run it with ${options.runTool} and watch it fail the same way - the output names the failing test`;
  const where =
    options.fixes === "code"
      ? "code - and the test, to see exactly what it does and expects"
      : options.fixes === "tests"
        ? "test - and the code, to see how it is reached"
        : "test and in the code it reaches - what the test does and expects, and what the code does";
  const held =
    options.fixes === "code"
      ? "   Hold what the code does against what the specification says. Say to yourself what the root cause is before"
      : options.fixes === "tests"
        ? "   Hold what the test asserts against what the specification says. Say to yourself what the root cause is before"
        : "   Hold both against what the specification says: a test that asserts what it does not say is wrong, and so is code\n" +
          "   that does not do what it says - when both could be, it is the test. Say to yourself what the root cause is before";
  const fix =
    options.fixes === "code or tests"
      ? "4. Fix the cause where it is: correct a test to what the specification says, or make the code do it - and keep the\n   code's unit tests passing with run_unit_tests. One cause at a time."
      : `4. Fix the cause, in the ${options.fixes}: the change that makes ${options.fixes === "code" ? "the code do" : "the test check"} what the specification says. One cause at a time.`;
  return [
    "Work through it in order:",
    `1. Understand the failure. Which ${options.what === "unit tests" ? "test" : "conformance test"} failed, what it expected and what it got, and the exact error`,
    "   with its whole trace and every cause it names. When the output is cut, the whole of it is in the file the cut",
    "   names: read it. Don't go on the last line alone.",
    `2. Find where it comes from. Read the lines the trace points at, in the ${where}.`,
    held,
    "   you change anything - not the symptom: the null behind the exception, the wrong path behind the 404.",
    `3. Reproduce it: ${runOne}. A failure you cannot reproduce, you cannot`,
    "   know you fixed. If it does not fail, find out why before you change anything.",
    fix,
    `5. Check the fix: run the failing test again and see it pass, then the whole suite with ${options.runTool}. A fix`,
    "   that breaks another test is not a fix. If it still fails, go back to 1 with the new output:",
    "   it may be the next cause, now that this one is out of the way.",
    "6. Leave in your notes what the cause was and what fixed it, in a line, for whoever meets it next.",
  ];
}

/**
 * Why something failed is never lost - for every agent that writes or fixes code. A failure answered
 * with a bare "failed" and logged nowhere leaves whoever has to fix it guessing, round after round.
 */
export const ERROR_CAUSE_RULES = [
  "- Never lose why something failed. Where the code catches an error and turns it into a response, a status, a",
  "  result or a retry, it logs the error with its whole trace, and what it hands on names the cause - never a bare",
  "  \"failed\" or \"error\" in its place, unless the specification says what it answers. A call to another",
  "  service that fails says what was called - the method and the address - and what came back: the status and",
  "  the body. Never a secret: no password, key or token in a log or a message.",
];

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
  // A text resource has one home in the codebase, should the code need it: its path, made relative to the codebase.
  const rendered = resources.map(
    (resource) =>
      `<resource name="${resource.text}" path="${resource.target}"${resource.image !== undefined ? ` type="${resource.image.mimeType}"` : ""}${resource.inCodebase !== undefined ? ` in-codebase="${resource.inCodebase}"` : resource.image !== undefined ? "" : isCodeResource(resource.target) ? ' kind="code"' : ` code-copy="${codeCopyOf(resource.target)}"`}>\n${resource.content}\n</resource>`,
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
  return [
    `<base folder name="${base.folder}">`,
    `This codebase started from a copy of the base folder ${base.folder}. Whatever it holds - code to build on, files to`,
    "use, or both - the specification may refer to, in words or by linking into it. These files came from it, and are here still:",
    ...shown.map((file) => `- ${file}`),
    ...(more > 0 ? [`- ... and ${more} more`] : []),
    "</base folder>",
  ].join("\n");
}

/** The rule for what came from the base folder, for an agent that changes the code: it stays, used where it is. */
export const BASE_FOLDER_RULES = [
  "- What came from the base folder stays, used where it is, unless a functional spec asks otherwise: code in it is",
  "  built on - its structure, conventions and tests kept, its tests passing - and a file in it is used from its path,",
  "  never copied, moved or made again.",
];

/**
 * What the coding agent does with the scenarios it is shown: builds the code to them, and never writes one as a test -
 * they are the conformance tests', written apart from the code.
 */
export const SCENARIO_RULES = [
  "- The scenarios are the conformance tests', written apart from the code, black box: never write a scenario out as a",
  "  unit test, and write no conformance test. Your unit tests test the parts of the code, from what the functional",
  "  specs say.",
];

/** How to work, for any agent writing code in this codebase from a spec. `mechanical`: the job writes no new tests. */
function workingRules(hasCodebase: boolean, mechanical = false): string[] {
  return [
    ...(hasCodebase
      ? [
          "- The <codebase> map is exact - the harness wrote it from the files. Start from it: open the",
          "  files this functionality touches instead of listing or searching the whole directory.",
        ]
      : []),
    ...(mechanical ? [] : ["- Write the implementation first, then unit tests covering it.", "- Your tests are unit tests, in the code."]),
    "- Honour every implementation req.",
    "- Keep the build's identity as it is: its name, coordinates, version, package and main class. Change one only",
    "  when the specification asks you to - other builds and the conformance tests point at them.",
    // How the tests are run, and which run counts, is the testing scripts' note (test-scripts.ts); how a failure is
    // fixed, INTEGRITY_RULES. What is the coder's alone: which tests it may remove.
    "- A test may be removed only when it asserts nothing meaningful - one from an earlier functionality too - and",
    "  you say which test and why.",
    ...INTEGRITY_RULES,
    ...ERROR_CAUSE_RULES,
  ];
}

export interface SpecDiffPromptInput {
  moduleName: string;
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
          "What came from the base folder is not this work's: a file from it that no functional spec names is kept as it is -",
          "not scope crept in, nor something left to clean up. A change to it, or its removal, that no functional spec asks for is.",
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
 * Said above a spec change given as the raw diff of the .plain files - when it could not be told section by section:
 * the one place an agent meets the files' own headings, so it is told which tag each is.
 */
const RAW_CHANGE_NOTE =
  "The change could not be told section by section, so it is the diff of the .plain files, as the person made it. There,\n" +
  "each section is headed by its name in stars: ***definitions*** is <definitions>, ***implementation reqs*** is\n" +
  "<implementation reqs>, ***test reqs*** is <test reqs>, and ***functional specs*** is <functional specs>, where each\n" +
  "functional spec is a `# <func-id>` heading and its text under it.";

/** The same, for a conformance agent: a functional spec's scenarios are in a test plain file of their own. */
const RAW_CHANGE_NOTE_SCENARIOS =
  `${RAW_CHANGE_NOTE}\nA test plain file - tests/<module>/<func-id>.plain, its module: and func_id: at its top - holds one functional\n` +
  "spec's scenarios: ***conformance tests*** is its <conformance tests> and ***acceptance tests*** its <acceptance tests>,\n" +
  "each scenario a `# <scenario-id>` heading and its text.";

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
  return `<spec change>\n${raw ? `${scenarios ? RAW_CHANGE_NOTE_SCENARIOS : RAW_CHANGE_NOTE}\n\n` : ""}${shown.trim()}\n</spec change>`;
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
        const held = change.resources?.map((target) => `    what ${target} holds changed - it is in <linked resources> as it is now: make the code match it`) ?? [];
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
  return blocks.length > 0 ? blocks.join("\n\n") : "Nothing the code is built from changes: the change is only in how the specs are laid out, or in the test reqs.";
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
  // With work after this change, this change is not the whole specification, even when nothing is built yet.
  const whole = future === null ? ", and the change is the whole specification" : "";
  const implemented =
    specifications[DEFINITIONS].length + specifications[NON_FUNCTIONAL_REQUIREMENTS].length + all.length > 0
      ? ["1. Implemented so far - what the code is built from: <definitions>, <implementation reqs> and the functional", "   specs in <already implemented>."]
      : ["1. Implemented so far - nothing yet."];
  const parts: Array<string | null> = [
    specPrimer({ testReqs: false, context: future !== null || scenarios !== null }),
    `You are changing the \`${input.moduleName}\` codebase to match a change in its specification.`,
    "",
    input.empty
      ? `Nothing is built yet: the working directory is empty${whole}.`
      : input.base !== undefined && input.funcIds.length === 0 && input.required.length === 0
        ? `Nothing is built from the specification yet: the working directory holds what the base folder had (<base folder> below)${whole}.`
        : "The working directory holds the code built so far, from the specs below - the specs before the change.",
    `The specification reaches you in ${future !== null ? "three parts" : "two parts"}, kept apart:`,
    ...implemented,
    "2. To implement now - <spec change>: the change to it, section by section. The specification with the change",
    "   applied is what the code has to do once you are done. Your task is to apply the change to the code - everything",
    "   it adds, changes and removes - and nothing else.",
    ...(future !== null
      ? [
          "3. The future - <future>: the rest of the specification, to the last module to be built on this one - what is",
          "   still to be implemented after your change, in this module and in the modules to be built on its code. It is",
          "   not your task: build none of it now. It is there so you know where the code is going: build what your change",
          "   asks for so that it can grow there, rather than in a way it will have to be rebuilt for.",
        ]
      : []),
    ...(scenarios !== null
      ? [
          "<scenarios> has the scenarios of the functional specs, each marked with the part its functional spec is in:",
          "implemented, now or future. They are there for what they tell of the functional specs: make the code do what",
          "the scenarios of the functional specs you build or change expect.",
        ]
      : []),
    "",
    moduleSection(DEFINITIONS, specifications[DEFINITIONS], input.moduleName, input.modules),
    moduleSection(NON_FUNCTIONAL_REQUIREMENTS, specifications[NON_FUNCTIONAL_REQUIREMENTS], input.moduleName, input.modules),
    all.length === 0 ? null : `<already implemented>\n${functionalitiesByModule(all, input.moduleName, "implemented")}\n</already implemented>`,
    input.codebase ? `<codebase>\n${input.codebase}\n</codebase>` : null,
    baseFolderBlock(input.base),
    linkedResourcesSection(input.linkedResources),
    input.changes !== undefined && input.changes.length > 0
      ? specChangeBlock(describeSpecChange(input.changes, input.moduleName))
      : `<spec change>\n${RAW_CHANGE_NOTE}\n\n${withoutTestPlainFiles(input.diff).trim()}\n</spec change>`,
    future,
    scenarios,
    "",
    ...(input.cases !== undefined
      ? codeCasesBlock(input.cases, input.base !== undefined)
      : [
          "- Implement what the change adds. Update what it changes. Remove what it removes - its code and its",
          "  unit tests - where nothing that remains still needs it.",
          "- A change to a definition or an implementation req reaches every functional spec that relies on it. Follow it there.",
        ]),
    "- Everything the change does not touch must keep working, and its tests passing.",
    ...(future !== null
      ? [
          "- Build nothing of <future>: no code, stub, placeholder or test for it. None of it holds yet - its definitions",
          "  and implementation reqs included - and a file only it links is not in <linked resources>.",
        ]
      : []),
    ...(scenarios !== null ? SCENARIO_RULES : []),
    ...(input.base !== undefined ? BASE_FOLDER_RULES : []),
    ...workingRules(Boolean(input.codebase), input.cases?.mechanical === true),
  ];
  return parts.filter((part): part is string => part !== null).join("\n");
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

  const parts: Array<string | null> = [
    specPrimer({ testReqs: true }),
    `You are the conformance agent of the \`${input.moduleName}\` specification: you write its conformance tests, and you`,
    "make its code pass them.",
    "",
    "Conformance tests are black box. They invoke the built functionality from the outside -",
    "running its executable, calling its API or importing its public entry point, as the test reqs say - and check",
    "that it behaves as the specification says.",
    "",
    `The tests are yours, in your working directory, the module's tests folder. So is the code, in ${input.codeDir}: your`,
    "file tools and your shell read and write both. Read the code to see how the software is reached - its routes,",
    "commands, names, build files, how it starts - never for what it should do: that comes from the specification and",
    "its scenarios. A test that asserts what the code happens to do agrees with the code by construction and can never",
    "catch it being wrong - which is the only thing these tests are for. Every assertion comes from the scenarios and the",
    "specification. Where the code and the specification disagree, the test follows the specification, and you fix the",
    "code.",
    "The conformance testing script at the top of this prompt is how your tests are built and run: read what it builds",
    "or installs before your tests run, and so what they can depend on or start to reach the software. Write the tests'",
    "own build - its dependencies, how it starts the software - to fit that script, and take the code's exact name,",
    "coordinates and version from its own build files, never from a folder or module name.",
    "",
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
  ];

  const resources = linkedResourcesSection(input.linkedResources);
  if (resources !== null) parts.push(resources);

  parts.push(
    input.diff !== undefined
      ? specChangeBlock(input.diff, true)
      : `<functionality module="${input.moduleName}" id="${input.funcId}">\n${target}\n</functionality>`,
    input.diff !== undefined
      ? touchedScenarios(input.moduleName, input.touched ?? [])
      : scenariosBlock(input.moduleName, [{ funcId: input.funcId!, conformance: specifications[CONFORMANCE_TESTS] ?? [], acceptance: specifications[ACCEPTANCE_TESTS] ?? [] }]),
    `<files in the build>\n${input.manifest.join("\n")}\n</files in the build>`,
    input.existingTests && input.existingTests.length > 0
      ? [
          `<conformance tests already here>\n${input.existingTests.join("\n")}\n</conformance tests already here>`,
          "",
          "This directory holds the conformance tests of every functionality built so far - this module's",
          "and those of the modules it requires, copied up with their code. Tests for other functionalities",
          "must keep passing: leave them as they are. If tests for this functionality are among them, from an",
          "earlier version of the specification, bring them in line with its scenarios as they are now: a test for",
          "each scenario, and none for a scenario taken out.",
        ].join("\n")
      : null,
    "",
    ...(input.diff !== undefined
      ? [
          "The specs were changed as in <spec change>, and the code has been updated to match. Bring the",
          "conformance tests in line with the specs as they now stand - and the code, where a test shows it does not",
          "do what they say.",
          "",
          ...(input.cases !== undefined
            ? conformanceCasesBlock(input.cases, input.moduleName)
            : [
                "- Write tests for the scenarios the change adds, change the tests of the scenarios it changes, and remove",
                "  the tests of the scenarios it removes. Leave the tests of everything the change does not touch as they are.",
                "- Where the change is to a definition, an implementation req or the test reqs, adapt the tests there are",
                "  to it: write no test that is not a scenario's.",
              ]),
          "- A test is removed only because its scenario is gone, or no longer asks for what it checks. Say which, and why.",
        ]
      : [
          `Write conformance tests for ${functionalityOf(input.funcId!, input.moduleName)}.`,
          "",
          `- Test ${functionalityOf(input.funcId!, input.moduleName)} only. What is listed as already implemented is there to be`,
          "  used - to set up the state a test needs - not tested again.",
        ]),
    "- Write them in your working directory - the module's tests folder - and nowhere else: never in the",
    "  code folder, never beside the unit tests. That folder is the conformance suite; the harness runs it,",
    "  and nothing else, as one. When it runs, the tests are put together with a copy of the build, so refer",
    "  to the built files by the paths in <files in the build>, resolved against the current working",
    "  directory rather than against your test file's own location.",
    "- Organise the tests however suits them - files, folders, shared helpers. Make it clear which",
    forChange
      ? "  functionality a test covers, so its tests can be found and updated later."
      : `  functionality a test covers, so the tests of ${functionalityOf(input.funcId!, input.moduleName)} can be found and updated later.`,
    ...scenarioRules(input.moduleName, forChange ? undefined : input.funcId!),
    "- Test observable behaviour only: output, exit codes, files produced, values returned by the",
    "  public entry point. Never assert on internal names, private helpers or implementation detail.",
    "- <test reqs> say how conformance tests must be written and run. Follow them.",
    "- Run them however you like while you work - one file, one case, any configuration - with bash.",
    "  Before you finish, call run_conformance_tests: it runs the project's conformance testing script on",
    "  the whole suite exactly as the harness does to decide whether this is done, and that run is the",
    "  only one that counts. When a run's output is cut, the cut names the id the whole of it is kept as -",
    "  read it with read_output before you change anything.",
    "- When a test fails, work out against the specification what is wrong - the test or the code - and",
    "  fix that one. A test that misreads the specification is corrected. Code that does not do what the",
    `  specification says is fixed, in ${input.codeDir}; when both could be wrong, it is the test. A failure of`,
    "  the software itself - it does not build or start, or does what the specification says it must not - is",
    "  fixed in the code, never worked around in the tests: no mocking, no skipping, no changing what they",
    "  expect, no pointing them elsewhere.",
    "- The code's unit tests are kept passing: run them with run_unit_tests after you change the code. Where a",
    "  conformance test found what the unit tests missed, make it show in a unit test too. Write no conformance",
    "  test in the code folder, and remove a unit test only when it asserts nothing meaningful - saying which and why.",
    "- What the specification leaves open - a name, coordinates, a version, a path, a package, a port, a format - is",
    "  what the code already has: the tests follow it. Keep the build's identity as it is - its name, coordinates,",
    "  version, package and main class - unless the specification asks for another.",
    "- The testing scripts are fixed - you cannot change them: what the conformance testing script does with the",
    "  tests, the tests fit; what it needs of the build - a file it runs, a module it imports - the code provides.",
    "- When the specification itself cannot be met - two functional specs that cannot both hold, whatever the code",
    "  does - and the tests and the code both follow it, report it with report_spec_conflict, naming the two.",
    "  Never to get past a failure you have not understood.",
    ...(input.base !== undefined ? BASE_FOLDER_RULES : []),
    "- Never change a test so it agrees with code that contradicts the specification: the tests say what",
    "  the specification requires, and the code is what has to meet it.",
    "- Never delete, skip or weaken a test to get a pass. A test may be removed only when it asserts",
    "  nothing meaningful, and you must say which test and why.",
    ...INTEGRITY_RULES,
    ...ERROR_CAUSE_RULES,
    "- Every test fails explicitly - through an assertion or a raised error - when what it checks does not hold,",
    "  and its failure message says what was expected, what came back, and enough of the context to debug it",
    "  from: the failure output is all you, the next agent, and whoever looks at it with fresh eyes get.",
  );

  return parts.filter((part): part is string => part !== null).join("\n");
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
  return [
    "The scenarios of the functional specs the change touches, as they are now:",
    block,
    "Each of these is carried out by at least one test of its own, doing every step it lists and asserting every",
    "expectation it states, and labelled as it is here - bring the tests already there in line with the change.",
  ].join("\n");
}

/**
 * What the tests are, and how they are labelled (see test-kinds.ts): exactly the scenarios, at least one test each,
 * and nothing invented beside them. `funcId`: the functional spec under test; for a spec change, those it touches.
 */
function scenarioRules(module: string, funcId: string | undefined): string[] {
  const id = funcId ?? "<func-id>";
  return [
    "- The tests carry out the scenarios - those in <conformance tests> and <acceptance tests> - exactly: at least one",
    "  test for each, doing what it says and asserting what it expects. Write no test that is not a scenario's: no",
    "  edge case, error or behaviour of your own beyond them, however much the functional spec says - the scenarios",
    "  are what is tested.",
    `- Label each file with a comment at its top naming the functional spec it tests: "${conformanceLabel(module, id)}" -`,
    "  a file that tests several has one such line for each.",
    `- Label each test with a comment right above it naming the scenario it carries out: "${scenarioLabel("conformance", "<scenario-id>", module, id)}"`,
    `  or "${scenarioLabel("acceptance", "<scenario-id>", module, id)}".`,
  ];
}
