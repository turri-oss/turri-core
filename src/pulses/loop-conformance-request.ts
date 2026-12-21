import { builtTips, isOneCodebase, readRecord } from "../codebase/index.ts";
import { conformanceDirOf } from "../conformance/index.ts";
import { reportActivity } from "../context/index.ts";
import { FUNCTIONAL_REQUIREMENTS, withParseCache } from "../plain/index.ts";
import { type ChainEntry, resolveBaseChain, conformanceTestsOn } from "../project/index.ts";
import { chainsFor, namesOf, tipOf, started, conformanceAskedIn } from "./loop-chain.ts";
import { conformAgain, testsFromScratch, selectConformanceSpecs } from "./loop-conformance.ts";
import { type LoopOptions, type ModuleState, tipEntry } from "./loop-state.ts";
import type { ModuleStatus, WorkLoop } from "./loop-types.ts";

type Request = NonNullable<Parameters<WorkLoop["conformance"]>[1]>;
type Modules = ReadonlyMap<string, ModuleState>;
type Discard = (entry: ChainEntry, why: string) => void;

function requestedTests(own: ChainEntry[], request: Request) {
  const self = tipOf(own);
  if (!conformanceTestsOn(self.plainFile)) {
    throw new Error(
      `Conformance tests are off for ${self.moduleName} (conformance-tests: false, or unset): nothing is conformance tested. ` +
        "/conform in the chat turns them on, or conformance-tests: true in config.turri.yaml. Nothing was started.",
    );
  }
  // Refused before anything is touched: a functional spec not there, nothing to test, or a step of adding tests skipped.
  const { named, withScenarios } = conformanceAskedIn(own, request.funcIds);
  const scratch = request.fromScratch;
  if (scratch !== undefined && named !== undefined && named.length > 0) {
    throw new Error(
      "Name functional specs or ask for the conformance tests from scratch, not both: from scratch writes every one of them again. Nothing was started.",
    );
  }
  return { asks: named !== undefined && named.length > 0 ? named : undefined, withScenarios };
}

/** Tests requested here come first. Discard dependent codebases now, or when their running pulse stops. */
function discardAbove(modules: Modules, registry: LoopOptions["registry"], discard: Discard, file: string, self: ChainEntry) {
  let wentBack = false;
  const why = `${self.moduleName}'s conformance tests were asked for, and they come before anything is built on it`;
  // Built in one folder, the chain is one codebase: nothing is built on the module apart from it.
  for (const chain of builtTips(file).filter((built) => !isOneCodebase(built))) {
    const above = chain.slice(chain.findIndex((entry) => entry.buildDir === self.buildDir) + 1);
    for (const entry of above) {
      wentBack = true;
      const running = modules.get(entry.buildDir)?.running;
      if (running === undefined) {
        if (started(entry)) discard(entry, why);
        continue;
      }
      if (running.stopping === true && running.discard !== undefined) continue;
      running.stopping = true;
      running.discard = why;
      reportActivity(`  ${entry.moduleName}: pulse ${running.jobId} is stopped and its codebase deleted - ${why}`);
      registry.stop(
        running.jobId,
        `Stopped because you asked for ${self.moduleName}'s conformance tests: they come before anything is built on it. ` +
          `${entry.moduleName}'s codebase is deleted, and it is regenerated from ${self.moduleName} once they pass.`,
      );
    }
  }
  return wentBack;
}

function chooseTests(state: ModuleState, request: Request, asks: string[] | undefined, self: ChainEntry) {
  const separately = request.separately === true;
  if ((state.conformanceSeparately === true) !== separately) state.conformancePlan = undefined;
  state.conformanceSeparately = separately;
  // Named: their tests alone - the others left as they are until the module is asked for again, or conform names none.
  state.conformanceOnly = asks !== undefined ? selectConformanceSpecs(state, asks, self.moduleName) : undefined;
  state.conformancePlan = undefined;
  state.conformanceHalted = undefined;
  state.halted = undefined;
  state.held = undefined;
}

/** Prepare the records before tracking the codebases that remain after this request. */
export function conformanceRequest(
  modules: Modules,
  registry: LoopOptions["registry"],
  discard: Discard,
  trackChains: (chains: ChainEntry[][], request: Request) => ModuleState[],
) {
  return (file: string, request: Request) => {
    const own = resolveBaseChain(file, [], undefined, { allowNoFunctionalities: true });
    const self = tipOf(own);
    const { asks, withScenarios } = requestedTests(own, request);
    const scratch = request.fromScratch;
    // Written already, and asked for again: the named ones written anew where they are tested; from scratch, the module's
    // tests folder taken out - and started again from the module it requires, unless the whole chain's are asked for.
    const again = asks !== undefined ? conformAgain(modules, file, self, asks) : [];
    if (scratch !== undefined) testsFromScratch(modules, file, scratch === "module");
    const tested = new Set(
      ((readRecord(conformanceDirOf(self))?.[FUNCTIONAL_REQUIREMENTS] as Array<{ id?: string }> | undefined) ?? []).map((item) => item.id),
    );
    const toWrite = (asks ?? withScenarios).some((funcId) => !tested.has(funcId));
    // From scratch, the tests are written again at the tips, where they were: nothing built on the module is touched.
    const wentBack = scratch === undefined && readRecord(self.buildDir) !== null && toWrite && discardAbove(modules, registry, discard, file, self);
    const tracked = withParseCache(() => trackChains(wentBack ? [own] : chainsFor(file), request));
    // The module asked for, in its own codebase - and those below it: never the codebases built on it.
    const asking = tracked.find((state) => tipEntry(state).buildDir === self.buildDir);
    const states = asking !== undefined ? tracked.filter((state) => own.some((entry) => entry.buildDir === tipEntry(state).buildDir)) : tracked;
    const tip = asking ?? states.at(-1);
    // Asked for: what a look ahead held here goes on - the modules below with it, or the module waits for them for ever.
    for (const state of tracked) state.lookedAhead = undefined;
    // Its tests are written already, and a codebase built on it holds its code: nothing to write, nothing touched.
    if (asking === undefined && asks !== undefined && tip !== undefined && again.length === 0) {
      throw new Error(`${self.moduleName}'s conformance tests for ${namesOf(self.moduleName, asks)} are written already. Nothing was started.`);
    }
    // Only the module asked for: one job for all of its tests, or one a functional spec, as this request asks; a halt cleared.
    if (tip !== undefined) chooseTests(tip, request, asks, self);
    return { states, tip, asks };
  };
}

export function conformanceStatus(status: ModuleStatus, requested: boolean, asks: string[] | undefined): ModuleStatus {
  const writing = status.running !== undefined || status.planned.some((job) => job.track === "conformance");
  if (!requested || writing) return status;
  return {
    ...status,
    conformanceNote:
      asks !== undefined
        ? `the conformance tests of ${namesOf(status.module, asks)} are written for ${asks.length === 1 ? "it" : "them"} as built: there is nothing to write`
        : `the conformance tests of ${status.module} are written for every functional spec with scenarios, as built: there is nothing to write`,
  };
}
