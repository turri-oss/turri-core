import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { reportActivity } from "../context/index.ts";
import { record } from "../ledger/index.ts";
import {
  codebaseLabelOf,
  defaultBuildDir,
  hasHistory,
  historiesOf,
  HISTORY_DIR,
  HISTORY_GIT_CONFIG,
  historyOf,
  inHistory,
  isWithin,
  markUnderWay,
  pathspecOf,
  placeOfCode,
  placeOfHistory,
  projectRootOf,
  recordDirOf,
  turriDirOf,
  workUnderWay,
  type History,
} from "../project/index.ts";
import { historyError } from "../sandbox/index.ts";

function firstLineText(text: string, max: number): string {
  const line = text.split("\n")[0]?.trim() ?? "";
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

/**
 * Version history for each module's generated code and tests.
 *
 * A module folder - `plain_modules/<module>`, holding `code/` and `tests/` - is a git
 * repository whose git directory is `.plaingit` rather than `.git`. Everything git does
 * works as usual; the name is what keeps it from being an embedded repository inside the
 * project's own, so the generated code stays plain files to the outer repo. Only the harness
 * writes it: the agents' fences cover `code/` and `tests/`, and `.plaingit` sits beside them.
 *
 * A commit is made after every step that changes the module - a render, a regeneration, a
 * conformance run, a spec change, a start from the module below - with
 * a message saying what it was. History is a record of the work, never a gate on it: a git
 * failure is swallowed, not raised - except landing work (`landWork`), whose commit the next
 * start would otherwise undo.
 */

const AUTHOR = ["-c", "user.name=turri", "-c", "user.email=turri@localhost", "-c", "commit.gpgsign=false"];

/** The commit of what a unit of work found changed and no unit of work left: someone's, pulled or written by hand. */
const FOUND = "the person's changes, as turri found them";

/**
 * Kept out of history: the history itself - git skips only a folder named `.git` on its own -
 * installed dependencies, and caches.
 */
const EXCLUDED = [
  `/${HISTORY_DIR}/`,
  ".turri/",
  "node_modules/",
  ".venv/",
  "venv/",
  "__pycache__/",
  "*.pyc",
  ".pytest_cache/",
  ".mypy_cache/",
  ".ruff_cache/",
  "target/",
  ".cargo/",
  ".DS_Store",
];

function git(history: History, args: string[], input?: string) {
  const { gitDir, workTree } = history;
  // The history is turri's, not the person's: hooks their git config names - gitleaks, husky - would refuse some of its
  // commits, and the next start would put back what landed. Its own hooks folder holds only git's samples.
  return spawnSync(
    "git",
    [...AUTHOR, ...HISTORY_GIT_CONFIG, "-c", `core.hooksPath=${join(gitDir, "hooks")}`, "--git-dir", gitDir, "--work-tree", workTree, ...args],
    {
      cwd: workTree,
      encoding: "utf8",
      input,
    },
  );
}

/**
 * The history whose work tree is `workTree`: a module's `.plaingit` in it, or a `build-into:` folder's own (place.ts) -
 * what a `WorkStart` names.
 */
function historyAt(workTree: string): History {
  return placeOfCode(workTree) !== undefined ? historyOf(workTree) : { gitDir: join(workTree, HISTORY_DIR), workTree, path: "", excludes: [] };
}

/** Whether two code or tests folders are kept in the same histories: a unit of work landing in one lands in both. */
export function sameHistories(a: string, b: string): boolean {
  const of = (dir: string) =>
    historiesOf(dir)
      .map((history) => history.gitDir)
      .sort()
      .join("\0");
  return of(a) === of(b);
}

/** Keep the project's own repository from committing the history's objects - a module's, which sits in `plain_modules`. */
function ignoreInProject(history: History): void {
  if (history.gitDir !== join(history.workTree, HISTORY_DIR)) return;
  const root = projectRootOf(history.workTree);
  if (!existsSync(join(root, ".git"))) return;
  const ignore = join(root, ".gitignore");
  const pattern = `plain_modules/**/${HISTORY_DIR}/`;
  const current = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
  if (current.split("\n").some((line) => line.trim() === pattern)) return;
  appendFileSync(ignore, `${current === "" || current.endsWith("\n") ? "" : "\n"}${pattern}\n`);
}

function ensureHistory(history: History): boolean {
  const { gitDir, workTree } = history;
  if (existsSync(gitDir)) return true;
  mkdirSync(workTree, { recursive: true });
  mkdirSync(gitDir, { recursive: true });
  if (git(history, ["init", "-q"]).status !== 0) return false;
  mkdirSync(join(gitDir, "info"), { recursive: true });
  writeFileSync(join(gitDir, "info", "exclude"), excludesOf(history));
  ignoreInProject(history);
  return true;
}

/** A history's exclude list: what every history keeps out, and what its own place does. */
function excludesOf(history: History): string {
  return `${[...EXCLUDED, ...history.excludes].join("\n")}\n`;
}

/**
 * Commit whatever the step changed in the module folder that `dir` - its build or its tests
 * directory - belongs to. Nothing changed, nothing is committed. Returns the commit, if any.
 */
export function recordHistory(dir: string, subject: string, body?: string): string | undefined {
  let commit: string | undefined;
  for (const history of historiesOf(dir)) {
    try {
      // Every history is committed: the first commit made is the one returned.
      const made = recorded(history, subject, commitAll(history, subject, body), false).commit;
      commit ??= made;
    } catch {
      // History is a record, not a gate.
    }
  }
  return commit;
}

/**
 * Commit work that landed - the code or tests a pulse passed, with the record of what they are built from. Unlike any
 * other step's, this commit is not only a record: the next unit of work puts the module back to its last commit, and
 * would undo what landed with it. So a commit that cannot be made is raised, as the environment's, with what git said -
 * the work left in place, uncommitted. Nothing changed, nothing is committed. Returns the commit, if any.
 */
export function landWork(dir: string, subject: string, body?: string): string | undefined {
  let landed: string | undefined;
  for (const history of historiesOf(dir)) {
    let made: { commit?: string; failed?: string };
    try {
      made = commitAll(history, subject, body);
    } catch (error) {
      made = { failed: error instanceof Error ? error.message : String(error) };
    }
    recorded(history, subject, made, true);
    if (made.failed !== undefined) throw historyError(history.workTree, made.failed);
    landedIn(history);
    landed ??= made.commit;
  }
  return landed;
}

/** A unit of work over in a history: what is uncommitted there from now on is someone's - a pull, the person's. */
function landedIn(history: History): void {
  markUnderWay(history, false);
}

/** A commit made or failed, in the ledger - nothing for a step that changed nothing. */
function recorded(history: History, subject: string, made: { commit?: string; failed?: string }, landing: boolean): { commit?: string; failed?: string } {
  const place = ledgerPlaceOf(history);
  if (made.failed !== undefined)
    record({ kind: "history.failed", subject: firstLineText(subject, 200), said: firstLineText(made.failed, 400), landing }, place);
  else if (made.commit !== undefined) record({ kind: "history.committed", subject: firstLineText(subject, 200), commit: made.commit }, place);
  return made;
}

/** Where a history is, for the ledger: its project and its codebase's name. */
function ledgerPlaceOf(history: History): { project: string; module: string } {
  const place = placeOfCode(history.workTree);
  if (place !== undefined) return { project: place.project, module: codebaseLabelOf(history.workTree) };
  return { project: projectRootOf(history.workTree), module: codebaseLabelOf(join(history.workTree, "code")) };
}

/** Commit everything the step changed in a history's work tree: the commit, nothing when nothing changed, or why git failed. */
function commitAll(history: History, subject: string, body?: string): { commit?: string; failed?: string } {
  if (!existsSync(history.workTree)) return {};
  if (!ensureHistory(history)) return { failed: `git could not make the module's history in ${history.gitDir}` };
  const failed = (result: ReturnType<typeof git>) => (result.error?.message ?? `${result.stderr}${result.stdout}`.trim()) || `git exited ${result.status}`;
  const added = git(history, ["add", "-A"]);
  if (added.status !== 0) return { failed: failed(added) };
  if (git(history, ["diff", "--cached", "--quiet"]).status === 0) return {};
  const message = body ? `${subject}\n\n${body.trim()}\n` : subject;
  const committed = git(history, ["commit", "-q", "-F", "-"], message);
  if (committed.status !== 0) return { failed: failed(committed) };
  const commit = headOf(history);
  return commit !== undefined ? { commit } : {};
}

/**
 * The notes the harness writes once a pulse has ended, committed - or the next pulse, putting the module back to its last
 * commit, would take them away. Into the pulse's own commit when it landed one - `landedSince` (ms), when it started - so
 * the history keeps a commit a pulse; a commit of their own otherwise - a pulse rolled back leaves its line, and nothing
 * else.
 */
export function commitNotes(dir: string, file: string, subject: string, landedSince?: number): void {
  try {
    const history = historyOf(recordDirOf(dir));
    if (!existsSync(history.workTree) || !ensureHistory(history)) return;
    const path = inHistory(history, file);
    git(history, ["add", "--", path]);
    if (git(history, ["diff", "--cached", "--quiet"]).status === 0) return;
    const last = Number(git(history, ["log", "-1", "--format=%ct"]).stdout.trim()) * 1000;
    const ownCommit = landedSince !== undefined && Number.isFinite(last) && last >= Math.floor(landedSince / 1000) * 1000;
    git(history, ownCommit ? ["commit", "-q", "--amend", "--no-edit"] : ["commit", "-q", "-F", "-"], ownCommit ? undefined : subject);
  } catch {
    // History is a record, not a gate.
  }
}

/**
 * Put a module back to its last commit before work starts on it.
 *
 * Every step commits what it did, so a module with changes nobody committed is one whose last
 * step never finished - turri was stopped or restarted mid-job - and holds half-written
 * code the next render would build on. Its last commit is the last known good state, so the
 * working tree is reset to it: changed files restored, files nothing committed removed. What
 * history does not track stays - installed dependencies, caches - so nothing needs installing
 * again. A module with no commit yet has no good state to go back to and is left alone -
 * `startWork` gives it one.
 *
 * Returns the paths that were put back or removed, relative to the module folder.
 */
/**
 * The tests folder's build output too - ignored, so a clean leaves it: reports and classes of tests
 * that are no longer there tell whoever looks that they are. The code's is kept: it can be a cache
 * worth having, and the code is what is built from.
 */
function cleanTestsBuild(history: History): void {
  const tests = testsPathIn(history);
  if (tests !== undefined && existsSync(join(history.workTree, tests))) git(history, ["clean", "-q", "-fdX", "--", tests]);
}

/** The conformance tests' folder in a history's work tree: a module's `tests`; a `build-into:` folder's, once chosen. */
function testsPathIn(history: History): string | undefined {
  const place = placeOfCode(history.workTree);
  if (place === undefined) return "tests";
  return place.testsChosen ? historyOf(place.tests).path : undefined;
}

/** Put back what a unit of work under way in `dir`'s histories left - one that did not land: the paths put back or removed. */
export function resetToLastCommit(dir: string): string[] {
  return historiesOf(dir).flatMap(resetHistory);
}

/** A history's work tree back at its last commit: the paths put back or removed. */
function resetHistory(history: History): string[] {
  try {
    if (!hasHistory(history) || headOf(history) === undefined) return [];
    // Changes are put back only when a unit of work left them: any other is someone's - pulled, or the person's own.
    if (!workUnderWay(history)) {
      // A module's tests' build output is turri's own whoever changed the rest, and goes as it always has.
      if (placeOfHistory(history) === undefined) cleanTestsBuild(history);
      return [];
    }
    const status = git(history, ["status", "--porcelain", "--untracked-files=all"]);
    if (status.status !== 0) return [];
    const changed = status.stdout
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => line.slice(3));
    cleanTestsBuild(history);
    if (changed.length === 0) {
      markUnderWay(history, false);
      return [];
    }
    git(history, ["reset", "-q", "--hard", "HEAD"]);
    git(history, ["clean", "-q", "-fd"]);
    markUnderWay(history, false);
    record({ kind: "history.reset", undone: changed.length, paths: changed.slice(0, 20) }, ledgerPlaceOf(history));
    return changed;
  } catch {
    return [];
  }
}

