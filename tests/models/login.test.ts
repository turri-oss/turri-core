import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { projectModels } from "../../src/project/config-models.ts";
import { readProjectConfig } from "../../src/project/config.ts";
import { initConfig, quickStartConfig } from "../../src/models/init-config.ts";
import { registerLogin, type LoginCommandOptions } from "../../src/chat/login-command.ts";
import { askLogin, loginContext, type LoginChoice, type LoginQuestions } from "../../src/models/login.ts";
import type { ModelCatalogue } from "../../src/models/model-check.ts";
import { signInState, type SignInSource } from "../../src/models/sign-in.ts";

// pi's catalogue from a folder of the test's own, and the global config in one too: never the person's.
let agentDir: string;
let saved: { agent?: string; home?: string };
beforeAll(() => {
  agentDir = mkdtempSync(join(tmpdir(), "turri-login-pi-"));
  saved = {
    ...(process.env.PI_CODING_AGENT_DIR !== undefined ? { agent: process.env.PI_CODING_AGENT_DIR } : {}),
    ...(process.env.TURRI_HOME !== undefined ? { home: process.env.TURRI_HOME } : {}),
  };
  process.env.PI_CODING_AGENT_DIR = agentDir;
});
afterAll(() => {
  if (saved.agent === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = saved.agent;
  if (saved.home === undefined) delete process.env.TURRI_HOME;
  else process.env.TURRI_HOME = saved.home;
  rmSync(agentDir, { recursive: true, force: true });
});

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "turri-login-")));
  process.env.TURRI_HOME = join(dir, "home");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const noCatalogue = async (): Promise<ModelCatalogue> => {
  throw new Error("no question here needs pi's catalogue");
};

/** A global config naming both models. */
function writeGlobal(harness: string, coding: string): void {
  mkdirSync(process.env.TURRI_HOME!, { recursive: true });
  writeFileSync(join(process.env.TURRI_HOME!, "config.turri.yaml"), `harness-model: ${harness}:high\ncoding-model: ${coding}:low\n`);
}

/** Questions answered by the label each one is to pick, in order - every question put recorded. */
function answering(...picks: string[]): LoginQuestions & { asked: Array<{ question: string; choices: LoginChoice[] }> } {
  const asked: Array<{ question: string; choices: LoginChoice[] }> = [];
  return {
    asked,
    async choose(question, choices) {
      asked.push({ question, choices });
      const pick = picks.shift();
      if (pick === undefined) return undefined;
      const at = choices.findIndex((choice) => choice.label.startsWith(pick));
      if (at === -1) throw new Error(`no choice ${pick} in ${choices.map((choice) => choice.label).join(", ")}`);
      return at;
    },
  };
}

describe("login's questions", () => {
  it("offers the global config's models first, and takes them as the project's own choice to follow", async () => {
    writeGlobal("openai/gpt-6-astra", "openai/gpt-6-luna");
    const ask = answering("Your global models");
    const answer = await askLogin(ask, {}, loginContext(dir, { catalogue: noCatalogue }));
    expect(answer).toEqual({ fromGlobal: true, models: { harness: "openai/gpt-6-astra", coding: "openai/gpt-6-luna" } });
    expect(ask.asked[0]!.choices[0]!.detail).toContain("openai/gpt-6-astra to talk to, openai/gpt-6-luna to code");
  });

  it("asks which vendor even with a global config, and leaves the global pair out once a vendor is given", async () => {
    writeGlobal("openai/gpt-6-astra", "openai/gpt-6-luna");
    expect(await askLogin(answering("Anthropic"), {}, loginContext(dir, { catalogue: noCatalogue }))).toEqual({ vendor: "anthropic" });
    const ask = answering();
    expect(await askLogin(ask, { vendor: "google" }, loginContext(dir, { catalogue: noCatalogue }))).toEqual({ vendor: "google" });
    expect(ask.asked).toEqual([]);
  });

  it("offers to keep the models a config names already, and asks for others when they are not kept", async () => {
    writeFileSync(join(dir, "config.turri.yaml"), quickStartConfig("anthropic"));
    const context = loginContext(dir, { catalogue: noCatalogue });
    expect(await askLogin(answering("Keep them"), {}, context)).toEqual({
      keep: true,
      models: { harness: "anthropic/claude-opus-5-5", coding: "anthropic/claude-haiku-5-5" },
    });
    const ask = answering("Choose other models", "Google");
    expect(await askLogin(ask, {}, context)).toEqual({ vendor: "google" });
    expect(ask.asked.map((entry) => entry.question)).toEqual(["This config already names its models. Keep them?", "Which models do you use?"]);
  });

  it("chooses nothing when a question is left", async () => {
    expect(await askLogin(answering(), {}, loginContext(dir, { catalogue: noCatalogue }))).toBeUndefined();
  });
});

