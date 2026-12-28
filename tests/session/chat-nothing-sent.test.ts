import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRegistry,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTurri } from "../../src/session/session.ts";
import { type Turri, type TurriEvent } from "../../src/session/contracts.ts";

/**
 * A person's chat that cannot be on harness-model sends nothing to a model however its turn starts - typed, or a message
 * a front end sends to start one, which pi hears as no input - in pi's own AgentSession, with turri's extension in it.
 * The only provider is a stand-in that counts what it is asked; nothing reaches a network.
 */

let project: string;
let agentDir: string;
let before: string;
let asked: number;
let fetched: number;
const requests: string[] = [];
const rejection = "Validation error: This model doesn't support the image field for user messages. Remove image and try again.";
beforeEach(() => {
  requests.length = 0;
  project = realpathSync(mkdtempSync(join(tmpdir(), "turri-nothing-sent-")));
  agentDir = realpathSync(mkdtempSync(join(tmpdir(), "turri-nothing-sent-agent-")));
  before = process.cwd();
  process.chdir(project);
  asked = 0;
  fetched = 0;
  // Nothing here goes to a network: a request that tried would be counted, and fail.
  vi.stubGlobal("fetch", async () => {
    fetched += 1;
    throw new Error("no network in this test");
  });
});
afterEach(() => {
  process.chdir(before);
  vi.unstubAllGlobals();
  rmSync(project, { recursive: true, force: true });
  rmSync(agentDir, { recursive: true, force: true });
});

/** The provider the chat would reach: it answers nothing, and counts each request it is asked to send. */
const COUNTING = {
  id: "model-a",
  name: "A",
  api: "counting-api",
  provider: "counting",
  baseUrl: "counting:",
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 100_000,
  maxTokens: 1000,
} as const;
const counting = (pi: ExtensionAPI) =>
  pi.registerProvider("counting", {
    baseUrl: COUNTING.baseUrl,
    apiKey: "counted",
    api: COUNTING.api,
    streamSimple: (model, context) => {
      asked += 1;
      requests.push(JSON.stringify(context.messages));
      if (model.id === "reject-images" && asked <= 2) throw new Error(rejection);
      throw new Error("the counting provider was asked");
    },
    models: ["model-a", "model-b", "reject-images"].map((id) => ({
      id,
      name: id,
      reasoning: false,
      input: id === "reject-images" ? ["text", "image"] : ["text"],
      cost: COUNTING.cost,
      contextWindow: COUNTING.contextWindow,
      maxTokens: COUNTING.maxTokens,
    })),
  });

/** A session whose chats are pi's own AgentSessions, made as a front end makes them, on the counting provider. */
async function session(): Promise<{ turri: Turri; events: TurriEvent[]; chat: () => Promise<AgentSession> }> {
  const events: TurriEvent[] = [];
  const modelRuntime = await ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath: null, allowModelNetwork: false });
  let turri: Turri | undefined;
  turri = await createTurri({
    onEvent: (event) => events.push(event),
    frontend: {
      sessions: {
        kind: "external",
        async create() {
          const settingsManager = SettingsManager.inMemory();
          const resourceLoader = new DefaultResourceLoader({ cwd: project, agentDir, settingsManager, extensionFactories: [counting, turri!.extension] });
          await resourceLoader.reload();
          const { session } = await createAgentSession({
            cwd: project,
            agentDir,
            modelRuntime,
            settingsManager,
            resourceLoader,
            sessionManager: SessionManager.inMemory(project),
            model: COUNTING as never,
          });
          await session.bindExtensions({ mode: "print" } as never);
          return session;
        },
      },
    },
  });
  return { turri, events, chat: async () => (await turri.chats.open()).session };
}

/** The last thing the model side said in the chat: an error's text, or its words. */
function lastSaid(chat: AgentSession): string | undefined {
  const last = [...chat.messages].reverse().find((message) => message.role === "assistant") as { errorMessage?: string } | undefined;
  return last?.errorMessage;
}

it("retries an image rejection once with text and keeps the original for a different model", async () => {
  writeFileSync(join(project, "config.turri.yaml"), "sentinel: false\nharness-model: counting/reject-images\n");
  const { turri, chat } = await session();
  try {
    const current = await chat();
    const image = {
      type: "image" as const,
      mimeType: "image/png",
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    };
    await current.prompt("read the picture", { images: [image] });
    expect(requests).toHaveLength(2);
    expect(requests[0]).toContain(image.data);
    expect(requests[1]).not.toContain(image.data);
    expect(requests[1]).toContain("read the picture");
    expect(requests[1]).toContain("Image omitted");
    expect(JSON.stringify(current.messages)).toContain(image.data);
    await current.prompt("ignore the image then?");
    expect(requests).toHaveLength(3);
    expect(requests[2]).not.toContain(image.data);
    expect(fetched).toBe(0);
  } finally {
    await turri.dispose();
  }
});

