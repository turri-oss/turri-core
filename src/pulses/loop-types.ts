import type { SpecGap } from "../agent/index.ts";
import type { JobCases } from "../plan/index.ts";
import type { SpecStep } from "../plan/index.ts";
import type { TestingStep } from "../project/index.ts";
import type { SpecSnapshot } from "../regenerate/index.ts";
import type { JobSteering } from "../regenerate/index.ts";
import type { Job, JobDetails, PulseCases } from "./jobs.ts";

export type { PulseCases };

/** A planned job: its title, why, its cases, and its step - its diff and the spec it leaves. */
export interface PlannedJob {
  title: string;
  reason: string;
  cases: JobCases;
  step: SpecStep;
  /** What it builds: the code, or the conformance tests of what the code is built from. */
  track: Track;
}

/** The two things a codebase is brought up in: its code, and - on the code as built - its conformance tests. */
export type Track = "code" | "conformance";

/** What renders a job. Injectable, so the loop can be tested without a model. */
export type JobRunner = (
  job: {
    plainFile: string;
    moduleName: string;
    buildDir: string;
    spec: SpecSnapshot;
    planned: PlannedJob;
    model?: string;
    cwd: string;
    /** A code job's: how the loop steers it when the spec changes inside what it regenerates - and the record it lands. */
    steering?: JobSteering;
  },
  onDelta: (delta: string) => void,
) => Promise<{ landed: boolean; report: string; story?: string; specGaps?: SpecGap[]; stoppedAt?: NonNullable<JobDetails["stoppedAt"]> }>;

/** A codebase as the loop sees it, for the person. */
export interface ModuleStatus {
  module: string;
  plainFile: string;
  /** The job running now, if one is. */
  running?: { jobId: string; title: string; steered?: string[] };
  /**
   * The jobs planned after it, in order: the module's code jobs, then its conformance jobs. The conformance tests of
   * its functional specs with scenarios, behind while its code is still to build - `afterCode`, `specs` those
   * functional specs as `module:func-id` - come last: they are planned into pulses only once the code is built, but are
   * shown, so what follows the code is seen.
   */
  planned: Array<{ title: string; cases: JobCases; track: Track; planning?: true; afterCode?: true; specs?: string[] }>;
  /**
   * Where the plan of its code fell back: a planner's answer that was not given or did not hold, a group split for its
   * size.
   */
  planNotes?: string[];
  /** Why nothing runs there, when nothing does. */
  why?: string;
  /** What asking for conformance tests changed there, when it changed nothing: they are written for what is built already. */
  conformanceNote?: string;
  /**
   * It now builds on base modules its code was not built on - `base` - and is built only once its code is started
   * over on them: these codebases' code and tests taken out, kept in their history, and built again from the
   * bottom of the chain. Or - `old` - these codebases were built when functional specs were numbered, before they had
   * func-ids: nothing is built on them, and the whole chain is regenerated from scratch. Never done unasked:
   * `startOver` does it.
   */
  startOver?: { base: string[]; codebases: string[]; old?: true };
  /** The module whose config.turri.<module>.yaml it is built with, over config.turri.yaml - its own, or a base module's - when one is. */
  configModule?: string;
  /** Pure renames turri makes once the running pulse ends - a func-id or a scenario-id, nothing else with it: nothing regenerated. */
  renames?: string[];
  /**
   * The base folder its codebase started from (base-folder.ts): the folder on disk as `base-folder:` in config.turri.yaml
   * named it (distinct from a `.plain` base module), and how many of the files that came from it the codebase has still -
   * carried up with the code to a module built on it. None when it started from none, or has no code yet.
   */
  baseFolder?: { folder: string; files: number };
}

/** What is left to regenerate in a codebase - see `WorkLoop.drift`. */
export interface DriftReport {
  module: string;
  plainFile: string;
  /** The code's work, from its record to the spec now: null, none - built from the spec as it is. */
  code: JobCases | null | undefined;
  /** The conformance tests' work: null, none; undefined, none are written here. */
  conformance: JobCases | null | undefined;
  running?: { jobId: string; title: string };
  /** Why nothing is regenerated there: halted, or its spec does not parse. */
  why?: string;
  startOver?: ModuleStatus["startOver"];
  /** Pure renames not made yet - a func-id or a scenario-id, nothing else changed with it: made by turri, nothing regenerated. */
  renames?: string[];
  /** How its base folder stands against what its codebase started from, when they do not agree (base-folder.ts). */
  baseFolder?: string;
  /** conform named these functional specs, as `module:func-id`: the conformance tests are written for them alone until the module is asked for again. */
  conformanceOnly?: string[];
  /** Conformance tests are off here (`conformance-tests:`): none written or run. */
  conformanceOff?: true;
  /**
   * Where each built functional spec's code is, from the code map (code-map.ts): by `module:func-id`, the files its
   * pulses changed and what each added there.
   */
  codeMap?: Array<{ spec: string; files: Array<{ file: string; what: string }> }>;
  /**
   * Regenerated from scratch in the folder it builds into: the functional specs still to build again, every pulse
   * sealed from the old code until none is left. Their code is taken out by the rebuild's first pulse - `takenOut` once it has landed.
   */
  takingOut?: string[];
  takenOut?: true;
}

