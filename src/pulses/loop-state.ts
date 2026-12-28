import { existsSync, readFileSync } from "node:fs";
import { codeTree, readRecord, inheritedRecord, adoptDigests, writeCodeRecord, writeTestsRecord, recordHistory } from "../codebase/index.ts";
import { conformanceDirOf } from "../conformance/index.ts";
import type { MarshalledPlainSource } from "../plain/index.ts";
import { type ChunkAgents, serializeTree } from "../plan/index.ts";
import {
  agentTestingFor,
  type ChainEntry,
  projectRootOf,
  withConfigModule,
  type ScriptKind,
  projectRootFor,
  configModuleFor,
  moduleConfigsOf,
  findTestScripts,
} from "../project/index.ts";
import type { JobSteering, MementoSnapshot } from "../regenerate/index.ts";
import type { JobRegistry, Job } from "./jobs.ts";
import { scriptBeingWritten } from "./scripts-being-written.ts";
import type { PlannedJob, Track, ModuleStatus, JobRunner } from "./loop-types.ts";
import { tipOf, chainMemento } from "./loop-chain.ts";
import { NO_OWN_SCRIPT } from "./loop-describe.ts";

export interface ModuleState {
  /** The module's requires chain, bottom first: the module itself last. */
  chain: ChainEntry[];
  model?: string;
  /**
   * The module whose config file it is built with (`configModuleFor`) - none, the project's config alone - worked out
   * each time it is tracked: its plans, pulses and testing scripts read the config with it.
   */
  configModule?: { name: string | undefined };
  /** The code's plan: planned again when the memento or where it starts from changes. */
  plan?: { mementoKey: string; from: string; jobs: PlannedJob[]; notes: string[] };
  /** The conformance tests' plan, apart from the code's: planned from what they are written for. */
  /** `codeKey`: the code record it was planned against - what the tests are written for follows the code; it changed, the plan is made again. */
  conformancePlan?: { mementoKey: string; from: string; codeKey: string; jobs: PlannedJob[] };
  running?: {
    jobId: string;
    /** Its number among the module's pulses this session, from 1: what the regeneration calls it. */
    number: number;
    planned: PlannedJob;
    from: MarshalledPlainSource;
    after: MarshalledPlainSource;
    stopping?: boolean;
    /** Running on although the memento moved on from it - allow-to-stop-jobs is false - and why: said once a reason. */
    keptDespite?: string;
    /** A code job's steering: what it lands, what its agent is told, and how many times it was steered. */
    steering?: JobSteering;
    /** Stopped for the conformance tests of a module below - asked for by the person - and why: its codebase is deleted once it settles. */
    discard?: string;
  };
  /** The conformance tests a job a functional spec, as the person asked when they asked for them - not one job for all. */
  conformanceSeparately?: boolean;
  /**
   * The functional specs conform named, when it named some (by identity, records.ts `identityOf`): the conformance track
   * writes their tests alone, the others' left as they are - behind, as drift says - until the module is asked for again
   * or conform names none. Each functional spec as it read then: one whose text or scenarios change after joins them.
   */
  conformanceOnly?: { specs: Set<string>; read: Map<string, string> };
  /** The track being planned into jobs now, nothing running: what is next is shown while it is. */
  planning?: Track;
  /** When the planning now going on began: what the live panel counts from. */
  planningSince?: number;
  /** The conformance tests halted, the code going on: until the memento or the code changes from `key`, or they are asked for again. */
  conformanceHalted?: { why: string; key: string; scripts: string };
  /**
   * Nothing runs here until the memento changes from `mementoKey`, or it is asked for again. `pulse`: the one that did not
   * land - its number, and the trees it went between - for the regeneration to say which items it was regenerating.
   */
  halted?: { why: string; mementoKey: string; scripts?: string; pulse?: { number: number; before: string; after: string }; cause?: string };
  /** Halted by the person (`WorkLoop.halt`): nothing runs here until it is asked for again - a memento change does not start it. */
  held?: { why: string };
  /**
   * Planned by a look ahead (`WorkLoop.lookAhead`) and held there - apart from the person's halt (`held`) and a pulse's
   * (`halted`): its plans are kept, nothing starts and nothing is written here, and it is planned again only by the next
   * look ahead, until regenerate, conform or /regenerate asks for it.
   */
  lookedAhead?: true;
  /** Its base folder (`base-folder:` in config.turri.yaml) as the status says it, and what it was read at - the two records' times: read again only when either moves. */
  baseFolder?: { at: string; baseFolder: ModuleStatus["baseFolder"] };
  /** How many pulses have started here this session: the next is numbered one more. */
  pulses?: number;
  /** The memento as the last look read it. */
  seen?: MementoSnapshot;
  /** Why the last look started nothing here. */
  why?: string;
  /** The module below it that it waits for, while it does: not planned until that one is built. */
  waitsFor?: string;
  /** Its code has to be started over on modules it was not built on - see `ModuleStatus.startOver`. */
  startOver?: ModuleStatus["startOver"];
}

export interface LoopOptions {
  registry: JobRegistry;
  cwd: string;
  /** The model a job uses, asked when a module is brought up. */
  modelFor?: (plainFile: string) => string | undefined;
  /** The planner's agents. false: none - a functional spec a job. Default: the LLM ones, on `plannerModel`. */
  planner?: ChunkAgents | false;
  /** The planner's model, read afresh each plan for the module it plans - the chat's, in a conversation. */
  plannerModel?: string | ((plainFile: string) => string | undefined);
  /** Regenerates a job. Default: regeneration from a ***plain diff, landing on its unit tests. */
  run?: JobRunner;
  /** Writes and runs a conformance job's tests. Default: a ***plain diff's conformance run, the whole suite with it. */
  runConformance?: JobRunner;
  /**
   * A pulse landed: its codebase's commit, once its line is in the notes - the commit what is built on it builds on.
   * Called before the codebase's next pulse starts; what it does - a launch, under launch-after-pulse - runs on its own.
   */
  landed?: (input: { job: Job; plainFile: string; moduleName: string; commit: string; title: string }) => void;
}

