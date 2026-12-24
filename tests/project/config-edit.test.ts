import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readProjectConfig } from "../../src/project/config.ts";
import { roleTurnLimitMs } from "../../src/project/config-models.ts";
import { currentValue, overriddenBy, parseValue, settingOf, settings, withKeysTurriReads, withSetting, writeSetting } from "../../src/project/config-edit.ts";
import { QUICK_START_CONFIG } from "../../src/models/init-config.ts";

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "turri-config-edit-")));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A value each kind of setting takes, as typed. */
function sample(key: string): string {
  const setting = settingOf(key, ["concise-memento"])!;
  switch (setting.kind) {
    case "boolean":
      return "false";
    case "choice":
      return setting.options!.at(-1)!;
    case "number":
      // compact-at takes 1000 or more; the rest, 7.
      return (setting.min ?? 0) >= 1000 ? "150000" : "7";
    case "model":
      return "openai/gpt-6-luna:low";
    case "list":
      return key === "rules-off" ? "concise-memento" : key === "toolchains" ? "/srv/zig" : key === "agent-env.files" ? ".env" : "MY_KEY";
    case "path":
      return key === "module" ? "app.plain" : "test_scripts/run.sh";
  }
}

describe("a config with only what turri reads", () => {
  it("renames an old key - its comment kept - drops it beside its new name, and takes out every key turri does not read", () => {
    expect(withKeysTurriReads("# Try each pulse.\nrelease-after-pulse: true # on\nreview: true\n")).toBe(
      "# Try each pulse.\nlaunch-after-pulse: true # on\nreview: true\n",
    );
    expect(withKeysTurriReads("release-after-pulse: true\nlaunch-after-pulse: false\n")).toBe("launch-after-pulse: false\n");
    expect(withKeysTurriReads("test-advisor:\n  on: true\nreview: true\nmodel: p/m\n")).toBe("review: true\nmodel: p/m\n");
    expect(withKeysTurriReads("review: [\n")).toBe("review: [\n");
    // A key taken out goes with the comment written for it, and the blank line before them.
    expect(
      withKeysTurriReads(
        "# Review it.\nreview: true\n\n# Try each pulse.\nrelease-after-pulse: true\n\n# Advise.\ntest-advisor: true\n\n# Launch.\nlaunch-after-pulse: true\n",
      ),
    ).toBe("# Review it.\nreview: true\n\n# Launch.\nlaunch-after-pulse: true\n");
  });
});

