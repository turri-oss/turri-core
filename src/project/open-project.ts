// Project discovery, setup in plain/ and switching captures to in-place builds.
// func-id: [discover-project, open-project, switch-in-place]
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { writeSetting } from "./config-edit.ts";
import { CONFIG_FILE } from "./config-files.ts";
import { type PulseMode } from "./config-schema.ts";
import { DEFAULT_MODEL_SET, globalModels, writeQuickStartConfig } from "./config-template.ts";
import { readProjectConfig } from "./config.ts";
import { isWithin, MODULES_DIR, slashed } from "./paths.ts";

/** The folder a codebase's own project is in. */
export const PROJECT_FOLDER = "plain";

/** How the folder turri opens in was found. */
export type ProjectFound =
  /** The folder started in is a project, or is inside one. */
  | "project"
  /** The folder's `plain/` is its project. */
  | "plain-folder"
  /** The folder is inside the codebase of a project above it - the one it builds into, or is captured from: that project. */
  | "built-into"
  /** No project: the folder is a codebase, and its project is set up in its `plain/`, captured from it. */
  | "set-up"
  /** No project, and none set up: an empty folder, the home folder or the disk's root - turri opens where it is. */
  | "none";

/** Where turri opens, and how that was found. */
export interface ProjectPlace {
  /** The folder to open turri in: the project's - for `set-up`, the `plain/` it is set up in. */
  dir: string;
  /** How it was found. */
  found: ProjectFound;
  /** The project's codebase: the folder it builds into (`build-into:`), else the one it is captured from (`capture-from:`). */
  codebase?: string;
  /** Whether the project builds into `codebase` (`build-into:`): its code is regenerated there, in place. */
  buildsInto?: boolean;
}

/** How turri opens a project. */
export interface OpenProjectOptions {
  /**
   * Build into the codebase: a project set up in a codebase's `plain/` says `build-into: ..` as well as `capture-from: ..`,
   * and one set up before that is captured from a codebase and builds into none is made to build into it - unless modules
   * are built in `plain_modules/` already. Unset, a codebase's project is regenerated in `plain_modules/`, the codebase
   * never written.
   */
  buildInto?: boolean;
  /** Write `capture-conformance:` into the opened or newly set-up project's `config.turri.yaml` (`--skip-capture-conformance`). */
  captureConformance?: boolean;
  /** Write `pulse-mode:` into the opened or newly set-up project's `config.turri.yaml` (`--pulse-per-module`). */
  pulseMode?: PulseMode;
}

/** Where turri opened, once a project was set up where one is wanted: with what to tell the person, a line or two. */
export interface OpenedProject extends ProjectPlace {
  /** What was found or done, for the person - none when turri opens in the folder it was started in, as it found it. */
  note?: string;
}

const MODULE_SETTINGS_PATTERN = /^config\.turri\..+\.yaml$/;

