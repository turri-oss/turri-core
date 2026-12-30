import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { plainFileParser, resolveTemplateDirs } from "../../src/plain/index.ts";
import { CONFIG_FILE } from "../../src/project/config-files.ts";
import { conformanceBlock, conformanceTestsOn, conformanceTestsOnIn, turnOnConformanceTests } from "../../src/project/conformance-switch.ts";
import { filesStamp, projectFiles, projectFilesStamp } from "../../src/project/project-files.ts";
import { baseOrder, importingModules, isImportModule, projectSources, resolveBaseChain } from "../../src/project/requires-chain.ts";
import { moduleOfTestPlainFile, refuseTestPlainFile, testPlainFileRefusal, testPlainFilesOf } from "../../src/project/test-plain-files.ts";
import {
  findTestScripts,
  MissingTestScriptError,
  requireTestScripts,
  scriptKind,
  scriptKindOfSkill,
  staticChecksOnly,
  testingScriptSkill,
  withoutConformance,
} from "../../src/project/test-script-files.ts";
import { stepsToScenarios, testingGap } from "../../src/project/testing-steps.ts";

describe("sources, test plain files, conformance switch, scripts and testing steps", () => {
  let tmp: string;
  let origHome: string | undefined;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "turri-proj-src-"));
    origHome = process.env.TURRI_HOME;
    process.env.TURRI_HOME = join(tmp, "global-home");
  });

  afterEach(() => {
    if (origHome === undefined) delete process.env.TURRI_HOME;
    else process.env.TURRI_HOME = origHome;
    rmSync(tmp, { recursive: true, force: true });
  });

  it("resolves chains, discovers sources, orders modules, traces importers and inventories files", () => {
    const proj = join(tmp, "p1");
    mkdirSync(join(proj, "template"), { recursive: true });
    mkdirSync(join(proj, "tests", "app"), { recursive: true });
    writeFileSync(join(proj, CONFIG_FILE), "review: false\n");
    writeFileSync(join(proj, "template", "shared.plain"), "***implementation reqs***\n- Shared.\n");
    writeFileSync(join(proj, "core.plain"), "***implementation reqs***\n- Node.\n\n***functional specs***\n# start\nBegin.\n");
    writeFileSync(
      join(proj, "app.plain"),
      "---\nbase: core\nimports: [shared]\n---\n***implementation reqs***\n- Node.\n\n***functional specs***\n# open\nOpen.\n",
    );
    writeFileSync(join(proj, "tests", "app", "open.plain"), "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# ok\nIt opens.\n");

    const chain = resolveBaseChain(join(proj, "app.plain"));
    expect(chain.map((e) => [e.moduleName, e.base, e.funcIds])).toEqual([
      ["core", null, ["start"]],
      ["app", "core", ["open"]],
    ]);

    const sources = projectSources(proj);
    expect(sources.modules).toEqual([resolve(proj, "app.plain"), resolve(proj, "core.plain")]);
    expect(sources.imports).toEqual([resolve(proj, "template", "shared.plain")]);
    expect(baseOrder(proj, { files: ["app.plain", "core.plain", "app.plain"] })).toEqual([resolve(proj, "core.plain"), resolve(proj, "app.plain")]);
    expect(isImportModule(join(proj, "template", "shared.plain"))).toBe(true);
    expect(importingModules(join(proj, "template", "shared.plain"))).toEqual([resolve(proj, "app.plain")]);

    const testFile = resolve(proj, "tests", "app", "open.plain");
    expect(testPlainFilesOf(join(proj, "app.plain"))).toEqual([testFile]);
    expect(moduleOfTestPlainFile(testFile)).toEqual({ module: "app", plainFile: resolve(proj, "app.plain") });
    const refusal = testPlainFileRefusal(testFile);
    expect(refusal).toContain("app.plain");
    expect(refusal).toContain("app:open");
    expect(() => refuseTestPlainFile(testFile)).toThrow(refusal!);

    const inv = projectFiles(proj);
    expect(inv.testPlainFiles).toEqual([{ path: testFile, module: "app" }]);
    expect(projectFilesStamp(inv)).toBe(
      filesStamp([resolve(proj, CONFIG_FILE), resolve(proj, "app.plain"), resolve(proj, "core.plain"), resolve(proj, "template", "shared.plain"), testFile]),
    );
  });

  it("switches conformance, renders guidance, classifies/discovers/requires scripts and plans/diagnoses testing steps", () => {
    const proj = join(tmp, "p2");
    mkdirSync(join(proj, "test_scripts"), { recursive: true });
    mkdirSync(join(proj, "tests", "app"), { recursive: true });
    writeFileSync(join(proj, CONFIG_FILE), "conformance-tests: false\n");
    writeFileSync(join(proj, "core.plain"), "***implementation reqs***\n- Node.\n\n***functional specs***\n# open\nOpen.\n");
    writeFileSync(join(proj, "app.plain"), "---\nbase: core\n---\n***implementation reqs***\n- Node.\n\n***functional specs***\n# run\nRun.\n");
    writeFileSync(join(proj, "tests", "app", "run.plain"), "---\nmodule: app\nfunc_id: run\n---\n***conformance tests***\n# ok\nWorks.\n");

    expect(conformanceTestsOn(join(proj, "app.plain"))).toBe(false);
    expect(conformanceTestsOnIn(proj)).toBe(false);
    expect(turnOnConformanceTests(proj, join(proj, "app.plain"))).toBe(CONFIG_FILE);
    expect(conformanceTestsOn(join(proj, "app.plain"))).toBe(true);
    expect(conformanceTestsOnIn(proj)).toBe(true);

    expect(conformanceBlock(true, false)).toContain("implement-conformance-testing-script");
    expect(conformanceBlock(true, true)).toContain("Write test reqs before scenarios. Agents run the suites without testing scripts.");
    expect(conformanceBlock(false, true)).toContain("They are off here");

    expect(scriptKind("RUN_UNIT_TESTS.sh")).toBe("unit");
    expect(testingScriptSkill("unit")).toEqual({ skill: "implement-unit-testing-script", what: "unit testing script" });
    expect(scriptKindOfSkill("implement-unit-testing-script")).toBe("unit");
    expect(staticChecksOnly({ exitCode: 80 })).toBe(true);
    expect(staticChecksOnly({ exitCode: 80, timedOut: true })).toBe(false);

    writeFileSync(join(proj, "run_unittests.sh"), "#!/bin/sh\n");
    writeFileSync(join(proj, "test_scripts", "run_unittests.sh"), "#!/bin/sh\n");
    const found = findTestScripts(proj, join(proj, "app.plain"));
    expect(found.unit).toBe(resolve(proj, "run_unittests.sh"));

    const copy = withoutConformance({ unit: "u", conformance: "c", prepare: "p" });
    expect(copy).toEqual({ unit: "u", conformanceOff: true });
    expect(() => requireTestScripts("app", copy, { conformance: false })).not.toThrow();
    expect(() => requireTestScripts("app", copy, { conformance: true })).toThrow(MissingTestScriptError);

    const appFile = join(proj, "app.plain");
    const [, tree] = plainFileParser("app.plain", resolveTemplateDirs(appFile), {
      allowNoFunctionalities: true,
      testDir: join(proj, "tests"),
    });
    const plan = stepsToScenarios({ moduleName: "app", plainFile: appFile, tree });
    expect(plan.steps).toEqual(["test reqs", "conformance testing script", "scenarios"]);
    expect(plan.text).toMatch(/^Adding tests is three steps/);

    const gap = testingGap({ moduleName: "app", plainFile: appFile, tree });
    expect(gap?.step).toBe("test reqs");
    expect(gap?.steps).toEqual(["test reqs", "conformance testing script"]);
    expect(gap?.short).toBe("scenarios not tested: no test reqs");

    writeFileSync(join(proj, "config.turri.core.yaml"), "experimental:\n  agent-testing: true\ntest-dir: checks\n");
    const agentPlan = stepsToScenarios({ moduleName: "app", plainFile: appFile, tree });
    expect(agentPlan.steps).toEqual(["test reqs", "scenarios"]);
    expect(agentPlan.text).toContain("checks/app/<func-id>.plain, then regenerate");
    expect(agentPlan.text).not.toContain("script");

    const agentGap = testingGap({ moduleName: "app", plainFile: appFile, tree });
    expect(agentGap?.steps).toEqual(["test reqs"]);
    expect(agentGap?.text).not.toContain("script");
  });

  it("attributes missing configured script paths directly to the active project config file without an owner", () => {
    const legacyProj = join(tmp, "legacy-missing-runner");
    mkdirSync(legacyProj, { recursive: true });
    writeFileSync(join(legacyProj, "config.yaml"), "unittests-script: test_scripts/run_unittests.sh\n");

    const beforeFallback = findTestScripts(legacyProj);
    expect(beforeFallback.unit).toBeUndefined();
    expect(beforeFallback.notes?.unit).toBe("config.yaml names test_scripts/run_unittests.sh as the unit testing script, and there is no such file.");

    writeFileSync(join(legacyProj, "run_unittests.sh"), "#!/bin/sh\n");
    const afterFallback = findTestScripts(legacyProj);
    expect(afterFallback.unit).toBe(resolve(legacyProj, "run_unittests.sh"));
    expect(afterFallback.notes?.unit).toBe("config.yaml names test_scripts/run_unittests.sh as the unit testing script, and there is no such file.");

    // Ambiguous choices still keep the alternativeSettings advice wording
    const ambigProj = join(tmp, "ambiguous-runner");
    mkdirSync(ambigProj, { recursive: true });
    writeFileSync(join(ambigProj, CONFIG_FILE), "review: true\n");
    writeFileSync(join(ambigProj, "run_unittests_a.sh"), "#!/bin/sh\n");
    writeFileSync(join(ambigProj, "run_unittests_b.sh"), "#!/bin/sh\n");
    const ambig = findTestScripts(ambigProj);
    expect(ambig.unit).toBeUndefined();
    expect(ambig.notes?.unit).toContain("config.turri.yaml - or the module's own config.turri.<module>.yaml");

    // Configured path inside plain_modules is rejected as unsafe
    const unsafeProj = join(tmp, "unsafe-runner");
    mkdirSync(join(unsafeProj, "plain_modules", "app"), { recursive: true });
    writeFileSync(join(unsafeProj, CONFIG_FILE), "unittests-script: plain_modules/app/run_unittests.sh\n");
    writeFileSync(join(unsafeProj, "plain_modules", "app", "run_unittests.sh"), "#!/bin/sh\n");
    const unsafe = findTestScripts(unsafeProj);
    expect(unsafe.unit).toBeUndefined();
    expect(unsafe.notes?.unit).toBe(
      "config.turri.yaml names plain_modules/app/run_unittests.sh as the unit testing script, inside plain_modules - where agents write, so it is not used.",
    );
  });
});
