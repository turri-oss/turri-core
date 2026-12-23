import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, posix } from "node:path";
import { LINUX_MACHINE, MACOS_MACHINE, missingToolchain } from "../system/index.ts";
import { isWithin, MODULES_DIR, type ScriptKind } from "../project/index.ts";
import { passedCredentials } from "./agent-env.ts";

/**
 * When the machine or sandbox lacks what a pulse needs - a toolchain, a system library, a credential, a history commit -
 * no agent can fix it, and none tries: the pulse stops and is rolled back, the module's later pulses wait, and the person
 * is told what is missing, how to fix it, and how to run it again.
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

/** A file's name that says it is a lock: `lockfile`, `x.lock`, `x.lck`, `.lock-x`, `x.lock.y`. */
const LOCK_FILE = /(?:^|[._-])(?:lock|lck|lockfile)(?:$|[._-])/i;

/** What says the sandbox refused a write, not a read: writing, creating, a lock not taken - not a name with "lock" in it. */
const WRITE_REFUSED = /\b(?:writ(?:e|es|ing|able)|creat(?:e|es|ing)|acquir(?:e|ing)|(?:take|obtain|get) (?:a |the )?lock|locking|read-only file system)\b/i;

/** A folder named for a version - `24.16.0`, `v22.3.0`, `3.12.4` - the root of a version manager's install. */
const VERSION = /^v?\d+\.\d+/;

/** The parts of an install below its root, where the root ends: `…/24.16.0/lib/node_modules/…` ends before `lib`. */
const INSIDE_INSTALL = new Set(["bin", "lib", "lib64", "libexec", "share", "include", "node_modules"]);

/** The toolchain folder a file is part of: its version manager's install, else the folder above its bin or lib, else its own. */
function toolchainFolder(path: string): string {
  const parts = path.split("/");
  for (let at = parts.length - 2; at > 0; at -= 1) if (VERSION.test(parts[at]!)) return parts.slice(0, at + 1).join("/");
  const inside = parts.findIndex((part, at) => at > 1 && INSIDE_INSTALL.has(part));
  return inside > 1 ? parts.slice(0, inside).join("/") : posix.dirname(path);
}

/**
 * What an agent reported the machine lacks, read for what it says of turri's own sandbox: a file it names that is on
 * this machine - outside the project and the system's folders, which the sandbox already lets it read - is not missing,
 * the sandbox hid it.
 */