/**
 * Where a unit of work started: each module folder it writes, at the commit it was at. A unit
 * either lands whole - committed, its tree recorded - or is undone whole (`abandonWork`), so the
 * code, its tests and the tree they were built from never disagree.
 */
export interface WorkStart {
  modules: Array<{ moduleDir: string; commit: string }>;
}

/** The module's commit, made first when it has none: what is there, as found, or an empty one. */
function ensureCommit(history: History): string | undefined {
  mkdirSync(history.workTree, { recursive: true });
  if (!ensureHistory(history)) return undefined;
  const current = git(history, ["rev-parse", "HEAD"]);
  if (current.status === 0) return current.stdout.trim();
  git(history, ["add", "-A"]);
  git(history, [
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    placeOfHistory(history) !== undefined ? "the folder as turri found it" : "the module as turri found it",
  ]);
  const made = git(history, ["rev-parse", "HEAD"]);
  return made.status === 0 ? made.stdout.trim() : undefined;
}

/** The histories a unit of work on these folders writes, each once. */
function historiesOfAll(dirs: string[]): History[] {
  const byGitDir = new Map<string, History>();
  for (const history of dirs.flatMap(historiesOf)) if (!byGitDir.has(history.gitDir)) byGitDir.set(history.gitDir, history);
  return [...byGitDir.values()];
}

