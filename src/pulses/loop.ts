import { rmSync, existsSync } from "node:fs";
import { dirname, basename, resolve } from "node:path";
import {
  startFromScratch,
  followLastModule,
  newlyBased,
  readRecord,
  codeTree,
  REGENERATE_AGAIN,
  writeCodeRecord,
  writeTestsRecord,
  recordHistory,
  builtTips,
  isOneCodebase,
} from "../codebase/index.ts";
import { conformanceDirOf } from "../conformance/index.ts";
import { reportActivity } from "../context/index.ts";
import { record, firstLine } from "../ledger/index.ts";
import { withParseCache, FUNCTIONAL_REQUIREMENTS, BASE_FUNCTIONAL_SPECS } from "../plain/index.ts";
import { serializeTree, pureRenames, makeRenames, renameText, codeWork } from "../plan/index.ts";
import { type ChainEntry, placeOfCode, projectRootOf, configModuleFor, resolveBaseChain, conformanceTestsOn } from "../project/index.ts";
import type { MementoSnapshot, ChainEnd } from "../regenerate/index.ts";
import { onScriptRunEnded } from "./scripts-being-written.ts";
import {
  FunctionalSpecNotFound,
  TestingStepsMissing,
  type DriftReport,
  type JobRunner,
  type MapCodebase,
  type MapPlan,
  type MapPulse,
  type ModuleCompletion,
  type ModuleStatus,
  type PlannedJob,
  type PlannedPulse,
  type Track,
  type WorkLoop,
} from "./loop-types.ts";
import {
  chainMemento,
  codebaseCompletion,
  conformanceRefusal,
  funcIdsNamed,
  functionalityCompletion,
  futureDoesNotParse,
  namesOf,
  mementoToTheEnd,
  chainsFor,
  toBuild,
  oldCodebases,
  OLD_RECORDS_WHY,
  tipOf,
  codebasesOf,
  belowOf,
  started,
  promptOf,
  conformanceAskedIn,
} from "./loop-chain.ts";
import {
  bringUpOrRegenerateAgain,
  describeDrift,
  describeModules,
  isUpToDate,
  takeOutNote,
  UP_TO_DATE,
  LOOK_AGAIN,
  SCRIPT_BEING_WRITTEN,
  NO_PLAN,
} from "./loop-describe.ts";
import { codeStory, pulseCases, skipsReview } from "./loop-runners.ts";
import {
  type LoopOptions,
  type ModuleState,
  tipEntry,
  withModuleConfig,
  keyOf,
  codeKeyOf,
  hashResources,
  scriptsKey,
  testsDirOf,
  builtOf,
  conformanceKey,
  testedOf,
  awaitsScript,
  lacksOwnScript,
} from "./loop-state.ts";
import { workOf, conformanceWanted, gapOf, conformAgain, testsFromScratch, selectConformanceSpecs } from "./loop-conformance.ts";
import { reconcileRunning, planIdle, waitingOn } from "./loop-planning.ts";
import { pulseStarter } from "./loop-jobs.ts";
import { loopView } from "./loop-status.ts";
import { driftFor } from "./loop-drift.ts";

export {
  bringUpOrRegenerateAgain,
  chainMemento,
  codebaseCompletion,
  codeStory,
  conformanceRefusal,
  describeDrift,
  describeModules,
  funcIdsNamed,
  FunctionalSpecNotFound,
  functionalityCompletion,
  futureDoesNotParse,
  isUpToDate,
  namesOf,
  pulseCases,
  skipsReview,
  mementoToTheEnd,
  takeOutNote,
  TestingStepsMissing,
  UP_TO_DATE,
  type DriftReport,
  type JobRunner,
  type MapCodebase,
  type MapPlan,
  type MapPulse,
  type ModuleCompletion,
  type ModuleStatus,
  type PlannedJob,
  type PlannedPulse,
  type Track,
  type WorkLoop,
};

