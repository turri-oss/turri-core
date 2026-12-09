import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { IMPORT_DIRECTIVE, keptForParse, PLAIN_SOURCE_FILE_EXTENSION, plainFileParser, readPlainSourceMetadata, REQUIRES_DIRECTIVE, withParseCache, type ParseOptions } from "../plain/parser.ts";
import { FUNCTIONAL_REQUIREMENTS, getFrids, getInheritedFunctionalSpecs, REQUIRED_FUNCTIONAL_SPECS } from "../plain/spec.ts";
import { readTakeOut, specKey, writeTakeOut } from "./code-map.ts";
import { buildDirUnder, modulesRoot, projectDirOf } from "./paths.ts";
import { placeOfCode, recordDirOf, recordedTop, recordTop, testsDirOf } from "./place.ts";
import { notesPath } from "./notes.ts";
import { resolveTemplateDirs } from "./paths.ts";
import { inheritedRecord, inheritedTestsRecord, readRecord, RECORD_FILE, rerootedRecord, writeCodeRecord, writeTestsRecord } from "./records.ts";
import { head, historyLog, recordHistory } from "./lineage.ts";
import { listFiles } from "./testing.ts";
import { requiredModulesOf } from "../config.ts";
import { carryBaseRecord } from "./base-folder.ts";

/**
 * `requires` chains.
 *
 * A module that `requires` another is built on top of that module's code: the required
 * module must be finished first, and its codebase is copied into the build before this
 * module starts. So rendering a module means rendering its chain, bottom first, carrying
 * the code forward at each step.
 *
 * What has already been built is not tracked here: each codebase's record says what it is built
 * from - see `records.ts`.
 */

import { projectPlainFiles, resolveRequiresChain, type ChainEntry } from "./requires-chain.ts";
export { importingModules, isImportModule, locateModule, projectPlainFiles, requiresOrder, resolveRequiresChain, type ChainEntry } from "./requires-chain.ts";


/**
 * The codebase a change to `plainFile`'s module lands in: the furthest-built module whose
 * requires chain includes it, with that chain.
 *
 * Code accumulates up a chain, so once modules have been built on top of this one, its own
 * build is only an early snapshot - the living codebase is the one at the tip. A change to
 * this module's spec is made there, where everything built since can be kept working, not
 * in the snapshot, where it would have to be copied up over newer work.
 *
 * Found by reading every .plain file beside this one. Where built descendants sit on
 * different branches there is no single tip, and choosing one is a decision: `inModule`
 * names it, and without it this refuses rather than guesses.
 */
export function findCodebaseTip(
  plainFile: string,
  options: { templateDirs?: string[]; buildRoot?: string; inModule?: string; allowNoFunctionalities?: boolean } = {},
): { tip: ChainEntry; chain: ChainEntry[] } {
  return withParseCache(() => findTip(plainFile, options));
}

/**
 * The chains of the built modules whose requires chain includes `plainFile`'s module, and that no other
 * built module is built on - where its code lives now, one chain per branch. Empty when nothing built is
 * built on it. Found by reading every .plain file beside it.
 */
export function builtTips(plainFile: string, options: { templateDirs?: string[]; buildRoot?: string } = {}): ChainEntry[][] {
  return withParseCache(() => {
    const templateDirs = options.templateDirs ?? [];
    const self = resolveRequiresChain(plainFile, templateDirs, options.buildRoot, { allowNoFunctionalities: true }).at(-1)!;
    return tipsOf(builtChainsOver(self.moduleName, plainFile, templateDirs, options.buildRoot));
  });
}

/**
 * The chains `plainFile`'s module is on the way to: of the project's modules whose requires chain includes it, built or
 * not, those no other is built on - the last module of each branch - each with its chain, bottom first. Its own chain
 * when nothing is built on it. What a codebase's coding agent is shown as the future is read from these, not from the
 * plan: a module is planned only once it is built.
 *
 * Throws when a module to be built on it - by what its frontmatter requires - does not parse, or requires a module that
 * is not there: the future cannot be told without it, and the codebase waits until it parses (loop.ts `look`). A module
 * not built on it is no part of its future, whatever state it is in.
 */