/**
 * The start of every unit of work that writes a module's code or tests: each history it writes put back at its last
 * commit when a unit of work was under way there when turri stopped - saying so when that undid anything - and what
 * else changed committed as found, a collaborator's work pulled or the person's own; that commit kept, to go back to if
 * the work fails. A history with no commit yet is given one first, of what is there, so there always is one.
 */
export function startWork(dirs: string[], moduleName: string): WorkStart {
  const modules: WorkStart["modules"] = [];
  for (const history of historiesOfAll(dirs)) {
    const moduleDir = history.workTree;
    try {
      const commit = ensureCommit(history);
      if (commit === undefined) continue;
      const undone = resetHistory(history);
      // What else changed is someone's - a collaborator's work pulled, the person's own: the work starts from it,
      // committed as found.
      const found = commitAll(history, FOUND);
      recorded(history, FOUND, found, false);
      markUnderWay(history, true);
      modules.push({ moduleDir, commit: found.commit ?? commit });
      if (placeOfHistory(history) !== undefined) {
        if (undone.length > 0)
          reportActivity(
            `${moduleName}: ${undone.length} change${undone.length === 1 ? "" : "s"} an unfinished run left in ${codebaseLabelOf(moduleDir)} undone`,
          );
        continue;
      }
      if (undone.length > 0) {
        const shown = undone.slice(0, 5).join(", ");
        reportActivity(
          `${moduleName}: back to its last commit - ${undone.length} change${undone.length === 1 ? "" : "s"} an unfinished ` +
            `run left behind undone (${shown}${undone.length > 5 ? ", …" : ""})`,
        );
      }
    } catch {
      // History is a record, not a gate: without it, the work goes on.
    }
  }
  return { modules };
}