function entriesOf(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function isDir(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function isDefiniteProject(dir: string): boolean {
  if (!isDir(dir)) return false;
  const entries = entriesOf(dir);
  return entries.some((name) => name === MODULES_DIR || name === CONFIG_FILE || MODULE_SETTINGS_PATTERN.test(name));
}

function hasDirectPlainFile(dir: string): boolean {
  if (!isDir(dir)) return false;
  return entriesOf(dir).some((name) => {
    if (!name.endsWith(".plain")) return false;
    try {
      return statSync(join(dir, name)).isFile();
    } catch {
      return false;
    }
  });
}

function hasVisibleEntries(dir: string): boolean {
  return entriesOf(dir).some((name) => !name.startsWith("."));
}

function codebaseOfProject(projectDir: string): { codebase?: string; buildsInto?: boolean } {
  try {
    const cfg = readProjectConfig(projectDir);
    if (cfg.buildInto) return { codebase: resolve(projectDir, cfg.buildInto), buildsInto: true };
    if (cfg.captureFrom) return { codebase: resolve(projectDir, cfg.captureFrom), buildsInto: false };
    return {};
  } catch {
    return {};
  }
}

function withCodebase(dir: string, found: ProjectFound): ProjectPlace {
  const cb = codebaseOfProject(dir);
  return cb.codebase !== undefined ? { dir, found, codebase: cb.codebase, buildsInto: cb.buildsInto } : { dir, found };
}

function searchAncestors(start: string, home: string): ProjectPlace | undefined {
  let current = dirname(start);
  while (current !== dirname(current)) {
    if (current === home) break;
    if (isDefiniteProject(current)) return withCodebase(current, "project");
    const child = join(current, PROJECT_FOLDER);
    if (isDefiniteProject(child)) {
      const cb = codebaseOfProject(child);
      if (cb.codebase && isWithin(start, cb.codebase)) {
        return { dir: child, found: "built-into", codebase: cb.codebase, buildsInto: cb.buildsInto };
      }
    }
    current = dirname(current);
  }
  return undefined;
}

/**
 * Where turri opens from `dir`, writing nothing: for `set-up`, the `plain/` a project would be set up in - what
 * `openProject` does. A host that asks the person before setting a project up asks this first.
 */
export function projectPlaceFor(dir: string): ProjectPlace {
  const start = resolve(dir);
  const child = join(start, PROJECT_FOLDER);
  if (isDefiniteProject(child)) return withCodebase(child, "plain-folder");
  if (isDefiniteProject(start)) return withCodebase(start, "project");

  const home = resolve(homedir());
  const ancestor = searchAncestors(start, home);
  if (ancestor) return ancestor;

  if (hasDirectPlainFile(child)) return withCodebase(child, "plain-folder");
  if (hasDirectPlainFile(start)) return withCodebase(start, "project");

  const isRoot = start === dirname(start);
  const isHomeOrAncestor = isWithin(home, start);
  if (isRoot || isHomeOrAncestor || !isDir(start) || !hasVisibleEntries(start)) {
    return { dir: start, found: "none" };
  }
  if (existsSync(child)) {
    if (!isDir(child) || hasVisibleEntries(child)) {
      return { dir: start, found: "none" };
    }
  }
  return { dir: child, found: "set-up", codebase: start, buildsInto: false };
}

function displayPath(target: string, start: string): string {
  if (isWithin(target, start) && target !== start) {
    return slashed(relative(start, target));
  }
  return target;
}

function builtModulesIn(projectDir: string): string[] {
  const dir = join(projectDir, MODULES_DIR);
  return entriesOf(dir).filter((name) => !name.startsWith(".") && existsSync(join(dir, name, "code")));
}

function switchToInPlace(place: ProjectPlace): { place: ProjectPlace; note: string } {
  let captureFrom: string | undefined;
  try {
    captureFrom = readProjectConfig(place.dir).captureFrom;
  } catch {
    captureFrom = undefined;
  }
  if (!captureFrom) {
    return {
      place,
      note: "It is captured from no codebase (capture-from:), so there is none to build into: name the folder in build-into: to build there.",
    };
  }
  const built = builtModulesIn(place.dir);
  if (built.length > 0) {
    const verb = built.length === 1 ? "is" : "are";
    return {
      place,
      note: `It goes on building in ${MODULES_DIR}/, not into ${captureFrom}: ${built.join(", ")} ${verb} built there already - remove ${MODULES_DIR}/ to build into the codebase from the start.`,
    };
  }
  try {
    writeSetting(place.dir, "build-into", captureFrom);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      place,
      note: `It could not be made to build into ${captureFrom}: ${message}`,
    };
  }
  return {
    place: { ...place, codebase: resolve(place.dir, captureFrom), buildsInto: true },
    note: `It builds into the codebase now (build-into: ${captureFrom}), on the code already in it.`,
  };
}

function applyOpeningOptions(projectDir: string, options: OpenProjectOptions): void {
  if (!existsSync(join(projectDir, CONFIG_FILE))) return;
  try {
    if (options.captureConformance !== undefined) {
      writeSetting(projectDir, "capture-conformance", options.captureConformance);
      if (options.captureConformance === false && readProjectConfig(projectDir).conformanceTests === true) {
        writeSetting(projectDir, "conformance-tests", false);
      }
    }
    if (options.pulseMode !== undefined) {
      writeSetting(projectDir, "pulse-mode", options.pulseMode);
    }
  } catch {
    // Stop silently on the first settings error.
  }
}

function locationNotice(place: ProjectPlace, start: string): string | undefined {
  if (place.found === "project") return undefined;
  const shown = displayPath(place.dir, start);
  const verb = place.buildsInto ? "builds into" : "is captured from";
  if (place.found === "plain-folder") {
    const relation = place.codebase ? `, which ${verb} ${place.codebase === start ? "it" : displayPath(place.codebase, start)}` : "";
    return `turri runs in ${shown}, this folder's project${relation}.`;
  }
  if (place.found === "built-into" && place.codebase) {
    return `turri runs in ${shown}, the project that ${verb} ${displayPath(place.codebase, start)}.`;
  }
  return undefined;
}

function openWithoutProject(start: string, found: ProjectPlace, options: OpenProjectOptions): OpenedProject {
  const child = join(start, PROJECT_FOLDER);
  if (isDir(start) && hasVisibleEntries(start) && isDir(child) && hasVisibleEntries(child)) {
    return {
      ...found,
      note: `${displayPath(child, start)} holds files of yours and no project, so turri sets no project up in it and runs here - move them out of the way to have one set up there.`,
    };
  }
  if (options.buildInto === true) {
    return { ...found, note: "This folder holds no codebase to build into - --in-place does nothing here." };
  }
  return found;
}

function setupNewProject(start: string, found: ProjectPlace, options: OpenProjectOptions): OpenedProject {
  const shown = displayPath(found.dir, start);
  const inPlace = options.buildInto === true;
  try {
    writeQuickStartConfig(found.dir, DEFAULT_MODEL_SET, {
      modelsFromGlobal: true,
      captureFrom: "..",
      ...(inPlace ? { buildInto: ".." } : {}),
    });
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).trim();
    return { dir: start, found: "none", note: `turri could not set up a project in ${shown}: ${message}` };
  }
  applyOpeningOptions(found.dir, options);
  const baseNote = inPlace
    ? `turri set this codebase's project up in ${shown} and runs there: it builds into the codebase (build-into: ..), on the code already in it.`
    : `turri set this codebase's project up in ${shown} and runs there: it is captured from the codebase (capture-from: ..) and regenerated in plain_modules/, the codebase never written - turri --in-place builds into it instead.`;
  const hint = globalModels() ? "" : " Your global config names no models yet - turri login --global sets them.";
  return { ...found, buildsInto: inPlace, note: `${baseNote}${hint}` };
}

