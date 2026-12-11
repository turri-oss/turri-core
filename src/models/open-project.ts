import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { CONFIG_FILE, CONFIG_KEYS, readProjectConfig, type PulseMode } from "../project/index.ts";
import { writeSetting } from "../project/index.ts";
import { globalModels, initConfig } from "./init-config.ts";
import { isWithin, MODULES_DIR } from "../project/index.ts";

/**
 * Where turri opens, from the folder it is started in - the one rule every front end follows before it opens a session
 * (docs/core.md#where-turri-opens), so a person starts turri anywhere and never moves it by hand:
 *
 * - the folder's `plain/` is a project - its config is there - so turri opens in it: a codebase's own project;
 * - the folder is a project, or is inside one, so turri opens in that project;
 * - the folder is inside the codebase of a project in a `plain/` above it - the one it builds into (`build-into:`), or is
 *   captured from (`capture-from:`) - so turri opens in that project;
 * - the folder's `plain/` holds ***plain, or the folder does - a project with no config yet;
 * - none of these, and the folder holds files: it is a codebase of the person's, and turri sets its project up in its
 *   `plain/` - one new or empty, never a `plain/` holding files of the person's - captured from it (`capture-from: ..`) and regenerated in `plain_modules/` - building into the codebase
 *   (`build-into: ..`) only when asked (`OpenProjectOptions.buildInto`) - the models the person's global config's;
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

/** A project's codebase, resolved: the folder it builds into, else the one it is captured from - none when it names neither. */
function codebaseOf(project: string): { codebase: string; buildsInto: boolean } | undefined {
  try {
    const { buildInto, captureFrom } = readProjectConfig(project);
    if (buildInto !== undefined && buildInto !== "") return { codebase: resolve(project, buildInto), buildsInto: true };
    if (captureFrom !== undefined && captureFrom !== "") return { codebase: resolve(project, captureFrom), buildsInto: false };
    return undefined;
  } catch {
    return undefined;
  }
}

/** A place, with its project's codebase when it names one. */
function placeAt(dir: string, found: ProjectFound): ProjectPlace {
  const of = codebaseOf(dir);
  return { dir, found, ...(of !== undefined ? { codebase: of.codebase, buildsInto: of.buildsInto } : {}) };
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
      const of = codebaseOf(above);
      if (of !== undefined && isWithin(at, of.codebase)) return { dir: above, found: "built-into", codebase: of.codebase, buildsInto: of.buildsInto };
    }
  }
  if (holdsPlain(plain)) return placeAt(plain, "plain-folder");
  if (holdsPlain(at)) return placeAt(at, "project");
  if (at === home || dirname(at) === at || isWithin(home, at) || !isFolder(at) || isEmpty(at)) return { dir: at, found: "none" };
  // A plain/ of the person's own - files in it, no project, no ***plain - is theirs: no project is set up over it.
  if (existsSync(plain) && !isEmpty(plain)) return { dir: at, found: "none" };
  return { dir: plain, found: "set-up", codebase: at, buildsInto: false };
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
 * `plain/` made, its config.turri.yaml saying `capture-from: ..` - and `build-into: ..` too when `options.buildInto` asks -
 * and naming no models - the person's global config's. Asked to build into the codebase, a project captured from one
 * and building into none is made to (`buildIntoCodebase`). One that cannot be written leaves turri where it is, and says why.
 */
