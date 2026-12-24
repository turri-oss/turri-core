import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { collectConcepts } from "./concepts.ts";
import { MissingTestPlainFileError, PlainSyntaxError, UnsupportedBase64Content } from "./errors.ts";
import { addReads, findLargeBase64Blob } from "./files.ts";
import { PLAIN_SOURCE_FILE_EXTENSION } from "./frontmatter.ts";
import {
  ACCEPTANCE_TESTS,
  BASE_FUNCTIONAL_SPECS,
  CONFORMANCE_TESTS,
  TEST_PLAIN_FILES,
  getFunctionalSpecs,
  type FunctionalSpecItem,
  type InheritedFunctionalSpecItem,
  type MarshalledPlainSource,
  type TestPlainFileBinding,
} from "./memento.ts";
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
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(PLAIN_SOURCE_FILE_EXTENSION))
    .map((entry) => entry.name)
    .sort();
  const dirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const file of files) {
    const abs = join(dir, file);
    const rel = relative(entryDir, abs).split(sep).join("/");
    out.push([abs, rel]);
  }
  for (const sub of dirs) {
    walkTestDir(join(dir, sub), entryDir, out);
  }
}

// :Plain: func-id: bind-scenarios
export function discoverTestPlainFiles(testDirs: string[], entryDir: string): Array<[string, string]> {
  const absEntryDir = resolve(entryDir);
  const discovered: Array<[string, string]> = [];
  for (const dir of testDirs) {
    walkTestDir(resolve(dir), absEntryDir, discovered);
  }
  return discovered;
}

// :Plain: func-id: bind-scenarios
export function readTestPlainFileText(path: string, name: string): string {
  const raw = readFileSync(path);
  if (raw.includes(0)) {
    throw new PlainSyntaxError(`Plain syntax error: File '${name}' under a test folder is not a text file.`);
  }
  const text = raw.toString("utf8");
  addReads(undefined, new Map([[`text\0${path}`, text]]));
  const blob = findLargeBase64Blob(text);
  if (blob) {
    throw new UnsupportedBase64Content(
      `Test plain file '${name}' contains a base64-encoded blob (${blob.length} characters) inlined in the scenarios. ` +
        "This is not supported. Remove the base64 data from the file.",
    );
  }
  return text;
}

function parseDiscoveredTestFile(path: string, name: string, text: string, templateDirs: string[]): TestPlainFile {
  let frontmatter: { metadata: Record<string, unknown>; content: string };
  try {
    frontmatter = loadFrontmatter(text);
  } catch (e) {
    throw new PlainSyntaxError(`Plain syntax error: File '${name}' under a test folder has invalid frontmatter: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!isTestPlainFile(frontmatter.metadata)) {
    throw new PlainSyntaxError(
      `Plain syntax error: File '${name}' is under a test folder but is not a test plain file: its frontmatter needs the keys \`module:\` and \`func_id:\`.`,
    );
  }
  const key = `testPlainFile\0${path}\0${name}\0${templateDirs.join("\0")}\0${text}`;
  return keptForParse(key, () => parseTestPlainFileSource(text, name, templateDirs, {}));
}

function attachScenariosToTree(parsed: TestPlainFile, name: string, spec: FunctionalSpecItem, seenByBinding: Map<string, Map<string, string>>): void {
  const bindingKey = `${parsed.module}\0${parsed.funcId}`;
  let places = seenByBinding.get(bindingKey);
  if (!places) {
    places = new Map();
    seenByBinding.set(bindingKey, places);
  }
  for (const scenario of scenariosOf(parsed)) {
    if (places.has(scenario.id)) {
      throw new PlainSyntaxError(
        `Plain syntax error: Syntax error at line ${scenario.lineNumber} in test plain file '${name}': ` +
          `Duplicate scenario-id \`${scenario.id}\` for functionality '${parsed.module}:${parsed.funcId}'; ` +
          `it is first used ${places.get(scenario.id)}.`,
      );
    }
    places.set(scenario.id, `at line ${scenario.lineNumber} in test plain file '${name}'`);
  }
  for (const scenario of parsed.conformanceTests) spec[CONFORMANCE_TESTS].push(scenarioItem(scenario));
  for (const scenario of parsed.acceptanceTests) spec[ACCEPTANCE_TESTS].push(scenarioItem(scenario));
}