describe("/settings's settings", () => {
  it("lists the project and module settings in menu order before the role models and turn limits", () => {
    const keys = settings().map(({ key }) => key);
    expect(keys.slice(0, keys.indexOf("models.default"))).toEqual([
      "harness-model",
      "coding-model",
      "judge-model",
      "module",
      "experimental.minimal-harness",
      "experimental.minimal-chat",
      "review",
      "mutation-testing",
      "allow-to-stop-jobs",
      "launch-after-pulse",
      "sentinel",
      "conformance-tests",
      "capture-conformance",
      "test-dir",
      "base-folder",
      "unittests-script",
      "conformance-tests-script",
      "prepare-environment-script",
      "testing-scripts-run-on",
      "parallel-jobs",
      "pulse-mode",
      "max-specs-per-pulse",
      "max-lines-per-pulse",
      "turn-limit",
      "command-timeout",
      "compact-at",
      "rules-off",
      "agent-env.files",
      "agent-env.vars",
      "toolchains",
      "debug",
      "cache-keep",
      "ledger-keep",
    ]);
  });

  it("keeps menu choices local to each caller and offers rules in the supplied order", () => {
    const menu = settings(["integrations", "concise-memento"]);
    expect(menu.find(({ key }) => key === "rules-off")).toMatchObject({
      options: ["integrations", "concise-memento"],
      personOnly: true,
      projectOnly: true,
      effect: "next-message",
    });
    menu.find(({ key }) => key === "sentinel")!.options!.push("later");
    expect(parseValue(settingOf("sentinel")!, "later")).toEqual({ error: "sentinel is one of ask, true, false." });
    expect(settingOf("rules-off")?.options).toEqual([]);
  });

  it("are every key turri reads - each written as typed is read back by turri as set", () => {
    for (const setting of settings(["concise-memento"])) {
      const parsed = parseValue(setting, sample(setting.key));
      expect("value" in parsed, setting.key).toBe(true);
      writeFileSync(join(dir, "config.yaml"), withSetting("", setting.key, (parsed as { value: unknown }).value));
      const config = readProjectConfig(dir);
      const [top, role, field] = setting.key.split(".");
      if (top === "models") {
        if (field === "turn-limit") expect(roleTurnLimitMs(config, role === "default" ? undefined : (role as never)), setting.key).toBe(7000);
        else expect(config.models?.[role as never], setting.key).toMatchObject({ model: "openai/gpt-6-luna", thinking: "low" });
        continue;
      }
      const name = Object.entries({
        module: "module",
        "harness-model": "harnessModel",
        "coding-model": "codingModel",
        "judge-model": "judgeModel",
        experimental: "experimental",
        review: "review",
        "mutation-testing": "mutationTesting",
        "allow-to-stop-jobs": "allowToStopJobs",
        "launch-after-pulse": "launchAfterPulse",
        sentinel: "sentinel",
        "conformance-tests": "conformanceTests",
        "capture-conformance": "captureConformance",
        "test-dir": "testDir",
        "base-folder": "baseFolder",
        "unittests-script": "unittestsScript",
        "conformance-tests-script": "conformanceTestsScript",
        "prepare-environment-script": "prepareEnvironmentScript",
        "testing-scripts-run-on": "testingScriptsRunOn",
        "parallel-jobs": "parallelJobs",
        "pulse-mode": "pulseMode",
        "max-specs-per-pulse": "maxSpecsPerPulse",
        "max-lines-per-pulse": "maxLinesPerPulse",
        "turn-limit": "turnLimit",
        "compact-at": "compactAt",
        "rules-off": "rulesOff",
        "agent-env": "agentEnv",
        toolchains: "toolchains",
        "ledger-keep": "ledgerKeep",
        debug: "debug",
        "cache-keep": "cacheKeep",
        "command-timeout": "commandTimeout",
      }).find(([written]) => written === top)?.[1];
      expect(name, setting.key).toBeDefined();
      expect((config as Record<string, unknown>)[name!], setting.key).toBeDefined();
    }
  });

  it("change a key in its line, its comment kept, and put a new one under its commented-out example", () => {
    let text = withSetting(QUICK_START_CONFIG, "harness-model", "openai/gpt-6-astra:medium");
    expect(text).toMatch(/^harness-model: openai\/gpt-6-astra:medium +# you talk to it/m);
    text = withSetting(text, "review", true);
    expect(text).toMatch(/^review: true$/m);
    expect(text).not.toMatch(/^review: false$/m);
    text = withSetting(text, "module", "shop.plain");
    const lines = text.split("\n");
    expect(lines.indexOf("module: shop.plain")).toBe(lines.indexOf("# module: app.plain") + 1);
    // Unset, it is gone; the example stays.
    text = withSetting(text, "module", undefined);
    expect(text).not.toMatch(/^module:/m);
    expect(text).toContain("# module: app.plain");
  });

  it("write a role's model and turn limit under models: - a string alone, an object once it has a turn limit - and take the block out once empty", () => {
    let text = withSetting("", "models.coding", "openai/gpt-6-luna:low");
    expect(text).toBe("models:\n  coding: openai/gpt-6-luna:low\n");
    text = withSetting(text, "models.coding.turn-limit", 200);
    expect(currentValue(text, "models.coding")).toBe("openai/gpt-6-luna:low");
    expect(currentValue(text, "models.coding.turn-limit")).toBe(200);
    expect(readProjectConfig(writeAndRead(text)).models?.coding).toEqual({ model: "openai/gpt-6-luna", thinking: "low", turnLimit: 200 });
    text = withSetting(text, "models.coding.turn-limit", undefined);
    expect(text).toBe("models:\n  coding: openai/gpt-6-luna:low\n");
    text = withSetting(text, "models.coding", undefined);
    expect(text).toBe("");
  });

  it("read what is typed as the setting takes it, and refuse what it does not - unset for its default", () => {
    expect(parseValue(settingOf("review")!, "no")).toEqual({ value: false });
    expect(parseValue(settingOf("review")!, "maybe")).toMatchObject({ error: expect.stringContaining("true or false") });
    expect(parseValue(settingOf("sentinel")!, "false")).toEqual({ value: false });
    expect(parseValue(settingOf("testing-scripts-run-on")!, "copy")).toEqual({ value: "copy" });
    expect(parseValue(settingOf("parallel-jobs")!, "0")).toMatchObject({ error: expect.stringContaining("at least 1") });
    expect(parseValue(settingOf("conformance-tests")!, "true")).toEqual({ value: true });
    expect(settingOf("conformance-budget")).toBeUndefined();
    expect(parseValue(settingOf("harness-model")!, "opus")).toMatchObject({ error: expect.stringContaining("provider/id") });
    expect(parseValue(settingOf("harness-model")!, "anthropic/claude-opus-5-5:loud")).toMatchObject({ error: expect.stringContaining("thinks") });
    expect(parseValue(settingOf("harness-model")!, "acme/x", (model) => model !== "acme/x")).toMatchObject({
      error: expect.stringContaining("can reach here"),
    });
    expect(parseValue(settingOf("rules-off", ["concise-memento"])!, "concise-memento, nope")).toMatchObject({ error: expect.stringContaining("nope") });
    expect(parseValue(settingOf("review")!, "unset")).toEqual({ unset: true });
  });

  it("say what wins over a change: models: over the model keys, a module's own file over the project's", () => {
    writeFileSync(join(dir, "config.turri.backend.yaml"), "review: true\n");
    const text = writeSetting(dir, "review", false);
    expect(overriddenBy(dir, text, settingOf("review")!)).toEqual([
      "config.turri.backend.yaml sets review too, and wins for backend.plain and the modules built on it.",
    ]);
    // Written into the module's own file, nothing wins over it.
    expect(overriddenBy(dir, writeSetting(dir, "review", false, "backend"), settingOf("review")!, "backend")).toEqual([]);
    expect(readFileSync(join(dir, "config.turri.backend.yaml"), "utf8")).toBe("review: false\n");
    const models = writeSetting(dir, "models.chat", "openai/gpt-6-astra");
    expect(overriddenBy(dir, models, settingOf("harness-model")!)[0]).toContain("models.chat is set too");
    expect(readFileSync(join(dir, "config.turri.yaml"), "utf8")).toContain("review: false");
  });
});

function writeAndRead(text: string): string {
  writeFileSync(join(dir, "config.yaml"), text);
  return dir;
}
