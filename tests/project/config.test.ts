import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AGENT_ROLES } from "../../src/project/config-schema.ts";
import { brokenConfig, chatHarnessModel, configFileProblem, unknownConfigKeys, configLines } from "../../src/project/config-diagnostics.ts";
import { commandTimeoutMs, readProjectConfig, skillModel } from "../../src/project/config.ts";
import { modelOnly, projectModels, ROLE_THINKING, roleModel, roleTurnLimitMs } from "../../src/project/config-models.ts";
import { moduleConfigsOf } from "../../src/project/config-files.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "turri-config-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("the project's config.yaml", () => {
  it("says what to build, on which model, whether it is reviewed, and where the testing scripts are", () => {
    writeFileSync(
      join(root, "config.yaml"),
      [
        "module: prism_cli.plain",
        "harness-model: anthropic/claude-opus-5-5",
        "coding-model: google/gemini-3.1-flash",
        "judge-model: google/gemini-3.1-pro",
        "review: false",
        "unittests-script: test_scripts/run_unittests_rust.sh",
        "conformance-tests-script: test_scripts/run_conformance_tests_rust.sh",
      ].join("\n"),
    );
    expect(readProjectConfig(root)).toEqual({
      module: "prism_cli.plain",
      harnessModel: { model: "anthropic/claude-opus-5-5" },
      codingModel: { model: "google/gemini-3.1-flash" },
      judgeModel: { model: "google/gemini-3.1-pro" },
      review: false,
      unittestsScript: "test_scripts/run_unittests_rust.sh",
      conformanceTestsScript: "test_scripts/run_conformance_tests_rust.sh",
    });
  });

  it("gives each model a reference and a thinking level, and fills in what one leaves out from the one it inherits", async () => {
    const { projectModels, formatModelChoice, parseModelChoice } = await import("../../src/project/config-models.ts");
    writeFileSync(
      join(root, "config.yaml"),
      [
        "harness-model:",
        "  model: anthropic/claude-opus-5-5",
        "  thinking: high",
        "coding-model:",
        "  model: google/gemini-3.1-flash-lite",
        "judge-model:",
        "  thinking: xhigh",
      ].join("\n"),
    );
    const config = readProjectConfig(root);
    expect(config.harnessModel).toEqual({ model: "anthropic/claude-opus-5-5", thinking: "high" });
    const models = projectModels(config);
    // Coding takes the harness's thinking level; the judge takes the coding model, with its own level.
    expect(models.coding).toEqual({ model: "google/gemini-3.1-flash-lite", thinking: "high" });
    expect(models.judge).toEqual({ model: "google/gemini-3.1-flash-lite", thinking: "xhigh" });
    expect(formatModelChoice(models.judge)).toBe("google/gemini-3.1-flash-lite:xhigh");

    // Not given at all: the judge is the coding model - its model alone, thinking as its role does - the coding model
    // the harness model, its thinking too.
    writeFileSync(join(root, "config.yaml"), "harness-model: google/gemini-3.1-pro:medium\n");
    const inherited = projectModels(readProjectConfig(root));
    expect(inherited.coding).toEqual({ model: "google/gemini-3.1-pro", thinking: "medium" });
    expect(inherited.judge).toEqual({ model: "google/gemini-3.1-pro" });

    // A model id with a colon of its own is not a thinking level.
    expect(parseModelChoice("amazon-bedrock/anthropic.claude-v2:1")).toEqual({ model: "amazon-bedrock/anthropic.claude-v2:1" });
    expect(parseModelChoice(":low")).toEqual({ thinking: "low" });
    // A thinking level that is not one is left out.
    writeFileSync(join(root, "config.yaml"), "coding-model:\n  model: a/b\n  thinking: very\n");
    expect(readProjectConfig(root).codingModel).toEqual({ model: "a/b" });
  });

  it("reads underscores as dashes, and ignores keys it does not know and values of the wrong type", () => {
    writeFileSync(
      join(root, "config.yaml"),
      "module: app.plain\nmutation_testing: true\nunittests_script: run_unittests.sh\nmodel: 42\ntemplate-dir: template\ntest-script-timeout: 600\nconformance-tests: true\n",
    );
    expect(readProjectConfig(root)).toEqual({
      module: "app.plain",
      harnessModel: undefined,
      codingModel: undefined,
      judgeModel: undefined,
      mutationTesting: true,
      unittestsScript: "run_unittests.sh",
      conformanceTestsScript: undefined,
      conformanceTests: true,
    });
  });

  it("reads conformance-tests as a yes or no - a word it is not, nothing - and no conformance-budget", () => {
    writeFileSync(join(root, "config.yaml"), "conformance-tests: false\nconformance-budget: 30%\n");
    expect(readProjectConfig(root).conformanceTests).toBe(false);
    expect(readProjectConfig(root)).not.toHaveProperty("conformanceBudget");
    writeFileSync(join(root, "config.yaml"), "conformance-tests: chosen\n");
    expect(readProjectConfig(root).conformanceTests).toBeUndefined();
  });
});

