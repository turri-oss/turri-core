import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerSettings, type LiveHooks } from "../../src/chat/settings.ts";
import { configOverrides, readProjectConfig, setConfigOverrides } from "../../src/project/config.ts";
import { globalConfigFile, shownGlobalConfigFile } from "../../src/project/config-files.ts";
import { formatModelChoice, projectModels } from "../../src/project/config-models.ts";
import { createJobRegistry } from "../../src/pulses/jobs.ts";

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "turri-settings-")));
});
afterEach(() => {
  setConfigOverrides(dir, undefined);
  rmSync(globalConfigFile(), { force: true });
  rmSync(dir, { recursive: true, force: true });
});

/** What the settings tool gives back. */
type ToolResult = { content: Array<{ text: string }> };

/** /settings and the settings tool registered on a stand-in pi, with a chat that answers its dialogs from `answers` in turn. */
function setUp(answers: string[] = [], extraModels: Array<{ provider: string; id: string; name: string }> = []) {
  let command: { handler: (args: string, ctx: never) => Promise<void>; getArgumentCompletions?: (prefix: string) => unknown } | undefined;
  let sentinel: typeof command;
  let start: (event: unknown, context: unknown) => void;
  let tool: { execute: (id: string, params: unknown, signal: undefined, onUpdate: undefined, ctx: never) => Promise<ToolResult> } | undefined;
  const pi = {
    on: (name: string, handler: typeof start) => {
      if (name === "session_start") start = handler;
    },
    registerCommand: (name: string, options: typeof command) => {
      if (name === "sentinel") sentinel = options;
      if (name === "settings") command = options;
    },
    registerTool: (options: typeof tool) => {
      tool = options;
    },
  };
  const said: string[] = [];
  const asked: Array<{ title: string; options?: string[] }> = [];
  const live: Array<[string, unknown]> = [];
  const hooks: LiveHooks = {
    chatModel: async (modelId) => (live.push(["chat", modelId]), `The conversation runs on ${modelId} now.`),
    parallelJobs: (count) => (live.push(["parallel", count]), `Up to ${count} pulses run at once now.`),
  };
  registerSettings(pi as never, {
    cwd: dir,
    rules: () => ["concise-memento", "integrations"],
    chatModelChoice: () => formatModelChoice(projectModels(readProjectConfig(dir)).harness),
    live: hooks,
  });
  const models = [{ provider: "openai", id: "gpt-6-astra", name: "GPT-6 Astra" }, { provider: "openai", id: "gpt-6-luna", name: "GPT-6 Luna" }, ...extraModels];
  const ctx = {
    hasUI: true,
    modelRegistry: { getAvailable: () => models, getAll: () => models, hasConfiguredAuth: () => true },
    ui: {
      notify: (message: string) => said.push(message),
      select: async (title: string, options: string[]) => (asked.push({ title, options }), answers.shift()),
      input: async (title: string) => (asked.push({ title }), answers.shift()),
    },
  };
  const call = async (params: { key?: string; value?: string; module?: string }) =>
    (await tool!.execute("id", params, undefined, undefined, ctx as never)).content[0]!.text;
  return {
    run: (args: string, hasUI = true) => command!.handler(args, { ...ctx, hasUI } as never),
    sentinel: (args: string, hasUI = true) => sentinel!.handler(args, { ...ctx, hasUI } as never),
    sentinelChoices: (prefix: string) => sentinel!.getArgumentCompletions!(prefix),
    start: (ids: string[]) => start({}, { modelRegistry: { getAvailable: () => ids.map((id) => ({ provider: "local", id })) } }),
    complete: (prefix: string) => command!.getArgumentCompletions!(prefix),
    call,
    said,
    asked,
    live,
  };
}

