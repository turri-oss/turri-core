/**
 * Project-level parsing: module chain plus bound test plain files.
 * Implements `plain:bind-scenarios`.
 */

import path from "node:path";
import { findIn, isFile } from "./files.ts";
import { PLAIN_SOURCE_FILE_EXTENSION } from "./frontmatter.ts";
import type { MarshalledPlainSource } from "./memento.ts";
import { parseModuleChain } from "./parser.ts";
import { bindTestPlainFiles, checkTestPlainFiles, type BoundTestPlainFile } from "./test-bindings.ts";

export interface ProjectParseResult {
  chain: Array<[string, MarshalledPlainSource]>;
  testPlainFiles: BoundTestPlainFile[];
}

// plain:bind-scenarios: parse a project's module chain and bind its test plain files
export function parseProject(plainFileName: string, templateDirs: string[], testDirs: string[], requireTestPlainFiles: boolean): ProjectParseResult {
  const chain = parseModuleChain(plainFileName, templateDirs, {});
  const entryModuleName = chain.at(-1)![0];
  const resolvedEntry = isFile(plainFileName) ? path.resolve(plainFileName) : findIn(templateDirs, `${entryModuleName}${PLAIN_SOURCE_FILE_EXTENSION}`);
  const entryDir = path.dirname(resolvedEntry ? path.resolve(resolvedEntry) : path.resolve(plainFileName));
  const testPlainFiles = bindTestPlainFiles(chain, testDirs, templateDirs, entryDir);
  if (requireTestPlainFiles) {
    checkTestPlainFiles(chain, testPlainFiles);
  }
  return { chain, testPlainFiles };
}