describe("how hard each role thinks when nothing names a level", () => {
  it("has the agents that do the work think low, the ones that judge medium, and leaves the conversation its own", () => {
    for (const role of ["coding", "conformance", "launch"] as const) expect(ROLE_THINKING[role], role).toBe("low");
    for (const role of ["reviewer", "test-reviewer", "arbiter", "debugger", "planner", "diagnosis"] as const) expect(ROLE_THINKING[role], role).toBe("medium");
    // The sentinel is a chat too: it keeps its own level, as the conversation does.
    expect(ROLE_THINKING.chat).toBeUndefined();
    expect(ROLE_THINKING.sentinel).toBeUndefined();
    expect(AGENT_ROLES.filter((role) => role !== "chat" && role !== "sentinel" && ROLE_THINKING[role] === undefined)).toEqual([]);
  });

  it("is what an agent starts with: below a level the config or its model names, above the conversation's", async () => {
    const { agentThinking } = await import("../../src/agent/pi.ts");
    const conversation = () => "high" as const;
    expect(agentThinking(undefined, "coding", conversation)).toBe("low");
    expect(agentThinking(undefined, "reviewer", conversation)).toBe("medium");
    expect(agentThinking("xhigh", "coding", conversation)).toBe("xhigh");
    expect(agentThinking(undefined, undefined, conversation)).toBe("high");
  });

  it("gives a judging role falling back on the coding model the model alone, not how hard the coding agent thinks", () => {
    expect(modelOnly("google/gemini-3.1-flash-lite:low")).toEqual({ model: "google/gemini-3.1-flash-lite" });
    expect(modelOnly("google/gemini-3.1-flash-lite")).toEqual({ model: "google/gemini-3.1-flash-lite" });
    expect(modelOnly(":high")).toEqual({});
    expect(modelOnly(undefined)).toEqual({});
  });
});

