import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { testPlainFile, writePlain, writeTestScripts, writeThroughBash } from "../support/index.ts";

type Tool = { name: string; execute: (...args: unknown[]) => Promise<unknown> };
type Session = { role: string; tools: Tool[]; task: string; system: string };
const agents: Session[] = [];
const turns: string[] = [];
const unit = "import unittest\nfrom app import value\nclass TestApp(unittest.TestCase):\n    def test_value(self):\n        self.assertEqual(value(), 1)\n";
const app = "def value():\n    return 1\nif __name__ == '__main__':\n    print(value())\n";
const suite = `# conformance tests of app:print-one
import subprocess, sys, unittest
class TestApp(unittest.TestCase):
    # conformance scenario prints of app:print-one
    def test_prints(self):
        self.assertEqual(subprocess.check_output([sys.executable, 'app.py']).strip(), b'1')
`;
vi.mock("../../src/agent/pi.ts", async (original) => ({
  ...(await original<typeof import("../../src/agent/pi.ts")>()),
  createExecutor: async (opts: { role: string; task: string; system: string; tools: string[]; customTools: Tool[]; checkEnvironment?: unknown }) => {
    if (opts.role === "coding" || opts.role === "conformance") {
      expect(opts.tools).toEqual(opts.customTools.map((t) => t.name));
      expect(opts.checkEnvironment).toBeUndefined();
    }
    const session = { role: opts.role, task: opts.task, system: opts.system, tools: opts.customTools, dispose() {} };
    agents.push(session);
    return session;
  },
  ask: async (session: Session, prompt: string) => {
    turns.push(prompt);
    const tool = (name: string) => session.tools.find((t) => t.name === name)!;
    if (session.role === "reviewer" || session.role === "test-reviewer") {
      await tool("submit_review").execute("id", { pass: true, problems: [] });
      return "Reviewed.";
    }
    if (session.role === "coding") {
      if (prompt === BEGIN) {
        await writeThroughBash(session, "app.py", "# BAD\n" + app);
        await writeThroughBash(session, "test_app.py", unit);
      } else if (prompt.includes("app.py:1: format")) await writeThroughBash(session, "app.py", app);
    } else if (session.role === "conformance") await writeThroughBash(session, "test_app.py", suite);
    await tool("submit_work").execute("id", { summary: "Built it", changes: [] });
    return "Done.";
  },
}));
const { BEGIN } = await import("../../src/agent/pi.ts");
const { agentProfile, withProfileFor, profileFor } = await import("../../src/profiles/index.ts");
const { runWork } = await import("../../src/pulses/work.ts");
const { createJobRegistry } = await import("../../src/pulses/jobs.ts");
const { createWorkLoop } = await import("../../src/pulses/loop.ts");
const { asJob, pulseView } = await import("../../src/pulses/ledger-view.ts");
const { startLedger, readLedger } = await import("../../src/ledger/ledger.ts");
const { regenerateConformanceTests } = await import("../../src/conformance/conformance.ts");
const { regeneratePlainDiff } = await import("../../src/regenerate/regenerate.ts");
const { scriptFailure } = await import("../../src/workbench/test-scripts.ts");
const { unitReviewFeedbackPrompt } = await import("../../src/review/unit-review.ts");
const { reviewFeedbackPrompt } = await import("../../src/review/conformance-review.ts");
let root: string;
let file: string;
let config: string;
const enabled = "experimental:\n  minimal-harness: true\n";
const disabled = "experimental:\n  minimal-harness: false\n";
const cwd = process.cwd();
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "turri-profiles-")));
  process.chdir(root);
  file = join(root, "app.plain");
  config = join(root, "config.turri.yaml");
  writeFileSync(config, "review: true\n");
  writePlain(
    root,
    "app.plain",
    "***implementation reqs***\n\n- Python.\n\n***test reqs***\n\n- Use unittest.\n\n***functional specs***\n\n# print-one\nPrint one.\n",
  );
  mkdirSync(join(root, "tests", "app"), { recursive: true });
  writeFileSync(join(root, "tests", "app", "print-one.plain"), testPlainFile("app", "print-one", { conformance: ["# prints\nThe output is 1."] }));
  writeTestScripts(root, {
    unit: `#!/bin/bash
cd "$1" || exit 1
python3 -m unittest discover || exit 1
if grep -q BAD app.py; then echo 'app.py:1: format'; exit 80; fi
`,
    conformance: `#!/bin/bash
cd "$1" || exit 1
python3 -m unittest discover -s "$2" -t "$2"
`,
  });
  agents.length = 0;
  turns.length = 0;
});
afterEach(() => {
  process.chdir(cwd);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

it("layers the opt-in per module and keeps concurrent profiles isolated across changes", async () => {
  const home = join(root, "home");
  mkdirSync(home);
  vi.stubEnv("TURRI_HOME", home);
  expect(profileFor(file).name).toBe("standard");
  writeFileSync(join(home, "config.turri.yaml"), enabled);
  expect(profileFor(file).name).toBe("minimal");
  writeFileSync(config, disabled);
  expect(profileFor(file).name).toBe("standard");
  const moduleConfig = join(root, "config.turri.app.yaml");
  writeFileSync(moduleConfig, enabled);
  const check = () =>
    withProfileFor(file, async () => {
      await Promise.resolve();
      const failed = scriptFailure({ command: "tests", exitCode: 1, output: "wrong result", timeoutMs: 1000 }, "unit testing");
      return { name: agentProfile().name, feedback: [failed, unitReviewFeedbackPrompt([]), reviewFeedbackPrompt([]), agentProfile().draft()].join("\n") };
    });
  const first = check();
  writeFileSync(moduleConfig, disabled);
  const [minimal, standard] = await Promise.all([first, check()]);
  expect(minimal.name).toBe("minimal");
  expect(standard.name).toBe("standard");
  expect(minimal.feedback).toContain("wrong result");
  expect(minimal.feedback).not.toMatch(/read_output|update_notes|report_environment_error/);
  expect(standard.feedback).toContain("update_notes");
  expect(standard.feedback).toContain("read_output");
});

it("runs both minimal agents through the shared gates and records the selection on each pulse", async () => {
  writeFileSync(config, enabled + "conformance-tests: true\nreview: true\nmutation-testing: true\n");
  const stop = startLedger({ project: root, mode: "test" });
  const jobs = createJobRegistry({ retries: 0 });
  const loop = createWorkLoop({ registry: jobs, cwd: root, planner: false });
  const report = join(root, "report.json");
  try {
    const run = await runWork({ loop, jobs, onFinish: () => () => {} }, "regenerate", { plainFile: file, report });
    const result = await run.done;
    expect(result.jobs.map((j) => j.error)).toEqual([undefined, undefined]);
    expect(result.status).toBe("completed");
  } finally {
    stop();
  }
  const names = (role: string) => agents.find((a) => a.role === role)?.tools.map((t) => t.name);
  expect(names("coding")).toEqual(["bash", "run_unit_tests", "my_diff", "report_memento_gap", "submit_work"]);
  expect(names("conformance")).toEqual([
    "bash",
    "run_conformance_tests",
    "run_unit_tests",
    "my_diff",
    "report_memento_gap",
    "report_spec_conflict",
    "submit_work",
  ]);
  expect(names("test-reviewer")).toContain("submit_review");
  expect(turns.some((t) => t.includes("Exit 80") && t.includes("app.py:1: format"))).toBe(true);
  expect(turns.join("\n")).not.toContain("update_notes");
  for (const agent of agents.filter((a) => a.role === "coding" || a.role === "conformance")) {
    expect(agent.task + agent.system).not.toMatch(/<script kind=|<notes|update_notes|report_environment_error|copy_resource|read_output|can_it_fail/);
  }
  const entries = readLedger(root);
  const queued = entries.filter((e) => e.kind === "job.queued");
  expect(queued.map((e) => e.harnessProfile)).toEqual(["minimal", "minimal"]);
  for (const entry of queued) expect(asJob(pulseView(entry.job!, entries)!).harnessProfile).toBe("minimal");
  expect(JSON.parse(readFileSync(report, "utf8")).pulses.list).toMatchObject([
    { harness_profile: "minimal", landed: true },
    { harness_profile: "minimal", landed: true },
  ]);
});

it("previews the selected coding and conformance tasks without opening sessions", async () => {
  const buildDir = join(root, "plain_modules", "app", "code");
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(join(buildDir, "app.py"), "print(1)\n");
  const preview = async () => [
    (await regeneratePlainDiff({ plainFile: file, applied: "already applied", diff: "+Print one.", dryRun: true })).task,
    (await regenerateConformanceTests({ plainFile: file, funcId: "print-one", buildDir, dryRun: true })).prompt,
  ];
  for (const prompt of await preview()) expect(prompt).toContain("<script kind=");
  writeFileSync(config, enabled);
  const [coding, conformance] = await preview();
  expect(coding).toContain("Implement the <memento change>");
  expect(conformance).toContain("conformance scenario prints of app:print-one");
  for (const prompt of [coding, conformance]) expect(prompt).not.toContain("<script kind=");
  expect(agents).toEqual([]);
});
