import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { readProjectConfig } from "./config.ts";
import { globalModels, initConfig } from "./init-config.ts";
import { isWithin, MODULES_DIR } from "./regenerate/paths.ts";

/**
 * Where turri opens, from the folder it is started in - the one rule every front end follows before it opens a session
 * (docs/core.md#where-turri-opens), so a person starts turri anywhere and never moves it by hand:
 *
 * - the folder's `plain/` is a project - its config is there - so turri opens in it: a codebase's own project;
 * - the folder is a project, or is inside one, so turri opens in that project;
 * - the folder is inside the codebase a project builds into (`build-into:`), the project in a `plain/` above it, so turri
 *   opens in that project;
 * - the folder's `plain/` holds ***plain, or the folder does - a project with no config yet;
 * - none of these, and the folder holds files: it is a codebase of the person's, and turri sets its project up in its
 *   `plain/`, building into it (`build-into: ..`), the models the person's global config's;
 * - none of these, and the folder is empty - a project started from nothing - or is the home folder or the disk's root:
 *   turri opens where it is, setting nothing up.
 */

/** The folder a codebase's own project is in. */
export const PROJECT_FOLDER = "plain";

/** How the folder turri opens in was found. */
export type ProjectFound =
  /** The folder started in is a project, or is inside one. */
  | "project"
  /** The folder's `plain/` is its project. */
  | "plain-folder"
  /** The folder is inside the codebase a project builds into: that project. */
  | "built-into"
  /** No project: the folder is a codebase, and its project is set up in its `plain/`, building into it. */
  | "set-up"
  /** No project, and none set up: an empty folder, the home folder or the disk's root - turri opens where it is. */
  | "none";

/** Where turri opens, and how that was found. */
export interface ProjectPlace {
  /** The folder to open turri in: the project's - for `set-up`, the `plain/` it is set up in. */
  dir: string;
  /** How it was found. */
  found: ProjectFound;
  /** The folder the project builds into (`build-into:`), when it names one. */
  codebase?: string;
}

/** Where turri opened, once a project was set up where one is wanted: with what to tell the person, a line or two. */
export interface OpenedProject extends ProjectPlace {
  /** What was found or done, for the person - none when turri opens in the folder it was started in, as it found it. */
  note?: string;
}

/** Whether a folder is a project for certain: its config, or `plain_modules`. */
function isProject(dir: string): boolean {
  try {
    return existsSync(join(dir, MODULES_DIR)) || readdirSync(dir).some((name) => name === "config.turri.yaml" || /^config\.turri\..+\.yaml$/.test(name));
  } catch {
    return false;
  }
}

/** Whether a folder holds ***plain of its own: a .plain file in it. */
function holdsPlain(dir: string): boolean {
  try {
    return readdirSync(dir, { withFileTypes: true }).some((entry) => entry.isFile() && entry.name.endsWith(".plain"));
  } catch {
    return false;
  }
}

/** Whether a folder holds nothing of anyone's - nothing at all, or hidden entries alone (`.git`, `.DS_Store`). */
function isEmpty(dir: string): boolean {
  try {
    return readdirSync(dir).every((name) => name.startsWith("."));
  } catch {
    return true;
  }
}

/** The folder a project builds into, resolved, when its config names one. */
function codebaseOf(project: string): string | undefined {
  try {
    const named = readProjectConfig(project).buildInto;
    return named !== undefined && named !== "" ? resolve(project, named) : undefined;
  } catch {
    return undefined;
  }
}

/** A place, with the codebase its project builds into when it names one. */
function placeAt(dir: string, found: ProjectFound): ProjectPlace {
  const codebase = codebaseOf(dir);
  return { dir, found, ...(codebase !== undefined ? { codebase } : {}) };
}

/**
 * Where turri opens from `dir`, writing nothing: for `set-up`, the `plain/` a project would be set up in - what
 * `openProject` does. A host that asks the person before setting a project up asks this first.
 */
export function projectPlaceFor(dir: string): ProjectPlace {
  const at = resolve(dir);
  const plain = join(at, PROJECT_FOLDER);
  if (isProject(plain)) return placeAt(plain, "plain-folder");
  if (isProject(at)) return placeAt(at, "project");
  // A folder inside a project, or inside the codebase a project above it builds into: the home folder and the disk's
  // root are never looked in - a project there is no project of this folder's.
  const home = resolve(homedir());
  for (let up = dirname(at); up !== dirname(up) && up !== home; up = dirname(up)) {
    if (isProject(up)) return placeAt(up, "project");
    const above = join(up, PROJECT_FOLDER);
    if (isProject(above)) {
      const codebase = codebaseOf(above);
      if (codebase !== undefined && isWithin(at, codebase)) return { dir: above, found: "built-into", codebase };
    }
  }
  if (holdsPlain(plain)) return placeAt(plain, "plain-folder");
  if (holdsPlain(at)) return placeAt(at, "project");
  if (at === home || dirname(at) === at || isWithin(home, at) || !isFolder(at) || isEmpty(at)) return { dir: at, found: "none" };
  return { dir: plain, found: "set-up", codebase: at };
}

function isFolder(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Where turri opens from `dir` (`projectPlaceFor`), the project set up first when the folder is a codebase with none: its
 * `plain/` made, its config.turri.yaml saying `build-into: ..` and naming no models - the person's global config's. One
 * that cannot be written leaves turri where it is, and says why.
 */
export async function openProject(dir: string): Promise<OpenedProject> {
  const at = resolve(dir);
  const place = projectPlaceFor(at);
  const shown = (path: string) => (isWithin(path, at) && path !== at ? relative(at, path) : path);
  if (place.found === "project" || place.found === "none") return place;
  if (place.found === "plain-folder") return { ...place, note: `turri runs in ${shown(place.dir)}, this folder's project${place.codebase === undefined ? "" : place.codebase === at ? ", which builds into it" : `, which builds into ${place.codebase}`}.` };
  if (place.found === "built-into") return { ...place, note: `turri runs in ${place.dir}, the project that builds into ${place.codebase}.` };
  let written: { written: boolean; message: string };
  try {
    written = await initConfig(place.dir, { vendor: "other", buildInto: "..", modelsFromGlobal: true });
  } catch (error) {
    written = { written: false, message: error instanceof Error ? error.message : String(error) };
  }
  if (!written.written) return { dir: at, found: "none", note: `turri could not set up a project in ${place.dir}: ${written.message.trim()}` };
  return {
    ...place,
    note:
      `turri set this codebase's project up in ${shown(place.dir)} and runs there: it builds into the codebase (build-into: ..), on the code already in it.` +
      (globalModels() === undefined ? " Your global config names no models yet - turri init-config --global sets them." : ""),
  };
}
