import { dirname, isAbsolute, resolve } from "node:path";
import { findIn } from "./files.ts";
import type { MarshalledPlainSource } from "./memento.ts";
import { withParseCache } from "./parse-cache.ts";
import { parseModuleChain } from "./parser.ts";
import { bindTestPlainFiles, checkTestPlainFiles, type BoundTestPlainFile } from "./test-bindings.ts";

export interface ProjectParseResult {
  chain: Array<[string, MarshalledPlainSource]>;
  testPlainFiles: BoundTestPlainFile[];
}

// :Plain: func-id: bind-scenarios
export function parseProject(plainFileName: string, templateDirs: string[], testDirs: string[], requireTestPlainFiles: boolean): ProjectParseResult {
  return withParseCache(() => {
    const chain = parseModuleChain(plainFileName, templateDirs);
    const resolved = isAbsolute(plainFileName) ? plainFileName : findIn(templateDirs, plainFileName);
    const entryDir = resolved ? dirname(resolved) : dirname(resolve(plainFileName));
    const testPlainFiles = bindTestPlainFiles(chain, testDirs, templateDirs, entryDir);
    if (requireTestPlainFiles) checkTestPlainFiles(chain, testPlainFiles);
    return { chain, testPlainFiles };
  });
}
