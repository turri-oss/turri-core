// Test plain file discovery, binding to module functional specs and completeness checks.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { collectConcepts, DEFAULT_CONCEPTS } from "./concepts.ts";
import { MissingTestPlainFileError, PlainSyntaxError, UnsupportedBase64Content } from "./errors.ts";
import { findLargeBase64Blob, isFile, openFrom } from "./files.ts";
import { ACCEPTANCE_TESTS, CONFORMANCE_TESTS, getFunctionalSpecs, type FunctionalSpecItem, type MarshalledPlainSource } from "./memento.ts";
import { keptForParse } from "./parse-cache.ts";
import {
  isTestPlainFile,
  loadFrontmatter,
  parseTestPlainFileSource,
  scenarioItem,
  scenariosOf,
  validateScenarioConcepts,
  type TestPlainFile,
} from "./test-plain-file.ts";

export interface BoundTestPlainFile {
  path: string;
  name: string;
  parsed: TestPlainFile;
}

function walkTestDir(dir: string, entryDir: string, out: Array<[string, string]>): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  const files: string[] = [];
  const subdirs: string[] = [];

  for (const entry of entries) {
    const full = join(dir, entry.name);
    let isReg = entry.isFile();
    let isDir = entry.isDirectory();
    if (entry.isSymbolicLink()) {
      try {
        const st = statSync(full);
        isReg = st.isFile();
        isDir = st.isDirectory();
      } catch {
        continue;
      }
    }
    if (isReg && entry.name.endsWith(".plain")) {
      files.push(full);
    } else if (isDir) {
      subdirs.push(full);
    }
  }

  files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  subdirs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const file of files) {
    const abs = resolve(file);
    isFile(abs);
    const relName = relative(entryDir, abs).split(sep).join("/");
    out.push([abs, relName]);
  }
  for (const sub of subdirs) {
    walkTestDir(sub, entryDir, out);
  }
}

export function discoverTestPlainFiles(testDirs: string[], entryDir: string): Array<[string, string]> {
  const results: Array<[string, string]> = [];
  const absEntryDir = resolve(entryDir);
  for (const dir of testDirs) {
    walkTestDir(resolve(dir), absEntryDir, results);
  }
  return results;
}

export function readTestPlainFileText(path: string, name: string): string {
  let buf: Buffer;
  try {
    buf = readFileSync(path);
  } catch {
    throw new PlainSyntaxError(`Plain syntax error: File '${name}' under a test folder is not a text file.`);
  }
  if (buf.includes(0)) {
    throw new PlainSyntaxError(`Plain syntax error: File '${name}' under a test folder is not a text file.`);
  }
  const text = openFrom([], resolve(path)) ?? buf.toString("utf8");
  const blob = findLargeBase64Blob(text);
  if (blob) {
    throw new UnsupportedBase64Content(
      `Test plain file '${name}' contains a base64-encoded blob (${blob.length} characters) inlined in the scenarios. This is not supported. Remove the base64 data from the file.`,
    );
  }
  return text;
}

function parseDiscoveredTestFile(path: string, name: string, templateDirs: string[]): TestPlainFile {
  const text = readTestPlainFileText(path, name);
  let metadata: Record<string, unknown>;
  try {
    metadata = loadFrontmatter(text).metadata;
  } catch (e) {
    throw new PlainSyntaxError(`Plain syntax error: File '${name}' under a test folder has invalid frontmatter: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!isTestPlainFile(metadata)) {
    throw new PlainSyntaxError(
      `Plain syntax error: File '${name}' is under a test folder but is not a test plain file: its frontmatter needs the keys \`module:\` and \`func_id:\`.`,
    );
  }

  const key = `testPlainFile\0${path}\0${name}\0${templateDirs.join("\0")}\0${text}`;
  return keptForParse(key, () => parseTestPlainFileSource(text, name, templateDirs, {}));
}

function moduleConceptSet(moduleName: string, tree: MarshalledPlainSource, templateDirs: string[]): Set<string> {
  const key = `concepts\0${moduleName}\0${templateDirs.join("\0")}`;
  return keptForParse(key, () => {
    const [defined] = collectConcepts(tree);
    return new Set<string>([...DEFAULT_CONCEPTS, ...defined]);
  });
}