function openExistingProject(start: string, found: ProjectPlace, options: OpenProjectOptions): OpenedProject {
  let current = found;
  let switchNote: string | undefined;
  if (options.buildInto === true && !current.buildsInto) {
    const switched = switchToInPlace(current);
    current = switched.place;
    switchNote = switched.note;
  }
  applyOpeningOptions(current.dir, options);
  const notes = [locationNotice(current, start), switchNote].filter((n): n is string => Boolean(n));
  return notes.length > 0 ? { ...current, note: notes.join(" ") } : current;
}

/**
 * Where turri opens from `dir` (`projectPlaceFor`), the project set up first when the folder is a codebase with none: its
 * `plain/` made, its config.turri.yaml saying `capture-from: ..` - and `build-into: ..` too when `options.buildInto` asks -
 * and naming no models - the person's global config's. Asked to build into the codebase, a project captured from one
 * and building into none is made to (`buildIntoCodebase`). One that cannot be written leaves turri where it is, and says why.
 */
export async function openProject(dir: string, options: OpenProjectOptions = {}): Promise<OpenedProject> {
  const start = resolve(dir);
  const found = projectPlaceFor(start);
  if (found.found === "none") return openWithoutProject(start, found, options);
  if (found.found === "set-up") return setupNewProject(start, found, options);
  return openExistingProject(start, found, options);
}
