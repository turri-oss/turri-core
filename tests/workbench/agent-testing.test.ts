import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { testPlainFile, writePlain, writeTestScripts, writeThroughBash } from "../support/index.ts";

type Tool = { name: string; parameters: { required?: string[] }; execute: (...args: unknown[]) => Promise<unknown> };
type Session = { role: string; task: string; customTools: Tool[]; tools: string[]; checkEnvironment?: unknown; prompts: string[] };
const agents: Session[] = [];
let reports: Array<number | "missing" | "blocked">;
let requestFix = false;
let runSuites: ((session: Session) => Promise<number>) | undefined;
vi.mock("../../src/agent/pi.ts", async (original) => ({
  ...(await original<typeof import("../../src/agent/pi.ts")>()),
  createExecutor: async (opts: Session) => {
    const session = { ...opts, prompts: [] as string[], dispose() {} };
    agents.push(session);
    return session;
  },
  ask: async (session: Session, prompt: string, _delta: unknown, turn?: { onlyTools?: string[] }) => {
    const tool = (name: string) => session.customTools.find((t) => t.name === name)!;
    if (session.role === "reviewer" || session.role === "test-reviewer") {
      const problems = requestFix ? [{ kind: "bad", what: "Check the output.", blocking: true }] : [];
      requestFix = false;
      await tool("submit_review").execute("id", { pass: !problems.length, problems });
      return "Reviewed";
    }
    if (turn?.onlyTools?.includes("update_notes")) return "No notes";
    if (runSuites) {
      session.prompts.push(prompt);
      const bugs_found = await runSuites(session);
      await tool("submit_work").execute("id", { summary: "Ran both suites", changes: [], bugs_found });
      return "Submitted";
    }
    const coding = session.role === "coding";
    if (!session.prompts.length) {
      const files = { tools: session.customTools };
      const write = (path: string, content: string) =>
        tool("write") ? tool("write").execute("id", { path, content }) : writeThroughBash(files, path, content);
      if (coding) await write("app.py", "print(1)\n");
      await write(
        "test_app.py",
        (coding ? "" : "# conformance tests of app:print-one\n# conformance scenario prints of app:print-one\n") + "def test_print(): assert True\n",
      );
    }
    const count = reports[session.prompts.length];
    session.prompts.push(prompt);
    if (count === "missing") return "All good";
    if (count === undefined) throw new Error(`Unexpected ${session.role} turn: ${prompt.slice(0, 90)}`);
    await tool("submit_work").execute("id", {
      summary: "Ran all tests",
      changes: [],
      bugs_found: count === "blocked" ? 0 : count,
      ...(count === "blocked" && { testing_blocked: "runner unavailable" }),
    });
    return "Submitted";
  },
}));
const { runWork } = await import("../../src/pulses/work.ts");
const { createWorkLoop } = await import("../../src/pulses/loop.ts");
const { createJobRegistry } = await import("../../src/pulses/jobs.ts");
const { regeneratePlainDiff } = await import("../../src/regenerate/regenerate.ts");
const { regenerateConformanceTests } = await import("../../src/conformance/conformance.ts");
const { createWorkLedger } = await import("../../src/workbench/submit-work.ts");
const cwd = process.cwd();
let root: string;
let plainFile: string;
beforeEach(() => {
  agents.length = 0;
  root = realpathSync(mkdtempSync(join(tmpdir(), "turri-agent-tests-")));
  process.chdir(root);
  plainFile = join(root, "app.plain");
  writePlain(
    root,
    "app.plain",
    "***implementation reqs***\n\n- Python.\n\n***test reqs***\n\n- Use Python.\n\n***functional specs***\n\n# print-one\nPrint one.\n",
  );
  mkdirSync(join(root, "tests", "app"), { recursive: true });
  writeFileSync(join(root, "tests", "app", "print-one.plain"), testPlainFile("app", "print-one", { conformance: ["# prints\nThe output is 1."] }));
  reports = [2, 1, 0];
  requestFix = false;
  runSuites = undefined;
});
afterEach(() => {
  process.chdir(cwd);
  rmSync(root, { recursive: true, force: true });
});

it.each([false, true])(
  "keeps each agent for repeated full testing rounds and review (minimal: %s)",
  async (minimal) => {
    writeFileSync(join(root, "config.turri.yaml"), `experimental:\n  minimal: ${minimal}\n  agent-testing: true\nreview: true\nconformance-tests: true\n`);
    if (minimal) writeTestScripts(root, { unit: "echo NEVER_RUN; exit 1", conformance: "echo NEVER_RUN; exit 1" });
    const jobs = createJobRegistry({ retries: 0 });
    const loop = createWorkLoop({ registry: jobs, cwd: root, planner: false });
    const run = await runWork({ loop, jobs, onFinish: () => () => {} }, "regenerate", { plainFile });
    const result = await run.done;
    expect(result.jobs.map((j) => j.error)).toEqual([undefined, undefined]);
    expect(result.status).toBe("completed");
    expect(agents.map((a) => a.role)).toEqual(["coding", "conformance", "test-reviewer"]);
    for (const a of agents) {
      expect(a.tools).not.toContain("can_it_fail");
      if (a.role.endsWith("reviewer")) continue;
      expect(a.checkEnvironment).toBeUndefined();
      expect(a.tools).not.toContain("run_unit_tests");
      expect(a.tools).not.toContain("run_conformance_tests");
      expect(a.task).not.toMatch(/NEVER_RUN|run_unit_tests|run_conformance_tests|<script kind=/);
      expect(a.customTools.find((t) => t.name === "submit_work")?.parameters.required).toContain("bugs_found");
      expect(a.prompts).toHaveLength(3);
      expect(a.prompts[1]).toBe(a.prompts[2]);
      expect(a.task).toContain(a.prompts[1]!);
      expect(a.prompts[1]).toContain("entire unit suite");
      expect(a.prompts[1]?.includes("entire conformance suite")).toBe(a.role === "conformance");
    }
  },
  30000,
);