describe("/sentinel", () => {
  it("offers the matching shortcuts in menu order and accepts a complete choice without a screen", async () => {
    const { sentinel, sentinelChoices, asked, said } = setUp(["off - no sentinel: each pulse is told to the chat that asked for it"]);
    expect(sentinelChoices(" O ")).toMatchObject([{ value: "on" }, { value: "off" }]);
    expect(sentinelChoices("no")).toBeNull();
    await sentinel("", false);
    expect(asked).toEqual([]);
    await sentinel(" ON ", false);
    await sentinel("");
    expect(asked[0]?.title).toBe("/sentinel - now: true");
    expect(said).toHaveLength(2);
    expect(readFileSync(join(dir, "config.turri.yaml"), "utf8")).toBe("sentinel: false\n");
  });
});

describe("/settings", () => {
  it("replaces both previous switches with one profile and unsets it cleanly", async () => {
    const { run, said } = setUp();
    const file = join(dir, "config.turri.yaml");
    writeFileSync(file, "experimental:\n  minimal-chat: true\n  minimal-harness: true\n");
    await run("experimental.minimal false");
    expect(said.at(-1)).toContain("in effect from your next message");
    expect(readFileSync(file, "utf8")).toBe("experimental:\n  minimal: false\n");
    await run("experimental.minimal unset");
    expect(readProjectConfig(dir).experimental).toBeUndefined();
  });

  it("completes the first forty signed-in models from the last session or command, even a headless one", async () => {
    const { run, start, complete, asked, said } = setUp();
    expect(complete("coding-model local")).toBeNull();
    const ids = Array.from({ length: 42 }, (_, i) => `model-${100 + i}`);
    start([...ids].reverse());
    expect(complete("--GLOBAL   coding-model ")).toEqual(ids.slice(0, 40).map((id) => ({ value: `--global coding-model local/${id}`, label: `local/${id}` })));
    await run("coding-model", false);
    expect(complete("coding-model local")).toBeNull();
    expect(complete("coding-model openai/gpt-6-l")).toEqual([{ value: "coding-model openai/gpt-6-luna", label: "openai/gpt-6-luna" }]);
    expect(asked).toEqual([]);
    expect(said).toEqual([]);
  });

  it("discards unconfirmed ticks and a model whose thinking dialog was cancelled", async () => {
    const file = join(dir, "config.turri.yaml");
    const original = "rules-off: [integrations]\n";
    writeFileSync(file, original);
    const { run, asked, said } = setUp(["✓ integrations"]);
    await run("rules-off");
    expect(asked[1]?.options).toContain("  integrations");
    const model = setUp(["openai/gpt-6-luna"]);
    await model.run("harness-model");
    expect(model.asked[1]?.title).toBe("openai/gpt-6-luna - how hard it thinks");
    expect([...said, ...model.said, ...model.live]).toEqual([]);
    expect(readFileSync(file, "utf8")).toBe(original);
  });
  it("sets a setting given whole, in config.turri.yaml, and says when it takes effect", async () => {
    const { run, said } = setUp();
    await run("review false");
    expect(readFileSync(join(dir, "config.turri.yaml"), "utf8")).toBe("review: false\n");
    expect(said[0]).toBe("review: false - written to config.turri.yaml, in effect from the next pulse - one running now keeps what it started with.");
    await run("review unset");
    expect(readProjectConfig(dir).review).toBeUndefined();
    expect(said[1]).toContain("review unset - true");
  });

  it("copies the config.yaml turri read until now to config.turri.yaml before its first setting, and says so", async () => {
    writeFileSync(join(dir, "config.yaml"), "mutation-testing: false\n");
    const { run, said } = setUp();
    await run("review false");
    expect(readFileSync(join(dir, "config.yaml"), "utf8")).toBe("mutation-testing: false\n");
    expect(readFileSync(join(dir, "config.turri.yaml"), "utf8")).toBe("mutation-testing: false\nreview: false\n");
    expect(said[0]).toContain("config.yaml was copied to config.turri.yaml first");
  });

  it("lists every setting with what it is now, then asks for the value as the setting takes it", async () => {
    writeFileSync(join(dir, "config.yaml"), "review: false\n");
    const { run, asked, said } = setUp(["testing-scripts-run-on: (unset - in-place)", "copy"]);
    await run("");
    expect(asked[0]!.options).toContain("review: false");
    expect(asked[0]!.options!.at(-2)).toContain("models.<role>");
    expect(asked[0]!.options!.at(-1)).toContain("pi's own settings");
    expect(asked[1]!.options).toEqual(["in-place", "copy", "unset - in-place"]);
    expect(readProjectConfig(dir).testingScriptsRunOn).toBe("copy");
    expect(said[0]).toContain("in effect from the next test run");
  });

  it("switches the conversation's model now, offering the models this machine can reach and how hard it thinks", async () => {
    const { run, asked, live, said } = setUp(["openai/gpt-6-astra", "medium"]);
    await run("harness-model");
    expect(asked[0]!.options!.slice(0, 2)).toEqual(["openai/gpt-6-astra", "openai/gpt-6-luna"]);
    expect(projectModels(readProjectConfig(dir)).harness).toEqual({ model: "openai/gpt-6-astra", thinking: "medium" });
    expect(live).toEqual([["chat", "openai/gpt-6-astra:medium"]]);
    expect(said[0]).toContain("in effect now");
    expect(said[0]).toContain("The conversation runs on openai/gpt-6-astra:medium now.");
  });

  it("refuses a model this machine cannot reach, and writes nothing", async () => {
    const { run, said } = setUp();
    await run("coding-model acme/robot");
    expect(said[0]).toContain("acme/robot is not a model turri can reach here");
    expect(() => readFileSync(join(dir, "config.yaml"))).toThrow();
  });

  it("round-trips a provider model version with and without a thinking level, in the dropdown and the chat command", async () => {
    const provider = "amazon-bedrock";
    const id = "us.anthropic.claude-sonnet-4-5-20250929-v1:0";
    const model = `${provider}/${id}`;
    const { run, complete } = setUp([model, "the role's own level"], [{ provider, id, name: "Sonnet" }]);
    await run("coding-model");
    expect(readProjectConfig(dir).codingModel).toEqual({ model });
    expect(complete(`coding-model ${model}`)).toContainEqual({ value: `coding-model ${model}`, label: model });
    expect(complete(`coding-model ${model}:h`)).toContainEqual({ value: `coding-model ${model}:high`, label: `${model}:high` });
    await run(`coding-model ${model}:high`);
    expect(readProjectConfig(dir).codingModel).toEqual({ model, thinking: "high" });
    await run(`coding-model ${model}`);
    expect(readProjectConfig(dir).codingModel).toEqual({ model });
  });

  it("lets the coding model chosen this session give way, and changes how many pulses run at once now", async () => {
    const { run, live, said } = setUp();
    setConfigOverrides(dir, { codingModel: { model: "anthropic/claude-opus-5-5" } });
    await run("models.coding openai/gpt-6-luna:low");
    expect(said[0]).toContain("given way to the config: the coding model this session was opened with, anthropic/claude-opus-5-5");
    expect(configOverrides(dir).codingModel).toBeUndefined();
    await run("parallel-jobs 3");
    expect(live[0]).toEqual(["parallel", 3]);
    expect(said[1]).toContain("in effect now");
  });

  it("turns rules on and off one at a time, a tick on each left out, then done", async () => {
    const { run, asked } = setUp(["  integrations", "done"]);
    await run("rules-off");
    expect(asked[0]!.options).toEqual(["done", "  concise-memento", "  integrations", "unset - none"]);
    expect(asked[1]!.options).toContain("✓ integrations");
    expect(readProjectConfig(dir).rulesOff).toEqual(["integrations"]);
  });

  it("completes a setting's name, then the values it takes", () => {
    const { complete } = setUp();
    expect((complete("rev") as Array<{ value: string }>).map((item) => item.value)).toEqual(["review "]);
    expect((complete("review ") as Array<{ value: string }>).map((item) => item.value)).toEqual(["review true", "review false", "review unset"]);
    expect((complete("testing-scripts-run-on c") as Array<{ value: string }>).map((item) => item.value)).toEqual(["testing-scripts-run-on copy"]);
  });

  it("says when there is no such setting, and which it may have meant", async () => {
    const { run, said } = setUp();
    await run("reviews false");
    expect(said[0]).toBe("No setting reviews. /settings alone lists them.");
    await run("model false");
    expect(said[1]).toContain("Did you mean harness-model, coding-model, judge-model");
  });

  it("writes --global into ~/.turri/config.turri.yaml without touching the project's config files", async () => {
    writeFileSync(join(dir, "config.yaml"), "mutation-testing: false\n");
    const { run, said } = setUp();
    await run("--global review false");
    expect(existsSync(join(dir, "config.turri.yaml"))).toBe(false);
    expect(readFileSync(globalConfigFile(), "utf8")).toBe("review: false\n");
    expect(readProjectConfig(dir).review).toBe(false);
    expect(said[0]).toBe(`review: false - written to ${shownGlobalConfigFile()}, in effect from the next pulse - one running now keeps what it started with.`);

    await run("command-timeout 300 --global");
    expect(readProjectConfig(dir).commandTimeout).toBe(300);

    await run("--global review unset");
    expect(readProjectConfig(dir).review).toBeUndefined();
    expect(said[2]).toContain(`written to ${shownGlobalConfigFile()}`);
  });

  it("lists and edits ~/.turri/config.turri.yaml interactively under --global, leaving out module and switching live when the project follows it", async () => {
    writeFileSync(join(dir, "config.turri.yaml"), "review: true\n");
    writeFileSync(globalConfigFile(), "review: false\n");
    const { run, asked, live, said } = setUp(["harness-model: (unset - pi's own choice)", "openai/gpt-6-astra", "medium"]);
    await run("--global");
    expect(asked[0]!.title).toContain(`/settings --global - your global ${shownGlobalConfigFile()}`);
    expect(asked[0]!.options).toContain("review: false");
    expect(asked[0]!.options!.some((line) => line.startsWith("module:"))).toBe(false);
    expect(asked[1]!.title).toContain(`harness-model (${shownGlobalConfigFile()})`);
    expect(projectModels(readProjectConfig(dir)).harness).toEqual({ model: "openai/gpt-6-astra", thinking: "medium" });
    expect(live).toEqual([["chat", "openai/gpt-6-astra:medium"]]);
    expect(said[0]).toContain(`written to ${shownGlobalConfigFile()}, in effect now`);
  });

  it("notes when the current project overrides a setting changed with --global, and does not disturb the project's live model", async () => {
    writeFileSync(join(dir, "config.turri.yaml"), "harness-model: openai/gpt-6-luna:low\n");
    const { run, live, said } = setUp();
    await run("--global harness-model openai/gpt-6-astra:high");
    expect(readFileSync(globalConfigFile(), "utf8")).toBe("harness-model: openai/gpt-6-astra:high\n");
    expect(live).toEqual([]);
    expect(said[0]).toContain(
      `config.turri.yaml sets harness-model in this project, and wins over ${shownGlobalConfigFile()} here - unset it with /settings harness-model unset`,
    );
  });

  it("refuses module under --global and completes --global and its keys and values", async () => {
    const { run, complete, said } = setUp();
    await run("--global module app.plain");
    expect(said[0]).toContain("module is a project's alone");
    expect(existsSync(globalConfigFile())).toBe(false);

    expect((complete("--g") as Array<{ value: string }>).map((item) => item.value)).toEqual(["--global "]);
    expect((complete("--global rev") as Array<{ value: string }>).map((item) => item.value)).toEqual(["--global review "]);
    expect((complete("--global review ") as Array<{ value: string }>).map((item) => item.value)).toEqual([
      "--global review true",
      "--global review false",
      "--global review unset",
    ]);
    expect(complete("--global module ")).toBeNull();
  });
});

