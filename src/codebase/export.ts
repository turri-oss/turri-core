import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  BASE_RECORD_FILE,
  codebaseDirOf,
  codebaseHistoryOf,
  distDirFor,
  HISTORY_GIT_CONFIG,
  NOTES_FILE,
  placeOfCode,
  projectDirOf,
  RECORD_FILE,
  slashed,
  treeAt,
  type ChainEntry,
} from "../project/index.ts";
import { findCodebaseTip } from "./requires.ts";

/**
 * Exporting a codebase's committed code from `.plaingit` history (`exportModule`) and querying commit ancestry across a
 * `base` chain (`holdsAcross`). Pure `.plaingit` history archive operations - used by both headless `--export-to` builds
 * and `launch`.
 */

/** A codebase's code at a commit, exported - what a launch or an export takes on from. */
export interface ExportedCode {
  /** The codebase: the module whose `plain_modules/<module>` holds the code. */
  moduleName: string;
  plainFile: string;
  /** `dist/<module>`, in the project: the commit's code - or, `inPlace`, the folder it is built in. */
  dir: string;
  /** Where the module's code is built: `plain_modules/<module>/code`, or a `build-into:` folder. */
  buildDir: string;
  /** A `build-into:` folder, launched where it is built - the person's codebase, never a copy of it: `dir` is `buildDir`. */
  inPlace?: boolean;
  /** The commit, whole. */
  commit: string;
  /** The commit, short - as the person and the agents are told it. */
  short: string;
  /** The commit's subject: what the unit of work that landed it did. */
  subject: string;
  /** When, as git says it: "3 minutes ago". */
  when: string;
  /** Work under way in the module - changes nobody committed yet - left out; in place, launched with the rest. */
  unfinished: boolean;
  /** The module the memento's code lives in had nothing committed yet: the nearest one below it that had, instead. */
  instead?: string;
}

/** git on a codebase's history, by its folder (`codebaseDirOf`): a module's `.plaingit`, or a `build-into:` folder's. */
function git(moduleDir: string, args: string[]) {
  const history = codebaseHistoryOf(moduleDir);
  return spawnSync("git", [...HISTORY_GIT_CONFIG, "--git-dir", history.gitDir, "--work-tree", history.workTree, ...args], {
    cwd: history.workTree,
    encoding: "utf8",
  });
}

/** A commit of the module's history, whole - `HEAD` its last - when it has one with code in it. */
function committedCode(moduleDir: string, commit = "HEAD"): string | undefined {
  if (!existsSync(codebaseHistoryOf(moduleDir).gitDir)) return undefined;
  const found = git(moduleDir, ["rev-parse", "--verify", "--quiet", `${commit}^{commit}`]);
  if (found.status !== 0) return undefined;
  const whole = found.stdout.trim();
  if (git(moduleDir, ["rev-parse", "--verify", "--quiet", treeAt(codebaseHistoryOf(moduleDir), whole)]).status !== 0) return undefined;
  return whole;
}

/** The tree of a commit's code: two commits with the same one hold the same code - one landed only tests, say. */
export function codeTreeOf(moduleDir: string, commit: string): string | undefined {
  const tree = git(moduleDir, ["rev-parse", "--verify", "--quiet", treeAt(codebaseHistoryOf(moduleDir), commit)]);
  return tree.status === 0 ? tree.stdout.trim() : undefined;
}

/** Whether `commit` holds `ancestor`: the same commit, or one built on it. */
export function holdsCommit(moduleDir: string, ancestor: string, commit: string): boolean {
  return git(moduleDir, ["merge-base", "--is-ancestor", ancestor, commit]).status === 0;
}

/**
 * Where a codebase's history started: the module below it whose code it started from, and that module's commit - what
 * its first commit says (`start from <module> at <commit>`, copyBaseCode). None for a codebase that started from
 * nothing.
 */
export function startedFrom(moduleDir: string): { module: string; commit: string } | undefined {
  const roots = git(moduleDir, ["log", "--max-parents=0", "--format=%s", "HEAD"]);
  if (roots.status !== 0) return undefined;
  for (const subject of roots.stdout.trim().split("\n")) {
    const match = /^start from (\S+) at (\w+)$/.exec(subject.trim());
    if (match !== null) return { module: match[1]!, commit: match[2]! };
  }
  return undefined;
}

/**
 * Whether a codebase's code holds a commit of another module - one below it in its requires chain, whose code it started
 * from: the commit is that module's, or held by the one it started from - down the chain, as far as it goes.
 */
export function heldUpChain(moduleDir: string, module: string, commit: string): boolean {
  let dir = moduleDir;
  const seen = new Set<string>();
  while (!seen.has(dir)) {
    seen.add(dir);
    const from = startedFrom(dir);
    if (from === undefined) return false;
    const fromDir = join(dirname(dir), from.module);
    if (from.module === module) return holdsCommit(fromDir, commit, from.commit);
    dir = fromDir;
  }
  return false;
}

/**
 * Whether `to` - a codebase at a commit - holds `from`'s commit: the same codebase, the commit or one built on it; a
 * codebase above `from`'s in its requires chain, built from code that held it.
 */
export function holdsAcross(from: { codebase: string; commit: string }, to: { codebase: string; moduleDir: string; commit: string }): boolean {
  if (from.codebase === to.codebase) return holdsCommit(to.moduleDir, from.commit, to.commit);
  return heldUpChain(to.moduleDir, from.codebase, from.commit);
}