describe("models: and turn-limit:", () => {
  const sonnet = "amazon-bedrock/eu.anthropic.claude-sonnet-5";
  const luna = "amazon-bedrock/global.openai.gpt-6-luna";
  const lite = "google/gemini-3.1-flash-lite";
  const opus = "amazon-bedrock/eu.anthropic.claude-opus-5-5";

  it("runs a skill from the command line on the project's harness model, as the chat does, and on pi's default when the project names none", () => {
    expect(skillModel(root)).toBeUndefined();
    writeFileSync(join(root, "config.turri.yaml"), `harness-model: ${opus}:medium\ncoding-model: ${lite}\n`);
    expect(skillModel(root)).toBe(`${opus}:medium`);
    writeFileSync(join(root, "config.turri.yaml"), `harness-model: ${opus}\nmodels:\n  chat: ${sonnet}\n`);
    expect(skillModel(root)).toBe(sonnet);
  });

  it("gives each agent role its own model, thinking and turn limit, and every role it does not name the default", () => {
    writeFileSync(
      join(root, "config.yaml"),
      [
        "harness-model: " + opus,
        "turn-limit: 150",
        "models:",
        `  default: { model: ${luna}, thinking: medium }`,
        `  coding: { model: ${sonnet}, thinking: high, turn-limit: 180 }`,
        `  conformance: ${lite}`,
        "  reviewer:",
        "    thinking: low",
        "  nonsense: whatever",
      ].join("\n"),
    );
    const config = readProjectConfig(root);
    expect(config.models).toEqual({
      default: { model: luna, thinking: "medium" },
      coding: { model: sonnet, thinking: "high", turnLimit: 180 },
      conformance: { model: lite },
      reviewer: { thinking: "low" },
    });
    // The job's model - the coding agents' - and the chat's.
    expect(projectModels(config)).toEqual({
      harness: { model: opus },
      coding: { model: sonnet, thinking: "high" },
      judge: { model: luna, thinking: "medium" },
    });
    // What a role runs on: its own entry, what it leaves out from the default; the coding role is given its model.
    expect(roleModel(config, "conformance")).toEqual({ model: lite, thinking: "medium" });
    expect(roleModel(config, "reviewer")).toEqual({ model: luna, thinking: "low" });
    expect(roleModel(config, "test-reviewer")).toEqual({ model: luna, thinking: "medium" });
    expect(roleModel(config, "coding")).toBeUndefined();
    // The debugger, unnamed, runs on the coding model it is given - not the default.
    expect(roleModel(config, "debugger")).toBeUndefined();
    // The conversation's side keeps the chat's model unless named.
    expect(roleModel(config, "planner")).toBeUndefined();
    // The launch is not of it: it follows steps, on the model it is given - the coding model - or the default.
    expect(roleModel(config, "launch")).toEqual({ model: luna, thinking: "medium" });
    // Nor the diagnosis of a failed job: unnamed, the default - else the coding model it is given, never the chat's.
    expect(roleModel(config, "diagnosis")).toEqual({ model: luna, thinking: "medium" });
    expect(roleModel({ harnessModel: { model: opus } }, "diagnosis")).toBeUndefined();
    // Turn limits: the role's own, else the default's, else turn-limit:.
    expect(roleTurnLimitMs(config, "coding")).toBe(180_000);
    expect(roleTurnLimitMs(config, "conformance")).toBe(150_000);
    expect(roleTurnLimitMs(config, undefined)).toBe(150_000);
  });

  it("runs the debugger on its own model when models: names one, and on the coding model when it does not", () => {
    writeFileSync(join(root, "config.yaml"), "models:\n  default: openai/gpt-5.5\n  debugger: { model: anthropic/claude-opus-5-5, thinking: high }\n");
    expect(roleModel(readProjectConfig(root), "debugger")).toEqual({ model: "anthropic/claude-opus-5-5", thinking: "high" });
    writeFileSync(join(root, "config.yaml"), "models:\n  default: openai/gpt-5.5\n");
    expect(roleModel(readProjectConfig(root), "debugger")).toBeUndefined();
  });

  it("takes one turn limit for every agent from turn-limit: alone, and none from nothing - the harness's two minutes", () => {
    writeFileSync(join(root, "config.yaml"), "turn-limit: 150\n");
    expect(roleTurnLimitMs(readProjectConfig(root), "conformance")).toBe(150_000);
    writeFileSync(join(root, "config.yaml"), "coding-model: google/gemini-3.8-flash\n");
    expect(roleTurnLimitMs(readProjectConfig(root), "conformance")).toBeUndefined();
  });

  it("reads the capture tiers an earlier turri wrote as nothing, and the rest of models: as written", () => {
    writeFileSync(
      join(root, "config.turri.yaml"),
      "models:\n  capture: { model: p/writer, thinking: medium, turn-limit: 420 }\n  capture-analysis: p/fast:low\n  reviewer: p/review:high\n",
    );
    expect(readProjectConfig(root).models).toEqual({ reviewer: { model: "p/review", thinking: "high" } });
  });

  it("reads the old keys as before, models: winning over them - judge-model for the test review, its own entry over it", () => {
    writeFileSync(join(root, "config.yaml"), [`harness-model: ${opus}`, `coding-model: ${luna}`, `judge-model: ${sonnet}`].join("\n"));
    let config = readProjectConfig(root);
    expect(projectModels(config)).toEqual({ harness: { model: opus }, coding: { model: luna }, judge: { model: sonnet } });
    expect(roleModel(config, "test-reviewer")).toEqual({ model: sonnet });
    expect(roleModel(config, "conformance")).toBeUndefined();
    writeFileSync(
      join(root, "config.yaml"),
      [`harness-model: ${opus}`, `coding-model: ${luna}`, "models:", `  coding: ${sonnet}`, `  chat: ${lite}`].join("\n"),
    );
    config = readProjectConfig(root);
    expect(projectModels(config).coding).toEqual({ model: sonnet });
    expect(projectModels(config).harness).toEqual({ model: lite });
    // The test review's own entry wins over judge-model.
    writeFileSync(join(root, "config.yaml"), [`judge-model: ${sonnet}`, "models:", `  test-reviewer: ${lite}`].join("\n"));
    expect(roleModel(readProjectConfig(root), "test-reviewer")).toEqual({ model: lite });
  });

  it("ignores a models: entry for a role turri no longer has - the explorer's and the judge's", () => {
    writeFileSync(
      join(root, "config.yaml"),
      [`judge-model: ${sonnet}`, "models:", `  explorer: ${lite}`, `  judge: ${opus}`, `  conformance: ${sonnet}`].join("\n"),
    );
    const config = readProjectConfig(root);
    expect(config.models).toEqual({ conformance: { model: sonnet } });
    // judge-model is still read: the test review runs on it, not on the old models: judge.
    expect(roleModel(config, "test-reviewer")).toEqual({ model: sonnet });
    expect(projectModels(config).judge).toEqual({ model: sonnet });
  });

  it("lays a module's own models: over the project's, role by role - but never the chat's", () => {
    writeFileSync(join(root, "config.turri.yaml"), ["models:", `  default: { model: ${luna}, turn-limit: 120 }`, `  chat: ${opus}`].join("\n"));
    writeFileSync(
      join(root, "config.turri.backend.yaml"),
      ["models:", "  default: { thinking: high }", `  conformance: ${lite}`, `  chat: ${lite}`, "turn-limit: 200"].join("\n"),
    );
    const config = readProjectConfig(root, "backend");
    expect(config.models).toEqual({ default: { model: luna, thinking: "high", turnLimit: 120 }, chat: { model: opus }, conformance: { model: lite } });
    expect(config.turnLimit).toBe(200);
  });
});

