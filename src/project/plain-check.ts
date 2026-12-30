// Plain language source checking, target batching and formatted check reports.
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  ACCEPTANCE_TESTS,
  CONFORMANCE_TESTS,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  getFunctionalSpecs,
  NON_FUNCTIONAL_REQUIREMENTS,
  OUTDATED_FUNCTIONALITY_SYNTAX_HINT,
  PLAIN_SOURCE_FILE_EXTENSION,
  plainFileParser,
  resolveTemplateDirs,
  TEST_PLAIN_FILES,
  TEST_REQUIREMENTS,
  withParseCache,
  type FunctionalSpecItem,
  type LinkedResource,
  type MarshalledPlainSource,
  type MementoItem,
  type TestPlainFileBinding,
} from "../plain/index.ts";
import { testDirOf } from "./config.ts";
import { projectDirOf, projectFileName } from "./paths.ts";
import { projectTestFiles, testPlainFileRefusal } from "./test-plain-files.ts";

/**
 * The ***plain language's check of a module, with turri's own parser: it parses the module with its test plain files,
 * resolves its imports and required modules, and reports every error the parser can see without generating anything.
 * The parser's errors come one at a time, the first it meets, as the reference gives them. turri's own checks list
 * everything they find at once: every functional spec without a test plain file, and every test plain file that is not
 * where it belongs.
 *
 * What the project adds - its config files, its testing scripts, its base folder - is `checkModule`'s
 * (src/module-check.ts): `turri parse`, the chat's `parse` and the check `regenerate` runs are that one.
 */
export interface CheckedFunctionalSpec {
  funcId: string;
  /** Its test plain files, from the project's folder. */
  testPlainFiles: string[];
  conformance: number;
  acceptance: number;
}

export interface CheckResult {
  /** The module's file - or, for the test folder's check, the test folder. */
  file: string;
  ok: boolean;
  moduleName?: string;
  /** The module's own functional specs, each with its test plain files and how many scenarios they have. */
  functionalSpecs?: CheckedFunctionalSpec[];
  baseModules?: string[];
  /** The parser's own message, verbatim - it names the line and the construct. */
  error?: string;
  errorType?: string;
  /** turri's next step for the error, when it has one: old syntax, say. */
  nextStep?: string;
  /** turri's own findings, all of them: what is wrong, and what to do about each. */
  problems?: string[];
  /** What does not fail it but leaves something undone: a step of adding tests skipped, and the next step. */
  warnings?: string[];
}

/** A module parsed and checked by the language: its result, and - when it parsed - its tree and template folders. */
export interface ParsedCheck {
  result: CheckResult;
  parsed?: {
    path: string;
    moduleName: string;
    tree: MarshalledPlainSource;
    baseModules: string[];
    dirs: string[];
  };
}

const OBSOLETE_SYNTAX_FRAGMENT = "is not allowed in a module file; test scenarios live in test plain files";

/** Whether a parser error is one the previous ***plain syntax makes. */
export function isPreviousSyntaxError(message: string): boolean {
  return message.includes(OUTDATED_FUNCTIONALITY_SYNTAX_HINT) || message.includes(OBSOLETE_SYNTAX_FRAGMENT);
}

/** turri's next step for a module in the previous ***plain syntax. */
export function previousSyntaxStep(file: string): string {
  const name = basename(file);
  return `${name} is in the old ***plain syntax. Ask turri to convert it: it goes one module at a time, proposing func-ids and test plain files, and asks you before writing anything.`;
}

function recordResources(byText: Map<string, Set<string>>, list: LinkedResource[] | undefined): void {
  if (!list) return;
  for (const item of list) {
    let targets = byText.get(item.text);
    if (!targets) {
      targets = new Set<string>();
      byText.set(item.text, targets);
    }
    targets.add(item.target);
  }
}

/**
 * Every link text that names more than one file in a module - its sections and its scenarios, read together as a
 * pulse reads them (`collectLinkedResources`, which stops the pulse on the first). Parsed alone, each file is valid;
 * only together do they clash, so the parser lets them through and the check says so, all at once.
 */