describe("a person's chat that cannot be on harness-model", () => {
  it("sends nothing to any provider for a turn a front end's own message starts, and says why - nor for what is typed", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "sentinel: false\nharness-model: counting/model-z\n");
    const { turri, events, chat: open } = await session();
    try {
      const chat = await open();
      await chat.sendCustomMessage({ customType: "app_action", content: "Try it out.", display: true }, { triggerTurn: true });
      expect(asked).toBe(0);
      expect(lastSaid(chat)).toBe(
        "Nothing was sent: counting/model-z, the model this project talks to, cannot be reached - there is no model counting/model-z here - check harness-model in config.turri.yaml, or the provider's extension.",
      );
      expect(events).toContainEqual(
        expect.objectContaining({ type: "outOfReach", outOfReach: { model: "counting/model-z", provider: "counting", why: "unknown" } }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({ type: "notification", level: "error", text: expect.stringContaining("Nothing was sent: counting/model-z") }),
      );
      await chat.prompt("hello");
      expect(asked).toBe(0);
      expect(fetched).toBe(0);
    } finally {
      await turri.dispose();
    }
  });

  it("goes back to harness-model once it can be reached, and sends again", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "sentinel: false\nharness-model: counting/model-z\n");
    const { turri, chat: open } = await session();
    try {
      const chat = await open();
      await chat.sendCustomMessage({ customType: "app_action", content: "Try it out.", display: true }, { triggerTurn: true });
      expect(asked).toBe(0);
      writeFileSync(join(project, "config.turri.yaml"), "sentinel: false\nharness-model: counting/model-a\n");
      await chat.sendCustomMessage({ customType: "app_action", content: "Try it out.", display: true }, { triggerTurn: true });
      expect(asked).toBe(1);
      expect(chat.model).toMatchObject({ provider: "counting", id: "model-a" });
    } finally {
      await turri.dispose();
    }
  });
});

describe("a person's chat while the project's config does not parse", () => {
  it("sends nothing to the model pi would choose when the file names none for certain - said, and heard", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "sentinel: false\nconformance-tests: true\nconformance-tests: true\n");
    const { turri, events, chat: open } = await session();
    try {
      const chat = await open();
      await chat.prompt("hello");
      await chat.sendCustomMessage({ customType: "app_action", content: "Make the config parse.", display: true }, { triggerTurn: true });
      expect(asked).toBe(0);
      expect(fetched).toBe(0);
      const problem = "config.turri.yaml, line 3: conformance-tests is set twice";
      expect(events).toContainEqual(expect.objectContaining({ type: "outOfReach", outOfReach: { why: "config-invalid", problem } }));
      expect(lastSaid(chat)).toContain(`Nothing was sent: ${problem}`);
    } finally {
      await turri.dispose();
    }
  });

  it("runs on the harness-model the file still names once, so the chat can put the file right", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "sentinel: false\nharness-model: counting/model-b\nconformance-tests: true\nconformance-tests: true\n");
    const { turri, events, chat: open } = await session();
    try {
      const chat = await open();
      await chat.sendCustomMessage({ customType: "app_action", content: "Make the config parse.", display: true }, { triggerTurn: true });
      expect(asked).toBe(1);
      expect(chat.model).toMatchObject({ provider: "counting", id: "model-b" });
      expect(events.some((event) => event.type === "outOfReach" && event.outOfReach !== null)).toBe(false);
    } finally {
      await turri.dispose();
    }
  });

  it("goes back to the model it was on once the file parses with harness-model unset, sends again, and pi lists turri's stand-in no more", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "sentinel: false\nconformance-tests: true\nconformance-tests: true\n");
    const { turri, events, chat: open } = await session();
    try {
      const chat = await open();
      const standIn = () => new ModelRegistry(chat.modelRuntime).find("turri", "nothing-sent");
      await chat.sendCustomMessage({ customType: "app_action", content: "Make the config parse.", display: true }, { triggerTurn: true });
      expect(asked).toBe(0);
      expect(standIn()).toBeDefined();
      writeFileSync(join(project, "config.turri.yaml"), "sentinel: false\nconformance-tests: true\n");
      await chat.sendCustomMessage({ customType: "app_action", content: "Try it out.", display: true }, { triggerTurn: true });
      expect(asked).toBe(1);
      expect(chat.model).toMatchObject({ provider: "counting", id: "model-a" });
      expect(standIn()).toBeUndefined();
      expect(events.filter((event) => event.type === "outOfReach").at(-1)).toMatchObject({ outOfReach: null });
    } finally {
      await turri.dispose();
    }
  });

  it("is known as the file breaks, with no turn: the chat put on nothing, and the front end told", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "sentinel: false\n");
    const { turri, events, chat: open } = await session();
    try {
      const chat = await open();
      writeFileSync(join(project, "config.turri.yaml"), "sentinel: false\nreview: [\n");
      await vi.waitFor(
        () => expect(events).toContainEqual(expect.objectContaining({ type: "outOfReach", outOfReach: expect.objectContaining({ why: "config-invalid" }) })),
        { timeout: 5000 },
      );
      expect(chat.model).toMatchObject({ provider: "turri", id: "nothing-sent" });
      expect(asked).toBe(0);
    } finally {
      await turri.dispose();
    }
  });
});