/**
 * Where work already under way is now, to go back to if what comes next fails - without
 * putting anything back first: what is uncommitted belongs to the work that is under way.
 */
export function markWork(dirs: string[]): WorkStart {
  const modules: WorkStart["modules"] = [];
  for (const history of historiesOfAll(dirs)) {
    try {
      const commit = ensureCommit(history);
      if (commit === undefined) continue;
      modules.push({ moduleDir: history.workTree, commit });
      markUnderWay(history, true);
    } catch {
      // History is a record, not a gate.
    }
  }
  return { modules };
}

/**
 * Undo a unit of work that failed: every module folder it wrote back at the commit it started
 * from - its changes, the files it added and any commit it made since, gone. What history does
 * not track stays: installed dependencies, caches.
 */
export function abandonWork(start: WorkStart | undefined, moduleName: string, why: string): void {
  for (const { moduleDir, commit } of start?.modules ?? []) {
    const history = historyAt(moduleDir);
    try {
      markUnderWay(history, false);
      const moved = git(history, ["rev-parse", "HEAD"]).stdout.trim() !== commit;
      const status = git(history, ["status", "--porcelain", "--untracked-files=all"]).stdout.trim();
      if (!moved && status === "") continue;
      git(history, ["reset", "-q", "--hard", commit]);
      git(history, ["clean", "-q", "-fd"]);
      cleanTestsBuild(history);
      record({ kind: "history.rolledBack", why: firstLineText(why, 300) }, ledgerPlaceOf(history));
      reportActivity(`${moduleName}: ${why} - ${codebaseLabelOf(join(moduleDir, "code"))} is back where the work started`);
    } catch {
      // Nothing to undo with.
    }
  }
}