describe("a module's own config file", () => {
  /** cognio: a Python backend and a React frontend side by side, each with its own testing scripts. */
  beforeEach(() => {
    writeFileSync(
      join(root, "config.turri.yaml"),
      ["harness-model: anthropic/claude-opus-5-5", "coding-model: google/gemini-3.1-flash:low", "review: true"].join("\n"),
    );
    writeFileSync(
      join(root, "config.turri.backend.yaml"),
      ["unittests-script: test_scripts/run_unittests_python.sh", "conformance-tests-script: test_scripts/run_conformance_tests_python.sh"].join("\n"),
    );
    writeFileSync(
      join(root, "config.turri.frontend.yaml"),
      [
        "unittests-script: test_scripts/run_unittests_typescript.sh",
        "coding-model:",
        "  thinking: high",
        "review: false",
        "harness-model: somebody/else",
        "module: frontend.plain",
      ].join("\n"),
    );
    writeFileSync(join(root, "backend.plain"), "***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# serve\nServe.\n");
    writeFileSync(join(root, "frontend.plain"), "***implementation reqs***\n\n- :Implementation: is React.\n\n***functional specs***\n\n# show\nShow.\n");
  });

  it("is laid over config.turri.yaml for its module - a model it names taking what it leaves out from the project's - and a module with none is built with the project's file alone", async () => {
    const { configForPlainFile } = await import("../../src/project/config.ts");
    const { moduleConfigsOf } = await import("../../src/project/config-files.ts");
    expect(moduleConfigsOf(root)).toEqual(["backend", "frontend"]);
    const project = { harnessModel: { model: "anthropic/claude-opus-5-5" }, codingModel: { model: "google/gemini-3.1-flash", thinking: "low" }, review: true };
    expect(configForPlainFile(join(root, "app.plain"))).toEqual(project);
    expect(configForPlainFile(join(root, "backend.plain"))).toEqual({
      ...project,
      unittestsScript: "test_scripts/run_unittests_python.sh",
      conformanceTestsScript: "test_scripts/run_conformance_tests_python.sh",
    });
    // The conversation's model, and the module built when none is named, are the project's alone.
    expect(configForPlainFile(join(root, "frontend.plain"))).toEqual({
      harnessModel: { model: "anthropic/claude-opus-5-5" },
      codingModel: { model: "google/gemini-3.1-flash", thinking: "high" },
      review: false,
      unittestsScript: "test_scripts/run_unittests_typescript.sh",
    });
  });

  it("builds every module built on its module that has no file of its own, all the way up the base chain", async () => {
    const { configForPlainFile } = await import("../../src/project/config.ts");
    const { configModuleFor } = await import("../../src/project/config-module.ts");
    writeFileSync(join(root, "backend_auth.plain"), "---\nbase: [backend]\n---\n\n***functional specs***\n\n- Log in.\n");
    writeFileSync(join(root, "backend_billing.plain"), "---\nbase: [backend_auth]\n---\n\n***functional specs***\n\n- Bill.\n");
    expect(configModuleFor(join(root, "backend_auth.plain"))).toBe("backend");
    expect(configModuleFor(join(root, "backend_billing.plain"))).toBe("backend");
    expect(configForPlainFile(join(root, "backend_billing.plain")).unittestsScript).toBe("test_scripts/run_unittests_python.sh");
    // Its own file wins over the one below.
    writeFileSync(join(root, "config.turri.backend_billing.yaml"), "review: false\n");
    expect(configModuleFor(join(root, "backend_billing.plain"))).toBe("backend_billing");
  });

  it("cannot be told when two of a module's base modules have one - an error, as the parse says it", async () => {
    const { configForPlainFile } = await import("../../src/project/config.ts");
    const { configModuleFor } = await import("../../src/project/config-module.ts");
    const { checkModule } = await import("../../src/project/module-check.ts");
    // A chain is one line: app on frontend, frontend on backend - each of them with a file of its own.
    writeFileSync(
      join(root, "frontend.plain"),
      "---\nbase: [backend]\n---\n\n***implementation reqs***\n\n- :Implementation: is React.\n\n***functional specs***\n\n# show\nShow.\n",
    );
    writeFileSync(
      join(root, "app.plain"),
      "---\nbase: [frontend]\n---\n\n***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# both\nBoth.\n",
    );
    expect(() => configModuleFor(join(root, "app.plain"))).toThrow(
      /config\.turri\.frontend\.yaml, config\.turri\.backend\.yaml[\s\S]*Give app\.plain its own config\.turri\.app\.yaml/,
    );
    // Read as anything reads the config, it is the project's alone; parsed, it is an error.
    expect(configForPlainFile(join(root, "app.plain")).unittestsScript).toBeUndefined();
    const check = checkModule(join(root, "app.plain"));
    expect(check.ok).toBe(false);
    expect(check.error).toContain("which builds app.plain cannot be told");
    // Its own file settles it.
    writeFileSync(join(root, "config.turri.app.yaml"), "review: true\n");
    expect(configModuleFor(join(root, "app.plain"))).toBe("app");
  });

  it("is pinned to a pulse: what it runs reads the config it started with, whatever module is asked about", async () => {
    const { configForPlainFile } = await import("../../src/project/config.ts");
    const { configModuleOf, pinnedConfigModule, withConfigModule } = await import("../../src/project/config-module.ts");
    expect(pinnedConfigModule()).toBeUndefined();
    expect(configModuleOf(root)).toBeUndefined();
    await withConfigModule("frontend", async () => {
      await Promise.resolve();
      expect(configModuleOf(root)).toBe("frontend");
      expect(configForPlainFile(join(root, "backend.plain")).unittestsScript).toBe("test_scripts/run_unittests_typescript.sh");
    });
    expect(withConfigModule(undefined, () => configForPlainFile(join(root, "backend.plain")).unittestsScript)).toBeUndefined();
    // A module the folder has no file for is no module config there.
    expect(withConfigModule("mobile", () => configModuleOf(root))).toBeUndefined();
  });

  it("names the testing scripts its module is built with - and a module with none of its own says where to name them", async () => {
    const { mkdirSync } = await import("node:fs");
    const { projectDirOf } = await import("../../src/project/paths.ts");
    const { findTestScripts } = await import("../../src/project/test-script-files.ts");
    rmSync(join(root, "config.turri.yaml"));
    rmSync(join(root, "config.turri.backend.yaml"));
    writeFileSync(join(root, "config.turri.backend.yaml"), "unittests-script: test_scripts/run_unittests_python.sh\n");
    mkdirSync(join(root, "test_scripts"));
    for (const script of ["run_unittests_python.sh", "run_unittests_typescript.sh"]) writeFileSync(join(root, "test_scripts", script), "#!/bin/bash\n");
    // A module's file alone makes its folder a project.
    expect(projectDirOf(join(root, "backend.plain"))).toBe(root);
    expect(findTestScripts(root, join(root, "backend.plain")).unit).toBe(join(root, "test_scripts", "run_unittests_python.sh"));
    expect(findTestScripts(root, join(root, "frontend.plain")).unit).toBe(join(root, "test_scripts", "run_unittests_typescript.sh"));
    const app = findTestScripts(root, join(root, "app.plain"));
    expect(app.unit).toBeUndefined();
    expect(app.notes?.unit).toContain("config.turri.backend.yaml, config.turri.frontend.yaml");
    expect(app.notes?.unit).toContain("name its scripts in its own file");
  });
});

