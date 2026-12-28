import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { conformanceTestsOn } from "./conformance-switch.ts";
import { configModuleFor, configModulePinned, withConfigModule } from "./config-module.ts";
import { testDirOf, agentTestingFor } from "./config.ts";
import {
  BASE_FUNCTIONAL_SPECS,
  FUNCTIONAL_REQUIREMENTS,
  hasScenarios,
  IMPORTS_DIRECTIVE,
  isStdlibModule,
  loadFrontmatter,
  namesIn,
  resolveTemplateDirs,
  TEST_REQUIREMENTS,
  type MarshalledPlainSource,
} from "../plain/index.ts";
import { PACKAGE_ROOT } from "../system/index.ts";
import { projectDirOf } from "./paths.ts";
import { findTestScripts, projectRootFor } from "./test-script-files.ts";

/**
 * The steps of adding tests to a module, and the one it skipped. Nothing about testing exists until the person asks
 * for it; then, in order: its test reqs - the stack's conformance template, or its own - the conformance testing script
 * for it, and the scenarios in its test plain files. A module whose functional specs have scenarios but which
 * skipped one of the first two has its conformance pulses refused - by the work loop and by `conform` alike - and
 * `parse` and the map say what is missing. A module with no scenarios skipped nothing: it is not tested.
 */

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