export function sandboxGapOf(
  text: string,
  options: { project?: string; exists?: (path: string) => boolean; platform?: NodeJS.Platform } = {},
): SandboxGap | undefined {
  const platform = options.platform ?? process.platform;
  if (platform === "win32") return undefined;
  const exists = options.exists ?? existsSync;
  const system = platform === "darwin" ? MACOS_MACHINE : LINUX_MACHINE;
  const within = (path: string, root: string) => path === root || path.startsWith(`${root}/`);
  const named = [...text.matchAll(/(?:^|[\s'"`(=:])(\/[^\s'"`()<>,;]+)/g)].map((match) => match[1]!.replace(/[.:]+$/, ""));
  const isLock = (path: string) => LOCK_FILE.test(posix.basename(path));
  const found = [...new Set(named)].filter(
    (path) =>
      path.split("/").length > 3 &&
      (exists(path) || (isLock(path) && exists(posix.dirname(path)))) &&
      !system.some((root) => within(path, root)) &&
      (options.project === undefined || !within(path, options.project)),
  );
  if (found.length === 0) return undefined;
  const paths = [...found.filter(isLock), ...found.filter((path) => !isLock(path))];
  const lock = isLock(paths[0]!);
  return { paths, folder: toolchainFolder(paths[0]!), access: lock || WRITE_REFUSED.test(text) ? "write" : "read", ...(lock ? { lock } : {}) };
}

/**
 * What the person is told, in the chat, at the end of `turri regenerate`, and in the job's log. `rerun`: the command that runs
 * the work again, as the pulse knows it - the memento the person ran; without it, the module's own memento by its name.
 */
export function describeEnvironmentError(error: EnvironmentError, rerun?: string): string {
  const again = `Then re-run: \`${rerun ?? `turri regenerate ${error.moduleName}.plain`}\`, or say "resume" in the chat.`;
  const needed = `Needed by: ${error.neededBy}${error.shownBy !== undefined ? ` (${error.shownBy})` : ""}.`;
  const gap = error.sandbox;
  if (gap?.access === "write") {
    const what = gap.lock === true ? `the lock file \`${gap.paths[0]}\`, which the build takes as it runs` : `\`${gap.paths[0]}\``;
    const home = homedir();
    const inHome = isWithin(gap.paths[0]!, home);
    return [
      `**${error.moduleName} stopped: turri's sandbox kept its agents from writing ${what} - it is on this machine; nothing is missing, and nothing needs installing.**`,
      needed,
      "An agent's commands write only their module's folders, their own home and temporary folder, and the package caches turri " +
        "points the build tools at - no setting lets them write anywhere else, and `toolchains:` lets them read a folder, not write it.",
      inHome
        ? "To fix: it is in your home, not the agents' own - the tool found your home without `$HOME`, as a JVM does for `user.home`, " +
          "or a setting of yours points it there. Have it use `$HOME` instead - for a JVM tool, `-Duser.home=$HOME` where the build " +
          "starts its JVM - and the agents' own home takes it."
        : `To fix: it is in a toolchain's own install, \`${gap.folder}\`, which the build writes into as it runs - and the agents may ` +
          "not change a toolchain. Have the build keep it elsewhere if the tool has a setting for it, or install a copy of the " +
          "toolchain that keeps its writes in its cache.",
      again,
    ].join("\n");
  }
  if (gap !== undefined) {
    return [
      `**${error.moduleName} stopped: turri's sandbox kept its agents from reading \`${gap.paths[0]}\` - it is on this machine; nothing is missing.**`,
      needed,
      `To fix: let the agents read that toolchain - add its folder to \`toolchains:\` in config.turri.yaml, keeping what is there: \`toolchains: [${gap.folder}]\`. Nothing needs installing.`,
      again,
    ].join("\n");
  }
  return [
    `**${error.moduleName} stopped: the environment lacks ${error.missing}.**`,
    `Needed by: ${error.neededBy}${error.shownBy !== undefined ? ` (${error.shownBy})` : ""}.`,
    `To fix: ${error.fix ?? "provide it on this machine, then run it again."}`,
    again,
  ].join("\n");
}

/** An agent's report that the machine lacks something. */
export interface EnvironmentReport {
  missing: string;
  neededBy: string;
  shownBy?: string;
  /** The harness's run of the testing script, when it failed but not for want of a toolchain. */
  scriptRun?: EnvironmentScriptRun;
}

/**
 * Whether a report stands - the pulse stops - or not, and what the agent is told then. One that stands though the
 * harness's run did not show what it says is missing carries that run.
 */
export type ReportVerdict = { stands: true; scriptRun?: EnvironmentScriptRun } | { stands: false; reply: string };

/** How much of the harness's run a report that does not stand is shown, at most. */
const RUN_SHOWN_CHARS = 4000;

/**
 * An agent's report checked against the harness's own run of the testing script - on this machine, outside the agent's
 * sandbox, the run that decides whether the work is done.
 */
export function checkAgainstScript(
  run: () => Promise<{ exitCode: number; output: string }>,
  script: string,
  kind: ScriptKind,
): (report: EnvironmentReport) => Promise<ReportVerdict> {
  let shown = false;
  return async () => {
    const result = await run();
    const name = basename(script);
    if (result.exitCode === 0) {
      return {
        stands: false,
        reply:
          `Not recorded: the harness ran the project's testing script, ${name}, on this machine itself, and it passed - ` +
          "the machine has what the work needs. What failed was your shell: your commands run behind a sandbox the " +
          "testing scripts do not. Respect the denied path. Other tools on PATH can still work. Carry on with the work and " +
          "check it with the tool that runs the testing script as the harness does.",
      };
    }
    if (missingToolchain(result) !== undefined) return { stands: true };
    const output = result.output.length > RUN_SHOWN_CHARS ? `...\n${result.output.slice(-RUN_SHOWN_CHARS)}` : result.output;
    if (shown) return { stands: true, scriptRun: { kind, path: script, exitCode: result.exitCode, output } };
    shown = true;
    return {
      stands: false,
      reply:
        `Not recorded yet: the harness ran the project's testing script, ${name}, on this machine itself - outside your ` +
        `sandbox - and it exited ${result.exitCode}, but not for want of a toolchain. Read its output below. A failure ` +
        "of the code or the tests is yours to fix; if it shows the machine lacks what you reported, call " +
        `${ENVIRONMENT_ERROR_TOOL} again and it stands.\n\n${output}`,
    };
  };
}

/**
 * A testing script that cannot find its toolchain: the machine lacks it, and no change to the code or the tests would
 * pass the script - so it is the environment's, found by the harness. `missing` is what the run's output named.
 */
export function toolchainError(missing: { command?: string }, details: { moduleName: string; script: string; kind: "unit" | "conformance" }): EnvironmentError {
  const what = `${details.kind} testing script`;
  const needs = missing.command !== undefined ? `\`${missing.command}\`` : `a toolchain the ${what} needs`;
  return new EnvironmentError({
    moduleName: details.moduleName,
    missing: needs,
    neededBy: `the ${what}, \`${basename(details.script)}\``,
    shownBy: missing.command !== undefined ? `it could not find \`${missing.command}\`` : "it exited saying a toolchain is missing",
    fix: `install ${missing.command ?? "it"} on this machine, so the testing script finds it on its PATH.`,
    source: "harness",
  });
}

/**
 * A testing script the time limit stopped while it was still making progress - judged so by the debugger,
 * from where its output stops: nothing hangs, the suite needs more time than a test run may take.
 */
export function timeLimitError(
  run: { timeoutMs: number; elapsedMs?: number },
  details: { moduleName: string; script: string; kind: "unit" | "conformance"; reason: string },
): EnvironmentError {
  const limit = Math.round(run.timeoutMs / 1000);
  return new EnvironmentError({
    moduleName: details.moduleName,
    missing: `more time for a test run than its ${limit}s limit`,
    neededBy: `the ${details.kind} testing script, \`${basename(details.script)}\``,
    shownBy: `it ran ${Math.round((run.elapsedMs ?? run.timeoutMs) / 1000)}s and was stopped at the limit, still making progress - ${details.reason.replace(/\s+/g, " ").trim().slice(0, 400)}`,
    fix:
      `give a test run more time - raise \`command-timeout\`, in seconds, above ${limit} (e.g. \`command-timeout: ${limit * 3}\`) in config.turri.yaml - ` +
      "/settings command-timeout, or the person's global ~/.turri/config.turri.yaml for every project; TURRI_COMMAND_TIMEOUT in turri's environment wins over both - " +
      "or make the suite faster: what it installs or builds on every run, and the tests that take longest.",
    source: "agent",
  });
}

/**
 * A testing script that fails whatever the code and its tests are - judged so by the debugger,
 * from the script's own lines and the run.
 */
export function scriptFaultError(
  at: "script" | "machine",
  details: { moduleName: string; script: string; kind: "unit" | "conformance"; reason: string; fix?: string },
): EnvironmentError {
  const what = `${details.kind} testing script`;
  const name = `\`${basename(details.script)}\``;
  const reason = details.reason.replace(/\s+/g, " ").trim().slice(0, 600);
  const fix = details.fix?.replace(/\s+/g, " ").trim().slice(0, 600);
  return at === "script"
    ? new EnvironmentError({
        moduleName: details.moduleName,
        missing: `a ${what} that can pass - ${name} fails whatever the code and its tests are`,
        neededBy: `every pulse of ${details.moduleName}: the ${what} decides whether its work passes`,
        shownBy: reason,
        fix: `change the ${what}, \`${details.script}\`${fix !== undefined && fix !== "" ? ` - ${fix}` : ""}. turri's agents may not change the testing scripts.`,
        source: "agent",
        script: { kind: details.kind, path: details.script },
      })
    : new EnvironmentError({
        moduleName: details.moduleName,
        missing: `what the ${what}, ${name}, runs on this machine`,
        neededBy: `the ${what}, ${name}`,
        shownBy: reason,
        fix: `${fix !== undefined && fix !== "" ? `${fix} - ` : ""}install it on this machine, where the testing scripts run, so the script finds it on its PATH.`,
        source: "agent",
      });
}

/**
 * What the conformance tests' run is given is what is wrong - a credential missing or rejected, an account or a quota a
 * service refuses - judged so by the debugger.
 */
export function runEnvironmentError(details: { moduleName: string; script: string; reason: string; fix?: string }): EnvironmentError {
  const fix = details.fix?.replace(/\s+/g, " ").trim().slice(0, 600);
  return new EnvironmentError({
    moduleName: details.moduleName,
    missing: "what the conformance tests' run needs - a valid credential, an account, a service it can reach",
    neededBy: `the conformance testing script, \`${basename(details.script)}\``,
    shownBy: details.reason.replace(/\s+/g, " ").trim().slice(0, 600),
    fix:
      `${fix !== undefined && fix !== "" ? `${fix} - ` : ""}provide what the run is missing where the conformance testing script reads it. The testing scripts run on this machine ` +
      "in your own environment: a credential they need is read from there - your shell's variables, or a .env the script loads.",
    source: "agent",
  });
}

/** The harness's run of a testing script, when it could not find its toolchain: the error that stops the pulse. */
export function missingToolchainError(
  run: { exitCode: number; output: string },
  details: { moduleName: string; script: string; kind: "unit" | "conformance" },
): EnvironmentError | undefined {
  const missing = missingToolchain(run);
  return missing !== undefined ? toolchainError(missing, details) : undefined;
}

/** The module a folder is part of, by name: `plain_modules/<module>/...`. */
function moduleNameOf(moduleDir: string): string {
  return basename(moduleDir);
}

/**
 * Before a pulse in `moduleDir` starts any agent: a credential `agent-env:` names that is not there stops it - every
 * command that needs it would fail, and no agent may make one up. Nothing when all are there, or the folder is no
 * module's.
 */
export function missingCredentials(moduleDir: string): EnvironmentError | undefined {
  if (!isAbsolute(moduleDir) || basename(dirname(moduleDir)) !== MODULES_DIR) return undefined;
  const { missing } = passedCredentials(moduleDir, process.env);
  if (missing.length === 0) return undefined;
  const names = missing.map((item) => item.name);
  return new EnvironmentError({
    moduleName: moduleNameOf(moduleDir),
    missing: `${names.length === 1 ? "the credential" : "the credentials"} ${names.map((name) => `\`${name}\``).join(", ")}`,
    neededBy: "`agent-env:` in the project's config, which passes them to the agents",
    shownBy: missing.map((item) => `${item.name}: ${item.why}`).join("; "),
    fix: "provide them where `agent-env:` reads them - the dotenv file it names, or the environment turri is started in - or take them out of `agent-env:`.",
    source: "harness",
  });
}