describe("config.yaml, before turri had a file of its own", () => {
  it("is read, with config.<module>.yaml as modules' own files, while the folder has no config.turri*.yaml - and never once it has", async () => {
    const { projectConfigFile, moduleConfigsOf } = await import("../../src/project/config-files.ts");
    const { readProjectConfig } = await import("../../src/project/config.ts");
    writeFileSync(join(root, "config.yaml"), "review: false\nunittests-script: run_unittests_python.sh\n");
    writeFileSync(join(root, "config.backend.yaml"), "review: true\n");
    expect(projectConfigFile(root)).toBe("config.yaml");
    expect(readProjectConfig(root).review).toBe(false);
    expect(moduleConfigsOf(root)).toEqual(["backend"]);
    expect(readProjectConfig(root, "backend").review).toBe(true);
    writeFileSync(join(root, "config.turri.yaml"), "mutation-testing: false\n");
    expect(projectConfigFile(root)).toBe("config.turri.yaml");
    expect(readProjectConfig(root)).toEqual({ mutationTesting: false });
    expect(moduleConfigsOf(root)).toEqual([]);
  });

  it("is copied to config.turri.yaml - each config.<module>.yaml to config.turri.<module>.yaml - before turri first writes a setting, and left as it was", async () => {
    const { readFileSync } = await import("node:fs");
    const { readProjectConfig } = await import("../../src/project/config.ts");
    const { moduleConfigsOf } = await import("../../src/project/config-files.ts");
    const { writeSetting } = await import("../../src/project/config-edit.ts");
    writeFileSync(join(root, "config.yaml"), "# another tool's\nunittests-script: run_unittests_python.sh\n");
    writeFileSync(join(root, "config.backend.yaml"), "review: true\n");
    writeSetting(root, "review", false);
    expect(readFileSync(join(root, "config.yaml"), "utf8")).toBe("# another tool's\nunittests-script: run_unittests_python.sh\n");
    expect(readFileSync(join(root, "config.turri.yaml"), "utf8")).toContain("unittests-script: run_unittests_python.sh");
    expect(readFileSync(join(root, "config.turri.backend.yaml"), "utf8")).toBe("review: true\n");
    expect(readProjectConfig(root)).toEqual({ unittestsScript: "run_unittests_python.sh", review: false });
    expect(moduleConfigsOf(root)).toEqual(["backend"]);
  });
});

describe("the config, read again and again", () => {
  it("is read afresh once a file is edited or a module's file added - and each caller is given its own copy", () => {
    writeFileSync(join(root, "config.turri.yaml"), "coding-model: p/small\n");
    const first = readProjectConfig(root);
    expect(first.codingModel).toEqual({ model: "p/small" });
    first.codingModel = { model: "changed/by-a-caller" };
    expect(readProjectConfig(root).codingModel).toEqual({ model: "p/small" });
    writeFileSync(join(root, "config.turri.yaml"), "coding-model: p/smallest\n");
    expect(readProjectConfig(root).codingModel).toEqual({ model: "p/smallest" });
    expect(moduleConfigsOf(root)).toEqual([]);
    writeFileSync(join(root, "config.turri.web.yaml"), "coding-model: p/web\n");
    expect(moduleConfigsOf(root)).toEqual(["web"]);
    expect(readProjectConfig(root, "web").codingModel).toEqual({ model: "p/web" });
  });

  it("is read afresh after an edit to the same size within the same tick of the file system's clock", () => {
    const file = join(root, "config.turri.yaml");
    // Linux stamps a file to the tick of its clock, milliseconds apart: the edit has the stamp the first write had.
    const tick = new Date(Math.floor(Date.now() / 1000) * 1000 + 2000);
    writeFileSync(file, "coding-model: p/eu\n");
    utimesSync(file, tick, tick);
    expect(readProjectConfig(root).codingModel).toEqual({ model: "p/eu" });
    writeFileSync(file, "coding-model: p/jp\n");
    utimesSync(file, tick, tick);
    expect(readProjectConfig(root).codingModel).toEqual({ model: "p/jp" });
  });
});

