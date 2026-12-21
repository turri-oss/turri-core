import { existsSync } from "node:fs";
import { readRecord, conformanceTarget, identityOf, CONFORM_AGAIN, writeTestsRecord, recordHistory, takeOutTests, copyBaseTests } from "../codebase/index.ts";
import { conformanceDirOf } from "../conformance/index.ts";
import { reportActivity } from "../context/index.ts";
import { type MarshalledPlainSource, FUNCTIONAL_REQUIREMENTS, BASE_FUNCTIONAL_SPECS, TEST_REQUIREMENTS } from "../plain/index.ts";
import { codeWork, changesBetween, serializeTree } from "../plan/index.ts";
import { conformanceTestsOn, testingGap, type ChainEntry } from "../project/index.ts";
import type { MementoSnapshot } from "../regenerate/index.ts";
import type { Track } from "./loop-types.ts";
import { chainMemento, chainsFor, tipOf, namesOf, started, belowOf } from "./loop-chain.ts";
import { type ModuleState, testsDirOf, tipEntry } from "./loop-state.ts";

/**
 * What the conformance tests are to be written for now: of what the code is built from, the functional specs with
 * scenarios, with the test reqs as the memento has them. `from`: the tests the work starts from - what a running pulse will land, when the work
 * after it is planned ahead - else the tests record as it is. Read from the record alone, a pulse still writing a
 * functional spec's tests would not count them: one whose code is behind the memento would be planned out, its tests
 * taken out again once they landed.
 */
export const conformanceOf = (state: ModuleState, memento: MementoSnapshot, from?: MarshalledPlainSource, narrowed = true): MarshalledPlainSource => {
  const tests = from ?? readRecord(testsDirOf(state));
  const whole = conformanceTarget(readRecord(tipEntry(state).buildDir), tests, memento.tree);
  const target = narrowed ? narrowToSelectedSpecs(state, whole, tests, memento.tree) : whole;
  // No functional spec to test, and none tested: nothing to write - the reqs alone are no conformance job.
  const specsIn = (tree: MarshalledPlainSource | null) =>
    ((tree?.[FUNCTIONAL_REQUIREMENTS] as unknown[] | undefined) ?? []).length + ((tree?.[BASE_FUNCTIONAL_SPECS] as unknown[] | undefined) ?? []).length;
  return specsIn(target) === 0 && specsIn(tests) === 0 ? (tests ?? {}) : target;
};

/**
 * Whether a codebase's conformance tests are written: with test reqs to write them by, and code to test. What they are
 * written for is the functional specs with scenarios (conformanceOf): a scenario added, changed or taken out, the
 * functional spec's text changed, regenerated again or taken out - the tests of each are behind, and are written.
 */
export const conformanceWanted = (state: ModuleState, memento: MementoSnapshot): boolean =>
  conformanceTestsOn(tipEntry(state).plainFile) &&
  ((memento.tree[TEST_REQUIREMENTS] as unknown[] | undefined) ?? []).length > 0 &&
  readRecord(tipEntry(state).buildDir) !== null &&
  gapOf(state, memento) === undefined;

/**
 * The step of adding tests a codebase skipped - its functional specs have scenarios, and it has no test reqs or no
 * conformance testing script: no conformance pulse of it starts, in the loop or from conform, and it
 * waits on that step until the memento or the scripts change.
 */
export const gapOf = (state: ModuleState, memento: MementoSnapshot) => {
  const tip = tipEntry(state);
  return testingGap({ moduleName: tip.moduleName, plainFile: tip.plainFile, tree: memento.tree, buildDir: tip.buildDir });
};

/**
 * What the conformance tests are to be written for, as conform narrowed it to the functional specs it named: every other
 * functional spec as the tests are written for it now - its tests neither written, changed nor taken out. One whose text
 * or scenarios changed since joins those named: a change to it is work again.
 */