export function createWorkLoop(options: LoopOptions): WorkLoop {
  const { modules, order, startAgain, discard, forget, track } = trackedModules(options);
  // One tick at a time: each reads the records and the spec, and decides.
  let ticking: Promise<void> = Promise.resolve();

  /** The codebases brought up in this look: one left behind is never waited for. */
  let looking = new Set<ModuleState>();

  /** Look at every codebase once, bottom of each chain first, and start what can start. */
  const tick = (): Promise<void> => {
    ticking = ticking
      .then(() => withParseCache(() => lookAll()))
      .catch((error: unknown) => reportActivity(`  the work loop: ${error instanceof Error ? error.message : String(error)}`));
    return ticking;
  };
  // A testing script written in the background, or not - or one written or fixed in a chat: what waited for it, or halted
  // on it, is looked at again - started, or failed for want of it.
  onScriptRunEnded(() => {
    if (asked.size > 0 || ahead.size > 0) void tick();
  });

  /** The files asked for, each with how: what the loop brings up, worked out again each look. */
  const asked = new Map<string, { model?: string }>();
  /** The files looked ahead at and not asked for since: their codebases are looked at, their pulses held. */
  const ahead = new Map<string, { model?: string }>();
  /** The codebases a look ahead is planning now: the only looks that plan a codebase held for one. */
  const planningAhead = new Set<ModuleState>();

  const { preparing, preparingFor } = planningProgress(options);
  /**
   * The codebases the requests bring up now - where each module's code lives, and what is to be built on it - those
   * asked for and, unless `requests` names others, those looked ahead at.
   */
  const active = (requests: Iterable<[string, { model?: string }]> = [...asked, ...ahead]): Set<ModuleState> => {
    const states = new Set<ModuleState>();
    for (const [file, request] of requests) {
      let chains: ChainEntry[][];
      try {
        chains = chainsFor(file);
      } catch {
        continue;
      }
      for (const chain of chains) for (const entry of toBuild(chain)) states.add(track(chain.slice(0, chain.indexOf(entry) + 1), request));
    }
    return states;
  };

  const lookAll = async () => {
    // A .plain file taken out of the project is asked for no more, and a codebase whose module's file is gone is
    // forgotten - nothing running there - rather than shown waiting for a plan it will never have.
    for (const file of [...asked.keys()]) if (!existsSync(file)) asked.delete(file);
    for (const file of [...ahead.keys()]) if (!existsSync(file)) ahead.delete(file);
    for (const key of [...order]) {
      const state = modules.get(key)!;
      if (state.running === undefined && !existsSync(tipEntry(state).plainFile)) forget(state);
    }
    const now = active();
    looking = now;
    // Why each codebase stands as it does, before this look: one that changed is told, as a plan that changed is - a
    // module that starts or stops waiting moves no job, and would otherwise go unseen until something else did.
    const whyBefore = new Map([...modules.values()].map((state) => [state, state.why]));
    try {
      for (const key of order) {
        const state = modules.get(key)!;
        // A codebase left behind - built on since - is not looked at, unless a job of it is still running; what it had
        // planned, or waited for, is no longer shown.
        if (now.has(state) || state.running !== undefined) await withModuleConfig(state, () => look(state));
        else {
          state.why = "left behind: the code is built on further up the chain, where changes to it are made";
          state.waitsFor = undefined;
          state.plan = undefined;
          state.conformancePlan = undefined;
        }
      }
    } finally {
      if ([...modules.values()].some((state) => state.why !== whyBefore.get(state))) options.registry.notify?.();
    }
  };

  const look = async (state: ModuleState) => {
    const tip = tipEntry(state);
    let memento: MementoSnapshot;
    try {
      memento = chainMemento(state.chain);
    } catch (error) {
      state.why = `its spec does not parse: ${error instanceof Error ? error.message : String(error)}`;
      // Not planned from a spec that does not parse: what it waited for, and the plan, were the spec's before.
      state.waitsFor = undefined;
      if (state.running === undefined) {
        state.plan = undefined;
        state.conformancePlan = undefined;
      }
      return;
    }
    // The future its coding agents are shown, to the end of the chain: a module to be built on it that does not parse
    // holds it as its own spec would - nothing planned or started here until it parses, a running pulse left to finish.
    // Its plan is kept: the codebase's own spec did not change, and what was planned starts once the module parses.
    try {
      memento = { ...memento, ahead: mementoToTheEnd(memento) };
    } catch (error) {
      state.why = futureDoesNotParse(error instanceof Error ? error.message : String(error));
      return;
    }
    const specKey = keyOf(memento);
    state.seen = memento;

    if (state.running !== undefined) return reconcileRunning(options, state, state.running, memento, specKey);
    // Built in one folder, its records follow the chain's last module: nothing is regenerated for a module put on top.
    const moved = followLastModule(state.chain);
    if (moved !== undefined)
      reportActivity(`  ${tip.moduleName}: the last module of the chain now, not ${moved.from} - the records say so, nothing regenerated for it`);
    hashResources(state, memento);
    if (state.held !== undefined) {
      state.why = state.held.why;
      state.waitsFor = undefined;
      return;
    }
    if (state.halted !== undefined) {
      // Held while neither the spec nor - for a pulse's halt - the testing scripts it ran have changed: a script fixed after
      // the pulse stopped for it lifts the halt, as a spec change does.
      if (state.halted.specKey === specKey && (state.halted.scripts === undefined || state.halted.scripts === scriptsKey(state))) {
        state.why = state.halted.why;
        return;
      }
      state.halted = undefined;
    }
    state.startOver = undefined;
    // Built when functional specs were numbered, before func-ids: nothing is built on it - its chain starts over.
    const old = oldCodebases(state.chain);
    if (old.length > 0) {
      state.startOver = { base: [], codebases: old.map((entry) => entry.moduleName), old: true };
      state.why = OLD_RECORDS_WHY(old.map((entry) => entry.moduleName));
      return;
    }
    const fresh = newlyBased(state.chain);
    if (fresh !== undefined && fresh.rebuild.some((entry) => entry.buildDir === tip.buildDir)) {
      const codebases = fresh.rebuild.map((entry) => entry.moduleName);
      state.startOver = { base: fresh.modules, codebases };
      state.why =
        `it now builds on ${fresh.modules.join(", ")}, which its code was not built on: it is built only once ` +
        `${codebases.join(", ")} ${codebases.length === 1 ? "is" : "are"} started over - code and conformance tests taken out, kept in the history, and built again on ${fresh.modules.join(", ")}`;
      return;
    }
    const below = waitingOn(state, modules, looking);
    state.waitsFor = below?.module;
    if (below !== undefined) {
      state.why = below.why;
      return;
    }
    // A func-id or a scenario-id renamed, and nothing else with it: turri renames it in the records and relabels the tests
    // itself, as one unit of work - no pulse, the code untouched. Failing, it is rolled back whole, and the codebase halts
    // rather than build the functional spec anew.
    // Looked ahead, they are not made - a look ahead writes nothing - and the code is planned from as they would leave it.
    const built = readRecord(tip.buildDir);
    const renamed = built === null ? undefined : pureRenames(built, readRecord(testsDirOf(state)), memento.tree, tip.moduleName);
    const pending = state.lookedAhead === true && renamed !== undefined && renamed.renames.length > 0 && renamed.code !== null ? renamed.code : undefined;
    if (renamed !== undefined && renamed.renames.length > 0 && state.lookedAhead !== true) {
      const made = makeRenames({
        buildDir: tip.buildDir,
        testsDir: testsDirOf(state),
        moduleName: tip.moduleName,
        renamed,
        place: { project: projectRootOf(tip.buildDir), module: tip.moduleName },
      });
      if (!made) {
        state.halted = {
          why: `renaming ${renamed.renames.map(renameText).join(", ")} failed, and was rolled back - it is tried again once the spec changes, or the module is asked for again`,
          specKey,
        };
        state.why = state.halted.why;
        record({ kind: "loop.halted", why: firstLine(state.halted.why, 300), track: "code" }, { project: projectRootOf(tip.buildDir), module: tip.moduleName });
        return;
      }
    }
    // The module's code first, every job of it; then its conformance tests - once, for the module as built, with one
    // conformance agent and one run of the whole suite - and only then is anything built on it (waitingOn).
    const from = pending !== undefined ? codeTree(pending) : builtOf(state);
    const codeLeft = codeWork(from, memento.tree).length > 0;
    // Held for a look ahead, a codebase is planned by a look ahead alone: a plan that no longer fits is dropped, not made again.
    const mayPlan = state.lookedAhead !== true || planningAhead.has(state);
    if (
      state.conformanceHalted !== undefined &&
      (state.conformanceHalted.key !== conformanceKey(state) || state.conformanceHalted.scripts !== scriptsKey(state))
    )
      state.conformanceHalted = undefined;
    if (!codeLeft && conformanceWanted(state, memento) && state.conformanceHalted === undefined) {
      const tested = testedOf(state);
      if (workOf("conformance", tested, state, memento).length > 0) {
        const testedKey = serializeTree(tested);
        const existing = state.conformancePlan;
        // Made again when the spec, the tests or the code it was planned against moved: what the tests are written for
        // follows the code, and a plan made before a code pulse landed would test it as it was.
        if (
          existing === undefined ||
          existing.specKey !== specKey ||
          existing.from !== testedKey ||
          existing.codeKey !== codeKeyOf(state) ||
          existing.jobs.length === 0
        ) {
          if (!mayPlan) {
            state.conformancePlan = undefined;
            state.why = LOOK_AGAIN;
            return;
          }
          state.conformancePlan = {
            specKey,
            from: testedKey,
            codeKey: codeKeyOf(state),
            jobs: (await planIdle(options, state, memento, tested, "conformance")).jobs,
          };
        }
        const next = state.conformancePlan!.jobs[0];
        if (next !== undefined) {
          state.why = undefined;
          startJob(state, memento, tested, next);
          return;
        }
      } else {
        state.conformancePlan = undefined;
      }
    }
    if (!codeLeft) {
      state.plan = undefined;
      // Its scenarios untested for a step of adding tests it skipped: no conformance pulse starts - it waits on that step.
      const gap = state.conformanceHalted === undefined && readRecord(tip.buildDir) !== null ? gapOf(state, memento) : undefined;
      state.why =
        state.conformanceHalted?.why ??
        (gap === undefined
          ? UP_TO_DATE
          : gap.step === "conformance testing script" && awaitsScript(state, "conformance")
            ? SCRIPT_BEING_WRITTEN("conformance testing script")
            : `waiting for its ${gap.step}: ${gap.text}`);
      return;
    }
    const fromKey = serializeTree(from);
    if (state.plan === undefined || state.plan.specKey !== specKey || state.plan.from !== fromKey || state.plan.jobs.length === 0) {
      if (!mayPlan) {
        state.plan = undefined;
        state.why = LOOK_AGAIN;
        return;
      }
      const { jobs, notes } = await planIdle(options, state, memento, from, "code");
      state.plan = { specKey, from: fromKey, jobs, notes };
      if (jobs.length === 0) {
        state.why = NO_PLAN;
        return;
      }
    }
    if (awaitsScript(state, "unit")) {
      state.why = SCRIPT_BEING_WRITTEN("unit testing script");
      return;
    }
    const lacking = lacksOwnScript(state);
    if (lacking !== undefined) {
      state.why = lacking;
      return;
    }
    state.why = undefined;
    startJob(state, memento, from, state.plan.jobs[0]!);
  };

  const startJob = pulseStarter(options, discard, tick);
  const { statusOf, describe, rowOf, status, planned, mapPlan } = loopView(order, modules, preparing);

  /**
   * The codebases `plainFile` is built in, asked for and looked at once: each planned and started, or told why not.
   * Their statuses are read by the caller once it is no longer preparing them - read before, a codebase with nothing
   * to build would still show as being planned.
   */
  const bringUpStates = async (plainFile: string, given: { model?: string }): Promise<ModuleState[]> => {
    const files = codebasesOf(resolve(options.cwd, plainFile));
    for (const file of files) {
      asked.set(file, { ...ahead.get(file), ...asked.get(file), ...given });
      ahead.delete(file);
    }
    // Asked for, its config is worked out - its own file, or one of a module it requires - and pinned to its pulses.
    const states = withParseCache(() =>
      files.flatMap((file) => chainsFor(file).flatMap((chain) => toBuild(chain).map((entry) => track(chain.slice(0, chain.indexOf(entry) + 1), given, true)))),
    );
    // Asked again, a halted codebase is tried again - one the person halted too. Looked ahead at, its kept plan starts.
    for (const state of states) {
      state.halted = undefined;
      state.held = undefined;
      state.lookedAhead = undefined;
      // Asked for again: its conformance tests are written for every functional spec with scenarios, not only those conform named.
      state.conformanceOnly = undefined;
      // A module below it not built at all: it waits for that one, said at once - the looks go bottom first, each the
      // planner's time, and until its own it would show as being planned. Its look says it again, or moves it on.
      const below = state.running === undefined ? belowOf(state.chain).find((entry) => modules.has(entry.buildDir) && !started(entry)) : undefined;
      if (below !== undefined && state.waitsFor === undefined) {
        state.waitsFor = below.moduleName;
        state.why = `waiting for ${below.moduleName}: the code it is built on is not built yet`;
      }
    }
    await tick();
    return [...new Set(states)];
  };

  const loop: WorkLoop = {
    async bringUp(plainFile, given = {}) {
      // Asked for, it shows as being planned at once; once looked at, it is said as it is - one up to date as that.
      const states = await preparingFor(plainFile, () => bringUpStates(plainFile, given));
      return states.map(statusOf);
    },
    async lookAhead(plainFile, given = {}) {
      // Being planned, it shows so at once; what is planned is said once it is - not as being planned.
      const states = await preparingFor(plainFile, async () => {
        const files = codebasesOf(resolve(options.cwd, plainFile));
        for (const file of files) if (!asked.has(file)) ahead.set(file, { ...ahead.get(file), ...given });
        // Its config pinned as an ask pins it: the plan is made, and its pulses run, with the config regenerate would use.
        const tracked = withParseCache(() =>
          files.flatMap((file) =>
            chainsFor(file).flatMap((chain) => toBuild(chain).map((entry) => track(chain.slice(0, chain.indexOf(entry) + 1), given, true))),
          ),
        );
        // A chain with a pulse running is being built as asked, and goes on; every other codebase is held - one asked for
        // earlier too, which would otherwise start the work the look ahead plans.
        const building = (state: ModuleState) => state.chain.some((entry) => modules.get(entry.buildDir)?.running !== undefined);
        for (const state of tracked) {
          if (!building(state)) state.lookedAhead = true;
          planningAhead.add(state);
        }
        try {
          await tick();
        } finally {
          for (const state of tracked) planningAhead.delete(state);
        }
        return tracked;
      });
      return [...new Set(states)].map(statusOf);
    },
    async plannedPulse(rowId) {
      const found = rowOf(rowId);
      if (found === undefined) return undefined;
      const { state, index } = found;
      const { status, jobs } = describe(state);
      const entry = status.planned[index - 1];
      if (entry === undefined) return undefined;
      const tip = tipEntry(state);
      const pulse: PlannedPulse = {
        id: rowId,
        module: tip.moduleName,
        plainFile: tip.plainFile,
        title: entry.title,
        track: entry.track,
        cases: entry.cases,
        index,
        lookedAhead: state.lookedAhead === true,
      };
      const job = jobs[index - 1];
      const why = (text: string): PlannedPulse => ({ ...pulse, why: text });
      if (entry.planning === true) return why("It is being planned now: its prompt is built once the plan is made.");
      if (entry.afterCode === true || job === undefined)
        return why(
          "It is not planned yet: the conformance tests are planned into pulses once the module's code is built, and their prompt is built from that code.",
        );
      if (state.running !== undefined)
        return why(`Pulse ${state.running.jobId} is running in this codebase: what this pulse is given depends on what that one lands.`);
      if (index > 1)
        return why(
          `It follows ${index - 1} planned pulse${index === 2 ? "" : "s"} here: its prompt depends on what ${index === 2 ? "that one lands" : "they land"}, and is built when it starts.`,
        );
      if (job.track === "conformance")
        return why("A conformance pulse's prompt is built from what the code it tests holds once it is built: it is not shown before.");
      // The plan as kept, and only while it fits the ***plain as it is now - else regenerate would plan again.
      let memento: MementoSnapshot;
      try {
        memento = chainMemento(state.chain);
      } catch (error) {
        return why(`Its ***plain does not parse now: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (state.plan === undefined || !state.plan.jobs.includes(job) || state.plan.specKey !== keyOf(memento)) {
        return why("The ***plain changed since it was planned: regenerate would plan it again. Look ahead again to see the new plan.");
      }
      let ahead: ChainEnd[];
      try {
        ahead = mementoToTheEnd(memento);
      } catch (error) {
        return why(`Its codebase is ${futureDoesNotParse(error instanceof Error ? error.message : String(error))}`);
      }
      const task = await withModuleConfig(state, () => promptOf({ ...memento, tree: job.step.tree, ahead }, job));
      return task !== undefined ? { ...pulse, task } : why("It has no prompt to show.");
    },
    async regenerateAgain(plainFile, given, request = {}) {
      const states = await preparingFor(plainFile, async () => {
        const asked = resolve(options.cwd, plainFile);
        const own = resolveBaseChain(asked, [], undefined, { allowNoFunctionalities: true });
        const module = tipOf(own).moduleName;
        const funcIds = funcIdsNamed(module, [...new Set(Array.isArray(given) ? given : [given])], tipOf(own).funcIds);
        const chains = chainsFor(asked);
        for (const chain of chains) {
          const tip = tipOf(chain);
          if (modules.get(tip.buildDir)?.running !== undefined) throw new Error(`${tip.moduleName} has a pulse running: ask again once it is done.`);
        }
        const found = new Set<string>();
        for (const chain of chains) {
          const tip = tipOf(chain);
          const record = readRecord(tip.buildDir);
          if (record === null) continue;
          const section = tip.moduleName === module ? FUNCTIONAL_REQUIREMENTS : BASE_FUNCTIONAL_SPECS;
          const items = (record[section] as Array<{ module?: string; id?: string }> | undefined) ?? [];
          const named = (item: { module?: string; id?: string }) => (section === FUNCTIONAL_REQUIREMENTS || item.module === module ? (item.id ?? "") : "");
          const taken = items.flatMap((item) => (funcIds.includes(named(item)) ? [named(item)] : []));
          if (taken.length === 0) continue;
          for (const funcId of taken) found.add(funcId);
          const marked = items.map((item) => (funcIds.includes(named(item)) ? { ...item, [REGENERATE_AGAIN]: true } : item));
          writeCodeRecord(tip.buildDir, { ...record, [section]: marked });
          // Its conformance tests were written against the code being replaced: marked with it, in the tests record of the
          // same codebase - the tip's suite holds the chain's - they are written again, checked against the new code, and
          // rewritten where they relied on what the old code chose, once it lands.
          const testsDir = conformanceDirOf(tip);
          const tests = readRecord(testsDir);
          const tested = (tests?.[section] as Array<{ module?: string; id?: string }> | undefined) ?? [];
          if (tested.some((item) => taken.includes(named(item)))) {
            const again = tested.map((item) => (taken.includes(named(item)) ? { ...item, [REGENERATE_AGAIN]: true } : item));
            writeTestsRecord(testsDir, { ...tests, [section]: again });
          }
          recordHistory(tip.buildDir, `${namesOf(module, taken)} to regenerate again`);
        }
        const missing = funcIds.filter((funcId) => !found.has(funcId));
        if (found.size === 0)
          throw new Error(
            `${namesOf(module, missing)} ${missing.length === 1 ? "is" : "are"} not built anywhere, so there is nothing to regenerate again: regenerate builds what is not built.`,
          );
        const brought = await bringUpStates(plainFile, request);
        if (missing.length > 0)
          reportActivity(`  ${namesOf(module, missing)} ${missing.length === 1 ? "is" : "are"} not built anywhere - nothing to regenerate again there`);
        return brought;
      });
      return states.map(statusOf);
    },
    drift(plainFile) {
      return driftFor(resolve(options.cwd, plainFile), modules);
    },
    async conformance(plainFile, request = {}) {
      const file = resolve(options.cwd, plainFile);
      asked.set(file, { ...ahead.get(file), ...asked.get(file), ...(request.model !== undefined ? { model: request.model } : {}) });
      ahead.delete(file);
      const own = resolveBaseChain(file, [], undefined, { allowNoFunctionalities: true });
      const self = tipOf(own);
      // What the person asks for comes first. Its tests are written in its own codebase, before anything is built on it:
      // a codebase built on it - by a module above - is disposable, and is deleted, a pulse running there stopped first;
      // the module above is regenerated from it once they pass. Only when there are tests to write: asked again for tests
      // it has, nothing is touched.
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
      // Written already, and asked for again: the named ones written anew where they are tested; from scratch, the module's
      // tests folder taken out - and started again from the module it requires, unless the whole chain's are asked for.
      const again = named !== undefined && named.length > 0 ? conformAgain(modules, file, self, named) : [];
      if (scratch !== undefined) testsFromScratch(modules, file, scratch === "module");
      const tested = new Set(
        ((readRecord(conformanceDirOf(self))?.[FUNCTIONAL_REQUIREMENTS] as Array<{ id?: string }> | undefined) ?? []).map((item) => item.id),
      );
      const toWrite = (named !== undefined && named.length > 0 ? named : withScenarios).some((funcId) => !tested.has(funcId));
      let wentBack = false;
      // From scratch, the tests are written again at the tips, where they were: nothing built on the module is touched.
      if (scratch === undefined && readRecord(self.buildDir) !== null && toWrite) {
        const why = `${self.moduleName}'s conformance tests were asked for, and they come before anything is built on it`;
        // Built in one folder, the chain is one codebase: nothing is built on the module apart from it.
        for (const chain of builtTips(file).filter((built) => !isOneCodebase(built))) {
          const above = chain.slice(chain.findIndex((entry) => entry.buildDir === self.buildDir) + 1);
          if (above.length === 0) continue;
          wentBack = true;
          for (const entry of above) {
            const running = modules.get(entry.buildDir)?.running;
            if (running === undefined) {
              if (started(entry)) discard(entry, why);
              continue;
            }
            if (running.stopping === true && running.discard !== undefined) continue;
            running.stopping = true;
            running.discard = why;
            reportActivity(`  ${entry.moduleName}: pulse ${running.jobId} is stopped and its codebase deleted - ${why}`);
            options.registry.stop(
              running.jobId,
              `Stopped because you asked for ${self.moduleName}'s conformance tests: they come before anything is built on it. ` +
                `${entry.moduleName}'s codebase is deleted, and it is regenerated from ${self.moduleName} once they pass.`,
            );
          }
        }
      }
      const tracked = withParseCache(() =>
        (wentBack ? [own] : chainsFor(file)).flatMap((chain) => toBuild(chain).map((entry) => track(chain.slice(0, chain.indexOf(entry) + 1), request, true))),
      );
      // The module asked for, in its own codebase - and those below it: never the codebases built on it.
      const asking = tracked.find((state) => tipEntry(state).buildDir === self.buildDir);
      const states = asking !== undefined ? tracked.filter((state) => own.some((entry) => entry.buildDir === tipEntry(state).buildDir)) : tracked;
      const tip = asking ?? states.at(-1);
      // Asked for: what a look ahead held here goes on - the modules below with it, or the module waits for them for ever.
      for (const state of tracked) state.lookedAhead = undefined;
      const asks = named !== undefined && named.length > 0 ? named : undefined;
      // Its tests are written already, and a codebase built on it holds its code: nothing to write, nothing touched.
      if (asking === undefined && asks !== undefined && tip !== undefined && again.length === 0) {
        throw new Error(`${self.moduleName}'s conformance tests for ${namesOf(self.moduleName, asks)} are written already. Nothing was started.`);
      }
      // Only the module asked for: one job for all of its tests, or one a functional spec, as this request asks; a halt cleared.
      for (const state of tip !== undefined ? [tip] : []) {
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
      await tick();
      return [...new Set(states)].map((state) => {
        const status = statusOf(state);
        const writing = status.running !== undefined || status.planned.some((job) => job.track === "conformance");
        if (state !== tip || writing) return status;
        return {
          ...status,
          conformanceNote:
            asks !== undefined
              ? `the conformance tests of ${namesOf(status.module, asks)} are written for ${asks.length === 1 ? "it" : "them"} as built: there is nothing to write`
              : `the conformance tests of ${status.module} are written for every functional spec with scenarios, as built: there is nothing to write`,
        };
      });
    },
    async startOver(plainFile, request = {}) {
      const file = resolve(options.cwd, plainFile);
      const own = resolveBaseChain(file, [], undefined, { allowNoFunctionalities: true });
      const rebuild = new Map<string, { entry: ChainEntry; base: string[] }>();
      for (const chain of [...chainsFor(file), own]) {
        const fresh = newlyBased(chain);
        for (const entry of fresh?.rebuild ?? []) rebuild.set(entry.buildDir, { entry, base: fresh!.modules });
      }
      if (rebuild.size === 0) {
        // Built when functional specs were numbered: the whole chain is regenerated from scratch.
        if ([...chainsFor(file), own].some((chain) => oldCodebases(chain).length > 0)) return loop.fromScratch(plainFile, { ...request, chain: true });
        throw new Error(`Nothing of ${tipOf(own).moduleName} has to be started over: its code is built on every base module in its chain.`);
      }
      for (const { entry } of rebuild.values()) {
        if (modules.get(entry.buildDir)?.running !== undefined) throw new Error(`${entry.moduleName} has a pulse running: ask again once it is done.`);
      }
      for (const { entry, base } of rebuild.values()) startAgain(entry, `it now builds on ${base.join(", ")}, which its code was not built on`);
      return loop.bringUp(plainFile, request);
    },
    async fromScratch(plainFile, { chain, ...request } = {}) {
      const states = await preparingFor(plainFile, async () => {
        const file = resolve(options.cwd, plainFile);
        // Where its code lives: the tips its module is built in, or - none built yet - its own codebase. The whole chain:
        // every codebase in those chains, bottom first - a tip taken back to nothing is otherwise started from a copy of
        // the code below it.
        const chains = chainsFor(file);
        const codebases = [...new Map((chain === true ? chains.flat() : chains.map(tipOf)).map((entry) => [entry.buildDir, entry])).values()];
        for (const entry of codebases) {
          if (modules.get(entry.buildDir)?.running !== undefined)
            throw new Error(`${entry.moduleName} has a pulse running: halt it, or ask again once it is done.`);
        }
        const why = chain === true ? "asked to be regenerated from scratch, with its whole chain" : "asked to be regenerated from scratch";
        for (const entry of codebases) if (started(entry)) startAgain(entry, why);
        return bringUpStates(plainFile, request);
      });
      return states.map(statusOf);
    },
    halt(target, reason) {
      const named = target.trim();
      // A planned row's module - the longest name its id starts with, as a name may hold a hyphen - or a module by its name.
      const state = order
        .map((key) => modules.get(key)!)
        .filter((candidate) => {
          const name = tipEntry(candidate).moduleName;
          return named === name || named.startsWith(`planned-${name}-`);
        })
        .sort((a, b) => tipEntry(b).moduleName.length - tipEntry(a).moduleName.length)[0];
      if (state === undefined) return undefined;
      const tip = tipEntry(state);
      if (state.running === undefined && !existsSync(tip.plainFile)) {
        forget(state);
        asked.delete(tip.plainFile);
        return `${tip.moduleName} is no longer in the project - ${basename(tip.plainFile)} is gone - so nothing was to be built there: it is dropped from the regeneration.`;
      }
      const planned = statusOf(state).planned.length;
      const said = reason !== undefined && reason.trim() !== "" ? ` (${reason.trim()})` : "";
      state.held = { why: `you halted it${said} - nothing runs here until it is asked for again` };
      state.why = state.held.why;
      state.waitsFor = undefined;
      state.plan = undefined;
      state.conformancePlan = undefined;
      const running = state.running;
      if (running !== undefined && running.stopping !== true) {
        running.stopping = true;
        options.registry.stop(
          running.jobId,
          `Halted by you${said}: what it had done is rolled back, and nothing more runs in ${tip.moduleName} until it is asked for again.`,
          "person",
        );
      }
      const above = order
        .map((key) => modules.get(key)!)
        .filter((other) => other !== state && looking.has(other) && other.chain.some((entry) => entry.buildDir === tip.buildDir))
        .map((other) => tipEntry(other).moduleName);
      void tick();
      return [
        `Halted ${tip.moduleName}${said}:`,
        running !== undefined ? ` its running pulse ${running.jobId} is being stopped, and what it had done rolled back;` : "",
        planned > 0 ? ` its ${planned} planned pulse${planned === 1 ? "" : "s"} will not start.` : " nothing more is planned there.",
        " Pulses that landed stay.",
        above.length > 0 ? ` ${above.join(", ")} ${above.length === 1 ? "waits" : "wait"} for it.` : "",
        ` It runs again only when asked for - regenerate ${basename(tip.plainFile)} - a spec change does not start it.`,
      ].join("");
    },
    status,
    planned,
    mapPlan() {
      return mapPlan([...new Set([...asked.keys(), ...ahead.keys()])]);
    },
    async drain() {
      for (;;) {
        // A pulse that settles meanwhile ticks again: its next pulse is started by that tick, so it is waited for too.
        const looking = ticking;
        await looking;
        if (looking !== ticking) continue;
        const running = order.map((key) => modules.get(key)!.running?.jobId).filter((id): id is string => id !== undefined);
        if (running.length === 0) return;
        await Promise.all(running.map((id) => options.registry.wait(id).catch(() => undefined)));
        // Its settling ticks: let it start what comes next before looking again.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    },
  };
  return loop;
}

function trackedModules(options: LoopOptions) {
  const modules = new Map<string, ModuleState>();
  const order: string[] = [];

  const clearPlansAndHalts = (buildDir: string) => {
    const state = modules.get(buildDir);
    if (state === undefined) return;
    state.plan = undefined;
    state.conformancePlan = undefined;
    state.halted = undefined;
    state.conformanceHalted = undefined;
    state.startOver = undefined;
  };

  // A codebase taken back to nothing, and what the loop held of it - plans, halts - with it: built again from the start.
  const startAgain = (entry: ChainEntry, why: string) => {
    startFromScratch(entry, why);
    clearPlansAndHalts(entry.buildDir);
  };
  // A codebase built on a module whose conformance tests the person asked for: disposable - deleted whole, its history with
  // it - and what the loop held of it, so it is regenerated from the start, on the module once its tests pass.
  const discard = (entry: ChainEntry, why: string) => {
    // A `build-into:` folder is the person's: never deleted.
    if (placeOfCode(entry.buildDir) !== undefined) return;
    rmSync(dirname(entry.buildDir), { recursive: true, force: true });
    reportActivity(`  ${entry.moduleName}: its codebase is deleted - ${why}`);
    clearPlansAndHalts(entry.buildDir);
  };

  /** A codebase the loop no longer looks after: nothing of it is shown, planned or waited for. */
  const forget = (state: ModuleState) => {
    const key = tipEntry(state).buildDir;
    modules.delete(key);
    order.splice(order.indexOf(key), 1);
  };

  /**
   * Look after a codebase - its chain up to it - from now on; says its state. Its config is worked out again - its tip's
   * (`configModuleFor`): `asked`, one that cannot be told refuses the ask; otherwise it keeps the one it had.
   */
  const track = (chain: ChainEntry[], request: { model?: string }, asked = false): ModuleState => {
    const tip = tipOf(chain);
    let state = modules.get(tip.buildDir);
    if (state === undefined) {
      state = { chain };
      modules.set(tip.buildDir, state);
      // Bottom of the chain first: a codebase is looked at after those it is built on.
      const at = order.findIndex((key) => modules.get(key)!.chain.some((entry) => entry.buildDir === tip.buildDir));
      if (at === -1) order.push(tip.buildDir);
      else order.splice(at, 0, tip.buildDir);
    }
    state.chain = chain;
    try {
      state.configModule = { name: configModuleFor(tip.plainFile) };
    } catch (error) {
      if (asked) throw error;
    }
    // Its model as its config has it: a module's own file can name a coding model of its own.
    const model = request.model ?? withModuleConfig(state, () => options.modelFor?.(tip.plainFile));
    if (model !== undefined) state.model = model;
    return state;
  };

  return { modules, order, startAgain, discard, forget, track };
}

function planningProgress(options: LoopOptions) {
  /**
   * The modules asked for whose plan is not made yet - their code being deleted, what is left being worked out, the
   * planner not started - by name, with since when: each shows as being planned from the moment it is asked for, not
   * only once the planner runs, so the person never looks at nothing.
   */
  const preparing = new Map<string, { since: number; plainFile: string }>();
  const preparingFor = async <T>(plainFile: string, work: () => Promise<T>): Promise<T> => {
    const name = basename(plainFile).replace(/\.plain$/, "");
    if (preparing.has(name)) return work();
    preparing.set(name, { since: Date.now(), plainFile: resolve(options.cwd, plainFile) });
    options.registry.notify?.();
    // A frame to draw it in before what follows: deleting a codebase and committing it hold the event loop.
    await new Promise((resolve) => setTimeout(resolve, 20));
    try {
      return await work();
    } finally {
      preparing.delete(name);
      options.registry.notify?.();
    }
  };

  return { preparing, preparingFor };
}
