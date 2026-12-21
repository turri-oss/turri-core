import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join, dirname, basename } from "node:path";
import {
  resolveTemplateDirs,
  namesIn,
  loadFrontmatter,
  IMPORTS_DIRECTIVE,
  isStdlibModule,
  type MarshalledPlainSource,
  withParseCache,
  plainFileParser,
} from "../plain/index.ts";
import { PACKAGE_ROOT } from "../system/index.ts";
import { findCodebaseTip, withResourceDigests } from "../codebase/index.ts";
import { type ChainEntry, testDirOf } from "../project/index.ts";
import { conversationWriting } from "../sandbox/index.ts";
import type { ChainEnd } from "./prompt.ts";

/**
 * Bring the .plain files to the state the diff describes, with git. A diff that is already
 * applied is fine - the person may have made the edit themselves and sent its diff - but
 * one that fits neither way is refused: regenerating it would mean guessing.
 */
export function applyPlainDiff(diff: string, cwd: string): "applied" | "already applied" {
  // What it writes is the person's side's, not an agent command's: the audit leaves it.
  const written = conversationWriting(plainFilesOf(diff).map((file) => resolve(cwd, file)));
  const dir = mkdtempSync(join(tmpdir(), "turri-diff-"));
  const patch = join(dir, "plain.diff");
  writeFileSync(patch, diff.endsWith("\n") ? diff : `${diff}\n`);
  // --recount: a diff written by hand, or by a model, rarely has its hunk line counts right,
  // and they carry no information the hunk itself does not.
  const git = (...args: string[]) => spawnSync("git", ["apply", "--recount", ...args, patch], { cwd, encoding: "utf8" });
  try {
    const forward = git("--check");
    if (forward.status === 0) {
      const applied = git();
      if (applied.status !== 0) throw new Error(`git apply failed: ${applied.stderr.trim()}`);
      return "applied";
    }
    if (git("--reverse", "--check").status === 0) return "already applied";
    throw new Error(`The ***plain diff does not apply to the .plain files here, and is not already applied: ${forward.stderr.trim()}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    written();
  }
}

/** The .plain files a diff writes to, relative to where it applies. */
export function plainFilesOf(diff: string): string[] {
  const files = new Set<string>();
  for (const line of diff.split("\n")) {
    const match = /^\+\+\+ (?:b\/)?(.+\.plain)\s*$/.exec(line);
    if (match) files.add(match[1]!);
  }
  return [...files];
}

/** A module's .plain file and every one it imports, transitively - the files its memento is read from. */
export function plainFilesForModule(plainFile: string, templateDirs: string[] = []): string[] {
  const dirs = resolveTemplateDirs(resolve(plainFile), templateDirs);
  const files: string[] = [];
  const visit = (path: string) => {
    if (files.includes(path) || !existsSync(path)) return;
    files.push(path);
    const imports = namesIn(loadFrontmatter(readFileSync(path, "utf8").split("\r\n").join("\n")).metadata[IMPORTS_DIRECTIVE]);
    for (const name of imports) {
      // A standard library template is turri's own, wherever the memento is (see plain/stdlib.ts).
      const from = isStdlibModule(name) ? [PACKAGE_ROOT] : [dirname(path), ...dirs];
      const found = from.map((dir) => join(dir, `${name.replace(/^\.\//, "")}.plain`)).find((candidate) => existsSync(candidate));
      if (found !== undefined) visit(resolve(found));
    }
  };
  visit(resolve(plainFile));
  return files;
}

/** A git diff cut into what it does to each file, in order: the file's path (the new side's), and its part of the diff. */
export function diffByFile(diff: string): Array<{ file: string; diff: string }> {
  const lines = diff.split("\n");
  const starts: number[] = [];
  const headed = lines.some((line) => line.startsWith("diff --git "));
  lines.forEach((line, index) => {
    if (headed ? line.startsWith("diff --git ") : line.startsWith("--- ") && lines[index + 1]?.startsWith("+++ ")) starts.push(index);
  });
  return starts.map((start, index) => {
    const part = lines.slice(start, starts[index + 1] ?? lines.length);
    const target = part.map((line) => /^\+\+\+ (?:b\/)?(.+?)\s*$/.exec(line)?.[1]).find((path) => path !== undefined && path !== "/dev/null");
    const source = part.map((line) => /^--- (?:a\/)?(.+?)\s*$/.exec(line)?.[1]).find((path) => path !== undefined && path !== "/dev/null");
    const text = part.join("\n");
    return { file: target ?? source ?? "", diff: text.endsWith("\n") ? text : `${text}\n` };
  });
}

/**
 * The parsed memento at the time of a change, including the codebase's base chain and
 * the functional specs it inherits.
 */
export interface MementoSnapshot {
  moduleName: string;
  plainFile: string;
  tree: MarshalledPlainSource;
  /** The codebase's requires chain, bottom first; the last entry is the codebase itself. */
  chain: ChainEntry[];
  /**
   * The memento to the end of the chain - for the last module of each branch to be built on this codebase's, its chain's
   * memento, scenarios bound (loop.ts `mementoToTheEnd`). Its coding agent is shown the future, and every functional spec's
   * scenarios, from it. Not given: `tree` is all there is.
   */
  ahead?: ChainEnd[];
}

/** Snapshot the current memento, for a change to `plainFile`'s module. */
export function snapshotMemento(plainFile: string, options: { cwd?: string; templateDirs?: string[]; inModule?: string } = {}): MementoSnapshot {
  const cwd = resolve(options.cwd ?? process.cwd());
  const templateDirs = options.templateDirs ?? [];
  // The change lands in the chain's current codebase. A ***plain change is built whatever it
  // touches - a definition, a req, a functional spec - so a module with no functional specs
  // yet is still a module to build.
  const { tip, chain } = withParseCache(() =>
    findCodebaseTip(resolve(cwd, plainFile), { templateDirs, inModule: options.inModule, allowNoFunctionalities: true }),
  );
  const dirs = resolveTemplateDirs(tip.plainFile, templateDirs);
  const [moduleName, parsed] = plainFileParser(basename(tip.plainFile), dirs, { allowNoFunctionalities: true, testDir: testDirOf(tip.plainFile) });
  // What a linked resource holds is part of the memento: hashed beside its link, as the work loop has it.
  return { moduleName, plainFile: tip.plainFile, tree: withResourceDigests(parsed, dirs), chain };
}

export interface PlainDiffInput {
  /** A .plain file of the module the change regenerates code for. */
  plainFile: string;
  /** The change, as a git diff of the .plain files. */
  diff: string;
  /** Where the diff's paths are relative to. Default: the working directory. */
  cwd?: string;
  templateDirs?: string[];
  /** The codebase to regenerate, when modules built on this one branch. */
  inModule?: string;
  /**
   * The diff was already put in when it was written - how that went - and is not to be applied
   * again. Later changes may already be in the file, so the diff may no longer apply.
   */
  applied?: "applied" | "already applied";
  /** The memento parsed with the diff applied. If omitted, snapshot it after applying the diff. */
  memento?: MementoSnapshot;
}

/** Both tracks must use the parse taken with the diff, even when the files have since moved on. */
export function preparePlainDiff(options: PlainDiffInput) {
  const cwd = resolve(options.cwd ?? process.cwd());
  const templateDirs = options.templateDirs ?? [];
  const applied = options.applied ?? applyPlainDiff(options.diff, cwd);
  const memento = options.memento ?? snapshotMemento(options.plainFile, { cwd, templateDirs, inModule: options.inModule });
  return { cwd, templateDirs, applied, memento, tip: memento.chain.at(-1)! };
}
