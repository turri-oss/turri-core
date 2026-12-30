// Project-level module checking: config clashes, testing gaps, seed folders and build-into problems.
// func-id: check-project-modules
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import {
  BASE_DIRECTIVE,
  keptForParse,
  PLAIN_SOURCE_FILE_EXTENSION,
  plainFileParser,
  readPlainSourceMetadata,
  resolveTemplateDirs,
  testedFuncIds,
  type MarshalledPlainSource,
} from "../plain/index.ts";
import { missingBaseFolder } from "./base-folder-config.ts";
import { configModuleFor } from "./config-module.ts";
import { testDirOf } from "./config.ts";
import { conformanceTestsOn } from "./conformance-switch.ts";
import { projectDirOf } from "./paths.ts";
import { buildIntoProblem } from "./place.ts";
import { checkParsed, checkTargets, failedCheck, type CheckResult } from "./plain-check.ts";
import { isImportModule, projectSources } from "./requires-chain.ts";
import { testingGap } from "./testing-steps.ts";

function readBaseNamesOf(file: string): string[] {
  try {
    const raw = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    const meta = readPlainSourceMetadata(raw).metadata;
    const bases = meta[BASE_DIRECTIVE];
    if (!Array.isArray(bases)) return [];
    return bases.filter((item): item is string => typeof item === "string").map((ref) => basename(ref.replace(/^\.\//, ""), PLAIN_SOURCE_FILE_EXTENSION));
  } catch {
    return [];
  }
}

function dependentsMapFor(projectDir: string): { dependents: Map<string, string[]>; files: Map<string, string> } {
  const key = `baseOf\u0000${resolve(projectDir)}`;
  return keptForParse(key, () => {
    const { modules, imports } = projectSources(projectDir);
    const dependents = new Map<string, string[]>();
    const files = new Map<string, string>();
    for (const file of [...imports, ...modules]) {
      const modName = basename(file, PLAIN_SOURCE_FILE_EXTENSION);
      files.set(modName, file);
      for (const base of readBaseNamesOf(file)) {
        let list = dependents.get(base);
        if (!list) {
          list = [];
          dependents.set(base, list);
        }
        list.push(modName);
      }
    }
    return { dependents, files };
  });
}

function terminalTipsOf(projectDir: string, moduleName: string): Array<{ moduleName: string; file: string }> {
  const { dependents, files } = dependentsMapFor(projectDir);
  const visited = new Set<string>([moduleName]);
  const tips = new Set<string>();

  const walk = (mod: string): void => {
    const children = dependents.get(mod) ?? [];
    if (children.length === 0) {
      if (mod !== moduleName) tips.add(mod);
      return;
    }
    for (const child of children) {
      if (visited.has(child)) continue;
      visited.add(child);
      walk(child);
    }
  };

  walk(moduleName);
  return [...tips]
    .sort()
    .map((name) => ({ moduleName: name, file: files.get(name)! }))
    .filter((entry) => entry.file !== undefined);
}

function tipGapText(tipFile: string, templateDirs: string[]): string | undefined {
  const cacheKey = `testingGap\u0000${resolve(tipFile)}\u0000${templateDirs.join("\u0000")}`;
  return keptForParse(cacheKey, () => {
    try {
      const dirs = resolveTemplateDirs(tipFile, templateDirs);
      const [modName, tree] = plainFileParser(basename(tipFile), dirs, {
        allowNoFunctionalities: true,
        testDir: testDirOf(tipFile),
        requireTestPlainFiles: false,
      });
      return testingGap({ moduleName: modName, plainFile: tipFile, tree })?.text;
    } catch {
      return undefined;
    }
  });
}

function testingWarningsFor(projectDir: string, moduleName: string, plainFile: string, tree: MarshalledPlainSource, templateDirs: string[]): string[] {
  if (!conformanceTestsOn(plainFile)) {
    const ids = testedFuncIds(tree);
    if (ids.length === 0) return [];
    const labels = ids.map((id) => `${moduleName}:${id}`).join(", ");
    return [
      `its scenarios are not tested - ${labels}: conformance tests are off (conformance-tests: false, or unset). /conform in the chat turns them on, or conformance-tests: true in config.turri.yaml.`,
    ];
  }
  const tips = terminalTipsOf(projectDir, moduleName);
  if (tips.length === 0) {
    const gap = testingGap({ moduleName, plainFile, tree });
    return gap ? [gap.text] : [];
  }
  const warnings: string[] = [];
  for (const tip of tips) {
    const text = tipGapText(tip.file, templateDirs);
    if (text) {
      warnings.push(`${moduleName}'s conformance tests are written in ${tip.moduleName}, which builds on it: ${text}`);
    }
  }
  return warnings;
}

/**
 * A module checked in its project - `turri parse`, the chat's `parse`, and the check `regenerate` runs on the module it
 * is given: the ***plain language's check (`checkPlainFile`), then what the project says of the module. Two config
 * files among its base modules fail it, as a syntax error does. A step of adding tests it skipped - scenarios
 * with no test reqs, or no conformance testing script - and a base folder that is not there pass it with a warning.
 */
export function checkModule(file: string, templateDirs: string[] = []): CheckResult {
  const checked = checkParsed(file, templateDirs);
  if (!checked.result.ok || !checked.parsed) return checked.result;
  const { path: absPath, moduleName, tree, baseModules } = checked.parsed;
  try {
    configModuleFor(absPath);
  } catch (error) {
    return failedCheck(file, error);
  }
  const projectDir = projectDirOf(absPath);
  const warnings: string[] = [...testingWarningsFor(projectDir, moduleName, absPath, tree, templateDirs)];
  if (baseModules.length === 0 && !isImportModule(absPath)) {
    const seedWarning = missingBaseFolder(absPath);
    if (seedWarning) warnings.push(seedWarning);
  }
  const buildWarning = buildIntoProblem(projectDir);
  if (buildWarning) warnings.push(buildWarning);
  if (warnings.length === 0) return checked.result;
  return { ...checked.result, warnings };
}

/**
 * Check a file, or every .plain file directly in a folder, in its project - never a test folder, which holds no module -
 * and then the project's test folder, once, at the end.
 */
export function checkModules(target: string, templateDirs: string[] = []): CheckResult[] {
  return checkTargets(target, (file) => checkModule(file, templateDirs));
}
