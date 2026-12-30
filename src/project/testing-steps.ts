// Scenario planning and conformance testing gap diagnosis.
// func-id: [plan-scenarios, diagnose-testing-gaps]
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import {
  getFunctionalSpecs,
  getInheritedFunctionalSpecs,
  hasScenarios,
  IMPORTS_DIRECTIVE,
  PLAIN_SOURCE_FILE_EXTENSION,
  readPlainSourceMetadata,
  resolveTemplateDirs,
  STDLIB_DIR,
  TEST_REQUIREMENTS,
  type MarshalledPlainSource,
} from "../plain/index.ts";
import { agentTestingFor, testDirOf } from "./config.ts";
import { conformanceTestsOn } from "./conformance-switch.ts";
import { projectDirOf, slashed } from "./paths.ts";
import { findTestScripts, projectRootFor } from "./test-script-files.ts";

/** A step of adding tests to a module, in the order they are taken. */
export type TestingStep = "test reqs" | "conformance testing script" | "scenarios";

export interface TestingGap {
  /** The first step skipped. */
  step: "test reqs" | "conformance testing script";
  /** Every step still to take, in their order: the first one skipped and those after it. */
  steps: TestingStep[];
  /** What is missing, and the next step - a refusal's, a warning's and the loop's why. */
  text: string;
  /** In a few words, for the map's row. */
  short: string;
}

const WRITE_SCRIPT_ACTION = "write the conformance testing script with the implement-conformance-testing-script skill";