const narrowToSelectedSpecs = (
  state: ModuleState,
  target: MarshalledPlainSource,
  tests: MarshalledPlainSource | null,
  tree: MarshalledPlainSource,
): MarshalledPlainSource => {
  const only = state.conformanceOnly;
  if (only === undefined) return target;
  for (const section of [FUNCTIONAL_REQUIREMENTS, BASE_FUNCTIONAL_SPECS]) {
    for (const item of (tree[section] as Array<{ id?: string; module?: string }> | undefined) ?? []) {
      const key = identityOf(item);
      if (!only.specs.has(key) && only.read.get(key) !== JSON.stringify(item)) only.specs.add(key);
    }
  }
  const narrowed: MarshalledPlainSource = { ...target };
  for (const section of [FUNCTIONAL_REQUIREMENTS, BASE_FUNCTIONAL_SPECS]) {
    const tested = new Map(((tests?.[section] as Array<{ id?: string; module?: string }> | undefined) ?? []).map((item) => [identityOf(item), item]));
    const wanted = ((target[section] as Array<{ id?: string; module?: string }> | undefined) ?? []).flatMap((item) => {
      if (only.specs.has(identityOf(item))) return [item];
      // Not named: as its tests are written for it now, or - none written - not at all.
      const kept = tested.get(identityOf(item));
      return kept !== undefined ? [kept] : [];
    });
    // Taken out of the target and not named: its tests are kept, as they are.
    const inTarget = new Set(wanted.map(identityOf));
    for (const [key, item] of tested) if (!only.specs.has(key) && !inTarget.has(key)) wanted.push(item);
    if (wanted.length > 0) narrowed[section] = wanted;
    else delete narrowed[section];
  }
  return narrowed;
};

/**
 * The functional specs conform named - func-ids of `module` - and every functional spec as it reads now, to tell a
 * change to one after. In a codebase built on `module`, they are among the functional specs it requires.
 */
export const selectConformanceSpecs = (state: ModuleState, funcIds: string[], module: string): NonNullable<ModuleState["conformanceOnly"]> => {
  const tree = chainMemento(state.chain).tree;
  const read = new Map<string, string>();
  for (const section of [FUNCTIONAL_REQUIREMENTS, BASE_FUNCTIONAL_SPECS]) {
    for (const item of (tree[section] as Array<{ id?: string; module?: string }> | undefined) ?? []) read.set(identityOf(item), JSON.stringify(item));
  }
  const own = tipEntry(state).moduleName === module;
  return { specs: new Set(funcIds.map((id) => identityOf(own ? { id } : { id, module }))), read };
};

/**
 * Conformance tests written already, to be written again as conform names them - their code untouched: the functional
 * specs named, func-ids of `self`, marked in the tests record of every codebase where its code lives - the tips of its
 * chains, whose suite holds the chain's tests, among the functional specs required there for a module below - each
 * committed. Refused while a pulse runs in one it marks. Says which functional specs were marked.
 */