function attachScenarios(parsed: TestPlainFile, name: string, spec: FunctionalSpecItem, seenScenarioIds: Map<string, Map<string, string>>): void {
  const bindingKey = `${parsed.module}\0${parsed.funcId}`;
  let places = seenScenarioIds.get(bindingKey);
  if (!places) {
    places = new Map<string, string>();
    seenScenarioIds.set(bindingKey, places);
  }

  for (const scenario of scenariosOf(parsed)) {
    if (places.has(scenario.id)) {
      throw new PlainSyntaxError(
        `Plain syntax error: Syntax error at line ${scenario.lineNumber} in test plain file '${name}': Duplicate scenario-id \`${scenario.id}\` for functionality '${parsed.module}:${parsed.funcId}'; it is first used ${places.get(scenario.id)}.`,
      );
    }
    places.set(scenario.id, `at line ${scenario.lineNumber} in test plain file '${name}'`);
  }

  for (const scenario of parsed.conformanceTests) {
    spec[CONFORMANCE_TESTS].push(scenarioItem(scenario));
  }
  for (const scenario of parsed.acceptanceTests) {
    spec[ACCEPTANCE_TESTS].push(scenarioItem(scenario));
  }
}

export function bindTestPlainFiles(
  chain: Array<[string, MarshalledPlainSource]>,
  testDirs: string[],
  templateDirs: string[],
  entryDir: string,
): BoundTestPlainFile[] {
  const trees = new Map<string, MarshalledPlainSource>(chain);
  const specMap = new Map<string, FunctionalSpecItem>();
  for (const [moduleName, tree] of chain) {
    for (const spec of getFunctionalSpecs(tree)) {
      specMap.set(`${moduleName}\0${spec.id}`, spec);
    }
  }

  const discovered = discoverTestPlainFiles(testDirs, entryDir);
  const bound: BoundTestPlainFile[] = [];
  const seenScenarioIds = new Map<string, Map<string, string>>();

  for (const [path, name] of discovered) {
    const parsed = parseDiscoveredTestFile(path, name, templateDirs);
    const tree = trees.get(parsed.module);
    if (!tree) {
      throw new PlainSyntaxError(
        `Plain syntax error: Test plain file '${name}' binds to module '${parsed.module}', which is not the entry module or one of its base modules (${[...trees.keys()].join(", ")}).`,
      );
    }

    const spec = specMap.get(`${parsed.module}\0${parsed.funcId}`);
    if (!spec) {
      throw new PlainSyntaxError(
        `Plain syntax error: Test plain file '${name}' binds to functionality '${parsed.module}:${parsed.funcId}', which module '${parsed.module}' does not have.`,
      );
    }

    const concepts = moduleConceptSet(parsed.module, tree, templateDirs);
    const conceptErrors = validateScenarioConcepts(parsed, concepts);
    if (conceptErrors.length > 0) {
      throw new PlainSyntaxError(`Plain syntax error: Found ${conceptErrors.length} errors in test plain file '${name}':\n${conceptErrors.join("\n")}`);
    }

    attachScenarios(parsed, name, spec, seenScenarioIds);
    bound.push({ path, name, parsed });
  }

  return bound;
}

export function missingTestPlainFiles(chain: Array<[string, MarshalledPlainSource]>, bound: BoundTestPlainFile[]): Array<{ module: string; funcId: string }> {
  const covered = new Set<string>(bound.map((item) => `${item.parsed.module}\0${item.parsed.funcId}`));
  const missing: Array<{ module: string; funcId: string }> = [];
  for (const [moduleName, tree] of chain) {
    for (const functionality of getFunctionalSpecs(tree)) {
      if (!covered.has(`${moduleName}\0${functionality.id}`)) {
        missing.push({ module: moduleName, funcId: functionality.id });
      }
    }
  }
  return missing;
}

export function checkTestPlainFiles(chain: Array<[string, MarshalledPlainSource]>, bound: BoundTestPlainFile[]): void {
  const missingList = missingTestPlainFiles(chain, bound);
  if (missingList.length > 0) {
    const missing = missingList[0]!;
    throw new MissingTestPlainFileError(
      `Functionality ${missing.module}:${missing.funcId} has no test plain file. Add one, by convention tests/${missing.module}/${missing.funcId}.plain, with the add-test-scenarios skill.`,
    );
  }
}
