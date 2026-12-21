import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { configModuleFor } from "./config-module.ts";
import { testDirOf } from "./config.ts";
import { conformanceTestsOn } from "./conformance-switch.ts";
import { checkParsed, checkTargets, failedCheck, type CheckResult } from "./plain-check.ts";
import {
  BASE_DIRECTIVE,
  keptForParse,
  loadFrontmatter,
  namesIn,
  PLAIN_SOURCE_FILE_EXTENSION,
  plainFileParser,
  resolveTemplateDirs,
  testedFuncIds,
  type MarshalledPlainSource,
} from "../plain/index.ts";
import { missingBaseFolder } from "./base-folder-config.ts";
import { buildIntoProblem } from "./place.ts";
import { projectDirOf } from "./paths.ts";
import { isImportModule } from "./requires-chain.ts";
import { testingGap } from "./testing-steps.ts";
import { projectModules } from "./test-plain-files.ts";

/**
 * A module checked in its project - `turri parse`, the chat's `parse`, and the check `regenerate` runs on the module it
 * is given: the ***plain language's check (`checkPlainFile`), then what the project says of the module. Two config
 * files among its base modules fail it, as a syntax error does. A step of adding tests it skipped - scenarios
 * with no test reqs, or no conformance testing script - and a base folder that is not there pass it with a warning.
 */
export function checkModule(file: string, templateDirs: string[] = []): CheckResult {
  const { result, parsed } = checkParsed(file, templateDirs);
  if (parsed === undefined) return result;
  const { path, moduleName, tree, baseModules } = parsed;
  try {
    // Two config files among its base modules: which one builds it cannot be told.
    configModuleFor(path);
  } catch (error) {
    return failedCheck(file, error);
  }
  const warnings = testingGapsOf(moduleName, path, tree, projectDirOf(path), templateDirs);
  // A codebase with no base module starts from its base folder: one named and not there stops its first pulse.
  const base = baseModules.length === 0 && !isImportModule(path) ? missingBaseFolder(path) : undefined;
  if (base !== undefined) warnings.push(base);
  // Built into one folder: one that cannot be is said before a pulse is refused for it.
  const into = buildIntoProblem(projectDirOf(path));
  if (into !== undefined) warnings.push(into);
  // In the order the result is read: what the module is, what it skipped, then its functional specs.
  if (warnings.length === 0) return result;
  const { file: checked, ok, moduleName: _name, ...rest } = result;
  return { file: checked, ok, moduleName, warnings, ...rest };
}

/**
 * Check a file, or every .plain file directly in a folder, in its project - never a test folder, which holds no module -
 * and then the project's test folder, once, at the end.
 */
export function checkModules(target: string, templateDirs: string[] = []): CheckResult[] {
  return checkTargets(target, (file) => checkModule(file, templateDirs));
}

/**
 * The modules of a project whose base chains a module is in and that nothing builds on: the tips its conformance
 * tests are written in, by name with their files. None when nothing builds on it - it is a tip itself.
 */
function tipsAbove(moduleName: string, projectDir: string): Array<{ name: string; file: string }> {
  const { modules, baseOf } = keptForParse(`baseOf\0${projectDir}`, () => baseOfIn(projectDir));
  const tips = new Set<string>();
  const seen = new Set<string>();
  const up = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const above = baseOf.get(name) ?? [];
    if (above.length === 0 && name !== moduleName) tips.add(name);
    for (const next of above) up(next);
  };
  up(moduleName);
  return [...tips].sort().flatMap((name) => (modules.has(name) ? [{ name, file: modules.get(name)! }] : []));
}

/** A project's modules by name, and which modules have each in their base - read once for a whole check of the project. */
function baseOfIn(projectDir: string): { modules: Map<string, string>; baseOf: Map<string, string[]> } {
  const modules = projectModules(projectDir);
  const baseOf = new Map<string, string[]>();
  for (const [name, file] of modules) {
    let base: string[] = [];
    try {
      base = namesIn(loadFrontmatter(readFileSync(file, "utf8").split("\r\n").join("\n")).metadata[BASE_DIRECTIVE]);
    } catch {
      continue;
    }
    for (const baseName of base) {
      const below = basename(baseName.replace(/^\.\//, ""), PLAIN_SOURCE_FILE_EXTENSION);
      baseOf.set(below, [...(baseOf.get(below) ?? []), name]);
    }
  }
  return { modules, baseOf };
}

/**
 * The steps of adding tests a module skipped, as warnings. A base module has its conformance tests
 * written in the tips above it, from their test reqs and with their script: it is judged by each of them, which says so.
 */
function testingGapsOf(moduleName: string, path: string, tree: MarshalledPlainSource, projectDir: string, templateDirs: string[]): string[] {
  // Conformance tests off: no step of adding them is skipped - and scenarios written are said not to be tested.
  if (!conformanceTestsOn(path)) {
    const tested = testedFuncIds(tree);
    return tested.length > 0
      ? [
          `its scenarios are not tested - ${tested.map((funcId) => `${moduleName}:${funcId}`).join(", ")}: conformance tests are off (conformance-tests: false, or unset). /conform in the chat turns them on, or conformance-tests: true in config.turri.yaml.`,
        ]
      : [];
  }
  const tips = tipsAbove(moduleName, projectDir);
  if (tips.length === 0) {
    const gap = testingGap({ moduleName, plainFile: path, tree });
    return gap !== undefined ? [gap.text] : [];
  }
  return tips.flatMap((tip) => {
    // A tip's gap once for a whole check: every module below it is judged by it.
    const gap = keptForParse(`testingGap\0${tip.file}\0${templateDirs.join("\0")}`, () => {
      let tipTree: MarshalledPlainSource;
      try {
        [, tipTree] = plainFileParser(basename(tip.file), resolveTemplateDirs(tip.file, templateDirs), {
          allowNoFunctionalities: true,
          testDir: testDirOf(tip.file),
          requireTestPlainFiles: false,
        });
      } catch {
        // A tip that does not parse is reported when it is checked itself.
        return undefined;
      }
      return testingGap({ moduleName: tip.name, plainFile: tip.file, tree: tipTree });
    });
    return gap !== undefined ? [`${moduleName}'s conformance tests are written in ${tip.name}, which builds on it: ${gap.text}`] : [];
  });
}