export const tipEntry = (state: ModuleState) => tipOf(state.chain);

/** Where what the loop decides for a module is recorded: its tip's project, the module and the pulse it is about. */
export const loopPlace = (state: ModuleState, job: string) => {
  const tip = tipEntry(state);
  return { project: projectRootOf(tip.buildDir), module: tip.moduleName, job };
};

/** `work` with the codebase's config pinned - its module's own file, or one it requires - once it is worked out. */
export const withModuleConfig = <T>(state: ModuleState, work: () => T): T =>
  state.configModule !== undefined ? withConfigModule(state.configModule.name, work) : work();

export const keyOf = (memento: MementoSnapshot) => serializeTree(codeTree(memento.tree));

/** What a codebase is built from: its record, or - nothing built - what it starts from, the code of the module it requires. */
export const builtOf = (state: ModuleState): MarshalledPlainSource => {
  const tip = tipEntry(state);
  const record = readRecord(tip.buildDir);
  if (record !== null) return codeTree(record);
  const below = state.chain.find((entry) => entry.moduleName === tip.base);
  const source = below === undefined ? null : readRecord(below.buildDir);
  return source === null ? {} : codeTree(inheritedRecord(source, below!.moduleName));
};

/** Where a codebase's conformance tests are: the module's tests folder. */
export const testsDirOf = (state: ModuleState) => {
  const tip = tipEntry(state);
  return conformanceDirOf(tip);
};

/** What the conformance tests are written for, by their record - nothing, when there is none. */
export const testedOf = (state: ModuleState): MarshalledPlainSource => readRecord(testsDirOf(state)) ?? {};

/** What the code is built from, as a key: a conformance plan made against other code is made again. */
export const codeKeyOf = (state: ModuleState): string => serializeTree(readRecord(tipEntry(state).buildDir) ?? {});

/**
 * Whether a testing script of this kind is being written for a codebase now - one it lacks, or one written over: it waits
 * for it, rather than fail for want of it or run against the old one, and is looked at again once the run ends.
 */
export const awaitsScript = (state: ModuleState, kind: ScriptKind): boolean => {
  const tip = tipEntry(state);
  const root = projectRootFor(tip.plainFile, tip.buildDir);
  // Lacking the script, or with one being written over: a pulse started now would run without it, or against the old one.
  return !agentTestingFor(tip.plainFile) && scriptBeingWritten(root, kind, configModuleFor(tip.plainFile));
};

/**
 * Why a codebase waits for a unit testing script of its own, or undefined: the project's modules name their scripts in
 * config files of their own - each its own stack's - and none applies to it, nor names a script it could run. Its
 * script is still to come: a pulse started now would stop for want of one. Looked at again when a script run ends, or
 * the module is asked for again.
 */
export const lacksOwnScript = (state: ModuleState): string | undefined => {
  const tip = tipEntry(state);
  const root = projectRootFor(tip.plainFile, tip.buildDir);
  if (agentTestingFor(tip.plainFile) || configModuleFor(tip.plainFile) !== undefined || moduleConfigsOf(root).length === 0) return undefined;
  const found = withModuleConfig(state, () => findTestScripts(root, tip.plainFile, tip.buildDir));
  return found.unit !== undefined ? undefined : `${NO_OWN_SCRIPT}${found.notes?.unit !== undefined ? ` ${found.notes.unit}` : ""}`;
};

/**
 * A record written before linked resources were hashed has the hashes of the files as they are now - committed, with
 * nothing running there - so the code is taken to be built from them, rather than everything linking one built again.
 */
export const hashResources = (state: ModuleState, memento: MementoSnapshot) => {
  // A look ahead only reads.
  if (state.lookedAhead === true) return;
  const code = tipEntry(state).buildDir;
  for (const dir of [code, testsDirOf(state)]) {
    const record = readRecord(dir);
    const hashed = adoptDigests(record, memento.tree);
    if (record === null || hashed === null || serializeTree(hashed) === serializeTree(record)) continue;
    (dir === code ? writeCodeRecord : writeTestsRecord)(dir, hashed);
    recordHistory(dir, "the record's linked resources hashed, as their files are now");
  }
};

/**
 * The testing scripts a codebase runs - unit, conformance and prepare - each by its path and what it holds now: a halt
 * keeps it, and is lifted once it changes - a script fixed, or another one named.
 */
export const scriptsKey = (state: ModuleState): string => {
  const tip = tipEntry(state);
  try {
    if (agentTestingFor(tip.plainFile)) return "agent-testing";
    const found = withModuleConfig(state, () => findTestScripts(projectRootFor(tip.plainFile, tip.buildDir), tip.plainFile, tip.buildDir));
    return [found.unit, found.conformance, found.prepare]
      .map((path) => (path !== undefined && existsSync(path) ? `${path}\n${readFileSync(path, "utf8")}` : ""))
      .join("\0");
  } catch {
    return "";
  }
};

/** What a conformance halt holds for: the memento and what the code is built from, as they are. */
export const conformanceKey = (state: ModuleState): string => {
  try {
    return `${serializeTree(chainMemento(state.chain).tree)}\n${serializeTree(readRecord(tipEntry(state).buildDir) ?? {})}`;
  } catch {
    return "";
  }
};