export function chainsToTheEnd(plainFile: string): ChainEntry[][] {
  return withParseCache(() => {
    const own = resolveRequiresChain(plainFile, [], undefined, { allowNoFunctionalities: true });
    const name = own.at(-1)!.moduleName;
    const over: ChainEntry[][] = [];
    for (const file of projectPlainFiles(projectDirOf(plainFile))) {
      let chain: ChainEntry[];
      try {
        chain = resolveRequiresChain(file, [], undefined, { allowNoFunctionalities: true });
      } catch (error) {
        if (!requiredModulesOf(file).includes(name)) continue;
        throw new Error(`${basename(file, PLAIN_SOURCE_FILE_EXTENSION)} is to be built on ${name}, and its spec does not parse: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (chain.some((entry) => entry.moduleName === name)) over.push(chain);
    }
    const ends = tipsOf(over);
    return ends.length > 0 ? ends : [own];
  });
}

/**
 * Whether a chain is built in one folder, its project's `build-into:` (place.ts): one codebase for the whole chain,
 * nothing built below its tip, nothing copied up it.
 */
export function isOneCodebase(chain: ChainEntry[]): boolean {
  return placeOfCode(chain.at(-1)!.buildDir) !== undefined;
}

/**
 * The one chain a project that builds into one folder (`build-into:`) builds, a request for any of its modules: the
 * project's, from its first module to the last one, which no other module of the project is built on. A project with
 * two such - two branches, or two chains sharing nothing - cannot be built in one folder, and is refused saying so.
 */
export function oneCodebaseChain(plainFile: string): ChainEntry[] {
  return withParseCache(() => {
    const project = projectDirOf(plainFile);
    const chains: ChainEntry[][] = [];
    for (const file of projectPlainFiles(project)) {
      try {
        chains.push(resolveRequiresChain(file, [], undefined, { allowNoFunctionalities: true }));
      } catch {
        // One that does not parse is said where it is asked for; the others' chains are what there is.
      }
    }
    const own = resolveRequiresChain(plainFile, [], undefined, { allowNoFunctionalities: true });
    if (!chains.some((chain) => chain.at(-1)!.plainFile === own.at(-1)!.plainFile)) chains.push(own);
    const tops = tipsOf(chains);
    if (tops.length > 1) {
      const names = tops.map((chain) => chain.at(-1)!.moduleName);
      throw new Error(
        `build-into builds this project in one folder, as one requires chain - and ${names.join(" and ")} are each the last of one: ` +
          "no module is built on them. Have one require the other, or a module require them all - or take build-into out to build each in plain_modules.",
      );
    }
    return tops[0] ?? own;
  });
}

/**
 * Keep the record of a chain built in one folder under the chain's last module (`build-into:`). Its code record holds the
 * last module's functional specs as its own and the others' tagged with their modules; when the last module is another
 * now - one built on it, or the last taken out - the records are written again under it (`rerootedRecord`), committed,
 * no agent run: the code is the same, and so is what it implements. What the new last module adds is then new work, and
 * what the old one took with it is taken out. The module it moved from and to, when it moved.
 */
export function followLastModule(chain: ChainEntry[]): { from: string; to: string } | undefined {
  const tip = chain.at(-1)!;
  const place = placeOfCode(tip.buildDir);
  if (place === undefined) return undefined;
  const record = readRecord(tip.buildDir);
  const top = recordedTop(place);
  if (record === null || top === tip.moduleName) return undefined;
  if (top === undefined) {
    // Written by this chain's pulses, before the last module was said.
    recordTop(place, tip.moduleName);
    return undefined;
  }
  writeCodeRecord(tip.buildDir, rerootedRecord(record, top, tip.moduleName));
  const tested = readRecord(place.tests);
  if (tested !== null) writeTestsRecord(place.tests, rerootedRecord(tested, top, tip.moduleName, { tests: true }));
  recordTop(place, tip.moduleName);
  recordHistory(tip.buildDir, `${tip.moduleName} is the last module of the chain now, not ${top}: the records say so`);
  return { from: top, to: tip.moduleName };
}

/** Every chain of a built module whose requires chain includes `moduleName`. */
function builtChainsOver(moduleName: string, plainFile: string, templateDirs: string[], buildRoot?: string): ChainEntry[][] {
  const dirs = resolveTemplateDirs(plainFile, templateDirs);
  // The built modules' chains once for a parse scope: every module asks which of them it is in.
  const built = keptForParse(`builtChains\0${dirs.join("\0")}\0${templateDirs.join("\0")}\0${buildRoot ?? ""}`, () => builtChains(dirs, templateDirs, buildRoot));
  return built.filter((chain) => chain.some((entry) => entry.moduleName === moduleName));
}

/** The chain of every built module whose .plain file is in `dirs`. */
function builtChains(dirs: string[], templateDirs: string[], buildRoot?: string): ChainEntry[][] {
  const candidates: ChainEntry[][] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    let names: string[];
    try {
      names = readdirSync(dir).filter((name) => name.endsWith(PLAIN_SOURCE_FILE_EXTENSION));
    } catch {
      continue;
    }
    for (const name of names) {
      const file = join(dir, name);
      if (seen.has(file)) continue;
      seen.add(file);
      let chain: ChainEntry[];
      try {
        chain = resolveRequiresChain(file, templateDirs, buildRoot);
      } catch {
        // Import modules, and anything that does not parse, are not codebases.
        continue;
      }
      const top = chain.at(-1)!;
      if (listFiles(top.buildDir).length > 0) candidates.push(chain);
    }
  }
  return candidates;
}

/** Of built chains, those no other is built on top of. */
function tipsOf(candidates: ChainEntry[][]): ChainEntry[][] {
  const within = (chain: ChainEntry[]) => chain.slice(0, -1).map((entry) => entry.moduleName);
  return candidates.filter((chain) => !candidates.some((other) => other !== chain && within(other).includes(chain.at(-1)!.moduleName)));
}

function findTip(
  plainFile: string,
  options: { templateDirs?: string[]; buildRoot?: string; inModule?: string; allowNoFunctionalities?: boolean },
): { tip: ChainEntry; chain: ChainEntry[] } {
  const templateDirs = options.templateDirs ?? [];
  const own = resolveRequiresChain(plainFile, templateDirs, options.buildRoot, {
    allowNoFunctionalities: options.allowNoFunctionalities,
  });
  const self = own.at(-1)!;
  const candidates = builtChainsOver(self.moduleName, plainFile, templateDirs, options.buildRoot);

  if (options.inModule !== undefined) {
    const chosen = candidates.find((chain) => chain.at(-1)!.moduleName === options.inModule);
    if (chosen === undefined) {
      throw new Error(
        `'${options.inModule}' is not a built module that requires '${self.moduleName}'. ` +
          `Built ones that do: ${candidates.map((c) => c.at(-1)!.moduleName).join(", ") || "none"}.`,
      );
    }
    return { tip: chosen.at(-1)!, chain: chosen };
  }

  // A tip is a candidate that no other candidate is built on top of.
  const tips = tipsOf(candidates);
  if (tips.length === 0) return { tip: self, chain: own };
  if (tips.length > 1) {
    throw new Error(
      `'${self.moduleName}' is built on in more than one branch: ${tips.map((c) => c.at(-1)!.moduleName).join(", ")}. ` +
        "Say which codebase to regenerate in.",
    );
  }
  return { tip: tips[0]!.at(-1)!, chain: tips[0]! };
}

/**
 * Copy a required module's codebase into the build that is about to be created.
 *
 * What the code is built from comes too, converted: what the source module built becomes what
 * the new one inherits, while the new module's own functional specs start empty. Copied as-is, it would claim the source's work as the new
 * module's own. And the conformance tests come, into the new module's tests directory.
 */
export function copyRequiredCode(
  from: string,
  to: string,
  toModule: string,
  /** The module the code comes from: its functional specs are what the new one inherits. */
  fromModule: string,
): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });

  const copied: string[] = [];
  for (const file of listFiles(from)) {
    if (basename(file) === RECORD_FILE) continue;
    const target = join(to, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(from, file), target);
    copied.push(file);
  }
  // The working notes describe this code, so they come up with it - and so does what it started from, a base folder's files.
  if (existsSync(notesPath(from)) && !existsSync(notesPath(to))) copyFileSync(notesPath(from), notesPath(to));
  carryBaseRecord(from, to);
  // What the code is built from comes with it, as what the new module inherits - not as its own work.
  const built = readRecord(from);
  writeCodeRecord(to, built !== null ? inheritedRecord(built, fromModule) : {});

  // A new module's history starts here: where its code came from, and at which commit.
  const source = basename(dirname(from));
  const at = head(from);
  const recordStart = () => recordHistory(to, `start from ${source}${at ? ` at ${at}` : ""}`);

  // So do the conformance tests: they check the code that was just copied, and the new
  // module's regression suite has to keep them passing.
  copyRequiredTests(from, to, fromModule);
  recordStart();
  return copied;
}

/**
 * Copy a required module's conformance tests beside a codebase's code - into its `tests` directory, beside the code -
 * as a codebase built on that module starts from them: their files and notes, and what they are written for as what
 * the module inherits - its conformance suite is the chain's, kept up to date there from then on. `from` and `to` are
 * the two codebases' code folders. Nothing, when the required module has no tests.
 */
export function copyRequiredTests(from: string, to: string, fromModule: string): void {
  const testsFrom = testsDirOf(from);
  const testsTo = testsDirOf(to);
  if (!existsSync(testsFrom)) return;
  for (const file of listFiles(testsFrom)) {
    const target = join(testsTo, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(testsFrom, file), target);
  }
  // And their notes, which listFiles leaves out as it does the code's.
  if (existsSync(notesPath(testsFrom)) && !existsSync(notesPath(testsTo))) copyFileSync(notesPath(testsFrom), notesPath(testsTo));
  const tested = readRecord(testsFrom);
  if (tested !== null) writeTestsRecord(testsTo, inheritedTestsRecord(tested, fromModule));
}

/**
 * A module the chain requires now that a module built in it was not built on: one required for
 * the first time - a new module the specs were split into, say - and the built modules above it,
 * whose code was started without it and so has to start again from scratch.
 *
 * A module was built on what its record lists as inherited; one with nothing recorded, on what it
 * was started from, as its history says. A module below it with nothing built was never under it.
 */
export function newlyRequired(chain: ChainEntry[]): { modules: string[]; rebuild: ChainEntry[] } | undefined {
  // Built in one folder, a module new to the chain is functional specs new to its one codebase: nothing to start over.
  if (isOneCodebase(chain)) return undefined;
  for (const [index, entry] of chain.entries()) {
    if (index === 0 || listFiles(entry.buildDir).length === 0) continue;
    const record = readRecord(entry.buildDir);
    if (record === null) continue;
    const recorded = getInheritedFunctionalSpecs(record);
    const known = new Set(recorded.map((spec) => spec.module));
    const history = known.size === 0 ? historyLog(entry.buildDir, 10_000) : "";
    const missing = chain.slice(0, index).filter((below) => {
      if (listFiles(below.buildDir).length === 0) return true;
      if (known.size > 0) return !known.has(below.moduleName);
      // Nothing inherited on record: new only when the history shows the code was never started from it.
      return below.moduleName === entry.requires && !history.startsWith("No history") && !history.includes(`start from ${below.moduleName}`);
    });
    if (missing.length > 0) {
      return { modules: missing.map((below) => below.moduleName), rebuild: chain.slice(index).filter((above) => listFiles(above.buildDir).length > 0) };
    }
  }
  return undefined;
}

/** The functional specs a code record holds as written, as the code map names them: `module:func-id`. */
export function recordedSpecs(buildDir: string, module: string): string[] {
  const record = readRecord(buildDir, { raw: true });
  if (record === null) return [];
  const items = (section: string) => (record[section] as Array<{ id?: string; module?: string }> | undefined) ?? [];
  return [
    ...items(REQUIRED_FUNCTIONAL_SPECS).map((item) => specKey(item.module ?? module, item.id ?? "")),
    ...items(FUNCTIONAL_REQUIREMENTS).map((item) => specKey(module, item.id ?? "")),
  ];
}

/**
 * Take a module back to nothing - its code, its conformance tests and what they were built from -
 * so it is built again from the start, on the module it now requires. Committed, so the code that
 * was there is in its history.
 *
 * A `build-into:` folder is the person's application, never deleted, and nothing of it changes here: its functional
 * specs are written down to build again (code-map.ts `TakeOut`) - a rebuild under way, which the record reads without
 * from then on, so they are planned as adds. The rebuild's first pulse takes their code and the conformance tests out,
 * pointed at the code map, before it builds; the record changes only as its pulses land (docs/regenerating.md). Code no
 * functional spec describes stays, and so do its notes.
 */
export function startFromScratch(entry: ChainEntry, why: string): void {
  const place = placeOfCode(entry.buildDir);
  if (place !== undefined) {
    const top = recordedTop(place) ?? entry.moduleName;
    // Asked again during a rebuild: what it has still to build again is built again too.
    const specs = [...new Set([...(readTakeOut(entry.buildDir)?.specs ?? []), ...recordedSpecs(entry.buildDir, top)])];
    if (specs.length > 0) {
      writeTakeOut(entry.buildDir, { specs, top, takenOut: false });
      recordHistory(entry.buildDir, `start from scratch: ${why}`);
    }
    return;
  }
  const testsDir = testsDirOf(entry.buildDir);
  for (const dir of [entry.buildDir, testsDir]) rmSync(dir, { recursive: true, force: true });
  mkdirSync(entry.buildDir, { recursive: true });
  recordHistory(entry.buildDir, `start from scratch: ${why}`);
}

/**
 * Take a codebase's conformance tests out: their folder, and - kept apart from it, as a `build-into:` folder's are
 * (place.ts) - their record and notes.
 */
export function takeOutTests(testsDir: string): void {
  const record = recordDirOf(testsDir);
  // Not chosen yet in a `build-into:` folder, the tests' folder is where their record is: nothing of the person's.
  rmSync(testsDir, { recursive: true, force: true });
  if (record !== testsDir) rmSync(record, { recursive: true, force: true });
}
