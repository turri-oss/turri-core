import { basename, relative } from "node:path";
import {
  agentTestingFor,
  brokenConfig,
  CONFIG_FILE,
  configModuleFor,
  findTestScripts,
  moduleConfigFile,
  moduleConfigsOf,
  projectDirOf,
  slashed,
  withConfigModule,
} from "../project/index.ts";
import { pulseName, type JobRegistry } from "./jobs.ts";
import type { WorkLoop } from "./loop.ts";
import { scriptBeingWritten } from "./scripts-being-written.ts";

/**
 * Why a module cannot be built with the config it would be built with, and stopping a pulse on the work loop - shared
 * by the session's `work`, `preview`, and the chat's `loop-tools`.
 */
export function unbuildableConfig(plainFile: string): string | undefined {
  const root = projectDirOf(plainFile);
  const broken = brokenConfig(root);
  if (broken !== undefined) return broken;
  let own: string | undefined;
  try {
    own = configModuleFor(plainFile);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  if (agentTestingFor(plainFile)) return undefined;
  const files = moduleConfigsOf(root);
  if (files.length === 0 || own !== undefined || findTestScripts(root).unit !== undefined || scriptBeingWritten(root, "unit")) return undefined;
  const scripts = files.map((each) => {
    const unit = withConfigModule(each, () => findTestScripts(root).unit);
    return `${moduleConfigFile(each)}${unit !== undefined ? ` (${slashed(relative(root, unit))})` : ""}`;
  });
  const name = basename(plainFile, ".plain");
  return (
    `${basename(plainFile)} would be built with ${CONFIG_FILE} alone - it has no ${moduleConfigFile(name)}, and none of its ` +
    `base modules has one - and that names no unit testing script, so every pulse would stop. The modules' own ` +
    `files: ${scripts.join(", ")}. Name its testing scripts in its own file - the settings tool, with module ${basename(plainFile)} - ` +
    `or ask the user which, when the ***plain does not make it plain.`
  );
}

/** `work`, once the module asked for can be built with the config it would be built with - refused before anything is planned otherwise (`unbuildableConfig`). */
export function whenBuildable<T>(plainFile: string, work: () => T): T {
  const unbuildable = unbuildableConfig(plainFile);
  if (unbuildable !== undefined) throw new Error(`Nothing was started: ${unbuildable}`);
  return work();
}

/** Halt a pulse by its id, or the start of it: what it was, and what moves up behind it. `reason`: why, kept with it. */
export function stopJob(jobs: JobRegistry, named: string, reason?: string, loop?: WorkLoop): string {
  const module = /^planned-/.test(named.trim()) || !jobs.list().some((job) => job.id.startsWith(named.trim())) ? loop?.halt(named, reason) : undefined;
  if (module !== undefined) return module;
  const matches = jobs.list().filter((job) => job.id.startsWith(named.trim()));
  if (matches.length === 0) return `No pulse ${named}. The pulses tool lists them.`;
  if (matches.length > 1) return `'${named}' matches ${matches.map((job) => job.id).join(", ")}. Give more of the id.`;
  const target = matches[0]!;
  const behind = jobs.list().filter((job) => job.status === "queued" && job.waitingOn.includes(target.id));
  const stopped = jobs.stop(target.id);
  if (stopped === undefined) return `${pulseName(target)} is already ${target.status}.`;
  if (reason !== undefined && reason.trim() !== "") stopped.note = `Halted: ${reason.trim()}`;
  const queued = behind.length > 0 ? ` Queued behind it, now moving up: ${behind.map((job) => `${pulseName(job)} (${job.id})`).join(", ")}.` : "";
  const inMemento =
    target.kind === "regenerate"
      ? " Its change is still in the .plain files: nothing more is regenerated in that codebase until the memento changes or it is asked " +
        "for again with regenerate - then it is regenerated with the rest. To drop the change, take it out of the memento and regenerate."
      : "";
  return stopped.status === "stopped"
    ? `Stopped ${pulseName(target)} (${target.id}) before it started.${queued}${inMemento}`
    : `Stopping ${pulseName(target)} (${target.id}): its agent is being stopped now.${queued}${inMemento}`;
}