export async function openProject(dir: string, options: OpenProjectOptions = {}): Promise<OpenedProject> {
  const at = resolve(dir);
  const place = projectPlaceFor(at);
  const shown = (path: string) => (isWithin(path, at) && path !== at ? relative(at, path) : path);
  if (place.found === "none") {
    // A codebase whose plain/ holds files of the person's: its project is not set up there, and that is said.
    const plain = join(at, PROJECT_FOLDER);
    if (place.dir === at && isFolder(plain) && !isEmpty(plain) && !isEmpty(at)) {
      return { ...place, note: `${shown(plain)} holds files of yours and no project, so turri sets no project up in it and runs here - move them out of the way to have one set up there.` };
    }
    // Asked to build into a codebase where there is none - an empty folder, the home folder, the disk's root: said, not done.
    return options.buildInto === true ? { ...place, note: "This folder holds no codebase to build into - --in-place does nothing here." } : place;
  }
  if (place.found !== "set-up") {
    const turned = options.buildInto === true ? buildIntoCodebase(place) : undefined;
    const now = turned?.place ?? place;
    applyOpenSettings(now.dir, options);
    const where =
      now.found === "project"
        ? undefined
        : now.found === "plain-folder"
          ? `turri runs in ${shown(now.dir)}, this folder's project${now.codebase === undefined ? "" : `, which ${now.buildsInto === true ? "builds into" : "is captured from"} ${now.codebase === at ? "it" : now.codebase}`}.`
          : `turri runs in ${now.dir}, the project that ${now.buildsInto === true ? "builds into" : "is captured from"} ${now.codebase}.`;
    const note = [where, turned?.note].filter((line) => line !== undefined).join(" ");
    return { ...now, ...(note !== "" ? { note } : {}) };
  }
  const inPlace = options.buildInto === true;
  let written: { written: boolean; message: string };
  try {
    written = await initConfig(place.dir, { vendor: "other", captureFrom: "..", ...(inPlace ? { buildInto: ".." } : {}), modelsFromGlobal: true });
  } catch (error) {
    written = { written: false, message: error instanceof Error ? error.message : String(error) };
  }
  if (!written.written) return { dir: at, found: "none", note: `turri could not set up a project in ${place.dir}: ${written.message.trim()}` };
  applyOpenSettings(place.dir, options);
  return {
    ...place,
    buildsInto: inPlace,
    note:
      (inPlace
        ? `turri set this codebase's project up in ${shown(place.dir)} and runs there: it builds into the codebase (build-into: ..), on the code already in it.`
        : `turri set this codebase's project up in ${shown(place.dir)} and runs there: it is captured from the codebase (capture-from: ..) and regenerated in plain_modules/, the codebase never written - turri --in-place builds into it instead.`) +
      (globalModels() === undefined ? " Your global config names no models yet - turri login --global sets them." : ""),
  };
}

/**
 * Make a project captured from a codebase build into it (`build-into:` naming what `capture-from:` does), as
 * `OpenProjectOptions.buildInto` asks: nothing for one that builds into its codebase already, and said, not done, for one
 * captured from none, or with modules built in `plain_modules/` - built there, they would be built again from nothing.
 */
function applyOpenSettings(projectDir: string, options: OpenProjectOptions): void {
  if (!existsSync(join(projectDir, CONFIG_FILE))) return;
  try {
    if (options.captureConformance !== undefined) {
      writeSetting(projectDir, CONFIG_KEYS.captureConformance, options.captureConformance);
      if (options.captureConformance === false && readProjectConfig(projectDir).conformanceTests === true) {
        writeSetting(projectDir, CONFIG_KEYS.conformanceTests, false);
      }
    }
    if (options.pulseMode !== undefined) {
      writeSetting(projectDir, CONFIG_KEYS.pulseMode, options.pulseMode);
    }
  } catch {
    /* a config that does not parse is left for turri to report */
  }
}

function buildIntoCodebase(place: ProjectPlace): { place?: ProjectPlace; note?: string } {
  if (place.buildsInto === true) return {};
  let captureFrom: string | undefined;
  try {
    captureFrom = readProjectConfig(place.dir).captureFrom;
  } catch {
    captureFrom = undefined;
  }
  if (captureFrom === undefined || captureFrom === "") {
    return { note: `It is captured from no codebase (capture-from:), so there is none to build into: name the folder in build-into: to build there.` };
  }
  const modules = join(place.dir, MODULES_DIR);
  const built = existsSync(modules) ? readdirSync(modules).filter((name) => !name.startsWith(".") && existsSync(join(modules, name, "code"))) : [];
  if (built.length > 0) {
    return { note: `It goes on building in ${MODULES_DIR}/, not into ${resolve(place.dir, captureFrom)}: ${built.join(", ")} ${built.length === 1 ? "is" : "are"} built there already - remove ${MODULES_DIR}/ to build into the codebase from the start.` };
  }
  try {
    writeSetting(place.dir, CONFIG_KEYS.buildInto, captureFrom);
  } catch (error) {
    return { note: `It could not be made to build into ${resolve(place.dir, captureFrom)}: ${error instanceof Error ? error.message : String(error)}` };
  }
  return { place: { ...place, codebase: resolve(place.dir, captureFrom), buildsInto: true }, note: `It builds into the codebase now (build-into: ${captureFrom}), on the code already in it.` };
}