it("does not accept prose, a stale submission or a blocked zero and rolls the work back", async () => {
  writeFileSync(join(root, "config.turri.yaml"), "experimental:\n  agent-testing: true\nreview: false\n");
  reports = [1, "missing", "blocked"];
  const result = await regeneratePlainDiff({ plainFile, applied: "already applied", diff: "+Print one." });
  expect(result.passed).toBe(false);
  expect(agents[0]?.prompts).toHaveLength(3);
  expect(existsSync(join(result.buildDir, "app.py"))).toBe(false);
});

it("cannot reuse the clean report from before a review correction", async () => {
  writeFileSync(join(root, "config.turri.yaml"), "experimental:\n  minimal: true\n  agent-testing: true\nreview: true\n");
  reports = [0, "missing", "missing", 1, 0];
  requestFix = true;
  const result = await regeneratePlainDiff({ plainFile, applied: "already applied", diff: "+Print one." });
  expect(result.passed).toBe(true);
  expect(agents[0]?.prompts.slice(-2)).toEqual([expect.stringContaining("bugs_found"), expect.stringContaining("bugs_found")]);
  expect(agents.find((a) => a.role === "reviewer")?.tools).not.toContain("can_it_fail");
});

it("stops at the conformance round limit without accepting the last positive count", async () => {
  writeFileSync(join(root, "config.turri.yaml"), "experimental:\n  agent-testing: true\nconformance-tests: true\nreview: false\n");
  const buildDir = join(root, "plain_modules", "app", "code");
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(join(buildDir, "app.py"), "print(1)\n");
  const result = await regenerateConformanceTests({ plainFile, buildDir, funcId: "print-one", maxRounds: 2 });
  expect(result.passed).toBe(false);
  expect(agents[0]?.prompts).toHaveLength(2);
  expect(existsSync(join(result.conformanceDir, "test_app.py"))).toBe(false);
});

it.each([false, true])(
  "runs both suites from sibling folders and repairs code through the conformance shell (minimal: %s)",
  async (minimal) => {
    writeFileSync(join(root, "config.turri.yaml"), `experimental:\n  minimal: ${minimal}\n  agent-testing: true\nconformance-tests: true\nreview: false\n`);
    const buildDir = join(root, "plain_modules", "app", "code");
    mkdirSync(buildDir, { recursive: true });
    writeFileSync(join(buildDir, "app.py"), "print(2)\n");
    writeFileSync(
      join(buildDir, "test_unit.py"),
      `import unittest, subprocess, sys
class Unit(unittest.TestCase):
    def test_numeric_output(self):
        self.assertTrue(subprocess.check_output([sys.executable, 'app.py']).strip().isdigit())
`,
    );
    const suite = `# conformance tests of app:print-one
import unittest, subprocess, sys
class Suite(unittest.TestCase):
    # conformance scenario prints of app:print-one
    def test_prints_one(self):
        self.assertEqual(subprocess.check_output([sys.executable, 'app.py']).strip(), b'1')
`;
    const results: number[] = [];
    runSuites = async (agent) => {
      expect(agent.role).toBe("conformance");
      const bash = agent.customTools.find((tool) => tool.name === "bash")!;
      const run = async (command: string) => {
        const reply = (await bash.execute("id", { command })) as { content: { text: string }[] };
        return reply.content.map((part) => part.text).join("\n");
      };
      if (!results.length) await run(`cat > test_external.py <<'PY'\n${suite}PY`);
      const check = async () => {
        const unit = await run("cd ../code && python3 -B -m unittest discover -v");
        expect(unit).toContain("test_numeric_output");
        expect(unit).toContain("OK");
        const external = await run('cd ../code && { python3 -B -m unittest discover -v -s ../tests; echo "suite status: $?"; }');
        expect(external).toContain("test_prints_one");
        if (external.includes("suite status: 1")) {
          expect(external).toContain("AssertionError: b'2' != b'1'");
          return 1;
        }
        expect(external).toContain("suite status: 0");
        return 0;
      };
      const bugs = await check();
      results.push(bugs);
      if (bugs) {
        await run(`echo 'print(1)' > ../code/app.py`);
        expect(await check()).toBe(0);
      }
      return bugs;
    };
    const outcome = await regenerateConformanceTests({ plainFile, buildDir, funcId: "print-one", maxRounds: 3 });
    expect(outcome.passed).toBe(true);
    expect(results).toEqual([1, 0]);
    expect(agents).toHaveLength(1);
    expect(readFileSync(join(buildDir, "app.py"), "utf8").trim()).toBe("print(1)");
    expect(readFileSync(join(root, "plain_modules", "app", "tests", "test_external.py"), "utf8")).toBe(suite);
    expect(existsSync(join(buildDir, "test_external.py"))).toBe(false);
  },
  30000,
);

it("requires a non-negative integer only in agent testing mode", async () => {
  const ledger = createWorkLedger(true);
  for (const bugs_found of [undefined, -1, 1.5, "0"])
    await expect(ledger.tool.execute("id", { summary: "Done", changes: [], bugs_found }, undefined, undefined, {} as never)).rejects.toThrow("bugs_found");
  expect(ledger.count()).toBe(0);
  expect(createWorkLedger().tool.parameters).not.toHaveProperty("properties.bugs_found");
});
