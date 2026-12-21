import type { BaseSpec } from "../codebase/index.ts";
import type { BuildingSpec } from "../context/index.ts";
import {
  type MarshalledPlainSource,
  mementoForFunction,
  getInheritedFunctionalSpecs,
  FUNCTIONAL_REQUIREMENTS,
  type MementoSections,
  DEFINITIONS,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_REQUIREMENTS,
  CONFORMANCE_TESTS,
  ACCEPTANCE_TESTS,
} from "../plain/index.ts";
import type { JobCases, TestedSpec } from "../plan/index.ts";
import { resolveBaseChain } from "../project/index.ts";
import { type SectionModules, functionalitiesByModule, section, moduleSection, scenariosBlock, mementoChangeBlock } from "../regenerate/index.ts";

/** Each module of the chain, by name, and its .plain file - for a conflict that crosses modules. */
export function plainFilesOf(plainFile: string, templateDirs: string[]): Map<string, string> {
  try {
    return new Map(resolveBaseChain(plainFile, templateDirs).map((entry) => [entry.moduleName, entry.plainFile]));
  } catch {
    return new Map();
  }
}

/**
 * The functionalities with scenarios a memento change touches - by the job's cases, else those whose functional spec, or one of
 * whose scenarios, has a line the change adds or removes - with their scenarios: what a ***plain diff's
 * conformance run labels, checks and reviews, as a functionality's run does for its one.
 */
export function touchedFunctionalities(tree: MarshalledPlainSource, funcIds: string[], diff: string, moduleName?: string, cases?: JobCases): TestedSpec[] {
  const tested = (funcId: string): TestedSpec | undefined => {
    const spec = testedSpecOf(mementoForFunction(tree, funcId)[0], funcId);
    return spec.conformance.length + spec.acceptance.length > 0 ? spec : undefined;
  };
  // The job's cases say which: what it adds, changes or regenerates again - the modules' below first, in the chain's
  // order, as the tip's suite holds their tests too, then the module's own.
  if (cases !== undefined) {
    const own = (touched: { module?: string }) => touched.module === undefined || touched.module === moduleName;
    const touched = [...cases.add, ...cases.patch, ...cases.again];
    const named = new Set(touched.filter(own).map((spec) => spec.funcId));
    const below = new Set(touched.filter((spec) => !own(spec)).map((spec) => `${spec.module}:${spec.funcId}`));
    const inherited = getInheritedFunctionalSpecs(tree)
      .filter((spec) => below.has(`${spec.module}:${spec.funcId}`) && spec.conformanceTests.length + spec.acceptanceTests.length > 0)
      .map((spec): TestedSpec => ({ funcId: spec.funcId, module: spec.module, conformance: spec.conformanceTests, acceptance: spec.acceptanceTests }));
    return [...inherited, ...funcIds.filter((funcId) => named.has(funcId)).flatMap((funcId) => tested(funcId) ?? [])];
  }
  // Else what the diff's lines touch: a functional spec's text, or one of its scenarios'.
  const bare = (line: string) => line.trim().replace(/^-\s+/, "").replace(/\s+/g, " ");
  const changed = new Set(
    diff
      .split("\n")
      .filter((line) => /^[+-]/.test(line) && !/^(\+\+\+|---)/.test(line))
      .map((line) => bare(line.slice(1)))
      .filter((line) => line.length > 12),
  );
  return funcIds.flatMap((funcId) => {
    const spec = tested(funcId);
    if (spec === undefined) return [];
    const text = mementoForFunction(tree, funcId)[0][FUNCTIONAL_REQUIREMENTS].at(-1) ?? "";
    const lines = [text, ...spec.conformance.map((scenario) => scenario.text), ...spec.acceptance.map((scenario) => scenario.text)]
      .flatMap((item) => item.split("\n"))
      .map(bare);
    return lines.some((line) => changed.has(line)) ? [spec] : [];
  });
}

/**
 * The memento as the reviewer and the debugger are shown it - its functional specs named by their func-ids, and the
 * scenarios the run carries out labelled as their tests are, so a finding can quote them.
 */
export function mementoText(
  mementoSections: MementoSections,
  moduleName: string,
  funcIds: string[],
  required: BaseSpec[],
  carriedOut: TestedSpec[],
  diff?: string,
  modules?: SectionModules,
): string {
  // Every functionality in the codebase, each with its module: the required modules' first, then this one's.
  const numbered = (key: string, items: string[]) =>
    key === FUNCTIONAL_REQUIREMENTS
      ? [
          functionalitiesByModule(
            [...required, ...items.map((item, index) => ({ module: moduleName, funcId: funcIds[index] ?? String(index + 1), spec: item }))],
            moduleName,
          ),
        ]
      : items;
  // Each section in its tag, as every agent is shown it (see mementoPrimer).
  const sections = [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS, FUNCTIONAL_REQUIREMENTS]
    .map((key) => [key, (mementoSections as unknown as Record<string, string[] | undefined>)[key] ?? []] as const)
    .filter(([, items]) => items.length > 0)
    .map(([key, items]) => (key === FUNCTIONAL_REQUIREMENTS ? section(key, numbered(key, items)) : moduleSection(key, items, moduleName, modules))!);
  // Not only the last functionality's: a memento change's run carries out the scenarios of every one it touches.
  const scenarios = scenariosBlock(moduleName, carriedOut);
  if (scenarios !== null) sections.push(scenarios);
  if (diff !== undefined) sections.push(mementoChangeBlock(diff, true));
  return sections.join("\n\n");
}

/** A functional spec's scenarios, as its memento sections carry them: those its conformance tests carry out. */
export function testedSpecOf(mementoSections: MementoSections, funcId: string): TestedSpec {
  return { funcId, conformance: mementoSections[CONFORMANCE_TESTS] ?? [], acceptance: mementoSections[ACCEPTANCE_TESTS] ?? [] };
}

/**
 * The functional spec a conformance run writes tests for, for the person watching: which one of how
 * many, and its text as the memento has it, with its scenarios after it.
 */
export function buildingSpec(
  moduleName: string,
  funcId: string,
  total: number,
  mementoSections: {
    "functional specs": string[];
    [CONFORMANCE_TESTS]?: Array<{ id: string; text: string }>;
    [ACCEPTANCE_TESTS]?: Array<{ id: string; text: string }>;
  },
): BuildingSpec {
  const kind = (name: string, scenarios: Array<{ id: string; text: string }> | undefined) =>
    (scenarios ?? []).length > 0 ? ["", `${name}:`, ...(scenarios ?? []).map((scenario) => `# ${scenario.id}\n${scenario.text.trim()}`)] : [];
  return {
    spec: { module: moduleName, funcId },
    label: `${moduleName}:${funcId}, functional spec of ${total}`,
    text: [
      (mementoSections["functional specs"].at(-1) ?? "").trim(),
      ...kind("conformance tests", mementoSections[CONFORMANCE_TESTS]),
      ...kind("acceptance tests", mementoSections[ACCEPTANCE_TESTS]),
    ].join("\n"),
  };
}