describe("initConfig with the global config's models", () => {
  it("takes the models out of an existing file, keeping every other setting, so it follows the global config", async () => {
    writeGlobal("openai/gpt-6-astra", "openai/gpt-6-luna");
    writeFileSync(join(dir, "config.turri.yaml"), quickStartConfig("anthropic").replace("review: false", "review: true"));
    const result = await initConfig(dir, { models: { harness: "openai/gpt-6-astra", coding: "openai/gpt-6-luna" }, modelsFromGlobal: true });
    expect(result.written).toBe(true);
    const text = readFileSync(join(dir, "config.turri.yaml"), "utf8");
    expect(text).not.toMatch(/^harness-model:/m);
    expect(text).not.toMatch(/^coding-model:/m);
    expect(text).toContain("\nreview: true\n");
    expect(projectModels(readProjectConfig(dir)).harness?.model).toBe("openai/gpt-6-astra");
    expect(result.parts?.signIn).toBe("");
  });
});

/** pi's providers as /login reads them: OpenAI with a ChatGPT sign-in and an API key, Google with a key alone. */
const PROVIDERS: Record<string, SignInSourceProvider> = {
  openai: {
    name: "OpenAI",
    auth: { oauth: { name: "OpenAI (ChatGPT subscription)", loginLabel: "Sign in with ChatGPT" }, apiKey: { name: "OpenAI API key", login: () => undefined } },
  },
  anthropic: { name: "Anthropic", auth: { oauth: { name: "Anthropic (Claude Pro/Max)" }, apiKey: { name: "Anthropic API key", login: () => undefined } } },
  google: { name: "Google", auth: { apiKey: { name: "Gemini API key", login: () => undefined } } },
};
type SignInSourceProvider = NonNullable<ReturnType<SignInSource["getProvider"]>>;

/** A source with these providers, signed in as `status` says. */
const source = (status: Record<string, { configured: boolean; source?: string; label?: string }>): SignInSource => ({
  getProvider: (id) => PROVIDERS[id],
  getProviderAuthStatus: (id) => status[id] ?? { configured: false },
});

describe("how a provider is signed in to", () => {
  it("names the shell's key in use, and offers the account and a key pasted instead", () => {
    const state = signInState(source({ openai: { configured: true, source: "environment", label: "OPENAI_API_KEY" } }), "openai", false, {});
    expect(state.how).toBe("OPENAI_API_KEY, set in your shell");
    expect(state.others.map((way) => way.label)).toEqual(["Sign in with ChatGPT", "Paste an API key"]);
  });

  it("offers the shell's key again once pi keeps a sign-in of its own, which wins over it", () => {
    const state = signInState(source({ openai: { configured: true, source: "stored" } }), "openai", false, { OPENAI_API_KEY: "sk-test" });
    expect(state.how).toBe("an API key you gave pi, which it keeps");
    expect(state.others.map((way) => way.label)).toEqual(["Sign in with ChatGPT", "Paste another API key", "Use OPENAI_API_KEY"]);
  });

  it("names the account in use, offering a key in its place", () => {
    const state = signInState(source({ openai: { configured: true, source: "stored" } }), "openai", true, {});
    expect(state.how).toBe("your account - OpenAI (ChatGPT subscription)");
    expect(state.others.map((way) => way.type)).toEqual(["api_key"]);
  });

  it("is signed in no way, every way offered, when pi has nothing for it", () => {
    const state = signInState(source({}), "openai", false, {});
    expect(state.how).toBeUndefined();
    expect(state.others.map((way) => way.type)).toEqual(["oauth", "api_key"]);
  });
});

