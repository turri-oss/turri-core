import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve } from "node:path";
import { testDirOf } from "../project/index.ts";
import { keptForParse, plainFileParser, withParseCache } from "../plain/index.ts";
import { ACCEPTANCE_TESTS, CONFORMANCE_TESTS, FUNCTIONAL_REQUIREMENTS, REQUIRED_FUNCTIONAL_SPECS, TEST_PLAIN_FILES, type MarshalledPlainSource, type TestPlainFileBinding } from "../plain/index.ts";
import { STDLIB_ROOT } from "../plain/index.ts";
import { testPlainFilesOf } from "../project/index.ts";
import { hasFiles } from "../project/index.ts";
import { conformanceDirOf } from "../conformance/index.ts";
import { locateDiffLines, type DiffWhere } from "../plain/index.ts";
import { casesOf, codeWork } from "../plan/index.ts";
import { FunctionalSpecNotFound, TestingStepsMissing, type ModuleCompletion, type PlannedJob } from "./loop-types.ts";
import { isWithin, projectDirOf, resolveTemplateDirs, slashed } from "../project/index.ts";
import { buildIntoOf, buildIntoProblem } from "../project/index.ts";
import type { ChainEnd } from "../regenerate/index.ts";
import { chainTree, codeTree, hasScenarios, isOldRecord, marksTestsAgain, readRecord, testedFuncIds, withResourceDigests } from "../project/index.ts";
import { renderSpecDiff, specFilesOf, type SpecSnapshot } from "../regenerate/index.ts";
import { builtTips, chainsToTheEnd, importingModules, isImportModule, isOneCodebase, oneCodebaseChain, resolveRequiresChain, type ChainEntry } from "../project/index.ts";
import { stepsToScenarios, testingGap } from "../project/index.ts";

export const tipOf = (chain: ChainEntry[]): ChainEntry => chain.at(-1)!;

/** The modules below a chain's tip that are codebases of their own: none, for a chain built in one folder (`build-into:`). */
export const belowOf = (chain: ChainEntry[]): ChainEntry[] => (isOneCodebase(chain) ? [] : chain.slice(0, -1));

/** When a file was last written, as a key - none when it is not there. */
export const modifiedAt = (path: string): string => {
  try {
    return String(statSync(path).mtimeMs);
  } catch {
    return "-";
  }
};

/** Whether a module's codebase has been started: code in it, or a record. */
export const started = (entry: ChainEntry) => readRecord(entry.buildDir) !== null || hasFiles(entry.buildDir);

/** The spec a codebase is built from, as the .plain files have it now: its whole requires chain's. */
export function chainSpec(chain: ChainEntry[]): SpecSnapshot {
  const tip = tipOf(chain);
  return { moduleName: tip.moduleName, plainFile: tip.plainFile, tree: chainTree(chain.map(moduleTree)), chain };
}

/** One module of a chain as its .plain file has it now. */
function moduleTree(entry: ChainEntry): { module: string; tree: MarshalledPlainSource } {
  return keptForParse(`moduleTree\0${entry.moduleName}\0${entry.plainFile}`, () => {
    const dirs = resolveTemplateDirs(entry.plainFile);
    return { module: entry.moduleName, tree: withResourceDigests(plainFileParser(basename(entry.plainFile), dirs, { allowNoFunctionalities: true, testDir: testDirOf(entry.plainFile) })[1], dirs) };
  });
}

