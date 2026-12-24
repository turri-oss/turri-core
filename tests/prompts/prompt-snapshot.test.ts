import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What the model reads from turri - each chat's system prompt and the tools it is given - in a terminal's chats and a
 * host's, written out as files. A change to any of it shows as a diff of those files, to be meant or not: the snapshot
 * is the record of what an agent was told, kept while the session's interface is reshaped around it.
 */

vi.mock("../../src/healing/diagnose.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/healing/diagnose.ts")>()),
  diagnoseFailure: async () => undefined,
}));

// What the model is told of this machine is the machine's own: the snapshot is of one with Seatbelt up and every
// language of the standard library installed, whichever machine - CI's Linux among them - runs it.
vi.mock("../../src/sandbox/os-sandbox.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/sandbox/os-sandbox.ts")>()),
  sandboxAvailable: () => ({ kind: "seatbelt" }),
}));
vi.mock("../../src/prompts/toolchains-prompt.ts", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../src/prompts/toolchains-prompt.ts")>();
  return { ...mod, toolchainsBlock: () => mod.toolchainsBlock(() => true) };
});

const { createTurriCore, chatRulesBlock } = await import("../../src/chat/extension.ts");
const { PACKAGE_ROOT } = await import("../../src/system/environment.ts");

let project: string;
let before: string;
beforeEach(() => {
  project = realpathSync(mkdtempSync(join(tmpdir(), "turri-prompts-")));
  writeFileSync(join(project, "config.turri.yaml"), "conformance-tests: false\n");
  before = process.cwd();
  process.chdir(project);
});
afterEach(() => {
  process.chdir(before);
  rmSync(project, { recursive: true, force: true });
});

type Handler = (event: unknown, ctx: unknown) => unknown;
type Tool = { name: string; label?: string; description?: string; promptSnippet?: string; promptGuidelines?: unknown; parameters?: unknown };

/** pi as a chat's extension is built into it: the tools and handlers kept, nothing else done. */
function recordingPi() {
  const tools = new Map<string, Tool>();
  const handlers = new Map<string, Handler[]>();
  const pi = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (key === "registerTool") return (tool: Tool) => void tools.set(tool.name, tool);
        if (key === "on") return (event: string, handler: Handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]);
        return () => undefined;
      },
    },
  ) as never;
  return { pi, tools, handlers };
}

const contextOf = () => ({
  hasUI: true,
  cwd: project,
  model: undefined,
  sessionManager: { getBranch: () => [], getEntries: () => [] },
  ui: { notify: () => {}, setWorkingMessage: () => {} },
});

/** The text with what differs between machines and runs put as names: the project, turri's folder, the home folder. */
function normalised(text: string): string {
  return text
    .replaceAll(chatRulesBlock(), "<the ***plain rules>")
    .replaceAll(project, "<project>")
    .replaceAll(PACKAGE_ROOT, "<turri-core>")
    .replaceAll(PACKAGE_ROOT.replaceAll("\\", "/"), "<turri-core>")
    .replaceAll(homedir(), "<home>");
}

/** The system prompt a turn of the chat is sent, as pi asks each before_agent_start handler in turn. */
async function systemPromptOf(handlers: Map<string, Handler[]>, options: { capture?: boolean; branch?: unknown[]; tools?: string[] } = {}): Promise<string> {
  const event = {
    systemPrompt: "<pi's own system prompt>",
    systemPromptOptions: { skills: [] as unknown[], selectedTools: options.tools ?? ["read", "bash", "write", "edit"] },
    ...(options.capture ? { messageType: "custom", message: { customType: "turri_capture" } } : { messageType: "user" }),
  };
  const ctx = { ...contextOf(), sessionManager: { getBranch: () => options.branch ?? [], getEntries: () => options.branch ?? [] } };
  for (const handler of handlers.get("before_agent_start") ?? []) {
    const result = (await handler(event, ctx)) as { systemPrompt?: string } | undefined;
    if (result?.systemPrompt !== undefined) event.systemPrompt = result.systemPrompt;
  }
  return event.systemPrompt;
}

function toolsText(tools: Map<string, Tool>): string {
  return [...tools.values()]
    .map((tool) =>
      JSON.stringify(
        {
          name: tool.name,
          label: tool.label,
          description: tool.description,
          promptSnippet: tool.promptSnippet,
          promptGuidelines: tool.promptGuidelines,
          parameters: tool.parameters,
        },
        null,
        2,
      ),
    )
    .join("\n");
}

