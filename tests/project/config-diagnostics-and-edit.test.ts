import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { brokenConfig, chatHarnessModel, configEditGuard, configLines, configProblems, configWriteRefusal } from "../../src/project/config-diagnostics.ts";
import {
  configSettings,
  currentValue,
  dotenvFiles,
  overriddenBy,
  parseValue,
  pathOptions,
  readConfigText,
  readSetting,
  settingOf,
  settings,
  settingTakes,
  shownValue,
  withKeysTurriReads,
  withSetting,
  writeGlobalSetting,
  writeSetting,
} from "../../src/project/config-edit.ts";
import { CONFIG_FILE, globalConfigFile, shownGlobalConfigFile } from "../../src/project/config-files.ts";
import { readConfigFile } from "../../src/project/config-read.ts";
import { DEFAULTS, defaultParallelJobs, formatQuickStartConfig, globalModels, writeQuickStartConfig } from "../../src/project/config-template.ts";
import { readProjectConfig } from "../../src/project/config.ts";
import { isTurriError } from "../../src/project/errors.ts";

describe("project config diagnostics, edit and templates", () => {
  let tmp: string;
  let origHome: string | undefined;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "turri-proj-diag-"));
    origHome = process.env.TURRI_HOME;
    process.env.TURRI_HOME = join(tmp, "global-home");
  });

  afterEach(() => {
    if (origHome === undefined) delete process.env.TURRI_HOME;
    else process.env.TURRI_HOME = origHome;
    rmSync(tmp, { recursive: true, force: true });
  });

  it("diagnoses duplicate keys, guards edits, recovers chat model and builds banner", () => {
    const proj = join(tmp, "diag");
    mkdirSync(proj, { recursive: true });
    const file = join(proj, CONFIG_FILE);
    writeFileSync(file, "harness-model: p/h:high\nreview: true\nreview: false\n");

    const problems = configProblems(proj);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.text).toBe("config.turri.yaml, line 3: review is set twice");
    expect(brokenConfig(proj)).toMatch(/^config\.turri\.yaml, line 3: review is set twice\./);

    const chat = chatHarnessModel(proj);
    expect(chat.modelId).toBe("p/h:high");
    expect(chat.problem).toBe("config.turri.yaml, line 3: review is set twice");

    writeFileSync(file, "review: true\n");
    const guard = configEditGuard(file);
    writeFileSync(file, "[]\n");
    const refusal = guard();
    expect(refusal).toBe(configWriteRefusal(file, "[]\n", "review: true\n"));
    expect(readFileSync(file, "utf8")).toBe("review: true\n");

    const bannerProj = join(tmp, "banner");
    mkdirSync(bannerProj, { recursive: true });
    writeFileSync(join(bannerProj, CONFIG_FILE), "release-after-pulse: true\nodd: true\n");
    const lines = configLines(bannerProj);
    expect(lines.map((l) => l.kind)).toEqual(["renamed", "unknown"]);
    expect(lines[1]!.text).toContain("odd");
  });

  it("catalogue returns independent descriptors, parses inputs and inspects typed settings", () => {
    const rules = ["zeta", "alpha"];
    const cat = settings(rules);
    const hostCat = configSettings();
    const sent = settingOf("sentinel")!;
    cat.find((s) => s.key === "sentinel")!.options?.push("later");
    expect(sent.options).toEqual(["ask", "true", "false"]);
    expect(hostCat.find((s) => s.key === "sentinel")!.options).toEqual(["ask", "true", "false"]);
    expect(parseValue(settingOf("sentinel")!, "later")).toEqual({ error: "sentinel is one of ask, true, false." });

    const expectedBaseFolderAbout =
      "a project-relative folder that supplies the initial files of a codebase with no base module. Before the coding agent starts, later code pulses copy new files from the same folder to unused paths. They never overwrite files, restore removed copies or write to the base folder. Regenerate from scratch to pick up edits, deletions or a different base folder.";
    for (const entry of [cat.find((s) => s.key === "base-folder"), hostCat.find((s) => s.key === "base-folder"), settingOf("base-folder")]) {
      expect(entry).toMatchObject({
        key: "base-folder",
        about: expectedBaseFolderAbout,
        kind: "path",
        unset: "none: it starts empty",
        effect: "next-pulse",
      });
    }

    expect(settingTakes(settingOf(" RULES_OFF ", ["a", "b"])!)).toBe("a list of a, b");
    expect(parseValue(settingOf("coding-model")!, " p/m:tag ", (m) => m === "p/m:tag")).toEqual({ value: "p/m:tag" });
    expect(parseValue(settingOf("compact-at")!, "0")).toEqual({ value: 0 });
    expect(parseValue(settingOf("compact-at")!, "999")).toEqual({ error: "compact-at is 0 or a whole number of at least 1000." });
    expect(parseValue(settingOf(" EXPERIMENTAL.MEMENTO_SEARCH ")!, " On ")).toEqual({ value: true });
    expect(parseValue(settingOf("experimental.memento-search")!, " unset ")).toEqual({ unset: true });

    const proj = join(tmp, "inspect");
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, CONFIG_FILE), "compact-at: 999\nparallel-jobs: 1.5\nmodels:\n  coding: { model: p/c, thinking: low, turn-limit: 5 }\n");
    expect(currentValue(readConfigText(proj), "compact-at")).toBe(999);
    expect(shownValue(5)).toBe("5");
    expect(readSetting(proj, "parallel-jobs")).toBe(1.5);
    expect(readSetting(proj, "models.coding")).toBe("p/c:low");
    expect(readSetting(proj, "models.coding.turn-limit")).toBe(5);
    try {
      readSetting(proj, "compact-at");
      expect.unreachable();
    } catch (err) {
      expect(isTurriError(err, "config-invalid")).toBe(true);
    }
  });

  it("edits settings in place, cleans unknown keys, persists, checks overrides and lists options", () => {
    expect(withSetting("models: {coding: {model: p/c, thinking: low, turn-limit: 5}}\n", "models.coding.turn-limit", undefined)).toBe(
      "models:\n  coding: p/c:low\n",
    );
    const exp1 = withSetting("experimental: {minimal-chat: false, minimal-harness: true, agent-testing: false}\n", "experimental.agent-testing", true);
    expect(exp1).toBe("experimental:\n  agent-testing: true\n  minimal: true\n");
    const exp2 = withSetting("experimental: {minimal: true}\n", "experimental.minimal", undefined);
    expect(exp2).toBe("");

    expect(withKeysTurriReads("# unused\nodd: 7\nrelease-after-pulse: true\n")).toBe("launch-after-pulse: true\n");

    const proj = join(tmp, "persist");
    mkdirSync(join(proj, "src"), { recursive: true });
    mkdirSync(join(proj, ".tmp"), { recursive: true });
    mkdirSync(join(proj, "node_modules"), { recursive: true });
    writeFileSync(join(proj, ".env.dev"), "A=1\n");
    writeFileSync(join(proj, ".env"), "B=2\n");

    expect(writeGlobalSetting("review", true)).toBe("review: true\n");
    expect(writeSetting(proj, "review", false, "app")).toBe("review: false\n");
    expect(readConfigText(proj)).toBe("");

    writeFileSync(join(proj, CONFIG_FILE), "models:\n  coding: p/c\n");
    writeFileSync(join(proj, "config.turri.app.yaml"), "coding-model: p/a\n");
    const notices = overriddenBy(proj, readConfigText(proj), settingOf("coding-model")!);
    expect(notices[0]).toContain("models.coding");
    expect(notices[1]).toContain("config.turri.app.yaml");

    expect(pathOptions(proj, "test-dir")).toEqual(["src", "tests"]);
    expect(dotenvFiles(proj)).toEqual([".env", ".env.dev"]);
  });

  it("renders and writes starter settings including legacy carry-over and global inheritance", () => {
    expect(DEFAULTS.compactAt).toBe(0);
    expect(defaultParallelJobs(7)).toBe(3);
    const starter = formatQuickStartConfig({ harness: "p/h", coding: "p/c", strong: "p/s" });
    expect(starter).toContain("harness-model: p/h:medium");
    expect(starter).toContain("coding-model: p/c:low");
    expect(starter).toContain("# judge-model: p/s:high");
    expect(starter).toContain("compact-at: 0");
    expect(starter).toContain("#   memento-search: false  # focused task prompts and read-only searchable memento snapshots for coding and conformance agents");
    expect(starter).toContain(
      [
        "# Optional: a folder the code starts from - an existing codebase to build on, or files to use, such as images.",
        "# turri never writes to this folder. The ***plain can refer to it and link into it.",
        "# Before the coding agent starts, later code pulses copy new files from the same folder to unused paths.",
        "# They never overwrite existing files or restore previously copied files removed from the codebase.",
        "# Regenerate from scratch to pick up edits, deletions or a different base folder.",
        "# base-folder: existing-app",
      ].join("\n"),
    );
    expect(currentValue(starter, "base-folder")).toBeUndefined();

    mkdirSync(join(tmp, "global-home"), { recursive: true });
    writeFileSync(globalConfigFile(), "harness-model: anthropic/claude-opus-5-5:high\ncoding-model: anthropic/claude-haiku-5-5:low\n");
    expect(globalModels()).toEqual({ harness: "anthropic/claude-opus-5-5", coding: "anthropic/claude-haiku-5-5" });

    const proj = join(tmp, "starter-proj");
    mkdirSync(proj, { recursive: true });
    writeFileSync(
      join(proj, "config.yaml"),
      "template_dir: template\nprepare-environment-script: test_scripts/prepare_environment_java.sh\nunittests-script: test_scripts/run_unittests.sh\nconformance-tests-script: test_scripts/run_conformance_tests.sh\nverbose: true\ncoding-model: somebody/else\n",
    );
    const res = writeQuickStartConfig(proj, { harness: "p/h", coding: "p/c", strong: "p/s" }, {});
    expect(res.existing).toBe(false);
    expect(res.shared.carried.map(([k]) => k)).toEqual(["prepare-environment-script", "unittests-script", "conformance-tests-script"]);
    expect(res.shared.left).toEqual(["template_dir", "verbose"]);
    expect(readConfigFile(res.path).codingModel?.model).toBe("p/c");

    const inheritedProj = join(tmp, "inherited-proj");
    const res2 = writeQuickStartConfig(
      inheritedProj,
      { harness: "anthropic/claude-opus-5-5", coding: "anthropic/claude-haiku-5-5", strong: "anthropic/claude-opus-5-5" },
      { modelsFromGlobal: true, buildInto: "." },
    );
    expect(res2.fromGlobal).toBe(true);
    const text = readFileSync(res2.path, "utf8");
    expect(text).toContain(`# harness-model: your global ${shownGlobalConfigFile()}'s - set it here to override it for this project`);
    expect(readProjectConfig(inheritedProj).harnessModel).toEqual({ model: "anthropic/claude-opus-5-5", thinking: "high" });

    // Reusing an existing project file with modelsFromGlobal removes active top-level models (including block children)
    // and leaves global override comments so subsequent global changes take effect without rewriting the project.
    writeFileSync(globalConfigFile(), "harness-model: p/h:high\ncoding-model: p/c:low\n");
    const reusedProj = join(tmp, "reused-global-proj");
    mkdirSync(reusedProj, { recursive: true });
    writeFileSync(join(reusedProj, CONFIG_FILE), "harness-model:\n  model: old/h\n  thinking: medium\ncoding-model: old/c:high\nreview: true\n");
    const reused = writeQuickStartConfig(reusedProj, { harness: "p/h", coding: "p/c", strong: "p/h" }, { modelsFromGlobal: true });
    expect(reused.existing).toBe(true);
    expect(reused.fromGlobal).toBe(true);
    const reusedText = readFileSync(reused.path, "utf8");
    expect(reusedText).toContain("review: true");
    expect(reusedText).toContain(`# harness-model: your global ${shownGlobalConfigFile()}'s - set it here to override it for this project`);
    expect(reusedText).toContain(`# coding-model: your global ${shownGlobalConfigFile()}'s - set it here to override it for this project`);
    expect(currentValue(reusedText, "harness-model")).toBeUndefined();
    expect(currentValue(reusedText, "coding-model")).toBeUndefined();
    expect(readProjectConfig(reusedProj).harnessModel).toEqual({ model: "p/h", thinking: "high" });
    expect(readProjectConfig(reusedProj).codingModel).toEqual({ model: "p/c", thinking: "low" });

    writeFileSync(globalConfigFile(), "harness-model: new/h:low\ncoding-model: new/c:medium\n");
    expect(readProjectConfig(reusedProj).harnessModel).toEqual({ model: "new/h", thinking: "low" });
    expect(readProjectConfig(reusedProj).codingModel).toEqual({ model: "new/c", thinking: "medium" });
    expect(readProjectConfig(reusedProj).review).toBe(true);
  });
});