describe("keys turri does not read", () => {
  it("are named, by file, for config.turri.yaml and each module's - a removed setting and a misspelt one - never config.yaml's", () => {
    writeFileSync(join(root, "config.turri.yaml"), "coding-model: p/small\ntest-advisor: true\nturn_limit: 3\n");
    writeFileSync(join(root, "config.turri.web.yaml"), "unittest-script: run.sh\n");
    writeFileSync(join(root, "config.yaml"), "another-tools-key: 1\n");
    expect(unknownConfigKeys(root)).toEqual([
      { file: "config.turri.web.yaml", keys: ["unittest-script"] },
      { file: "config.turri.yaml", keys: ["test-advisor"] },
    ]);
    expect(configLines(root)[1]).toEqual({
      kind: "unknown",
      file: "config.turri.yaml",
      text: "config.turri.yaml has a key turri does not read - test-advisor: no setting turri has, so it does nothing. Take it out, or see docs/config.md for the spelling.",
    });
  });

  it("rename release-after-pulse to launch-after-pulse as the config is first read - value and comment kept - and say so, not as a key turri does not read", () => {
    writeFileSync(
      join(root, "config.turri.yaml"),
      "coding-model: p/small\n# Whether every pulse that lands code is released.\nrelease-after-pulse: true   # on for the demo\n",
    );
    writeFileSync(join(root, "config.turri.web.yaml"), "release-after-pulse:  false\n");
    expect(readProjectConfig(root).launchAfterPulse).toBe(true);
    expect(readFileSync(join(root, "config.turri.yaml"), "utf8")).toBe(
      "coding-model: p/small\n# Whether every pulse that lands code is released.\nlaunch-after-pulse: true   # on for the demo\n",
    );
    expect(readFileSync(join(root, "config.turri.web.yaml"), "utf8")).toBe("launch-after-pulse:  false\n");
    expect(readProjectConfig(root, "web").launchAfterPulse).toBe(false);
    expect(unknownConfigKeys(root)).toEqual([]);
    const lines = configLines(root);
    expect(lines).toHaveLength(2);
    expect(lines).toEqual(
      expect.arrayContaining([
        {
          kind: "renamed",
          file: "config.turri.web.yaml",
          text: "config.turri.web.yaml: release-after-pulse is called launch-after-pulse now - turri renamed it there, its value kept.",
        },
        {
          kind: "renamed",
          file: "config.turri.yaml",
          text: "config.turri.yaml: release-after-pulse is called launch-after-pulse now - turri renamed it there, its value kept.",
        },
      ]),
    );
  });

  it("leave release-after-pulse beside a launch-after-pulse that is set - saying the old one does nothing - and a nested key of that name alone", () => {
    writeFileSync(join(root, "config.turri.yaml"), "launch-after-pulse: false\nrelease-after-pulse: true\n");
    writeFileSync(join(root, "config.turri.api.yaml"), "agent-env:\n  release-after-pulse: x\n");
    expect(readProjectConfig(root).launchAfterPulse).toBe(false);
    expect(readFileSync(join(root, "config.turri.yaml"), "utf8")).toBe("launch-after-pulse: false\nrelease-after-pulse: true\n");
    expect(readFileSync(join(root, "config.turri.api.yaml"), "utf8")).toBe("agent-env:\n  release-after-pulse: x\n");
    expect(configLines(root)).toEqual([
      {
        kind: "old-beside-new",
        file: "config.turri.yaml",
        text: "config.turri.yaml has release-after-pulse, the old name of launch-after-pulse, which it sets too: release-after-pulse does nothing - take it out.",
      },
    ]);
  });

  it("rename it in a module's file copied from its old name as turri first writes a setting", async () => {
    const { writeSetting } = await import("../../src/project/config-edit.ts");
    writeFileSync(join(root, "config.yaml"), "coding-model: p/small\n");
    writeFileSync(join(root, "config.web.yaml"), "release-after-pulse: true\n");
    writeSetting(root, "review", false);
    expect(readFileSync(join(root, "config.turri.web.yaml"), "utf8")).toBe("launch-after-pulse: true\n");
    expect(readFileSync(join(root, "config.web.yaml"), "utf8")).toBe("release-after-pulse: true\n");
  });

  it("are none in a config of turri's own keys", () => {
    writeFileSync(join(root, "config.turri.yaml"), "harness-model: p/big\ncoding-model: p/small\nconformance-tests: true\nmodels:\n  test-reviewer: p/big\n");
    expect(unknownConfigKeys(root)).toEqual([]);
  });
});