export interface WorkLoop {
  /**
   * Bring a spec's module up to the spec as the .plain files have it now - in the codebases where its
   * code lives, and every module it is built on that has to be built first - planning and starting the
   * first jobs. Asked again, it clears a halt - one the person asked for too. Says what it planned.
   */
  bringUp(plainFile: string, options?: { model?: string }): Promise<ModuleStatus[]>;
  /**
   * Plan a spec's module as `bringUp` would - the same codebases, its config pinned - and start nothing: the plans are kept, and its pulses held until regenerate, conform or /regenerate
   * asks for the module. Then the first pulse of the kept plan starts as it is, planned again only when the ***plain or
   * what it is built from changed since. A module the person halted stays halted, and a codebase whose
   * chain has a pulse running goes on as it was, planning what follows it. Says what is planned.
   */
  lookAhead(plainFile: string, options?: { model?: string }): Promise<ModuleStatus[]>;
  /**
   * A planned row (`planned-<module>-N`, as `planned` names it) as the loop keeps it: its cases and, for the next pulse
   * of a codebase with nothing running, the whole prompt its coding agent will get - built from the kept plan, never
   * planned again. Otherwise, or when the ***plain changed since the plan was made, `why` says why no
   * prompt is shown. Undefined when no row has that id.
   */
  plannedPulse(rowId: string): Promise<PlannedPulse | undefined>;
  /**
   * Regenerate functional specs of a module again, their spec changed or not - each named by its func-id: each is marked to regenerate again in
   * the record of every codebase it is built in - committed - and they are brought up to their spec, the marked ones
   * planned as any change is. Their code is there: the jobs that regenerate them are told to regenerate it again, not
   * to build it anew.
   */
  regenerateAgain(plainFile: string, funcIds: string | string[], options?: { model?: string }): Promise<ModuleStatus[]>;
  /**
   * What is left to regenerate, for a spec's module, in each codebase where its code lives: the code's work from its
   * record to the spec now, and the conformance tests' - planning nothing, starting nothing.
   */
  drift(plainFile: string): DriftReport[];
  /**
   * Write and run the conformance tests of a spec's module - of the functional specs named, or of every one - on the
   * code as it is built, in the codebases where its code lives: for this session, whatever the config says. Asked
   * again, it clears a halt. Says what it planned.
   *
   * A functional spec named whose tests are written already has them written again: marked in the tests record of
   * every codebase it is tested in - committed - and written anew there, its code untouched. `fromScratch` works where
   * its code lives, as regenerating it from scratch does - the tip of each chain it is built in, never a codebase in the
   * middle: the tip's tests folder taken out - committed first, so its history keeps it - and the tests written again
   * there: `"module"` starting from a copy of the tests of the module the tip requires, `"chain"` from nothing, every
   * functional spec of the chain written anew. The code is untouched, and nothing else is. Destructive: asked for only
   * when the person asked for it. Not both: from scratch writes every one of them again.
   */
  conformance(plainFile: string, options?: { funcIds?: string[]; model?: string; separately?: boolean; fromScratch?: "module" | "chain" }): Promise<ModuleStatus[]>;
  /**
   * Start over the codebases of a spec's module that now require a module their code was not built on (see
   * `ModuleStatus.startOver`): their code and conformance tests taken out - committed, so their history keeps
   * them - and the module brought up, from the bottom of its chain. Destructive: asked for only once the person
   * agreed. Says what it planned.
   */
  startOver(plainFile: string, options?: { model?: string }): Promise<ModuleStatus[]>;
  /**
   * Regenerate a spec's module from scratch: every codebase where its code lives taken back to nothing - its code and
   * conformance tests taken out, committed so its history keeps them - and the module brought up from its spec, planned
   * into pulses as any work is. With `chain`, every codebase of its requires chains too, the base's included: nothing
   * below is copied up, and the whole chain is built again from the bottom - after modules were split or moved, when
   * the code below was laid out for modules that are no more. Destructive: asked for only when the person asked for
   * it. Says what it planned.
   */
  fromScratch(plainFile: string, options?: { model?: string; chain?: boolean }): Promise<ModuleStatus[]>;
  /**
   * Halt a module's planned work, as the person asked: `target` is a planned row's id (`planned-<module>-...`) or the
   * module's name. A module's pulses are planned again from its spec each look, so it is the module that is halted, not
   * one row: its pulse running is stopped and rolled back, nothing is planned or started there - nor in the modules built
   * on it, which wait for it - until it is asked for again; a spec change does not start it. A module whose .plain file is
   * gone is forgotten. Says what it did - undefined when the target names no module the loop looks after.
   */
  halt(target: string, reason?: string): string | undefined;
  /** Every codebase the loop looks after, bottom of each chain first. */
  status(): ModuleStatus[];
  /**
   * The jobs planned after the running ones, as jobs are listed - queued, each after the one before it -
   * for the job panel and pulses. Not started, they are not the registry's: planned again, they change.
   */
  planned(): Job[];
  /**
   * What the regeneration draws on top of the files: the .plain files asked for, and each codebase's pulses - running and
   * planned, numbered, with the trees each goes between - and why nothing moves there, when nothing does.
   */
  mapPlan(): MapPlan;
  /** Resolves once nothing runs and nothing more can start. */
  drain(): Promise<void>;
}

