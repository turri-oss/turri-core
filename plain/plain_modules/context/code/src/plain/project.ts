// Project-level parsing: module chain plus explicit test folder bindings.
import { dirname, isAbsolute, resolve } from "node:path";
import { findIn } from "./files.ts";
import {
  BASE_FUNCTIONAL_SPECS,
  TEST_PLAIN_FILES,
  getFunctionalSpecs,
  type InheritedFunctionalSpecItem,
  type MarshalledPlainSource,
  type TestPlainFileBinding,
} from "./memento.ts";
import { parseModuleChain } from "./parser.ts";
import { bindTestPlainFiles, checkTestPlainFiles, type BoundTestPlainFile } from "./test-bindings.ts";

export interface ProjectParseResult {
  chain: Array<[string, MarshalledPlainSource]>;
  testPlainFiles: BoundTestPlainFile[];
}

function resolveEntryDir(plainFileName: string, templateDirs: string[]): string {
  if (isAbsolute(plainFileName)) return dirname(resolve(plainFileName));
  const found = findIn(templateDirs, plainFileName);
  if (found) return dirname(found);
  return dirname(resolve(plainFileName));
}

function refreshEntryInheritedAndBindings(chain: Array<[string, MarshalledPlainSource]>, bound: BoundTestPlainFile[]): void {
  const [, entryTree] = chain[chain.length - 1]!;
  const inherited: InheritedFunctionalSpecItem[] = [];
  const seen = new Set<string>();

  for (const [ancestorName, ancestorTree] of chain.slice(0, -1)) {
    for (const spec of getFunctionalSpecs(ancestorTree)) {
      const key = `${ancestorName}\0${spec.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      inherited.push({ ...structuredClone(spec), module: ancestorName });
    }
  }
  if (inherited.length > 0) {
    entryTree[BASE_FUNCTIONAL_SPECS] = inherited;
  }

  const bindings: Record<string, TestPlainFileBinding> = {};
  for (const item of bound) {
    bindings[item.name] = { module: item.parsed.module, func_id: item.parsed.funcId };
  }
  entryTree[TEST_PLAIN_FILES] = bindings;
}

export function parseProject(plainFileName: string, templateDirs: string[], testDirs: string[], requireTestPlainFiles: boolean): ProjectParseResult {
  const entryDir = resolveEntryDir(plainFileName, templateDirs);
  const chain = parseModuleChain(plainFileName, templateDirs);
  const testPlainFiles = bindTestPlainFiles(chain, testDirs, templateDirs, entryDir);
  if (requireTestPlainFiles) {
    checkTestPlainFiles(chain, testPlainFiles);
  }
  refreshEntryInheritedAndBindings(chain, testPlainFiles);
  return { chain, testPlainFiles };
}