describe("a config that does not parse", () => {
  it("distinguishes a missing document, an explicit null and a list even though none supplies settings", () => {
    const path = join(root, "config.turri.yaml");
    expect(configFileProblem(path)).toBeUndefined();
    writeFileSync(path, "# no settings yet\n");
    expect(configFileProblem(path)).toContain("does not parse");
    writeFileSync(path, "null\n");
    expect(configFileProblem(path)).toBeUndefined();
    expect(readProjectConfig(root)).toEqual({});
    writeFileSync(path, "- review: true\n");
    expect(configFileProblem(path)).toContain("is not a list of settings");
    expect(readProjectConfig(root)).toEqual({});
  });
  it("is read as empty, and said - the file, its line and the key set twice - first among what turri says of the config", () => {
    writeFileSync(
      join(root, "config.turri.yaml"),
      "# the capture's\nconformance-tests: true\nharness-model: p/big\n\n# pasted under it\nconformance-tests: false\n",
    );
    writeFileSync(join(root, "config.turri.api.yaml"), "unittests-script: [a\n");
    expect(readProjectConfig(root)).toEqual({});
    expect(configFileProblem(join(root, "config.turri.yaml"))).toBe("config.turri.yaml, line 6: conformance-tests is set twice");
    expect(configFileProblem(join(root, "config.turri.api.yaml"))).toMatch(/^config\.turri\.api\.yaml, line \d+ does not parse: /);
    expect(configLines(root).map((line) => line.kind)).toEqual(["broken", "broken"]);
    expect(configLines(root)[0]!.text).toMatch(
      /^config\.turri\.api\.yaml, line \d+ does not parse: .* - so none of config\.turri\.api\.yaml applies: nothing is regenerated, and module api is read with config\.turri\.yaml's settings alone\. Set each key once\.$/,
    );
    expect(configLines(root)[1]!.text).toBe(
      "config.turri.yaml, line 6: conformance-tests is set twice - so none of config.turri.yaml applies: nothing is regenerated, every other setting is at its default, and the chat talks to p/big, the harness-model the file still names for certain, so it can put the file right. Set each key once.",
    );
    expect(brokenConfig(root)).toMatch(
      /^config\.turri\.api\.yaml, line \d+ does not parse: .*; config\.turri\.yaml, line 6: conformance-tests is set twice\. A config that does not parse is read as empty: none of it would apply/,
    );
    writeFileSync(join(root, "config.turri.yaml"), "conformance-tests: true\nconformance-tests: false\n");
    expect(configLines(root)[1]!.text).toBe(
      "config.turri.yaml, line 2: conformance-tests is set twice - so none of config.turri.yaml applies: nothing is regenerated, every other setting is at its default, and the chat sends nothing, as the file names no harness-model for certain - put it right by hand. Set each key once.",
    );
  });

  it("is nothing to say of a config that parses, or of a config.yaml turri no longer reads", () => {
    writeFileSync(join(root, "config.turri.yaml"), "harness-model: p/big\n");
    writeFileSync(join(root, "config.yaml"), "a: 1\na: 2\n");
    expect(brokenConfig(root)).toBeUndefined();
    expect(configLines(root)).toEqual([]);
  });
});

describe("the model a person's chat runs on", () => {
  const write = (text: string) => writeFileSync(join(root, "config.turri.yaml"), text);

  it("is harness-model, else the models: chat entry over it - and none when the project names none", () => {
    write("harness-model: openai/gpt-6-astra:high\n");
    expect(chatHarnessModel(root)).toEqual({ modelId: "openai/gpt-6-astra:high" });
    write("harness-model: openai/gpt-6-astra\nmodels:\n  chat: anthropic/claude-opus-5-5\n");
    expect(chatHarnessModel(root)).toEqual({ modelId: "anthropic/claude-opus-5-5" });
    write("review: true\n");
    expect(chatHarnessModel(root)).toEqual({});
  });

  it("is still what a file that does not parse names for certain - its harness-model line and models: block, read alone", () => {
    write("harness-model: openai/gpt-6-astra\nreview: true\nreview: false\n");
    expect(chatHarnessModel(root)).toEqual({ modelId: "openai/gpt-6-astra", problem: "config.turri.yaml, line 3: review is set twice" });
    write("models:\n  chat: anthropic/claude-opus-5-5\n  coding: openai/gpt-6-luna\nagent-env: [\nharness-model: openai/gpt-6-astra\n");
    expect(chatHarnessModel(root).modelId).toBe("anthropic/claude-opus-5-5");
  });

  it("is none, with why, when the file that does not parse names it twice, not at all, or not so it can be read", () => {
    write("harness-model: openai/gpt-6-astra\nharness-model: anthropic/claude-opus-5-5\n");
    expect(chatHarnessModel(root)).toEqual({ problem: "config.turri.yaml, line 2: harness-model is set twice" });
    write("review: true\nreview: false\n");
    expect(chatHarnessModel(root)).toEqual({ problem: "config.turri.yaml, line 2: review is set twice" });
    write("models:\n  chat: anthropic/claude-opus-5-5\n  chat: openai/gpt-6-astra\nreview: [\n");
    expect(chatHarnessModel(root).modelId).toBeUndefined();
    // A module's file does not name the chat's model: one that does not parse leaves it as the project names it.
    write("harness-model: openai/gpt-6-astra\n");
    writeFileSync(join(root, "config.turri.app.yaml"), "review: true\nreview: false\n");
    expect(chatHarnessModel(root)).toEqual({ modelId: "openai/gpt-6-astra" });
  });
});

