import { basename, resolve } from "node:path";
import { PLAIN_SOURCE_FILE_EXTENSION, withParseCache } from "../plain/index.ts";
import { refuseTestPlainFile } from "../project/index.ts";
import { createJobRegistry } from "./jobs.ts";
import { createWorkLoop, functionalityCompletion, type DriftReport, type ModuleCompletion, type WorkLoop } from "./loop.ts";
import { projectPlainFiles } from "../project/index.ts";

/** What is left to regenerate in each codebase of the module's chain - planning nothing, starting nothing, calling no model. */
export function readDrift(plainFile: string, cwd = process.cwd()): DriftReport[] {
  const file = resolve(cwd, plainFile);
  refuseTestPlainFile(file);
  return createWorkLoop({ registry: createJobRegistry(), cwd, planner: false }).drift(file);
}

/**
 * How each module of a project stands, in one call: what `WorkLoop.drift` and `functionalityCompletion` say of it, each
 * as they say it alone. One look at the whole project: each file parsed once, each record read once, the modules below
 * shared by every chain they are in - where asking module by module parses and reads the chain below each again.
 */
export interface ModuleStanding {
  /** The module's .plain file. */
  plainFile: string;
  module: string;
  /** `drift(plainFile)`: what is left to regenerate in every codebase of its chain - undefined when drift could not say (`driftError`). */
  drift?: DriftReport[];
  driftError?: string;
  /** `functionalityCompletion(plainFile)`: its chain's functional specs completed, one entry per chain - undefined with `completionError`. */
  completion?: Array<{ codebase: string; modules: ModuleCompletion[] }>;
  completionError?: string;
}

export interface StandingOptions {
  /**
   * The work loop whose drift is read - the session's, which knows its running pulses and halts. Without one, a loop of
   * its own that starts nothing, as the codebases' records have them.
   */
  loop?: WorkLoop;
  /** The .plain files to look at. Without them, the project's modules (`projectSources`). */
  files?: string[];
}

/** Every module of a project, how it stands - see `ModuleStanding`. */
export function projectStanding(projectDir: string, options: StandingOptions = {}): ModuleStanding[] {
  const root = resolve(projectDir);
  const files = (options.files ?? projectPlainFiles(root)).map((file) => resolve(root, file));
  const loop = options.loop ?? createWorkLoop({ registry: createJobRegistry(), cwd: root });
  return withParseCache(() =>
    files.map((plainFile): ModuleStanding => {
      const standing: ModuleStanding = { plainFile, module: basename(plainFile, PLAIN_SOURCE_FILE_EXTENSION) };
      try {
        standing.drift = loop.drift(plainFile);
      } catch (error) {
        standing.driftError = messageOf(error);
      }
      try {
        standing.completion = functionalityCompletion(plainFile);
      } catch (error) {
        standing.completionError = messageOf(error);
      }
      return standing;
    }),
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** How far each module is built and conformed, and what drifted, read from disk - a session's `work.standing` knows its live work too. */
export function projectStandingAt(projectDir: string, files?: string[]): ModuleStanding[] {
  return projectStanding(projectDir, files !== undefined ? { files } : {});
}