export function sharedLinkTexts(tree: MarshalledPlainSource): string[] {
  const byText = new Map<string, Set<string>>();
  for (const section of [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS] as const) {
    const rawItems = tree[section];
    const items = Array.isArray(rawItems) ? (rawItems as MementoItem[]) : [];
    for (const item of items) {
      recordResources(byText, item.linked_resources);
    }
  }
  const rawSpecs = tree[FUNCTIONAL_REQUIREMENTS];
  const specs = Array.isArray(rawSpecs) ? (rawSpecs as FunctionalSpecItem[]) : [];
  for (const spec of specs) {
    recordResources(byText, spec.linked_resources);
    for (const scenario of spec[CONFORMANCE_TESTS] ?? []) {
      recordResources(byText, scenario.linked_resources);
    }
    for (const scenario of spec[ACCEPTANCE_TESTS] ?? []) {
      recordResources(byText, scenario.linked_resources);
    }
  }
  const clashes: string[] = [];
  for (const label of [...byText.keys()].sort()) {
    const targets = [...byText.get(label)!].sort();
    if (targets.length > 1) {
      clashes.push(
        `[${label}] links ${targets.join(" and ")} - one link text names one file in a module, its scenarios included: give each file a text of its own`,
      );
    }
  }
  return clashes;
}

/** A check that failed on an error: its message verbatim, and turri's next step when it has one. */
export function failedCheck(file: string, error: unknown): CheckResult {
  const errorType = error instanceof Error ? error.name : "Error";
  const message = error instanceof Error ? error.message : String(error);
  const result: CheckResult = { file, ok: false, errorType, error: message };
  if (isPreviousSyntaxError(message)) result.nextStep = previousSyntaxStep(file);
  return result;
}

/** The language's check of a module, with what it parsed - for the project's check to go on from. */
export function checkParsed(file: string, templateDirs: string[] = []): ParsedCheck {
  const absPath = resolve(file);
  if (!absPath.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) {
    return { result: { file, ok: false, errorType: "UsageError", error: `Not a ${PLAIN_SOURCE_FILE_EXTENSION} file.` } };
  }
  if (!existsSync(absPath)) {
    return { result: { file, ok: false, errorType: "UsageError", error: "File does not exist." } };
  }
  const refusal = testPlainFileRefusal(absPath);
  if (refusal) {
    return { result: { file, ok: false, errorType: "UsageError", error: refusal } };
  }
  const dirs = resolveTemplateDirs(absPath, templateDirs);
  try {
    const [moduleName, tree, baseModules] = plainFileParser(basename(absPath), dirs, {
      allowNoFunctionalities: true,
      testDir: testDirOf(absPath),
      requireTestPlainFiles: false,
    });
    const clashes = sharedLinkTexts(tree);
    if (clashes.length > 0) {
      const suffix = clashes.length === 1 ? "" : "s";
      return {
        result: {
          file,
          ok: false,
          moduleName,
          errorType: `${clashes.length} link text${suffix} naming more than one file`,
          problems: clashes,
        },
      };
    }
    const project = projectDirOf(join(dirs[0] ?? dirname(absPath), basename(absPath)));
    const rawBindings = tree[TEST_PLAIN_FILES];
    const bindings: Array<[string, TestPlainFileBinding]> =
      rawBindings && typeof rawBindings === "object" && !Array.isArray(rawBindings) ? Object.entries(rawBindings as Record<string, TestPlainFileBinding>) : [];
    const functionalSpecs: CheckedFunctionalSpec[] = getFunctionalSpecs(tree).map((spec) => {
      const testPlainFiles = bindings
        .filter(([, binding]) => binding.module === moduleName && binding.func_id === spec.id)
        .map(([relPath]) => projectFileName(resolve(dirname(absPath), relPath), project));
      return {
        funcId: spec.id,
        testPlainFiles,
        conformance: spec[CONFORMANCE_TESTS].length,
        acceptance: spec[ACCEPTANCE_TESTS].length,
      };
    });
    return {
      result: { file, ok: true, moduleName, functionalSpecs, baseModules },
      parsed: { path: absPath, moduleName, tree, baseModules, dirs },
    };
  } catch (error) {
    return { result: failedCheck(file, error) };
  }
}

/**
 * The ***plain language's check of one module: parsed with its test plain files, its imports and required modules
 * resolved. `checkModule` (`@turri-dev/core/project`) adds what the project says of it.
 */
export function checkPlainFile(file: string, templateDirs: string[] = []): CheckResult {
  return checkParsed(file, templateDirs).result;
}

/** The check of a project's test folder: every test plain file not where it belongs. Undefined when there is none. */
export function checkTestFolder(projectDir: string): CheckResult | undefined {
  const misplaced = projectTestFiles(projectDir).filter((item) => item.problem !== undefined);
  if (misplaced.length === 0) return undefined;
  const roots: string[] = [];
  const seenRoots = new Set<string>();
  for (const item of misplaced) {
    const rel = projectFileName(item.testDir, projectDir);
    const display = `${rel}/`;
    if (!seenRoots.has(display)) {
      seenRoots.add(display);
      roots.push(display);
    }
  }
  const suffix = misplaced.length === 1 ? "" : "s";
  return {
    file: roots.join(", "),
    ok: false,
    errorType: `${misplaced.length} test plain file${suffix} outside a module's folder`,
    problems: misplaced.map((item) => `${item.file} - ${item.problem}`),
  };
}