function syncInheritedScenarios(chain: Array<[string, MarshalledPlainSource]>, specsByModule: Map<string, Map<string, FunctionalSpecItem>>): void {
  const entryTree = chain[chain.length - 1]?.[1];
  if (!entryTree || !Array.isArray(entryTree[BASE_FUNCTIONAL_SPECS])) return;
  for (const inherited of entryTree[BASE_FUNCTIONAL_SPECS] as InheritedFunctionalSpecItem[]) {
    const sourceSpec = specsByModule.get(inherited.module)?.get(inherited.id);
    if (!sourceSpec) continue;
    inherited[CONFORMANCE_TESTS] = [...sourceSpec[CONFORMANCE_TESTS]];
    inherited[ACCEPTANCE_TESTS] = [...sourceSpec[ACCEPTANCE_TESTS]];
  }
}

// :Plain: func-id: bind-scenarios
export function bindTestPlainFiles(
  chain: Array<[string, MarshalledPlainSource]>,
  testDirs: string[],
  templateDirs: string[],
  entryDir: string,
): BoundTestPlainFile[] {
  const trees = new Map<string, MarshalledPlainSource>(chain);
  const specsByModule = new Map<string, Map<string, FunctionalSpecItem>>();
  for (const [moduleName, tree] of chain) {
    const map = new Map<string, FunctionalSpecItem>();
    for (const spec of getFunctionalSpecs(tree)) map.set(spec.id, spec);
    specsByModule.set(moduleName, map);
  }

  const seenByBinding = new Map<string, Map<string, string>>();
  const bound: BoundTestPlainFile[] = [];
  const fileBindings: Record<string, TestPlainFileBinding> = {};

  for (const [path, name] of discoverTestPlainFiles(testDirs, entryDir)) {
    const text = readTestPlainFileText(path, name);
    const parsed = parseDiscoveredTestFile(path, name, text, templateDirs);
    const moduleTree = trees.get(parsed.module);
    if (!moduleTree) {
      throw new PlainSyntaxError(
        `Plain syntax error: Test plain file '${name}' binds to module '${parsed.module}', which is not the entry module or one of its base modules (${[...trees.keys()].join(", ")}).`,
      );
    }
    const spec = specsByModule.get(parsed.module)?.get(parsed.funcId);
    if (!spec) {
      throw new PlainSyntaxError(
        `Plain syntax error: Test plain file '${name}' binds to functionality '${parsed.module}:${parsed.funcId}', which module '${parsed.module}' does not have.`,
      );
    }
    const conceptKey = `concepts\0${parsed.module}\0${templateDirs.join("\0")}`;
    const concepts = keptForParse(conceptKey, () => new Set(collectConcepts(moduleTree)[0]));
    const errors = validateScenarioConcepts(parsed, concepts);
    if (errors.length > 0) {
      throw new PlainSyntaxError(`Plain syntax error: Found ${errors.length} errors in test plain file '${name}':\n${errors.join("\n")}`);
    }
    attachScenariosToTree(parsed, name, spec, seenByBinding);
    fileBindings[name] = { module: parsed.module, func_id: parsed.funcId };
    bound.push({ path, name, parsed });
  }

  syncInheritedScenarios(chain, specsByModule);
  const entryTree = chain[chain.length - 1]?.[1];
  if (entryTree) entryTree[TEST_PLAIN_FILES] = fileBindings;
  return bound;
}

// :Plain: func-id: bind-scenarios
export function missingTestPlainFiles(chain: Array<[string, MarshalledPlainSource]>, bound: BoundTestPlainFile[]): Array<{ module: string; funcId: string }> {
  const boundKeys = new Set(bound.map((item) => `${item.parsed.module}\0${item.parsed.funcId}`));
  const missing: Array<{ module: string; funcId: string }> = [];
  for (const [moduleName, tree] of chain) {
    for (const spec of getFunctionalSpecs(tree)) {
      if (!boundKeys.has(`${moduleName}\0${spec.id}`)) {
        missing.push({ module: moduleName, funcId: spec.id });
      }
    }
  }
  return missing;
}

// :Plain: func-id: bind-scenarios
export function checkTestPlainFiles(chain: Array<[string, MarshalledPlainSource]>, bound: BoundTestPlainFile[]): void {
  const missingList = missingTestPlainFiles(chain, bound);
  if (missingList.length === 0) return;
  const missing = missingList[0]!;
  throw new MissingTestPlainFileError(
    `Functionality ${missing.module}:${missing.funcId} has no test plain file. Add one, by convention ` +
      `tests/${missing.module}/${missing.funcId}.plain, with the add-test-scenarios skill.`,
  );
}
