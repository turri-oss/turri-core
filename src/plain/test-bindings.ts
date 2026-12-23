/**
 * Discovery, binding, and completeness checking of test `.plain` files.
 * Implements `plain:bind-scenarios`.
 */

import fs from "node:fs";
import path from "node:path";
import { isFolder } from "../system/index.ts";
import { collectConcepts, DEFAULT_CONCEPTS } from "./concepts.ts";
import { MissingTestPlainFileError, PlainSyntaxError } from "./errors.ts";
import { PLAIN_SOURCE_FILE_EXTENSION } from "./frontmatter.ts";
import { ACCEPTANCE_TESTS, CONFORMANCE_TESTS, FUNCTIONAL_REQUIREMENTS, type FunctionalSpecItem, type MarshalledPlainSource } from "./memento.ts";
import { parseTestPlainFileSource, scenarioItem, scenariosOf, validateScenarioConcepts, type TestPlainFile } from "./test-plain-file.ts";

export interface BoundTestPlainFile {
  path: string;
  name: string;
  parsed: TestPlainFile;
}

function walkTestDir(dir: string, entryDir: string, out: Array<[string, string]>): void {
  if (!isFolder(dir)) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  const files = entries
    .filter((e) => e.isFile() && e.name.endsWith(PLAIN_SOURCE_FILE_EXTENSION))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));

  const subdirs = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));

  for (const f of files) {
    const full = path.join(dir, f);
    const rel = path.relative(entryDir, full).split(path.sep).join("/");
    out.push([full, rel]);
  }

  for (const d of subdirs) {
    walkTestDir(path.join(dir, d), entryDir, out);
  }
}

// plain:bind-scenarios: discover test .plain files in supplied folders (sorted files before sorted subfolders)
export function discoverTestPlainFiles(testDirs: string[], entryDir: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const dir of testDirs) {
    walkTestDir(dir, entryDir, out);
  }
  return out;
}

// plain:bind-scenarios: read UTF-8 text of a test plain file
export function readTestPlainFileText(filePath: string, name: string): string {
  try {
    return fs.readFileSync(filePath, "utf-8");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new PlainSyntaxError(`Plain syntax error: Cannot read test plain file '${name}': ${msg}`);
  }
}

// plain:bind-scenarios: bind discovered test plain files to functional specs in the module chain
export function bindTestPlainFiles(
  chain: Array<[string, MarshalledPlainSource]>,
  testDirs: string[],
  templateDirs: string[],
  entryDir: string,
): BoundTestPlainFile[] {
  const discovered = discoverTestPlainFiles(testDirs, entryDir);
  const chainMap = new Map<string, MarshalledPlainSource>(chain);
  const bound: BoundTestPlainFile[] = [];
  const seenScenarioIds = new Map<string, Map<string, { file: string; line: number }>>();

  for (const [filePath, name] of discovered) {
    const text = readTestPlainFileText(filePath, name);
    const parsed = parseTestPlainFileSource(text, name, templateDirs, {});

    const modTree = chainMap.get(parsed.module);
    if (!modTree) {
      throw new PlainSyntaxError(`Plain syntax error: Test plain file '${name}' references unknown module '${parsed.module}'.`);
    }

    const funcs = (modTree[FUNCTIONAL_REQUIREMENTS] as FunctionalSpecItem[] | undefined) ?? [];
    const targetFunc = funcs.find((f) => f.id === parsed.funcId);
    if (!targetFunc) {
      throw new PlainSyntaxError(`Plain syntax error: Test plain file '${name}' references unknown functional spec '${parsed.module}:${parsed.funcId}'.`);
    }

    const [defined] = collectConcepts(modTree);
    const validConcepts = new Set([...DEFAULT_CONCEPTS, ...defined]);
    const conceptErrors = validateScenarioConcepts(parsed, validConcepts);
    if (conceptErrors.length > 0) {
      throw new PlainSyntaxError(`Plain syntax error: ${conceptErrors[0]}`);
    }

    const key = `${parsed.module}:${parsed.funcId}`;
    let idMap = seenScenarioIds.get(key);
    if (!idMap) {
      idMap = new Map();
      seenScenarioIds.set(key, idMap);
    }
    for (const s of scenariosOf(parsed)) {
      const prev = idMap.get(s.id);
      if (prev) {
        throw new PlainSyntaxError(
          `Plain syntax error: Duplicate scenario-id '${s.id}' for functionality '${key}' in '${name}' (line ${s.lineNumber}), first used in '${prev.file}' (line ${prev.line}).`,
        );
      }
      idMap.set(s.id, { file: name, line: s.lineNumber });
    }

    for (const s of parsed.conformanceTests) {
      targetFunc[CONFORMANCE_TESTS].push(scenarioItem(s));
    }
    for (const s of parsed.acceptanceTests) {
      targetFunc[ACCEPTANCE_TESTS].push(scenarioItem(s));
    }

    bound.push({ path: filePath, name, parsed });
  }

  return bound;
}

// plain:bind-scenarios: return missing test plain files in chain order
export function missingTestPlainFiles(chain: Array<[string, MarshalledPlainSource]>, bound: BoundTestPlainFile[]): Array<{ module: string; funcId: string }> {
  const boundKeys = new Set(bound.map((b) => `${b.parsed.module}:${b.parsed.funcId}`));
  const missing: Array<{ module: string; funcId: string }> = [];
  for (const [modName, tree] of chain) {
    const funcs = (tree[FUNCTIONAL_REQUIREMENTS] as FunctionalSpecItem[] | undefined) ?? [];
    for (const fn of funcs) {
      if (!boundKeys.has(`${modName}:${fn.id}`)) {
        missing.push({ module: modName, funcId: fn.id });
      }
    }
  }
  return missing;
}

// plain:bind-scenarios: fail if any functional spec in the chain has no bound test plain file
export function checkTestPlainFiles(chain: Array<[string, MarshalledPlainSource]>, bound: BoundTestPlainFile[]): void {
  const missing = missingTestPlainFiles(chain, bound);
  if (missing.length > 0) {
    const first = missing[0]!;
    throw new MissingTestPlainFileError(`Missing test plain file for '${first.module}:${first.funcId}'.`);
  }
}