/**
 * Which codebase to launch for a memento, and at which commit: the tip of its codebase - code accumulates up a requires
 * chain, so the top module holds everything below it - at `commit`, or its last. Before the tip has anything committed,
 * the nearest module below it that has.
 */
export function launchTarget(
  plainFile: string,
  options: { inModule?: string; commit?: string } = {},
): { entry: ChainEntry; commit: string; instead?: string; below: string[] } {
  const { tip, chain } = findCodebaseTip(plainFile, {
    allowNoFunctionalities: true,
    ...(options.inModule !== undefined ? { inModule: options.inModule } : {}),
  });
  const belowOf = (entry: ChainEntry) => {
    const at = chain.findIndex((each) => each.moduleName === entry.moduleName);
    return (at === -1 ? chain : chain.slice(0, at)).map((each) => each.moduleName).filter((name) => name !== entry.moduleName);
  };
  if (options.commit !== undefined) {
    const commit = committedCode(codebaseDirOf(tip.buildDir), options.commit);
    if (commit === undefined) throw new Error(`${tip.moduleName} has no commit ${options.commit} with code in it: nothing to launch.`);
    return { entry: tip, commit, below: belowOf(tip) };
  }
  const candidates = [tip, ...[...chain].reverse().filter((entry) => entry.moduleName !== tip.moduleName)];
  for (const entry of candidates) {
    const commit = committedCode(codebaseDirOf(entry.buildDir));
    if (commit !== undefined) return { entry, commit, below: belowOf(entry), ...(entry.moduleName !== tip.moduleName ? { instead: tip.moduleName } : {}) };
  }
  throw new Error(
    `Nothing is built yet for ${tip.moduleName}${candidates.length > 1 ? " or its base modules" : ""}: there is no code to launch. Regenerate it first.`,
  );
}

/**
 * Export a codebase's code at a commit - its last, unless `commit` names one - into `dist/<module>`, or `into`
 * (`turri regenerate --build-dir`), replacing whatever was there, the harness's own files left out.
 */
export function exportModule(plainFile: string, options: { inModule?: string; into?: string; commit?: string } = {}): ExportedCode {
  const { entry, commit: asked, instead } = launchTarget(plainFile, options);
  const moduleDir = codebaseDirOf(entry.buildDir);
  const history = codebaseHistoryOf(moduleDir);
  if (options.into === undefined && placeOfCode(moduleDir) !== undefined)
    return described(entry, moduleDir, moduleDir, lastCommit(moduleDir) ?? asked, { inPlace: true, instead });
  const commit = asked;
  const dir = options.into ?? distDirFor(projectDirOf(entry.plainFile), entry.moduleName);
  mkdirSync(dir, { recursive: true });
  for (const each of readdirSync(dir)) rmSync(join(dir, each), { recursive: true, force: true });
  const tree = git(moduleDir, ["rev-parse", "--verify", "--quiet", treeAt(history, commit)]).stdout.trim();
  if (tree === "")
    throw new Error(
      `Could not export ${entry.moduleName}'s code at ${commit.slice(0, 8)}: its history has no ${history.path === "" ? "tree" : history.path} at that commit`,
    );
  const exported = spawnSync(
    "bash",
    [
      "-o",
      "pipefail",
      "-c",
      'git -c core.autocrlf=false -C "$3" --git-dir "$1" archive --format=tar "$2" | tar -x -f -',
      "export",
      slashed(history.gitDir),
      tree,
      slashed(history.workTree),
    ],
    { encoding: "utf8", cwd: dir },
  );
  if (exported.status !== 0)
    throw new Error(
      `Could not export ${entry.moduleName}'s code at ${commit.slice(0, 8)}: ${exported.error !== undefined ? `bash could not start (${exported.error.message})` : (exported.stderr ?? "").trim()}`,
    );
  for (const file of [RECORD_FILE, NOTES_FILE, BASE_RECORD_FILE]) rmSync(join(dir, file), { force: true });
  return described(entry, moduleDir, dir, commit, { instead });
}

function lastCommit(moduleDir: string): string | undefined {
  const head = git(moduleDir, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return head.status === 0 && head.stdout.trim() !== "" ? head.stdout.trim() : undefined;
}

function described(
  entry: ChainEntry,
  moduleDir: string,
  dir: string,
  commit: string,
  options: { inPlace?: boolean; instead?: string | undefined },
): ExportedCode {
  const history = codebaseHistoryOf(moduleDir);
  const [short, subject, when] = git(moduleDir, ["log", "-1", "--format=%h%x1f%s%x1f%cr", commit]).stdout.trim().split("\x1f");
  const unfinished = git(moduleDir, ["status", "--porcelain", "--untracked-files=all", "--", history.path === "" ? "." : history.path]).stdout.trim() !== "";
  return {
    moduleName: entry.moduleName,
    plainFile: entry.plainFile,
    dir,
    buildDir: entry.buildDir,
    ...(options.inPlace === true ? { inPlace: true } : {}),
    commit,
    short: short ?? commit.slice(0, 8),
    subject: subject ?? "",
    when: when ?? "",
    unfinished,
    ...(options.instead !== undefined ? { instead: options.instead } : {}),
  };
}
