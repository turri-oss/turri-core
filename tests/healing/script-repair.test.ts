import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface StubSession {
  tools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }>;
  task?: string;
  system?: string;
  role?: string;
  model?: string;
}

/** What the stub agent does on its first turn. */
let agent: (session: StubSession) => Promise<void> = async () => {};
const opened: StubSession[] = [];
const asked: string[] = [];

vi.mock("../../src/agent/pi.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/agent/pi.ts")>();
  return {
    ...actual,
    createExecutor: vi.fn(async (opts: { customTools: StubSession["tools"]; task?: string; system?: string; role?: string; model?: string }) => {
      const session: StubSession & { dispose(): void } = {
        tools: opts.customTools,
        task: opts.task,
        system: opts.system,
        role: opts.role,
        model: opts.model,
        dispose() {},
      };
      opened.push(session);
      return session;
    }),
    ask: vi.fn(async (session: StubSession, given: string) => {
      asked.push(given);
      if (given === actual.BEGIN) await agent(session);
      return "Done.";
    }),
  };
});

const { repairTestingScript } = await import("../../src/healing/script-repair.ts");
const { PACKAGE_ROOT } = await import("../../src/system/environment.ts");
const { formatPrompt } = await import("../../src/prompts/prompts.ts");

const BROKEN = '#!/usr/bin/env bash\n.venv/bin/python -m isort --isolated --check-only "$2" || CHECKS=1\n';
const FIXED = '#!/usr/bin/env bash\n.venv/bin/python -m isort --check-only "$2" || CHECKS=1\n';
const FINDING =
  "What happened: the static checks failed on every run: isort: error: unrecognized arguments: --isolated\nTo fix - in the project's testing scripts:\n  1. Take --isolated off the isort line.";

let project: string;
const script = () => join(project, "test_scripts", "run_conformance_tests_python.sh");
const tool = (session: StubSession, name: string) => session.tools.find((each) => each.name === name)!;
const submit = (session: StubSession, fixed: boolean) =>
  tool(session, "submit_script_repair").execute("id", {
    fixed,
    what_was_wrong: "isort takes no --isolated",
    what_changed: fixed ? "took --isolated off the isort line; isort --help has no such flag" : "",
  });

const repair = () =>
  repairTestingScript({
    job: { id: "ae695651", summary: "source.plain ***plain diff conformance" },
    fault: { why: FINDING },
    projectDir: project,
    harnessDir: PACKAGE_ROOT,
    model: "amazon-bedrock/eu.anthropic.claude-opus-5-5:medium",
  });

describe("repairing a testing script a pulse stopped on", () => {
  beforeEach(() => {
    project = realpathSync(mkdtempSync(join(tmpdir(), "turri-script-repair-")));
    mkdirSync(join(project, "test_scripts"));
    mkdirSync(join(project, "plain_modules", "source", "code"), { recursive: true });
    writeFileSync(join(project, "config.turri.yaml"), "module: source.plain\nconformance-tests: true\n");
    writeFileSync(script(), BROKEN);
    opened.length = 0;
    asked.length = 0;
  });
  afterEach(() => {
    agent = async () => {};
    rmSync(project, { recursive: true, force: true });
  });

  it("fixes the script and says which files changed - as the files show it, not as the agent says", async () => {
    agent = async (session) => {
      await tool(session, "write").execute("id", { path: script(), content: FIXED });
      await submit(session, true);
    };
    const repaired = await repair();
    expect(repaired).toEqual({
      files: ["test_scripts/run_conformance_tests_python.sh"],
      wrong: "isort takes no --isolated",
      change: "took --isolated off the isort line; isort --help has no such flag",
    });
    expect(readFileSync(script(), "utf8")).toBe(FIXED);
  });

  it("is an agent of its own on the main chat model, given what is wrong and the skill that writes the script as its rules", async () => {
    agent = async (session) => void (await submit(session, false));
    await repairTestingScript({
      job: { id: "ae695651", summary: "source.plain ***plain diff conformance" },
      fault: { why: FINDING, kind: "conformance", script: script() },
      projectDir: project,
      harnessDir: PACKAGE_ROOT,
      model: "amazon-bedrock/eu.anthropic.claude-opus-5-5:medium",
    });
    const [session] = opened;
    expect(session!.role).toBe("chat");
    expect(session!.model).toBe("amazon-bedrock/eu.anthropic.claude-opus-5-5:medium");
    expect(session!.task).toContain("Take --isolated off the isort line.");
    expect(session!.task).toContain(script());
    // The skill, whole, as its rules - the conformance one alone, for a conformance script.
    expect(session!.system).toContain('<skill name="implement-conformance-testing-script"');
    expect(session!.system).toContain("### Static checks of the tests");
    expect(session!.system).not.toContain('<skill name="implement-unit-testing-script"');
    expect(session!.tools.map((each) => each.name).sort()).toEqual([
      "bash",
      "edit",
      "find",
      "grep",
      "ls",
      "read",
      "read_output",
      "submit_script_repair",
      "write",
    ]);
  });

  it("is given both skills when it is not known which script is at fault", async () => {
    agent = async (session) => void (await submit(session, false));
    await repair();
    expect(opened[0]!.system).toContain('<skill name="implement-unit-testing-script"');
    expect(opened[0]!.system).toContain('<skill name="implement-conformance-testing-script"');
  });

  it("puts back what it changed when it says the script was not at fault", async () => {
    agent = async (session) => {
      await tool(session, "write").execute("id", { path: script(), content: FIXED });
      await submit(session, false);
    };
    expect(await repair()).toBeUndefined();
    expect(readFileSync(script(), "utf8")).toBe(BROKEN);
  });

  it("repairs nothing when it changed nothing, whatever it says", async () => {
    agent = async (session) => void (await submit(session, true));
    expect(await repair()).toBeUndefined();
  });

  it("writes only the project's tooling - not the code, the tests or the ***plain", async () => {
    let refused = 0;
    agent = async (session) => {
      for (const path of [join(project, "plain_modules", "source", "code", "main.py"), join(project, "source.plain")]) {
        await tool(session, "write")
          .execute("id", { path, content: "x" })
          .catch(() => (refused += 1));
      }
      await submit(session, false);
    };
    await repair();
    expect(refused).toBe(2);
    expect(existsSync(join(project, "plain_modules", "source", "code", "main.py"))).toBe(false);
    expect(existsSync(join(project, "source.plain"))).toBe(false);
  });

  it("is asked once more for its result when its turn ends without one", async () => {
    expect(await repair()).toBeUndefined();
    expect(asked.at(-1)).toBe(formatPrompt("regenerate/script-repair-no-result"));
  });
});