describe("the person's global config, ~/.turri/config.turri.yaml", () => {
  const global = () => join(process.env.TURRI_HOME!, "config.turri.yaml");
  afterEach(() => rmSync(global(), { force: true }));

  it("inherits chat and pulse profiles independently and leaves the chat to the whole project", () => {
    writeFileSync(global(), "experimental:\n  minimal-chat: true\n  minimal-harness: false\n");
    writeFileSync(join(root, "config.turri.yaml"), "experimental:\n  minimal-harness: true\n");
    writeFileSync(join(root, "config.turri.app.yaml"), "experimental:\n  minimal-chat: false\n  minimal-harness: false\n");
    expect(readProjectConfig(root).experimental).toEqual({ minimalChat: true, minimalHarness: true });
    expect(readProjectConfig(root, "app").experimental).toEqual({ minimalChat: true, minimalHarness: false });
    writeFileSync(join(root, "config.turri.yaml"), "experimental:\n  minimal-chat: false\n");
    expect(readProjectConfig(root).experimental).toEqual({ minimalChat: false, minimalHarness: false });
  });

  it("is read under the project's: the project's file overrides any key of it, key by key", () => {
    writeFileSync(global(), "harness-model: anthropic/claude-opus-5-5:medium\nreview: true\ncommand-timeout: 300\nmodule: elsewhere.plain\n");
    writeFileSync(join(root, "config.turri.yaml"), "review: false\n");
    expect(readProjectConfig(root)).toMatchObject({
      harnessModel: { model: "anthropic/claude-opus-5-5", thinking: "medium" },
      review: false,
      commandTimeout: 300,
    });
    // A module is a project's: a global one is never read.
    expect(readProjectConfig(root).module).toBeUndefined();
  });

  it("joins models: entries, the project's winning a role, its chat model too", () => {
    writeFileSync(
      global(),
      "models:\n  coding: amazon-bedrock/global.anthropic.claude-haiku-5-5:low\n  planner: amazon-bedrock/global.anthropic.claude-opus-5-5:medium\n",
    );
    writeFileSync(join(root, "config.turri.yaml"), "models:\n  chat: anthropic/claude-opus-5-5\n  planner:\n    thinking: high\n");
    expect(readProjectConfig(root).models).toEqual({
      coding: { model: "amazon-bedrock/global.anthropic.claude-haiku-5-5", thinking: "low" },
      planner: { model: "amazon-bedrock/global.anthropic.claude-opus-5-5", thinking: "high" },
      chat: { model: "anthropic/claude-opus-5-5" },
    });
  });

  it("is read alone in a project with no config of its own, and under a module's own file too", () => {
    writeFileSync(global(), "coding-model: anthropic/claude-haiku-5-5:low\nmax-specs-per-pulse: 4\n");
    expect(readProjectConfig(root)).toMatchObject({ codingModel: { model: "anthropic/claude-haiku-5-5", thinking: "low" }, maxSpecsPerPulse: 4 });
    writeFileSync(join(root, "config.turri.api.yaml"), "max-specs-per-pulse: 2\n");
    expect(readProjectConfig(root, "api")).toMatchObject({ codingModel: { model: "anthropic/claude-haiku-5-5", thinking: "low" }, maxSpecsPerPulse: 2 });
  });

  it("is said when it does not parse, by its path, as a project's file is", () => {
    writeFileSync(global(), "review: [\n");
    expect(brokenConfig(root)).toMatch(/the global .*config\.turri\.yaml/);
  });
});

describe("command-timeout", () => {
  const global = () => join(process.env.TURRI_HOME!, "config.turri.yaml");
  afterEach(() => {
    rmSync(global(), { force: true });
    delete process.env.TURRI_COMMAND_TIMEOUT;
  });

  it("is 120 seconds unless a config says: the module's file over the project's over the global one, the environment over all", () => {
    expect(commandTimeoutMs(root)).toBe(120_000);
    expect(commandTimeoutMs()).toBe(120_000);
    writeFileSync(global(), "command-timeout: 300\n");
    expect(commandTimeoutMs(root)).toBe(300_000);
    expect(commandTimeoutMs()).toBe(300_000);
    writeFileSync(join(root, "config.turri.yaml"), "command-timeout: 600\n");
    expect(commandTimeoutMs(root)).toBe(600_000);
    process.env.TURRI_COMMAND_TIMEOUT = "45";
    expect(commandTimeoutMs(root)).toBe(45_000);
  });

  it("reads only a number of seconds above 0", () => {
    writeFileSync(join(root, "config.turri.yaml"), "command-timeout: fast\n");
    expect(readProjectConfig(root).commandTimeout).toBeUndefined();
    writeFileSync(join(root, "config.turri.yaml"), "command-timeout: 0\n");
    expect(commandTimeoutMs(root)).toBe(120_000);
  });
});