export const conformAgain = (modules: ReadonlyMap<string, ModuleState>, file: string, self: ChainEntry, funcIds: string[]): string[] => {
  const codebases = [
    ...new Map(
      chainsFor(file)
        .map(tipOf)
        .map((entry) => [entry.buildDir, entry]),
    ).values(),
  ];
  // What is marked, worked out before anything is: a codebase that has none of them is not touched, nor refused.
  const touching = codebases.flatMap((entry) => {
    const testsDir = conformanceDirOf(entry);
    const tests = readRecord(testsDir);
    if (tests === null) return [];
    const section = entry.moduleName === self.moduleName ? FUNCTIONAL_REQUIREMENTS : BASE_FUNCTIONAL_SPECS;
    const items = (tests[section] as Array<{ module?: string; id?: string }> | undefined) ?? [];
    const funcIdOf = (item: { module?: string; id?: string }) =>
      section === FUNCTIONAL_REQUIREMENTS || item.module === self.moduleName ? (item.id ?? "") : "";
    const taken = items.flatMap((item) => (funcIds.includes(funcIdOf(item)) ? [funcIdOf(item)] : []));
    if (taken.length === 0) return [];
    const marked = items.map((item) => (funcIds.includes(funcIdOf(item)) ? { ...item, [CONFORM_AGAIN]: true } : item));
    return [{ entry, testsDir, taken, record: { ...tests, [section]: marked } }];
  });
  for (const { entry } of touching) {
    if (modules.get(entry.buildDir)?.running !== undefined)
      throw new Error(`${entry.moduleName} has a pulse running: halt it, or ask again once it is done. Nothing was started.`);
  }
  const found = new Set<string>();
  for (const { entry, testsDir, taken, record } of touching) {
    writeTestsRecord(testsDir, record);
    recordHistory(entry.buildDir, `the conformance tests of ${namesOf(self.moduleName, taken)} to write again`);
    for (const funcId of taken) found.add(funcId);
    const state = modules.get(entry.buildDir);
    if (state === undefined) continue;
    state.conformancePlan = undefined;
    state.conformanceHalted = undefined;
  }
  return [...found];
};

/**
 * A module's conformance tests from scratch, where its code lives - the tip of each chain it is built in, as
 * `fromScratch` regenerates its code there, never a codebase in the middle - the code untouched: each tip's tests folder
 * taken out whole, committed so its history keeps it; then, `fromBelow`, the tests of the module the tip requires copied
 * in, as the codebase started from them - its own tests written anew on them, those it inherits brought up to date.
 * Without, nothing: every functional spec of the chain is written anew there. Nothing below a tip is touched. Refused
 * while a pulse runs in one. Says which codebases' tests were taken out.
 */
export const testsFromScratch = (modules: ReadonlyMap<string, ModuleState>, file: string, fromBelow: boolean): string[] => {
  const chains = chainsFor(file);
  const tips = [...new Map(chains.map((chain) => [tipOf(chain).buildDir, chain])).values()].flatMap((chain) => {
    const tip = tipOf(chain);
    const testsDir = conformanceDirOf(tip);
    // Nothing built and no tests: there is nothing to start again - they are written once the code is.
    return started(tip) || existsSync(testsDir) ? [{ chain, tip, testsDir }] : [];
  });
  for (const { tip } of tips) {
    if (modules.get(tip.buildDir)?.running !== undefined)
      throw new Error(`${tip.moduleName} has a pulse running: halt it, or ask again once it is done. Nothing was started.`);
  }
  for (const { chain, tip, testsDir } of tips) {
    takeOutTests(testsDir);
    const below = fromBelow ? belowOf(chain).find((entry) => entry.moduleName === tip.base) : undefined;
    if (below !== undefined) copyBaseTests(below.buildDir, tip.buildDir, below.moduleName);
    const why =
      below !== undefined
        ? `asked to be written again from scratch, starting from ${below.moduleName}'s`
        : "asked to be written again from scratch, with its whole chain's";
    recordHistory(tip.buildDir, `conformance tests from scratch: ${why}`);
    reportActivity(`  ${tip.moduleName}: its conformance tests are taken out${below !== undefined ? `, and ${below.moduleName}'s copied in` : ""} - ${why}`);
    const state = modules.get(tip.buildDir);
    if (state === undefined) continue;
    state.conformancePlan = undefined;
    state.conformanceHalted = undefined;
  }
  return tips.map(({ tip }) => tip.moduleName);
};

/** The work of a track, from where it is built from to what it is to be - for the conformance tests, as conform narrowed them unless `narrowed` is false. */
export const workOf = (track: Track, from: MarshalledPlainSource, state: ModuleState, memento: MementoSnapshot, narrowed = true) =>
  track === "code" ? codeWork(from, memento.tree) : changesBetween(serializeTree(from), serializeTree(conformanceOf(state, memento, from, narrowed)));