/**
 * A file of a module as its last commit has it - `file` relative to `dir`, its build or its tests
 * folder - or undefined when there is no history, no commit, or the file is not in it.
 */
export function committedText(dir: string, file: string): string | undefined {
  try {
    const history = historyOf(dir);
    const { gitDir } = history;
    if (!existsSync(gitDir)) return undefined;
    const path = inHistory(history, file);
    const head = headCommit(gitDir);
    if (head === null) return undefined;
    // What a commit holds never changes: read once a commit. The panel asks for the records on every frame, and a git
    // run each time - synchronous, on the thread that draws the screen - held the chat up for most of every second.
    const key = head !== undefined ? `${gitDir}\0${head}\0${path}` : undefined;
    if (key !== undefined && committedCache.has(key)) return committedCache.get(key) ?? undefined;
    const shown = git(history, ["show", `HEAD:${path}`]);
    const text = shown.status === 0 ? shown.stdout : undefined;
    if (key !== undefined) {
      committedCache.set(key, text ?? null);
      if (committedCache.size > COMMITTED_CACHE_SIZE) committedCache.delete(committedCache.keys().next().value!);
    }
    return text;
  } catch {
    return undefined;
  }
}

/** `committedText`'s reads, by git dir, commit and path - null for a file the commit does not have. */
const committedCache = new Map<string, string | null>();
const COMMITTED_CACHE_SIZE = 256;

/**
 * The commit a history's HEAD is at, read from its files without running git: null when HEAD names a branch with no
 * commit yet, undefined when the files say nothing this reads - git is asked then.
 */
function headCommit(gitDir: string): string | null | undefined {
  const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
  if (/^[0-9a-f]{40,64}$/.test(head)) return head;
  const ref = /^ref: (refs\/\S+)$/.exec(head)?.[1];
  // A history on reftable keeps its refs in tables this does not read.
  if (ref === undefined || existsSync(join(gitDir, "reftable"))) return undefined;
  const loose = join(gitDir, ...ref.split("/"));
  if (existsSync(loose)) {
    const commit = readFileSync(loose, "utf8").trim();
    return /^[0-9a-f]{40,64}$/.test(commit) ? commit : undefined;
  }
  const packed = join(gitDir, "packed-refs");
  if (!existsSync(packed)) return null;
  const line = readFileSync(packed, "utf8")
    .split("\n")
    .find((entry) => entry.endsWith(` ${ref}`));
  return line !== undefined ? line.slice(0, line.indexOf(" ")) : null;
}

/**
 * Commit these paths of a module, and nothing else of it - removed, added or changed. Whatever else is in the folder,
 * uncommitted - what an interrupted job left - stays as it is, for the next unit of work to put back. Returns the commit.
 */
export function commitPaths(moduleDir: string, paths: string[], subject: string): string | undefined {
  const history = historyAt(moduleDir);
  if (paths.length === 0 || !hasHistory(history)) return undefined;
  git(history, ["add", "-A", "--", ...paths]);
  if (git(history, ["diff", "--cached", "--quiet", "--", ...paths]).status === 0) return undefined;
  if (git(history, ["commit", "-q", "-m", subject, "--", ...paths]).status !== 0) return undefined;
  return git(history, ["rev-parse", "HEAD"]).stdout.trim() || undefined;
}

/** Bring a history's exclude list up to the one it is made with now. */
export function refreshExcludes(moduleDir: string): void {
  const history = historyAt(moduleDir);
  const exclude = join(history.gitDir, "info", "exclude");
  if (!hasHistory(history)) return;
  mkdirSync(dirname(exclude), { recursive: true });
  writeFileSync(exclude, excludesOf(history));
}

/** The current commit of a history, short, if it has one. */
function headOf(history: History): string | undefined {
  if (!hasHistory(history)) return undefined;
  const result = git(history, ["rev-parse", "--short", "HEAD"]);
  return result.status === 0 ? result.stdout.trim() : undefined;
}

/** The current commit of the history a code or tests folder is kept in, if it has one. */
export function head(dir: string): string | undefined {
  return headOf(historyOf(dir));
}

