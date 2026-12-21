import { readRecord, codeTree, baseFolderDrift, conformanceTarget, readCodeMap, readTakeOut, newlyBased } from "../codebase/index.ts";
import { withParseCache, keptForParse } from "../plain/index.ts";
import { pureRenames, renameText, codeWork, casesOf, changesBetween, serializeTree } from "../plan/index.ts";
import { type ChainEntry, conformanceTestsOn, placeOfCode } from "../project/index.ts";
import type { MementoSnapshot } from "../regenerate/index.ts";
import type { DriftReport } from "./loop-types.ts";
import { chainsFor, toBuild, tipOf, chainMemento, started, oldCodebases } from "./loop-chain.ts";
import { type ModuleState, withModuleConfig, testsDirOf, builtOf, testedOf } from "./loop-state.ts";
import { conformanceWanted, workOf, gapOf } from "./loop-conformance.ts";

/** Inspect a module without scheduling work. Limit the parse cache to this request. */
export function driftFor(file: string, modules: ReadonlyMap<string, ModuleState>): DriftReport[] {
  return withParseCache(() =>
    chainsFor(file).flatMap((chain) =>
      toBuild(chain).map((entry) => {
        const codebase = chain.slice(0, chain.indexOf(entry) + 1);
        const state = modules.get(entry.buildDir) ?? { chain: codebase };
        const key = `drift\0${entry.buildDir}\0${codebase.map((each) => each.plainFile).join("\0")}`;
        return keptForParse(key, () => withModuleConfig(state, () => describeDriftOf(state, codebase)));
      }),
    ),
  );
}

function describeDriftOf(state: ModuleState, codebase: ChainEntry[]): DriftReport {
  const tip = tipOf(codebase);
  const report: DriftReport = {
    module: tip.moduleName,
    plainFile: tip.plainFile,
    code: undefined,
    conformance: undefined,
    ...(conformanceTestsOn(tip.plainFile) ? {} : { conformanceOff: true as const }),
  };
  let memento: MementoSnapshot;
  try {
    memento = chainMemento(codebase);
  } catch (error) {
    return { ...report, why: `its memento does not parse: ${error instanceof Error ? error.message : String(error)}` };
  }
  // A pure rename is no work: shown as one, and the work worked out as though it were made.
  const record = readRecord(tip.buildDir);
  const renamed = record === null ? undefined : pureRenames(record, readRecord(testsDirOf(state)), memento.tree, tip.moduleName);
  if (renamed !== undefined && renamed.renames.length > 0) report.renames = renamed.renames.map(renameText);
  const from = renamed?.code !== undefined && renamed.code !== null ? codeTree(renamed.code) : builtOf(state);
  const fresh = tip.base === null && !started(tip);
  // A codebase with no base module starts from its base folder: one changed since, or missing, is said.
  const base = tip.base === null ? baseFolderDrift(tip.buildDir, tip.plainFile) : undefined;
  if (base !== undefined) report.baseFolder = base;
  const code = codeWork(from, memento.tree);
  report.code = code.length === 0 ? null : casesOf(from, code, { fresh, module: tip.moduleName });
  if (conformanceWanted(state, memento)) {
    const tested = renamed?.tests ?? testedOf(state);
    // Against the code record as renamed, when a rename is to be made: the tests follow it.
    const tests =
      renamed !== undefined && renamed.renames.length > 0
        ? changesBetween(serializeTree(tested), serializeTree(conformanceTarget(renamed.code, tested, memento.tree)))
        : workOf("conformance", tested, state, memento, false);
    report.conformance = tests.length === 0 ? null : casesOf(tested, tests, { module: tip.moduleName });
    // Narrowed by conform to the functional specs it named: the others wait, and why is said.
    const only = state.conformanceOnly;
    if (only !== undefined && tests.length > 0) report.conformanceOnly = [...only.specs].map((key) => (key.startsWith(":") ? `${tip.moduleName}${key}` : key));
  }
  if (state.running !== undefined) report.running = { jobId: state.running.jobId, title: state.running.planned.title };
  const map = readCodeMap(tip.buildDir);
  const mapped = Object.keys(map).sort();
  if (mapped.length > 0) report.codeMap = mapped.map((key) => ({ spec: key, files: Object.entries(map[key]!).map(([file, what]) => ({ file, what })) }));
  const rebuilding = placeOfCode(tip.buildDir) !== undefined ? readTakeOut(tip.buildDir) : undefined;
  if (rebuilding !== undefined) {
    report.takingOut = rebuilding.specs;
    if (rebuilding.takenOut) report.takenOut = true;
  }
  const halted = state.held?.why ?? state.halted?.why ?? state.conformanceHalted?.why;
  if (halted !== undefined) report.why = halted;
  else {
    // Its scenarios untested for a step of adding tests it skipped: said, as the loop says it.
    const gap = gapOf(state, memento);
    if (gap !== undefined) report.why = `waiting for its ${gap.step}: ${gap.text}`;
  }
  if (state.startOver !== undefined) report.startOver = state.startOver;
  // Worked out from the records as the loop's look works it out, so a drift no session has looked at says it
  // too: a codebase built without a module it now requires, or when functional specs were numbered.
  const old = oldCodebases(codebase);
  if (old.length > 0) report.startOver = { base: [], codebases: old.map((entry) => entry.moduleName), old: true };
  else if (state.running === undefined) {
    const fresh = newlyBased(codebase);
    if (fresh !== undefined && fresh.rebuild.some((entry) => entry.buildDir === tip.buildDir))
      report.startOver = { base: fresh.modules, codebases: fresh.rebuild.map((entry) => entry.moduleName) };
  }
  return report;
}