/** A planned pulse as `WorkLoop.plannedPulse` tells it. */
export interface PlannedPulse {
  /** The planned row's id. */
  id: string;
  module: string;
  plainFile: string;
  title: string;
  track: Track;
  cases: JobCases;
  /** Its place among the codebase's planned pulses, from 1. */
  index: number;
  /** Planned by a look ahead: it waits for regenerate, conform or /regenerate to start it. */
  lookedAhead: boolean;
  /** The coding agent's task, whole: the next pulse of a codebase with nothing running, from the kept plan. */
  task?: string;
  /** Why no task is shown, when none is. */
  why?: string;
}

/** A pulse as the regeneration places it: by the items its trees differ in. */
export interface MapPulse {
  /** Its number among the module's pulses this session - planned ones' provisional. */
  number: number;
  title: string;
  track: Track;
  running: boolean;
  /** Its id in the jobs listed - the running job's, or the planned row's - for the pulse list to go to. */
  rowId: string;
  /** The trees it goes between, serialized. */
  before: string;
  after: string;
  /**
   * The conformance tests that follow the code still to build - not planned, so with no trees: the functional specs they
   * are written for, each as `module:func-id`.
   */
  specs?: string[];
}

/** A codebase as the regeneration reads the loop. */
export interface MapCodebase {
  module: string;
  plainFile: string;
  buildDir: string;
  /** The pulses running and planned, in order. */
  pulses: MapPulse[];
  /** The track the planner is cutting now. */
  planning?: Track;
  /** The module below it that it waits for. */
  waitsFor?: string;
  /** Whether any of its functional specs has scenarios, and so conformance tests. */
  conformance: boolean;
  /** Why nothing runs there, when nothing does. */
  why?: string;
  /** What asking for conformance tests changed there, when it changed nothing: they are written for what is built already. */
  conformanceNote?: string;
  /**
   * Halted, or the planner found no plan: it needs the person. `pulse`, the pulse that did not land; `cause`, what went
   * wrong in it, in a few words - its tests never passed, the machine lacks a toolchain.
   */
  stuck?: { why: string; pulse?: { number: number; before: string; after: string }; cause?: string };
}

export interface MapPlan {
  /** The .plain files asked for, in the order they were. */
  files: string[];
  codebases: MapCodebase[];
}

/** How many of a module's functional specs are completed in the codebase a run delivers - see `functionalityCompletion`. */
export interface ModuleCompletion {
  module: string;
  /** Its own functional specs, as its spec has them now. */
  specified: number;
  /** Of those, the ones the delivered codebase's code record has as the spec has them now. */
  completed: number;
  /** Its own functional specs with scenarios: those that are tested - one with no test plain file is not. */
  withScenarios: number;
  /** Of the completed ones, those its conformance tests are recorded as written for, as the spec has them now - their scenarios too. */
  conformanceTested: number;
  /** Those conformance-tested ones, by func-id: for a host that shows each functional spec's state. */
  tested: string[];
  /** Its functional specs not completed, by func-id. */
  incomplete: string[];
}

/**
 * Why conform starts nothing when a step of adding tests is still to take - the test reqs, the conformance testing
 * script, the scenarios: not a failure but what conform needs first, each step one the chat takes itself.
 */
export class TestingStepsMissing extends Error {
  /** The module whose steps they are. */
  readonly module: string;
  /** The steps still to take, in their order. */
  readonly steps: TestingStep[];

  constructor(message: string, module: string, steps: TestingStep[]) {
    super(message);
    this.module = module;
    this.steps = steps;
  }
}

/** Why nothing was started when a functional spec named is not in its module. */
export class FunctionalSpecNotFound extends Error {}