describe("the settings tool", () => {
  it("suggests nearby keys or explains how to list them without writing", async () => {
    const { call } = setUp();
    await expect(call({ key: " REVIE ", value: "false" })).rejects.toThrow(
      "No setting  REVIE . Did you mean review, models.reviewer, models.reviewer.turn-limit, models.test-reviewer, models.test-reviewer.turn-limit?",
    );
    await expect(call({ key: "missing-key" })).rejects.toThrow("No setting missing-key. Call settings with no key for every one.");
    expect(existsSync(join(dir, "config.turri.yaml"))).toBe(false);
  });
  it("sets the coding model by the name the user said it, checked as it is written, and says when it takes effect", async () => {
    const { call, live } = setUp();
    const said = await call({ key: "coding-model", value: "gpt 6 luna:high" });
    expect(readFileSync(join(dir, "config.turri.yaml"), "utf8")).toBe("coding-model: openai/gpt-6-luna:high\n");
    expect(said).toContain("written to config.turri.yaml, in effect from the next pulse");
    expect(said).not.toContain("given way");
    expect(live).toEqual([]);
  });

  it("asks which model was meant when a name fits several, and writes nothing", async () => {
    const { call } = setUp();
    await expect(call({ key: "coding-model", value: "gpt 6" })).rejects.toThrow(/Nothing was written[\s\S]*openai\/gpt-6-astra[\s\S]*openai\/gpt-6-luna/);
    expect(() => readFileSync(join(dir, "config.turri.yaml"))).toThrow();
  });

  it("refuses what is the user's alone - conformance tests, credentials, folders past the sandbox, the sentinel - and points to /settings", async () => {
    const { call } = setUp();
    for (const key of [
      "conformance-tests",
      "agent-env.vars",
      "toolchains",
      "sentinel",
      "rules-off",
      "experimental.minimal",
      "experimental.agent-testing",
      "ledger-keep",
    ]) {
      await expect(call({ key, value: "true" })).rejects.toThrow(`/settings ${key}`);
    }
    expect(() => readFileSync(join(dir, "config.turri.yaml"))).toThrow();
  });

  it("writes into a module's own file when one is named, and refuses there what is the whole project's", async () => {
    writeFileSync(join(dir, "config.turri.yaml"), "review: true\n");
    const { call } = setUp();
    const said = await call({ key: "unittests-script", value: "test_scripts/run_unittests_python.sh", module: "backend.plain" });
    expect(readFileSync(join(dir, "config.turri.backend.yaml"), "utf8")).toBe("unittests-script: test_scripts/run_unittests_python.sh\n");
    expect(said).toContain("written to config.turri.backend.yaml");
    expect(said).toContain("backend.plain and every module built on it");
    await expect(call({ key: "parallel-jobs", value: "2", module: "backend" })).rejects.toThrow("the whole project's");
  });

  it("keeps a path inside the project", async () => {
    const { call } = setUp();
    await expect(call({ key: "base-folder", value: "../elsewhere" })).rejects.toThrow("inside the project");
    await expect(call({ key: "base-folder", value: "/etc" })).rejects.toThrow("inside the project");
  });

  it("says every setting and what each module's file sets over it, or one setting and what it takes", async () => {
    writeFileSync(join(dir, "config.turri.yaml"), "review: false\n");
    writeFileSync(join(dir, "config.turri.frontend.yaml"), "coding-model: openai/gpt-6-luna\n");
    const { call } = setUp();
    const all = await call({});
    expect(all).toContain("review: false");
    expect(all).toContain("conformance-tests: (unset - false) - the user's to change");
    expect(all).toContain("config.turri.frontend.yaml, over it for frontend.plain and the modules built on it: coding-model: openai/gpt-6-luna");
    const one = await call({ key: "coding-model" });
    expect(one).toContain("config.turri.yaml: unset; config.turri.frontend.yaml: openai/gpt-6-luna.");
  });
});

describe("the job registry's slots", () => {
  it("starts the pulses waiting for a slot once there are more slots", async () => {
    const jobs = createJobRegistry({ maxRunning: 1 });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    jobs.start({ kind: "regenerate", summary: "a", lanes: ["a"], run: async () => (await gate, { report: "" }) });
    const second = jobs.start({ kind: "regenerate", summary: "b", lanes: ["b"], run: async () => ({ report: "" }) });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(jobs.get(second.id)!.status).toBe("queued");
    jobs.setMaxRunning(2);
    await jobs.wait(second.id);
    expect(jobs.get(second.id)!.status).toBe("succeeded");
    release();
  });
});