/** /login on a stand-in pi: the labels picked in turn, the providers signed in to here, and what it said and opened. */
async function login(
  args: string,
  picks: string[],
  options: { signedIn?: string[]; stored?: string[]; signIn?: LoginCommandOptions["signIn"]; forgotten?: string[] } = {},
) {
  let command: { handler: (args: string, ctx: never) => Promise<void> } | undefined;
  const pi = {
    registerCommand: (name: string, given: typeof command) => {
      if (name === "login") command = given;
    },
  };
  let written = 0;
  registerLogin(pi as never, {
    cwd: dir,
    ...(options.signIn !== undefined ? { signIn: options.signIn } : {}),
    forget: async (provider) => void options.forgotten?.push(provider),
    modelsWritten: async () => {
      written += 1;
      return "The conversation runs on the new harness-model now.";
    },
  });
  const said: string[] = [];
  const ctx = {
    hasUI: true,
    modelRegistry: {
      getProviderAuthStatus: (provider: string) =>
        (options.stored ?? []).includes(provider)
          ? { configured: true, source: "stored" }
          : (options.signedIn ?? []).includes(provider)
            ? { configured: true, source: "environment", label: `${provider.toUpperCase()}_API_KEY` }
            : { configured: false },
      getProvider: (provider: string) => PROVIDERS[provider],
      getAll: () => [],
      isUsingOAuth: () => false,
      refresh: async () => undefined,
    },
    ui: {
      notify: (message: string) => said.push(message),
      select: async (_title: string, lines: string[]) => {
        const pick = picks.shift();
        return pick === undefined ? undefined : lines.find((line) => line.startsWith(pick));
      },
      input: async () => undefined,
    },
  };
  await command!.handler(args, ctx as never);
  return { said, written: () => written };
}

describe("/login in the chat", () => {
  it("writes the vendor's models, puts the chats on them, and opens the sign-in of the first provider not signed in to - naming the rest", async () => {
    const opened: string[] = [];
    const run = await login("", ["Other"], { signIn: (provider) => (opened.push(provider), true) });
    expect(projectModels(readProjectConfig(dir)).harness?.model).toBe("anthropic/claude-opus-5-5");
    expect(run.written()).toBe(1);
    expect(opened).toEqual(["anthropic"]);
    expect(run.said.join("\n")).toContain("Wrote");
    expect(run.said.join("\n")).toContain("/login google");
  });

  it("keeps the models a config names, writing nothing, and says how their providers are signed in to - kept as they are", async () => {
    writeFileSync(join(dir, "config.turri.yaml"), quickStartConfig("anthropic"));
    const before = readFileSync(join(dir, "config.turri.yaml"), "utf8");
    const opened: string[] = [];
    const run = await login("", ["Keep them", "Keep it"], { signedIn: ["anthropic"], signIn: (provider) => (opened.push(provider), true) });
    expect(readFileSync(join(dir, "config.turri.yaml"), "utf8")).toBe(before);
    expect(run.written()).toBe(0);
    expect(opened).toEqual([]);
    expect(run.said).toEqual(["Anthropic: signed in with ANTHROPIC_API_KEY, set in your shell."]);
  });

  it("switches a provider signed in with the shell's key to another way, in the front end's sign-in", async () => {
    writeFileSync(join(dir, "config.turri.yaml"), quickStartConfig("openai"));
    const opened: string[] = [];
    const run = await login("", ["Keep them", "Sign in another way"], { signedIn: ["openai"], signIn: (provider) => (opened.push(provider), true) });
    expect(run.said).toEqual(["OpenAI: signed in with OPENAI_API_KEY, set in your shell."]);
    expect(opened).toEqual(["openai"]);
  });

  it("goes back to the shell's key, forgetting the sign-in pi keeps, when asked", async () => {
    const shell = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "sk-test";
    try {
      const forgotten: string[] = [];
      const run = await login("openai", ["Use OPENAI_API_KEY"], { stored: ["openai"], forgotten, signIn: () => true });
      expect(forgotten).toEqual(["openai"]);
      expect(run.said.at(-1)).toBe("OpenAI: OPENAI_API_KEY from your shell is used now.");
    } finally {
      if (shell === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = shell;
    }
  });

  it("says how to sign in where the front end has no sign-in of its own", async () => {
    const run = await login("", ["Anthropic"]);
    expect(run.said.join("\n")).toContain("export ANTHROPIC_API_KEY=");
    // Still signed out: the chats go on the models all the same, and the chat says itself why it cannot send.
    expect(run.written()).toBe(1);
  });

  it("signs in to the provider named, asking nothing about the models", async () => {
    const opened: string[] = [];
    const run = await login("openai", [], { signIn: (provider) => (opened.push(provider), true) });
    expect(opened).toEqual(["openai"]);
    expect(run.said).toEqual([]);
    expect((await login("openai", [])).said).toEqual(["To sign in to OpenAI, set OPENAI_API_KEY, or /login in turri."]);
  });
});
