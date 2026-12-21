import { parseModuleChain } from "./parser.ts";
import type { MarshalledPlainSource } from "./memento.ts";
import { type BoundTestPlainFile, bindTestPlainFiles, checkTestPlainFiles } from "./test-bindings.ts";

export interface ProjectParseResult {
  /** As `parseModuleChain` gives it, with the scenarios of the test plain files merged into the functionalities. */
  chain: Array<[string, MarshalledPlainSource]>;
  testPlainFiles: BoundTestPlainFile[];
}

/**
 * Parse a module with its requires chain and bind the test plain files under `testDirs` to its functionalities.
 *
 * `templateDirs[0]` is the entry module's folder; test plain files are named relative to it. With
 * `requireTestPlainFiles`, every functionality of every module in the chain needs a test plain file.
 */
export function parseProject(plainFileName: string, templateDirs: string[], testDirs: string[], requireTestPlainFiles: boolean): ProjectParseResult {
  const chain = parseModuleChain(plainFileName, templateDirs).map(([name, tree]): [string, MarshalledPlainSource] => [name, structuredClone(tree)]);
  const bound = bindTestPlainFiles(chain, testDirs, templateDirs, templateDirs[0]!);
  if (requireTestPlainFiles) checkTestPlainFiles(chain, bound);
  return { chain, testPlainFiles: bound };
}
