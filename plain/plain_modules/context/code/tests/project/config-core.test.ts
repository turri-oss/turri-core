import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  adoptLegacyConfig,
  CONFIG_FILE,
  configFilesOf,
  globalConfigFile,
  hasProjectConfig,
  moduleConfigsOf,
  projectConfigFile,
  renameOldKeys,
  usesLegacyConfig,
} from "../../src/project/config-files.ts";
import {
  configuredModel,
  formatModelChoice,
  inheritModel,
  modelOnly,
  parseModelChoice,
  projectModels,
  roleModel,
  roleTurnLimitMs,
} from "../../src/project/config-models.ts";
import { baseModulesOf, configModuleFor, withConfigModule } from "../../src/project/config-module.ts";
import { readConfigFile } from "../../src/project/config-read.ts";
import {
  agentTestingFor,
  commandTimeoutMs,
  configForPlainFile,
  configOverrides,
  debugMode,
  dropConfigOverride,
  readProjectConfig,
  setConfigOverrides,
  skillModel,
  testDirOf,
} from "../../src/project/config.ts";
import { writeSetting } from "../../src/project/config-edit.ts";

describe("project config core", () => {
  let tmp: string;
  let origHome: string | undefined;
  let origTimeout: string | undefined;
  let origDebug: string | undefined;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "turri-proj-core-"));
    origHome = process.env.TURRI_HOME;
    origTimeout = process.env.TURRI_COMMAND_TIMEOUT;
    origDebug = process.env.TURRI_DEBUG;
    process.env.TURRI_HOME = join(tmp, "global-home");
    delete process.env.TURRI_COMMAND_TIMEOUT;
    delete process.env.TURRI_DEBUG;
  });

  afterEach(() => {
    setConfigOverrides(tmp, undefined);
    if (origHome === undefined) delete process.env.TURRI_HOME;
    else process.env.TURRI_HOME = origHome;
    if (origTimeout === undefined) delete process.env.TURRI_COMMAND_TIMEOUT;
    else process.env.TURRI_COMMAND_TIMEOUT = origTimeout;
    if (origDebug === undefined) delete process.env.TURRI_DEBUG;
    else process.env.TURRI_DEBUG = origDebug;
    rmSync(tmp, { recursive: true, force: true });
  });

  it("locate-settings switches family when a current file is added", () => {
    const proj = join(tmp, "p1");
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, "config.yaml"), "review: true\n");
    writeFileSync(join(proj, "config.z.yaml"), "debug: true\n");
    expect(usesLegacyConfig(proj)).toBe(true);
    expect(hasProjectConfig(proj)).toBe(true);
    expect(projectConfigFile(proj)).toBe("config.yaml");
    expect(moduleConfigsOf(proj)).toEqual(["z"]);

    writeFileSync(join(proj, "config.turri.b.yaml"), "review: false\n");
    expect(usesLegacyConfig(proj)).toBe(false);
    expect(configFilesOf(proj)).toEqual([resolve(proj, "config.turri.b.yaml")]);
    expect(moduleConfigsOf(proj)).toEqual(["b"]);
  });

  it("migrate-settings preserves legacy files and renames obsolete key", () => {
    const proj = join(tmp, "p2");
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, "config.yaml"), "release-after-pulse: false # old\n");
    writeFileSync(join(proj, "config.z.yaml"), "debug: true\n");

    writeSetting(proj, "review", true);
    expect(readFileSync(join(proj, "config.yaml"), "utf8")).toBe("release-after-pulse: false # old\n");
    expect(readFileSync(join(proj, "config.z.yaml"), "utf8")).toBe("debug: true\n");
    expect(readFileSync(join(proj, CONFIG_FILE), "utf8")).toContain("launch-after-pulse: false # old");
    expect(readFileSync(join(proj, "config.turri.z.yaml"), "utf8")).toBe("debug: true\n");
    expect(adoptLegacyConfig(proj)).toEqual([]);
    expect(renameOldKeys(proj).length).toBeGreaterThanOrEqual(1);
  });

  it("model-choices parses, formats, extracts id and inherits missing parts", () => {
    const only = modelOnly("p/m:0:low");
    expect(only).toEqual({ model: "p/m:0" });
    const inherited = inheritModel(parseModelChoice(":high"), only);
    expect(formatModelChoice(inherited)).toBe("p/m:0:high");

    const from = parseModelChoice("p/h:medium");
    expect(formatModelChoice(inheritModel(parseModelChoice("custom/chat"), from))).toBe("custom/chat:medium");
    expect(formatModelChoice(inheritModel(parseModelChoice("custom/chat:high"), from))).toBe("custom/chat:high");
    expect(modelOnly("custom/chat:high")).toEqual({ model: "custom/chat" });
  });

  it("resolve-models resolves direct choices, effective choices, judge thinking and turn limits", () => {
    const models = projectModels({
      harnessModel: parseModelChoice("p/h:high"),
      models: {
        coding: { model: "p/c", thinking: "low" },
        default: { turnLimit: 9 },
        reviewer: { turnLimit: 0 },
      },
    });
    expect(formatModelChoice(models.coding)).toBe("p/c:low");
    expect(formatModelChoice(models.judge)).toBe("p/c");
    expect(roleTurnLimitMs({ models: { default: { turnLimit: 9 }, reviewer: { turnLimit: 0 } } }, "reviewer")).toBe(0);

    const cfg = {
      harnessModel: parseModelChoice("p/h:medium"),
      codingModel: parseModelChoice("p/c:low"),
      models: {
        chat: { model: "custom/chat" },
        coding: { model: "custom/code", turnLimit: 180 },
        reviewer: { model: "custom/reviewer", thinking: "high" as const },
      },
    };
    expect(formatModelChoice(configuredModel(cfg, "harness-model"))).toBe("p/h:medium");
    expect(formatModelChoice(configuredModel(cfg, "coding-model"))).toBe("p/c:low");
    const eff = projectModels(cfg);
    expect(formatModelChoice(eff.harness)).toBe("custom/chat:medium");
    expect(formatModelChoice(eff.coding)).toBe("custom/code:low");
    expect(roleTurnLimitMs(cfg, "coding")).toBe(180000);
    expect(formatModelChoice(roleModel(cfg, "reviewer"))).toBe("custom/reviewer:high");
  });

  it("read-settings-file parses independent snapshots, toolchains, experiments and compact-at", () => {
    const file = join(tmp, "s1.yaml");
    writeFileSync(
      file,
      "turn_limit: 2.6\ntoolchains: [' sdk ', 9]\ncompact-at: 1000\nexperimental:\n  minimal-chat: false\n  minimal-harness: true\n  memento-search: true\n",
    );
    const snap = readConfigFile(file);
    expect(snap.turnLimit).toBe(3);
    expect(snap.toolchains).toEqual(["sdk"]);
    expect(snap.compactAt).toBe(1000);
    expect(snap.experimental).toEqual({ minimal: true, mementoSearch: true });
    snap.toolchains?.push("extra");
    expect(readConfigFile(file).toolchains).toEqual(["sdk"]);

    const emptyTc = join(tmp, "s2.yaml");
    writeFileSync(emptyTc, "toolchains: [' ', 9]\ncompact-at: 999\nexperimental:\n  memento-search: 'true'\n");
    const snap2 = readConfigFile(emptyTc);
    expect(snap2.toolchains).toEqual([]);
    expect(snap2.compactAt).toBeUndefined();
    expect(snap2.experimental).toBeUndefined();
  });

  it("select-settings-module follows base chain and respects async pin scopes", async () => {
    const proj = join(tmp, "p3");
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, "root.plain"), "***implementation reqs***\n- Node.\n***functional specs***\n# a\nHi.\n");
    writeFileSync(join(proj, "mid.plain"), "---\nbase: root\n---\n***implementation reqs***\n- Node.\n***functional specs***\n# b\nHi.\n");
    writeFileSync(join(proj, "tip.plain"), "---\nbase: mid\n---\n***implementation reqs***\n- Node.\n***functional specs***\n# c\nHi.\n");
    writeFileSync(join(proj, "config.turri.root.yaml"), "test-dir: checks\n");

    const tip = join(proj, "tip.plain");
    expect(baseModulesOf(tip)).toEqual(["mid", "root"]);
    expect(configModuleFor(tip)).toBe("root");
    expect(testDirOf(tip)).toBe(resolve(proj, "checks"));

    await withConfigModule(undefined, async () => {
      await Promise.resolve();
      expect(configModuleFor(tip)).toBeUndefined();
    });
    expect(configModuleFor(tip)).toBe("root");
  });

  it("session-settings, layer-settings and runtime-settings compose correctly", () => {
    const proj = join(tmp, "p4");
    const child = join(proj, "sub");
    mkdirSync(child, { recursive: true });
    mkdirSync(join(tmp, "global-home"), { recursive: true });
    writeFileSync(globalConfigFile(), "toolchains: [a]\ncompact-at: 100000\nexperimental:\n  memento-search: true\n");
    writeFileSync(
      join(proj, CONFIG_FILE),
      "harness-model: p/h:high\ncommand-timeout: 20\ndebug: false\ncompact-at: 0\ntoolchains: [a, b]\nexperimental:\n  minimal: true\n",
    );
    writeFileSync(
      join(proj, "config.turri.app.yaml"),
      "debug: true\ncompact-at: 200000\ntoolchains: [c]\ntest-dir: checks\nexperimental:\n  agent-testing: true\n",
    );
    writeFileSync(join(proj, "app.plain"), "***implementation reqs***\n- Node.\n***functional specs***\n# go\nHi.\n");

    const appCfg = configForPlainFile(join(proj, "app.plain"));
    expect(appCfg.toolchains).toEqual(["a", "b", "c"]);
    expect(appCfg.debug).toBe(false);
    expect(appCfg.compactAt).toBe(0);
    expect(appCfg.experimental).toEqual({ mementoSearch: true, minimal: true, agentTesting: true });
    expect(agentTestingFor(join(proj, "app.plain"))).toBe(true);

    setConfigOverrides(proj, { experimental: { mementoSearch: false, minimal: false }, review: false });
    expect(readProjectConfig(proj, "app").experimental).toEqual({ mementoSearch: false, minimal: false, agentTesting: true });
    dropConfigOverride(child, "experimental", "mementoSearch");
    expect(configOverrides(child)).toEqual({ experimental: { minimal: false }, review: false });
    setConfigOverrides(proj, undefined);

    process.env.TURRI_COMMAND_TIMEOUT = "1.5";
    process.env.TURRI_DEBUG = "False";
    expect(commandTimeoutMs(proj)).toBe(1500);
    expect(debugMode(proj)).toBe(false);
    expect(skillModel(proj)).toBe("p/h:high");
  });
});