export function specToTheEnd(spec: SpecSnapshot): ChainEnd[] {
  return chainsToTheEnd(spec.plainFile).map((chain) => {
    const trees = chain.map((entry) => {
      try {
        return moduleTree(entry);
      } catch (error) {
        throw new Error(`${entry.moduleName} is to be built on ${spec.moduleName}, and its spec does not parse: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
    return { module: tipOf(chain).moduleName, tree: chainTree(trees) };
  });
}

export const UNTIL_IT_PARSES = "waiting - nothing is regenerated here until it parses: ";
export const futureDoesNotParse = (why: string) => `${UNTIL_IT_PARSES}${why}`;

export function chainsFor(plainFile: string): ChainEntry[][] {
  return keptForParse(`chainsFor\0${plainFile}`, () => {
    if (buildIntoOf(projectDirOf(plainFile)) !== undefined) {
      const problem = buildIntoProblem(projectDirOf(plainFile));
      if (problem !== undefined) throw new Error(`Nothing is built: ${problem}.`);
      return [oneCodebaseChain(plainFile)];
    }
    const tips = builtTips(plainFile);
    return tips.length > 0 ? tips : [resolveRequiresChain(plainFile, [], undefined, { allowNoFunctionalities: true })];
  });
}

export function codebasesOf(plainFile: string): string[] {
  if (!isImportModule(plainFile)) return [plainFile];
  return importingModules(plainFile).filter((file) => {
    try {
      return builtTips(file).length > 0 || started(resolveRequiresChain(file, [], undefined, { allowNoFunctionalities: true }).at(-1)!);
    } catch {
      return false;
    }
  });
}

export function ownBuilt(entry: ChainEntry): number {
  return ((readRecord(entry.buildDir)?.[FUNCTIONAL_REQUIREMENTS] as unknown[] | undefined) ?? []).length;
}

export function functionalityCompletion(plainFile: string): Array<{ codebase: string; modules: ModuleCompletion[] }> {
  return withParseCache(() =>
    chainsFor(resolve(plainFile)).map((chain) =>
      keptForParse(`completion\0${chain.map((entry) => entry.plainFile).join("\0")}`, () => codebaseCompletion(chain)),
    ),
  );
}

export function codebaseCompletion(chain: ChainEntry[]): { codebase: string; modules: ModuleCompletion[] } {
  return withParseCache(() => {
    let delivered = -1;
    chain.forEach((entry, index) => {
      if (readRecord(entry.buildDir) !== null) delivered = index;
    });
    let whole: MarshalledPlainSource | undefined;
    try {
      whole = chainSpec(chain).tree;
    } catch {
      whole = undefined;
    }
    const ownItems = (tree: MarshalledPlainSource | undefined, module: string, own: boolean) =>
      ((tree?.[own ? FUNCTIONAL_REQUIREMENTS : REQUIRED_FUNCTIONAL_SPECS] as Array<{ markdown: string; module?: string; id: string }> | undefined) ?? []).filter((item) => own || item.module === module);
    const counts: ModuleCompletion[] = chain.map((entry, index) => ({
      module: entry.moduleName,
      specified: entry.funcIds.length,
      withScenarios: ownItems(whole, entry.moduleName, index === chain.length - 1).filter(hasScenarios).length,
      completed: 0,
      conformanceTested: 0,
      tested: [],
      incomplete: [...entry.funcIds],
    }));
    if (delivered === -1) return { codebase: tipOf(chain).buildDir, modules: counts };
    const codebase = chain.slice(0, delivered + 1);
    const tip = tipOf(codebase);
    const spec = chainSpec(codebase).tree;
    const record = readRecord(tip.buildDir);
    const changes = codeWork(record, spec);
    const cases = casesOf(codeTree(record ?? {}), changes, { module: tip.moduleName });
    const touched = new Set([...cases.add, ...cases.patch, ...cases.again].map((spec) => `${spec.module ?? tip.moduleName}:${spec.funcId}`));
    for (const change of changes) {
      if (change.section !== REQUIRED_FUNCTIONAL_SPECS || change.after === undefined) continue;
      try {
        const item = JSON.parse(change.after) as { module?: string; id?: string };
        if (item.module !== undefined && item.id !== undefined) touched.add(`${item.module}:${item.id}`);
      } catch {
        /* not an item */
      }
    }
    const reads = (item: Record<string, unknown> | undefined): string | undefined => {
      if (item === undefined) return undefined;
      const scenarios = (key: string) => ((item[key] as Array<{ id?: string; text?: string }> | undefined) ?? []).map((scenario) => [scenario.id, scenario.text]);
      return JSON.stringify([String(item.markdown ?? "").trim(), scenarios(CONFORMANCE_TESTS), scenarios(ACCEPTANCE_TESTS)]);
    };
    const specText = (module: string, funcId: string): string | undefined =>
      reads(ownItems(spec, module, module === tip.moduleName).find((item) => item.id === funcId) as Record<string, unknown> | undefined);
    const testsRecord = readRecord(conformanceDirOf(tip));
    codebase.forEach((entry, index) => {
      const count = counts[index]!;
      const completed = entry.funcIds.filter((funcId) => !touched.has(`${entry.moduleName}:${funcId}`));
      const tested = ownItems(testsRecord ?? undefined, entry.moduleName, entry.moduleName === tip.moduleName).filter(
        (item) => item.id !== undefined && !marksTestsAgain(item) && reads(item as Record<string, unknown>) === specText(entry.moduleName, item.id),
      );
      count.completed = completed.length;
      count.tested = completed.filter((funcId) => tested.some((item) => item.id === funcId));
      count.conformanceTested = count.tested.length;
      count.incomplete = entry.funcIds.filter((funcId) => !completed.includes(funcId));
    });
    return { codebase: tip.buildDir, modules: counts };
  });
}

export function toBuild(chain: ChainEntry[]): ChainEntry[] {
  if (isOneCodebase(chain)) return [tipOf(chain)];
  let from = 0;
  chain.forEach((entry, index) => {
    if (started(entry)) from = index;
  });
  return chain.slice(from);
}

export function oldCodebases(chain: ChainEntry[]): ChainEntry[] {
  return chain.filter((entry) => isOldRecord(readRecord(entry.buildDir)) || isOldRecord(readRecord(conformanceDirOf(entry))));
}

export const OLD_RECORDS_WHY = (codebases: string[]): string =>
  `${codebases.join(", ")} ${codebases.length === 1 ? "was" : "were"} built when functional specs were numbered, before they had func-ids: nothing more is built on ${codebases.length === 1 ? "it" : "them"} - the whole chain is regenerated from scratch once you agree`;

export function testPlainPathOf(tree: MarshalledPlainSource, moduleName: string, plainFile: string, base: string): (funcId: string, module?: string) => string {
  const bound = Object.entries((tree[TEST_PLAIN_FILES] as Record<string, TestPlainFileBinding> | undefined) ?? {});
  const fallback = slashed(relative(dirname(plainFile), testDirOf(plainFile)));
  return (funcId, module = moduleName) => {
    const name = bound.find(([, binding]) => binding.module === module && binding.func_id === funcId)?.[0] ?? posix.join(fallback, module, `${funcId}.plain`);
    return posix.join(base, name);
  };
}

export function whereInFiles(diff: string, chain: ChainEntry[]): DiffWhere {
  try {
    const files = [...chain].reverse().flatMap((entry) => [...specFilesOf(entry.plainFile), ...testPlainFilesOf(entry.plainFile)]);
    const nameOf = (path: string) => slashed(isWithin(path, join(STDLIB_ROOT, "stdlib")) ? relative(STDLIB_ROOT, path) : relative(projectDirOf(chain.at(-1)!.plainFile), path) || basename(path));
    const unique = [...new Set(files)].map((path) => ({ name: nameOf(path), text: readFileSync(path, "utf8") }));
    return locateDiffLines(diff, unique);
  } catch {
    return {};
  }
}

export function namesOf(module: string, funcIds: string[]): string {
  return funcIds.map((funcId) => `${module}:${funcId}`).join(", ");
}

export function refsOf(module: string, specs: Array<{ module?: string; funcId: string }>): string {
  return specs.map((spec) => `${spec.module ?? module}:${spec.funcId}`).join(", ");
}

export function funcIdsNamed(module: string, names: string[], funcIds: string[] = []): string[] {
  return names.map((name) => {
    const at = name.lastIndexOf(":");
    if (at === -1) {
      const byNumber = /^[1-9]\d*$/.test(name) ? funcIds[Number(name) - 1] : undefined;
      const meant = funcIds.includes(name) ? name : byNumber;
      if (meant !== undefined) {
        const how = meant === name ? "a func-id with its module" : `a func-id with its module, never a number: functional spec ${name} of ${module} is ${meant}`;
        throw new Error(`Name the functional spec as ${module}:${meant} - ${how}. Nothing was done.`);
      }
      const known = funcIds.length > 0 ? ` ${module}'s are ${namesOf(module, funcIds)}.` : "";
      throw new Error(`${name} names no functional spec: name one as <module>:<func-id>.${known} Nothing was done.`);
    }
    const [named, funcId] = [name.slice(0, at), name.slice(at + 1)];
    if (named !== module) throw new Error(`${name} is not a functional spec of ${module}: name ${named}'s .plain file for it. Nothing was done.`);
    return funcId;
  });
}

export function conformanceAskedIn(own: ChainEntry[], funcIds: string[] | undefined): { named: string[] | undefined; spec: MarshalledPlainSource; withScenarios: string[] } {
  const self = tipOf(own);
  const named = funcIds === undefined ? undefined : funcIdsNamed(self.moduleName, [...new Set(funcIds)], self.funcIds);
  const spec = chainSpec(own).tree;
  const withScenarios = testedFuncIds(spec);
  const toScenarios = () => stepsToScenarios({ moduleName: self.moduleName, plainFile: self.plainFile, tree: spec, buildDir: self.buildDir });
  if (withScenarios.length === 0) {
    const { steps, text } = toScenarios();
    throw new TestingStepsMissing(
      `No functional spec of ${self.moduleName} has scenarios - none has a test plain file - so there is nothing to test. ${text} ` +
        "Their tests are written once the code is built. Nothing was started.",
      self.moduleName,
      steps,
    );
  }
  if (named !== undefined && named.length > 0) {
    const items = (spec[FUNCTIONAL_REQUIREMENTS] as Array<{ id: string }> | undefined) ?? [];
    const unknown = named.filter((funcId) => !items.some((item) => item.id === funcId));
    if (unknown.length > 0) throw new FunctionalSpecNotFound(`${self.moduleName} has no functional spec ${namesOf(self.moduleName, unknown)}. Nothing was started.`);
    const untested = named.filter((funcId) => !hasScenarios(items.find((item) => item.id === funcId)));
    if (untested.length > 0) {
      const { steps, text } = toScenarios();
      throw new TestingStepsMissing(
        `${namesOf(self.moduleName, untested)} ${untested.length === 1 ? "has" : "have"} no scenarios - no test plain file - so there is nothing to test. ${text} ` +
          "Their tests are written once the code is built. Nothing was started.",
        self.moduleName,
        steps,
      );
    }
  }
  const gap = testingGap({ moduleName: self.moduleName, plainFile: self.plainFile, tree: spec, buildDir: self.buildDir });
  if (gap !== undefined) throw new TestingStepsMissing(`${gap.text} Nothing was started.`, self.moduleName, gap.steps);
  return { named, spec, withScenarios };
}

export function conformanceRefusal(plainFile: string, funcIds?: string[]): { text: string; stepsMissing: boolean } | undefined {
  try {
    conformanceAskedIn(resolveRequiresChain(resolve(plainFile), [], undefined, { allowNoFunctionalities: true }), funcIds);
    return undefined;
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), stepsMissing: error instanceof TestingStepsMissing };
  }
}

export async function promptOf(next: { plainFile: string; spec: SpecSnapshot; planned: PlannedJob }): Promise<string | undefined> {
  if (next.planned.track !== "code") return undefined;
  const result = await renderSpecDiff({
    plainFile: next.plainFile,
    diff: next.planned.step.textDiff,
    applied: "already applied",
    spec: next.spec,
    cases: next.planned.cases,
    dryRun: true,
  });
  return result.task;
}