function readImportsOf(file: string): string[] {
  try {
    const raw = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    const meta = readPlainSourceMetadata(raw).metadata;
    const imports = meta[IMPORTS_DIRECTIVE];
    return Array.isArray(imports) ? imports.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function findImportedFile(importerFile: string, ref: string, originalDirs: string[]): string | undefined {
  const cleaned = ref.replace(/^\.\//, "");
  const fileName = cleaned.endsWith(PLAIN_SOURCE_FILE_EXTENSION) ? cleaned : `${cleaned}${PLAIN_SOURCE_FILE_EXTENSION}`;
  const dirs = [dirname(importerFile), ...originalDirs];
  for (const dir of dirs) {
    const candidate = resolve(dir, fileName);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * The standard library's conformance template for a module's stack, `stdlib/<kind>/conformance/<stack>`, when the module
 * imports a stack template that has one - nothing otherwise.
 */
function stdlibConformanceMatch(cleaned: string): { matched: boolean; template?: string } {
  const parts = cleaned.split("/");
  if (parts.length !== 3 || parts[1] === "lang" || parts[2] === "common") return { matched: false };
  const kind = parts[1]!;
  const stack = parts[2]!;
  const candidateFile = join(STDLIB_DIR, kind, "conformance", `${stack}${PLAIN_SOURCE_FILE_EXTENSION}`);
  return { matched: true, template: existsSync(candidateFile) ? `stdlib/${kind}/conformance/${stack}` : undefined };
}

/**
 * The standard library's conformance template for a module's stack, `stdlib/<kind>/conformance/<stack>`, when the module
 * imports a stack template that has one - nothing otherwise.
 */
export function conformanceTemplateOf(plainFile: string): string | undefined {
  const abs = resolve(plainFile);
  const originalDirs = resolveTemplateDirs(abs);
  const visited = new Set<string>();

  const search = (file: string): string | undefined => {
    if (visited.has(file)) return undefined;
    visited.add(file);
    for (const rawImp of readImportsOf(file)) {
      const cleaned = rawImp.replace(/^\.\//, "");
      if (cleaned.startsWith("stdlib/")) {
        const check = stdlibConformanceMatch(cleaned);
        if (check.matched) return check.template;
        continue;
      }
      const next = findImportedFile(file, rawImp, originalDirs);
      const found = next ? search(next) : undefined;
      if (found !== undefined) return found;
    }
    return undefined;
  };

  return search(abs);
}

/**
 * The conformance testing script a module's tests would run with, looked for with its config - the one pinned, else the
 * one `configModuleFor` gives it - or nothing, with why when there is a why.
 */
export function conformanceScriptOf(plainFile: string, buildDir?: string): { script?: string; note?: string } {
  const root = buildDir ? projectRootFor(plainFile, buildDir) : projectDirOf(plainFile);
  const scripts = findTestScripts(root, plainFile, buildDir);
  const result: { script?: string; note?: string } = {};
  if (scripts.conformance !== undefined) result.script = scripts.conformance;
  if (scripts.notes?.conformance !== undefined) result.note = scripts.notes.conformance;
  return result;
}

function testedLabelsOf(moduleName: string, tree: MarshalledPlainSource): string[] {
  const labels: string[] = [];
  for (const spec of getInheritedFunctionalSpecs(tree)) {
    if (spec.conformanceTests.length > 0 || spec.acceptanceTests.length > 0) {
      labels.push(`${spec.module}:${spec.funcId}`);
    }
  }
  for (const spec of getFunctionalSpecs(tree)) {
    if (hasScenarios(spec)) labels.push(`${moduleName}:${spec.id}`);
  }
  return labels;
}

function formatSpecLabels(labels: string[]): string {
  if (labels.length <= 3) return labels.join(", ");
  return `${labels.slice(0, 3).join(", ")} and ${labels.length - 3} more`;
}

function requirementsActionFor(plainFile: string): string {
  const template = conformanceTemplateOf(plainFile);
  return template ? `import the stack's conformance template, ${template}` : "write the module's own ***test reqs***";
}

/**
 * The step of adding tests a module skipped, when its functional specs have scenarios: no test reqs - its own or
 * imported - or no conformance testing script. `tree` is what its conformance tests would be written from:
 * the codebase's memento, the module's own sections with its imports in, and the functional specs it inherits. The script
 * is looked for with the module's config - the one pinned, else the one `configModuleFor` gives it.
 */
export function testingGap(input: { moduleName: string; plainFile: string; tree: MarshalledPlainSource; buildDir?: string }): TestingGap | undefined {
  if (!conformanceTestsOn(input.plainFile)) return undefined;
  const labels = testedLabelsOf(input.moduleName, input.tree);
  if (labels.length === 0) return undefined;

  const rawReqs = input.tree[TEST_REQUIREMENTS];
  const hasReqs = Array.isArray(rawReqs) && rawReqs.length > 0;
  const agentMode = agentTestingFor(input.plainFile);
  const scriptInfo = agentMode ? {} : conformanceScriptOf(input.plainFile, input.buildDir);
  const hasScript = agentMode || scriptInfo.script !== undefined;

  if (hasReqs && hasScript) return undefined;
  const shown = formatSpecLabels(labels);

  if (!hasReqs) {
    const steps: TestingStep[] = hasScript ? ["test reqs"] : ["test reqs", "conformance testing script"];
    const action = requirementsActionFor(input.plainFile);
    const followUp = hasScript ? "" : `; then ${WRITE_SCRIPT_ACTION}`;
    return {
      step: "test reqs",
      steps,
      text: `${input.moduleName} has scenarios to test - ${shown} - but no ***test reqs***, so its conformance tests cannot be written - the test reqs are the first step of adding tests. Next step: ${action}${followUp}.`,
      short: "scenarios not tested: no test reqs",
    };
  }

  const noteSuffix = scriptInfo.note ? ` ${scriptInfo.note}` : "";
  return {
    step: "conformance testing script",
    steps: ["conformance testing script"],
    text: `${input.moduleName} has scenarios to test - ${shown} - and ***test reqs*** but no conformance testing script, so nothing can run its conformance tests - the script is the second step of adding tests. Next step: ${WRITE_SCRIPT_ACTION}.${noteSuffix}`,
    short: "scenarios not tested: no conformance testing script",
  };
}

/**
 * The steps of adding tests a module still has to take before it has anything to test - in their order: its test reqs,
 * its conformance testing script, the scenarios - from the first one missing. What is said when conform
 * finds no scenarios: the whole way there, not the last step alone.
 */
export function stepsToScenarios(input: { moduleName: string; plainFile: string; tree: MarshalledPlainSource; buildDir?: string }): {
  steps: TestingStep[];
  text: string;
} {
  const rawReqs = input.tree[TEST_REQUIREMENTS];
  const hasReqs = Array.isArray(rawReqs) && rawReqs.length > 0;
  const agentMode = agentTestingFor(input.plainFile);
  const hasScript = agentMode || conformanceScriptOf(input.plainFile, input.buildDir).script !== undefined;

  const project = input.buildDir ? projectRootFor(input.plainFile, input.buildDir) : projectDirOf(input.plainFile);
  const relTestDir = slashed(relative(project, testDirOf(input.plainFile))) || ".";

  const steps: TestingStep[] = [];
  const actions: string[] = [];
  if (!hasReqs) {
    steps.push("test reqs");
    actions.push(requirementsActionFor(input.plainFile));
  }
  if (!hasScript) {
    steps.push("conformance testing script");
    actions.push(WRITE_SCRIPT_ACTION);
  }
  steps.push("scenarios");
  actions.push(`write the scenarios, each functional spec's in ${relTestDir}/${input.moduleName}/<func-id>.plain, then regenerate`);

  const intro =
    !agentMode && steps.length > 1 ? "Adding tests is three steps, in this order: the test reqs, the conformance testing script, the scenarios. " : "";
  return {
    steps,
    text: `${intro}Next step: ${actions.join("; then ")}.`,
  };
}