/** The last commit of the history a code or tests folder is kept in, whole. */
export function lastCommit(dir: string): string | undefined {
  const history = historyOf(dir);
  if (!hasHistory(history)) return undefined;
  const result = git(history, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return result.status === 0 ? result.stdout.trim() : undefined;
}

/** The history a code or tests folder is kept in, newest first, one line per commit. */
export function historyLog(dir: string, limit = 30): string {
  const history = historyOf(dir);
  const none = `No history for ${codebaseLabelOf(dir)} yet.`;
  if (!hasHistory(history)) return none;
  const result = git(history, ["log", `-${limit}`, "--format=%h  %ad  %s", "--date=format:%Y-%m-%d %H:%M"]);
  return result.status === 0 && result.stdout.trim() !== "" ? result.stdout.trimEnd() : none;
}

/** One commit in full: its message and what it changed. */
export function historyShow(dir: string, commit: string): string {
  const result = git(historyOf(dir), ["show", "--stat", "--patch", "--format=%h %ad%n%n%B", "--date=format:%Y-%m-%d %H:%M", commit]);
  return result.status === 0 ? result.stdout : result.stderr.trim() || `No commit ${commit}.`;
}

/**
 * A module's lineage, newest first: each commit of its code and tests - when, and what it was regenerated from - one a
 * line, the last `limit` (30). `cwd`: the project's folder, the process's by default. Says so when there is none yet.
 */
export function projectHistoryLog(module: string, options: { cwd?: string; limit?: number } = {}): string {
  return historyLog(defaultBuildDir(module, options.cwd), options.limit);
}

/** One commit of a module's lineage in full: what it says, the files it changed, and how. */
export function projectHistoryShow(module: string, commit: string, options: { cwd?: string } = {}): string {
  return historyShow(defaultBuildDir(module, options.cwd), commit);
}

/** Kept out of a work's diff: the harness's own files, and lockfiles - long, generated, and nothing to review. */
const NOT_REVIEWED =
  /(^|\/)(\.turri\.json|\.turri-notes\.md|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|uv\.lock|poetry\.lock|Pipfile\.lock|Cargo\.lock|go\.sum|composer\.lock|Gemfile\.lock)$/;

/** How much of a work's diff is shown whole; past it, the rest is named, to be read from the files. */
const WORK_DIFF_MAX = 80_000;

/**
 * What the work under way changed in `dir` - the code folder, or the tests folder - since the module's last
 * commit: a unified diff of every file changed, and every new file whole. Every unit of work starts from that
 * commit, so this is exactly what its agents wrote. Lockfiles and the harness's own files are left out. Empty when
 * there is no history, or nothing changed.
 */
export function workDiff(dir: string): string {
  const history = historyOf(dir);
  if (!hasHistory(history)) return "";
  const folder = pathspecOf(history);
  // Paths relative to `dir`, where the agent reading the diff works.
  const within = (path: string) => (history.path !== "" && path.startsWith(`${history.path}/`) ? path.slice(history.path.length + 1) : path);
  const changed = git(history, ["diff", "HEAD", "--no-color", "--name-only", "--", folder]).stdout.split("\n").filter(Boolean).map(within);
  const added = git(history, ["ls-files", "--others", "--exclude-standard", "--", folder]).stdout.split("\n").filter(Boolean).map(within);
  const parts: string[] = [];
  for (const file of changed.filter((path) => !NOT_REVIEWED.test(path))) {
    parts.push(git(history, ["diff", "HEAD", "--no-color", ...relativeTo(history), "--", inHistory(history, file)]).stdout.trimEnd());
  }
  // A new file, whole: git diff of it against nothing.
  for (const file of added.filter((path) => !NOT_REVIEWED.test(path))) {
    parts.push(spawnSync("git", ["diff", "--no-index", "--no-color", "--", "/dev/null", file], { cwd: dir, encoding: "utf8" }).stdout.trimEnd());
  }
  const diff = parts.filter(Boolean).join("\n");
  if (diff.length <= WORK_DIFF_MAX) return diff;
  const shown = diff.slice(0, WORK_DIFF_MAX);
  const cut = shown.lastIndexOf("\ndiff --git ");
  const kept = cut > 0 ? shown.slice(0, cut) : shown;
  const rest = [...changed, ...added].filter((path) => !NOT_REVIEWED.test(path) && !kept.includes(` b/${path}\n`));
  return `${kept}\n\n(the diff goes on past what is shown: read these files whole - ${rest.join(", ")})`;
}

/**
 * The work in `dir` as it is now - the code folder, or the tests folder - as a git tree, without a commit and without
 * touching the module's index: what a review saw, so the next review is shown only what changed since. Undefined
 * when there is no history.
 */
export function workSnapshot(dir: string): string | undefined {
  const history = historyOf(dir);
  if (!hasHistory(history)) return undefined;
  const folder = pathspecOf(history);
  // An index of its own, so the module's - what the next commit is made from - is never touched.
  const env = { ...process.env, GIT_INDEX_FILE: join(history.gitDir, "turri-snapshot-index") };
  const run = (args: string[]) =>
    spawnSync("git", [...HISTORY_GIT_CONFIG, "--git-dir", history.gitDir, "--work-tree", history.workTree, ...args], {
      cwd: history.workTree,
      encoding: "utf8",
      env,
    });
  if (run(["read-tree", "--empty"]).status !== 0) return undefined;
  if (run(["add", "-A", "--", folder]).status !== 0) return undefined;
  const tree = run(["write-tree"]);
  return tree.status === 0 ? tree.stdout.trim() : undefined;
}

/**
 * What changed in `dir` since a snapshot of it (`workSnapshot`): a unified diff of every file changed, added or
 * removed since, as `workDiff` shows the whole work. Empty when nothing changed, or there is no history.
 */
export function diffSinceSnapshot(dir: string, snapshot: string): string {
  const now = workSnapshot(dir);
  if (now === undefined) return "";
  if (now === snapshot) return "";
  const history = historyOf(dir);
  const folder = pathspecOf(history);
  const files = git(history, ["diff", "--no-color", "--name-only", ...relativeTo(history), snapshot, now, "--", folder])
    .stdout.split("\n")
    .filter((path) => path !== "" && !NOT_REVIEWED.test(path));
  const parts = files.map((file) =>
    git(history, ["diff", "--no-color", ...relativeTo(history), snapshot, now, "--", inHistory(history, file)]).stdout.trimEnd(),
  );
  const diff = parts.filter(Boolean).join("\n");
  if (diff.length <= WORK_DIFF_MAX) return diff;
  const shown = diff.slice(0, WORK_DIFF_MAX);
  const cut = shown.lastIndexOf("\ndiff --git ");
  const kept = cut > 0 ? shown.slice(0, cut) : shown;
  const rest = files.filter((path) => !kept.includes(` b/${path}\n`));
  return `${kept}\n\n(the diff goes on past what is shown: read these files whole - ${rest.join(", ")})`;
}

/** Diff paths relative to the folder a history keeps: nothing to say for the whole work tree. */
function relativeTo(history: History): string[] {
  return history.path === "" ? [] : [`--relative=${history.path}`];
}

/** Kept open while a folder's old code is sealed: installed dependencies, and the environment's settings - neither is code. */
const OPEN_WHILE_SEALED = /(^|\/)(node_modules|\.venv|venv|vendor|\.env(\.[^/]*)?)\/?$/;

/**
 * What a `build-into:` folder's `.gitignore` files keep out of it - build outputs, caches, local state - as absolute
 * paths, a folder ignored whole as the folder: what a from-scratch pulse may not read, as it can hold the old code
 * (`sealOldCode`). Read with turri's own history of the folder, never the person's `.git`; its installed dependencies,
 * its `.env` files and turri's own folders are left out. Nothing when it has no history.
 */
export function ignoredOutputs(codeDir: string): string[] {
  const place = placeOfCode(codeDir);
  if (place === undefined) return [];
  const history = historyOf(codeDir);
  if (!hasHistory(history)) return [];
  const listed = git(history, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]);
  if (listed.status !== 0) return [];
  return (
    listed.stdout
      .split("\0")
      .filter((path) => path !== "" && !OPEN_WHILE_SEALED.test(path))
      .map((path) => join(place.code, ...path.replace(/\/$/, "").split("/")))
      // turri's own folder - the agents' homes and caches among it - and the project are walled off as they always are.
      .filter(
        (path) =>
          ![turriDirOf(place.project), ...(place.project !== place.code ? [place.project] : [])].some((own) => isWithin(path, own) || isWithin(own, path)),
      )
  );
}
