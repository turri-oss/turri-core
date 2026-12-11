import { basename, join } from "node:path";
import type { ScriptKind } from "./test-script-files.ts";

/**
 * The `EnvironmentError` data type and `historyError`: raised when the machine or history lacks what a pulse needs,
 * kept free of the agent runtime so `.plaingit` lineage can raise `historyError` directly.
 */

export const ENVIRONMENT_ERROR_TOOL = "report_environment_error";

/** The harness's own run of a testing script, which failed but not for want of a toolchain. */
export interface EnvironmentScriptRun {
  kind: ScriptKind;
  /** The script's path. */
  path: string;
  exitCode: number;
  /** The end of what it printed. */
  output: string;
}

/** Files on this machine turri's sandbox kept an agent from, and the toolchain folder that holds them. */
export interface SandboxGap {
  paths: string[];
  folder: string;
  /**
   * What the sandbox refused: reading - a toolchain outside what it lets the agents read, which `toolchains:` fixes - or
   * writing, which no line of config allows: a lock file a build tool takes as it runs, a cache it fills.
   */
  access: "read" | "write";
  /** The first path is a lock file - `gradle.lock`, `bin/cache/lockfile`, `*.lck`. */
  lock?: boolean;
}

export class EnvironmentError extends Error {
  // Declared fields, not parameter properties: node's own type stripping cannot run those.
  /** The module whose pulse stopped. */
  readonly moduleName: string;
  /** What the environment lacks. */
  readonly missing: string;
  /** What needs it. */
  readonly neededBy: string;
  /** What showed it: the command, the output. */
  readonly shownBy?: string;
  /** How to fix it, when it is known. */
  fix?: string;
  /** Who found it: an agent, or the harness. */
  readonly source: "agent" | "harness";
  readonly sandbox?: SandboxGap;
  readonly script?: { kind: ScriptKind; path: string };
  readonly scriptRun?: EnvironmentScriptRun;

  constructor(details: {
    moduleName: string;
    missing: string;
    neededBy: string;
    shownBy?: string;
    fix?: string;
    source: "agent" | "harness";
    sandbox?: SandboxGap;
    script?: { kind: ScriptKind; path: string };
    scriptRun?: EnvironmentScriptRun;
  }) {
    super(
      details.sandbox !== undefined
        ? `${details.moduleName} stopped: turri's sandbox kept its agents from ${details.sandbox.access === "write" ? "writing" : "reading"} ${details.sandbox.paths[0]}, which is on this machine.`
        : `${details.moduleName} stopped: the environment lacks ${details.missing}.`,
    );
    this.name = "EnvironmentError";
    this.moduleName = details.moduleName;
    this.missing = details.missing;
    this.neededBy = details.neededBy;
    if (details.shownBy !== undefined) this.shownBy = details.shownBy;
    if (details.fix !== undefined) this.fix = details.fix;
    this.source = details.source;
    if (details.sandbox !== undefined) this.sandbox = details.sandbox;
    if (details.script !== undefined) this.script = details.script;
    if (details.scriptRun !== undefined) this.scriptRun = details.scriptRun;
  }
}

/**
 * Work that passed could not be committed into the module's history: the next pulse, putting the module back to its last
 * commit, would undo it while turri took it as built - so the pulse does not land, and is rolled back like any other that
 * did not, and the person is told why. `said` is what git said.
 */
export function historyError(moduleDir: string, said: string): EnvironmentError {
  const lock = /index\.lock/.test(said);
  return new EnvironmentError({
    moduleName: basename(moduleDir),
    missing: `a commit into the module's history, \`${join(moduleDir, ".plaingit")}\``,
    neededBy: "the work that passed - without the commit, the next pulse would undo it",
    shownBy: `git said: ${said.replace(/\s+/g, " ").trim().slice(0, 600)}`,
    fix: lock
      ? `if no git is still running on it, remove \`${join(moduleDir, ".plaingit", "index.lock")}\`, which a git stopped mid-commit left behind.`
      : "fix what git said - a full disk, files it cannot read - so a commit can be made there.",
    source: "harness",
  });
}