/** Every `.plain` file directly in a directory, or the single file given. */
export function resolvePlainTargets(target: string): string[] {
  const abs = resolve(target);
  try {
    if (statSync(abs).isDirectory()) {
      return readdirSync(abs)
        .filter((name) => name.endsWith(PLAIN_SOURCE_FILE_EXTENSION))
        .sort()
        .map((name) => join(abs, name));
    }
  } catch {
    // Non-existent path is returned as-is for checkParsed to report.
  }
  return [abs];
}

/** `checkPlainTargets` with each module checked by `check`. */
export function checkTargets(target: string, check: (file: string) => CheckResult): CheckResult[] {
  const abs = resolve(target);
  try {
    if (statSync(abs).isDirectory()) {
      const refusal = testPlainFileRefusal(abs);
      if (refusal) {
        return [{ file: target, ok: false, errorType: "UsageError", error: refusal }];
      }
    }
  } catch {
    // Handled by check below.
  }
  const targets = resolvePlainTargets(target);
  const results = withParseCache(() => targets.map((file) => check(file)));
  const seenProjects = new Set<string>();
  for (const file of targets) {
    const project = projectDirOf(file);
    if (seenProjects.has(project)) continue;
    seenProjects.add(project);
    const folderResult = checkTestFolder(project);
    if (folderResult) results.push(folderResult);
  }
  return results;
}

/**
 * Check a file, or every .plain file directly in a folder - never a test folder, which holds no module - and then the
 * project's test folder, once, at the end.
 */
export function checkPlainTargets(target: string, templateDirs: string[] = []): CheckResult[] {
  return checkTargets(target, (file) => checkPlainFile(file, templateDirs));
}

function formatScenarioCounts(spec: CheckedFunctionalSpec): string {
  const parts: string[] = [];
  if (spec.conformance > 0) parts.push(`${spec.conformance} conformance`);
  if (spec.acceptance > 0) parts.push(`${spec.acceptance} acceptance`);
  return parts.length > 0 ? parts.join(", ") : "no scenarios - not tested";
}

function formatPassLines(result: CheckResult, name: string): string[] {
  const specs = result.functionalSpecs ?? [];
  const bases = result.baseModules && result.baseModules.length > 0 ? `, base ${result.baseModules.join(", ")}` : "";
  const header =
    specs.length === 0
      ? `PASS  ${name}  no functional specs yet${bases}`
      : `PASS  ${name}  ${specs.length} functional spec${specs.length === 1 ? "" : "s"}${bases}`;
  const lines = [header];
  if (specs.length > 0) {
    const rows = specs.map((spec) => ({
      id: spec.funcId,
      files: spec.testPlainFiles.length > 0 ? spec.testPlainFiles.join(", ") : "no test plain file",
      counts: formatScenarioCounts(spec),
    }));
    const idWidth = Math.max(...rows.map((r) => r.id.length));
    const fileWidth = Math.max(...rows.map((r) => r.files.length));
    for (const row of rows) {
      lines.push(`        ${row.id.padEnd(idWidth, " ")}  ${row.files.padEnd(fileWidth, " ")}  ${row.counts}`);
    }
  }
  for (const warning of result.warnings ?? []) {
    lines.push(`WARN  ${name}  ${warning}`);
  }
  return lines;
}

function formatFailLines(result: CheckResult, name: string): string[] {
  const lines = [`FAIL  ${name}  ${result.errorType ?? "Error"}`];
  if (result.error) {
    const msgLines = result.error.split("\n");
    const start = msgLines[0] === "" ? 1 : 0;
    for (let i = start; i < msgLines.length; i++) {
      lines.push(`        ${msgLines[i]}`);
    }
  }
  for (const problem of result.problems ?? []) {
    lines.push(`        ${problem}`);
  }
  if (result.nextStep) {
    lines.push(`        ${result.nextStep}`);
  }
  return lines;
}

/**
 * One line per file, plus the parser's message under any that failed and turri's next step, or every problem turri
 * found; a module that passed, its functional specs under it, each with its test plain file and its scenarios - and
 * a WARN line for each warning, a step of adding tests it skipped.
 */
export function formatCheckResults(results: CheckResult[]): string {
  const lines: string[] = [];
  for (const result of results) {
    const name = result.file.endsWith("/") ? result.file : basename(result.file);
    lines.push(...(result.ok ? formatPassLines(result, name) : formatFailLines(result, name)));
  }
  return lines.join("\n");
}