/** The terminal's own words for where the person watches the work - what turri's CLI says as its surface. */
const TERMINAL_SURFACE = [
  "regen is the side panel (ctrl+h): the memento with each functionality and item marked built, regenerating, planned or",
  "waiting - and behind it the pulses (/pulses), every pulse regenerating, planned and finished. Say regen, lowercase. It",
  "was the regeneration, the job queue, or the job panel. Finished pulses, the sentinel's conclusions and its notices go",
  "to the notification centre (/notifications).",
].join("\n");

/** Two front ends: the terminal's, and a host's - each with its own words, each showing pulse ends and notices itself. */
const SHAPES = {
  terminal: { host: { surface: TERMINAL_SURFACE, pulseEndsShown: true, noticesShown: true } },
  host: { host: { surface: "<the host's own words for its views>", pulseEndsShown: true, noticesShown: true } },
} as const;

describe("what the model reads", () => {
  it("switches the person's brief live while keeping capture, the sentinel and chats without file access on full rules", async () => {
    const session = createTurriCore({ ...SHAPES.host.host, systemPrompt: (text) => `${text}\nHost instructions.` }, {});
    const chats: Array<ReturnType<typeof recordingPi>> = [];
    session.setDriver({
      create: async () => {
        const made = recordingPi();
        chats.push(made);
        await session.extension(made.pi);
      },
      dispose: async () => {},
    });
    try {
      await session.open();
      const { handlers, tools } = chats[0]!;
      const initial = await systemPromptOf(handlers);
      const declarations = toolsText(tools);
      const config = join(project, "config.turri.yaml");
      const minimal = "experimental:\n  minimal-chat: true\n";
      writeFileSync(config, minimal);
      const brief = await systemPromptOf(handlers);
      expect(brief.length).toBeLessThan(initial.length / 10);
      expect(brief).not.toContain("<plain-rules>");
      expect(brief).toContain("module-structure.md");
      expect(brief).toContain("Conformance is off");
      expect(brief).toContain(SHAPES.host.host.surface);
      expect(brief).toContain("Host instructions.");
      expect(toolsText(tools)).toBe(declarations);
      await expect(normalised(brief)).toMatchFileSnapshot("./__snapshots__/prompts/minimal-chat.prompt.txt");
      writeFileSync(config, minimal + "rules-off: [stdlib, concise-specs.md]\nconformance-tests: true\n");
      const revised = await systemPromptOf(handlers);
      expect(revised).not.toMatch(/stdlib\.md|concise-memento\.md/);
      expect(revised).toContain("Conformance is enabled");
      const capture = { type: "custom_message", customType: "turri_capture", details: { root: project, plainDir: project } };
      const done = { type: "message", message: { role: "toolResult", toolName: "submit_capture", details: { report: "report.md" } } };
      for (const options of [{ capture: true }, { branch: [capture] }, { tools: ["parse"] }]) {
        expect(await systemPromptOf(handlers, options)).toContain("<plain-rules>");
      }
      expect(await systemPromptOf(handlers, { branch: [capture, done] })).toBe(revised);
      await session.open({ hidden: true, role: "sentinel" });
      expect(await systemPromptOf(chats[1]!.handlers)).toContain("<plain-rules>");
      writeFileSync(config, "conformance-tests: false\n");
      expect(await systemPromptOf(handlers)).toBe(initial);
    } finally {
      await session.dispose();
    }
  });

  for (const [shape, { host }] of Object.entries(SHAPES)) {
    it(`in a ${shape}'s chat and its sentinel`, async () => {
      const session = createTurriCore(host, {});
      const chats: Array<ReturnType<typeof recordingPi>> = [];
      session.setDriver({
        create: async () => {
          const made = recordingPi();
          chats.push(made);
          await session.extension(made.pi);
        },
        dispose: async () => {},
      });
      try {
        await session.open();
        await session.open({ hidden: true, role: "sentinel" });
        const [person, sentinel] = chats;
        for (const [role, chat] of [
          ["chat", person!],
          ["sentinel", sentinel!],
        ] as const) {
          await expect(normalised(await systemPromptOf(chat.handlers))).toMatchFileSnapshot(`./__snapshots__/prompts/${shape}-${role}.prompt.txt`);
          await expect(normalised(toolsText(chat.tools))).toMatchFileSnapshot(`./__snapshots__/prompts/${shape}-${role}.tools.txt`);
        }
      } finally {
        await session.dispose();
      }
    });
  }
});