/** The stack template a module imports, `stdlib/<kind>/<stack>`, through its imports - none, when it imports none. */
function stdlibStackOf(plainFile: string): { kind: string; stack: string } | undefined {
  const dirs = resolveTemplateDirs(resolve(plainFile));
  const seen = new Set<string>();
  const visit = (path: string): { kind: string; stack: string } | undefined => {
    if (seen.has(path) || !existsSync(path)) return undefined;
    seen.add(path);
    let imports: string[];
    try {
      imports = namesIn(loadFrontmatter(readFileSync(path, "utf8").split("\r\n").join("\n")).metadata[IMPORTS_DIRECTIVE]);
    } catch {
      return undefined;
    }
    for (const name of imports) {
      const bare = name.replace(/^\.\//, "");
      if (isStdlibModule(bare)) {
        const [, kind, stack, more] = bare.split("/");
        if (kind !== undefined && stack !== undefined && more === undefined && kind !== "lang" && stack !== "common") return { kind, stack };
        continue;
      }
      const found = [dirname(path), ...dirs].map((dir) => join(dir, `${bare}.plain`)).find((candidate) => existsSync(candidate));
      const stack = found !== undefined ? visit(resolve(found)) : undefined;
      if (stack !== undefined) return stack;
    }
    return undefined;
  };
  return visit(resolve(plainFile));
}

/**
 * The standard library's conformance template for a module's stack, `stdlib/<kind>/conformance/<stack>`, when the module
 * imports a stack template that has one - nothing otherwise.
 */
export function conformanceTemplateOf(plainFile: string): string | undefined {
  const template = stdlibStackOf(plainFile);
  const conformance = template !== undefined ? `stdlib/${template.kind}/conformance/${template.stack}` : undefined;
  return conformance !== undefined && existsSync(join(PACKAGE_ROOT, `${conformance}.plain`)) ? conformance : undefined;
}

/**
 * The conformance testing script a module's tests would run with, looked for with its config - the one pinned, else the
 * one `configModuleFor` gives it - or nothing, with why when there is a why.
 */
export function conformanceScriptOf(plainFile: string, buildDir?: string): { script?: string; note?: string } {
  const configModule = configModulePinned() ? undefined : configModuleFor(plainFile);
  const scripts = () => {
    const root = buildDir !== undefined ? projectRootFor(plainFile, buildDir) : projectDirOf(plainFile);
    return findTestScripts(root, plainFile, buildDir);
  };
  const found = configModulePinned() ? scripts() : withConfigModule(configModule, scripts);
  return {
    ...(found.conformance !== undefined ? { script: found.conformance } : {}),
    ...(found.notes?.conformance !== undefined ? { note: found.notes.conformance } : {}),
  };
}

/** The functional specs of a codebase's tree - its own, or ones it inherits - that have scenarios, as `module:func-id`, a module below's first. */
function withScenarios(tree: MarshalledPlainSource, moduleName: string): string[] {
  const items = (section: string) => (tree[section] as Array<{ id?: string; module?: string }> | undefined) ?? [];
  return [...items(BASE_FUNCTIONAL_SPECS), ...items(FUNCTIONAL_REQUIREMENTS)].filter(hasScenarios).map((item) => `${item.module ?? moduleName}:${item.id}`);
}

/** Functional specs named in a line: the first three, and how many more. */
function named(specs: string[]): string {
  return specs.length <= 3 ? specs.join(", ") : `${specs.slice(0, 3).join(", ")} and ${specs.length - 3} more`;
}

/**
 * The step of adding tests a module skipped, when its functional specs have scenarios: no test reqs - its own or
 * imported - or no conformance testing script. `tree` is what its conformance tests would be written from:
 * the codebase's memento, the module's own sections with its imports in, and the functional specs it inherits. The script
 * is looked for with the module's config - the one pinned, else the one `configModuleFor` gives it.
 */
export function testingGap(input: { moduleName: string; plainFile: string; tree: MarshalledPlainSource; buildDir?: string }): TestingGap | undefined {
  const { moduleName, plainFile } = input;
  // Conformance tests off: none is written, so no step of adding them is skipped.
  if (!conformanceTestsOn(plainFile)) return undefined;
  const tested = withScenarios(input.tree, moduleName);
  if (tested.length === 0) return undefined;
  const found = agentTestingFor(plainFile) ? undefined : conformanceScriptOf(plainFile, input.buildDir);
  const needsScript = found !== undefined && found.script === undefined;
  const scriptStep = "write the conformance testing script with the implement-conformance-testing-script skill";
  if (((input.tree[TEST_REQUIREMENTS] as unknown[] | undefined) ?? []).length === 0) {
    const conformance = conformanceTemplateOf(plainFile);
    const reqs = conformance !== undefined ? `import the stack's conformance template, ${conformance}` : "write the module's own ***test reqs***";
    return {
      step: "test reqs",
      steps: needsScript ? ["test reqs", "conformance testing script"] : ["test reqs"],
      text:
        `${moduleName} has scenarios to test - ${named(tested)} - but no ***test reqs***, so its conformance tests cannot be written - the test reqs are ` +
        `the first step of adding tests. Next step: ${reqs}${needsScript ? `; then ${scriptStep}` : ""}.`,
      short: "scenarios not tested: no test reqs",
    };
  }
  if (needsScript) {
    const note = found.note;
    return {
      step: "conformance testing script",
      steps: ["conformance testing script"],
      text:
        `${moduleName} has scenarios to test - ${named(tested)} - and ***test reqs*** but no conformance testing script, so nothing can run its conformance ` +
        `tests - the script is the second step of adding tests. Next step: ${scriptStep}.${note !== undefined ? ` ${note}` : ""}`,
      short: "scenarios not tested: no conformance testing script",
    };
  }
  return undefined;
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
  const { moduleName, plainFile } = input;
  const steps: TestingStep[] = [];
  const said: string[] = [];
  if (((input.tree[TEST_REQUIREMENTS] as unknown[] | undefined) ?? []).length === 0) {
    const conformance = conformanceTemplateOf(plainFile);
    steps.push("test reqs");
    said.push(conformance !== undefined ? `import the stack's conformance template, ${conformance}` : "write the module's own ***test reqs***");
  }
  const delegated = agentTestingFor(plainFile);
  if (!delegated && conformanceScriptOf(plainFile, input.buildDir).script === undefined) {
    steps.push("conformance testing script");
    said.push("write the conformance testing script with the implement-conformance-testing-script skill");
  }
  const testDir = relative(projectDirOf(resolve(plainFile)), testDirOf(plainFile)) || ".";
  steps.push("scenarios");
  said.push(`write the scenarios, each functional spec's in ${testDir}/${moduleName}/<func-id>.plain, then regenerate`);
  const order =
    said.length > 1 && !delegated ? "Adding tests is three steps, in this order: the test reqs, the conformance testing script, the scenarios. " : "";
  return { steps, text: `${order}Next step: ${said.join("; then ")}.` };
}
