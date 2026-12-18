import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const executorCalls: Array<{
  cwd: string;
  system?: string;
  task?: string;
  customTools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }>;
}> = [];

vi.mock("../../src/agent/pi.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/agent/pi.ts")>();
  return {
    ...actual,
    createExecutor: vi.fn(async (opts: (typeof executorCalls)[number]) => {
      executorCalls.push(opts);
      return {
        tools: opts.customTools,
        subscribe: () => () => {},
        abort: async () => {},
        dispose: () => {},
      };
    }),
    ask: vi.fn(async (session: { tools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }> }) => {
      const submit = session.tools.find((tool) => tool.name === "submit_subagent_result");
      if (submit !== undefined) await submit.execute("c1", { result: "Captured slice." });
      const artifact = session.tools.find((tool) => tool.name === "write_artifact");
      if (artifact !== undefined) await artifact.execute("c2", { path: "write.md", content: "Script written." });
      return "done";
    }),
  };
});

const { agentsFileIn, projectAgentsBlock, projectAgentsFiles, subagentAgentsFiles } = await import("../../src/project/project-agents.ts");
const { captureBrief, prepareCapture } = await import("../../src/capture/capture.ts");
const { subagentTool } = await import("../../src/capture/subagent.ts");
const { runSkill } = await import("../../src/skills/genome.ts");

let root: string;
beforeEach(() => {
  executorCalls.length = 0;
  root = realpathSync(mkdtempSync(join(tmpdir(), "turri-project-agents-")));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("project AGENTS.md loading", () => {
  it("loads AGENTS.md from the project, capture-from, build-into and base-folder without duplicating copies or walking above the project", () => {
    writeFileSync(join(root, "AGENTS.md"), "Unrelated parent folder guidance.\n");
    const app = join(root, "dunesday");
    const plain = join(app, "plain");
    mkdirSync(join(plain, "base"), { recursive: true });
    writeFileSync(join(app, "AGENTS.md"), "# Dunesday\nRun `npm run types:relay` before Worker typechecks.\n");
    // Copied into base/ by /capture: identical content must only appear once.
    writeFileSync(join(plain, "base", "AGENTS.md"), "# Dunesday\nRun `npm run types:relay` before Worker typechecks.\n");
    writeFileSync(join(plain, "config.turri.yaml"), "capture-from: ..\nbase-folder: base\n");

    const files = projectAgentsFiles(join(plain, "plain_modules", "web", "code"));
    expect(files).toHaveLength(1);
    expect(files[0]!.content).toContain("npm run types:relay");
    expect(files[0]!.content).not.toContain("Unrelated parent");

    const block = projectAgentsBlock(files, { code: true });
    expect(block).toContain("<project-agents>");
    expect(block).toContain("npm run types:relay");
    expect(block).toContain("the specification and your task win");
  });

  it("prefers AGENTS.override.md over AGENTS.md in the same folder", () => {
    const dir = join(root, "repo");
    mkdirSync(dir);
    writeFileSync(join(dir, "AGENTS.md"), "Default instructions.\n");
    writeFileSync(join(dir, "AGENTS.override.md"), "Override instructions.\n");
    expect(agentsFileIn(dir)?.content).toBe("Override instructions.");
  });

  it("finds a git codebase's root AGENTS.md when a sub-agent is given a subfolder", async () => {
    const repo = join(root, "dunesday");
    const sub = join(repo, "src", "engine");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(repo, "AGENTS.md"), "Import Vitest helpers explicitly so `npx tsc -b` passes.\n");

    expect(subagentAgentsFiles(root, [sub]).map((file) => file.content)).toEqual(["Import Vitest helpers explicitly so `npx tsc -b` passes."]);

    const tool = subagentTool({ cwd: root, model: () => "p/m" });
    await tool.execute("id", { task: "Inspect engine.", folders: [sub] }, undefined, undefined, {} as never);
    expect(executorCalls.at(-1)?.system).toContain("Import Vitest helpers explicitly so `npx tsc -b` passes.");
  });

  it("gives AGENTS.md to cultivate skills (such as testing-script skills) run on a captured project", async () => {
    const app = join(root, "dunesday");
    const plain = join(app, "plain");
    const skillDir = join(root, "skill");
    mkdirSync(plain, { recursive: true });
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(app, "AGENTS.md"), "There is no ESLint or Prettier configured in this repository.\n");
    writeFileSync(join(plain, "config.turri.yaml"), "capture-from: ..\n");
    writeFileSync(
      join(skillDir, "SKILL.md"),
      "---\nname: test-script-skill\ndescription: Writes a script.\nallowed-tools: [read]\n---\n\n## Steps\n\n### write\n\nWrite the script.\n",
    );

    await runSkill({
      skillDir,
      cwd: plain,
      runDir: join(root, "run"),
      model: "p/m",
      report: { step: () => {}, artifact: () => {}, judge: () => {}, gate: () => {}, outcome: () => {} },
      escalate: async () => true,
    });
    expect(executorCalls.at(-1)?.system).toContain("There is no ESLint or Prettier configured in this repository.");
  });

  it("notes AGENTS.md without duplicating it when /capture runs inside the codebase, and includes it when capturing from outside", async () => {
    const app = join(root, "dunesday");
    mkdirSync(join(app, "src"), { recursive: true });
    writeFileSync(join(app, "src", "main.ts"), "export const x = 1;\n");
    writeFileSync(join(app, "AGENTS.md"), "UNIQUE_DUNESDAY_GUIDANCE:PROTOCOL_V3\n");

    const plainDir = join(app, "plain");
    const prepared = await prepareCapture({ root: app, plainDir }, { configFrom: root, harnessModel: "p/m" });

    const insideBrief = captureBrief(prepared, { unattended: false, chatCwd: plainDir });
    expect(insideBrief).toContain("which is in your context and is given automatically to your `subagent`s");
    expect(insideBrief).toContain("quick / best-first-guess / demo capture");
    expect(insideBrief).toContain("share a concise upfront overview in the chat right as you start");
    expect(insideBrief).not.toContain("UNIQUE_DUNESDAY_GUIDANCE:PROTOCOL_V3");

    const outsideBrief = captureBrief(prepared, { unattended: false, chatCwd: root });
    expect(outsideBrief).toContain("UNIQUE_DUNESDAY_GUIDANCE:PROTOCOL_V3");
  });
});
