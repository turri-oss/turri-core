import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { describeStop } from "../../src/regenerate/stop-report.ts";
import { createUnitGate } from "../../src/regenerate/unit-gate.ts";
import { type TestRun, verifyUnitSuite } from "../../src/workbench/testing.ts";
import { setScriptTimeoutForTests } from "../../src/workbench/test-scripts.ts";
import { UNIT_SCRIPT, writeTestScripts } from "../support/index.ts";

let root: string;
let code: string;
let tests: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "turri-gates-")));
  code = join(root, "plain_modules", "app", "code");
  tests = join(root, "plain_modules", "app", "tests");
  mkdirSync(code, { recursive: true });
  mkdirSync(tests, { recursive: true });
});
afterEach(async () => {
  rmSync(root, { recursive: true, force: true });
});

const passingTest = "import unittest\n\nclass T(unittest.TestCase):\n    def test_ok(self):\n        self.assertTrue(True)\n";
const failingTest = "import unittest\n\nclass T(unittest.TestCase):\n    def test_broken(self):\n        self.assertEqual(1, 2)\n";

describe("the harness's own run of the unit tests", { timeout: 120_000 }, () => {
  const script = () => join(root, "test_scripts", "run_unittests_python.sh");
  beforeEach(() => writeTestScripts(root));

  it("keeps a timeout actionable for the coder even if partial output names a missing command", async () => {
    const scripts = await import("../../src/workbench/test-scripts.ts");
    const run = vi.spyOn(scripts, "runUnitScript").mockResolvedValue({
      command: "unit.sh",
      output: "unit.sh: line 3: sample: command not found",
      exitCode: 124,
      timedOut: true,
      timeoutMs: 1000,
    });
    onTestFinished(() => {
      run.mockRestore();
    });
    const runs: TestRun[] = [];
    const verdict = await createUnitGate(code, script()).verify(runs);
    expect(verdict).toMatchObject({ ok: false, staticOnly: false, run: { timedOut: true } });
    expect(verdict).not.toHaveProperty("missing");
    expect(await verifyUnitSuite(code, runs, script())).toMatchObject({ ok: false, missing: { command: "sample" } });
    expect(runs).toHaveLength(2);
  });

  it("records one run per caller and distinguishes a static-only failure from a missing toolchain", async () => {
    writeTestScripts(root, { unit: "#!/bin/bash\necho 'lint failed'\nexit 80\n" });
    const runs: TestRun[] = [];
    const codeVerdict = await createUnitGate(code, script()).verify(runs);
    const suiteVerdict = await verifyUnitSuite(code, runs, script());
    expect(runs.map((run) => run.exitCode)).toEqual([80, 80]);
    expect(codeVerdict).toMatchObject({ ok: false, staticOnly: true });
    expect(suiteVerdict).toMatchObject({ ok: false });
    for (const verdict of [codeVerdict, suiteVerdict]) {
      expect(verdict).not.toHaveProperty("missing");
      if (!verdict.ok) expect(verdict.prompt).toContain("lint failed");
    }
  });

  it("is the project's unit testing script, whatever the agent ran - and sends back what it saw failing", async () => {
    writeFileSync(join(code, "test_app.py"), failingTest);
    // The agent's own run passed - on a command that runs nothing.
    const runs: TestRun[] = [{ command: "true", exitCode: 0 }];
    const verdict = await verifyUnitSuite(code, runs, script());
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.prompt).toContain("The harness ran the project's unit testing script, `test_scripts/run_unittests_python.sh`");
      expect(verdict.prompt).toContain("test_broken");
    }
    expect(runs.at(-1)).toMatchObject({ command: "test_scripts/run_unittests_python.sh", exitCode: 1 });
  });

  it("passes when the script passes", async () => {
    writeFileSync(join(code, "test_app.py"), passingTest);
    expect(await verifyUnitSuite(code, [], script())).toEqual({ ok: true, command: "test_scripts/run_unittests_python.sh" });
  });

  it("runs the script as the project has it, not a copy an agent could have changed", async () => {
    writeFileSync(join(code, "test_app.py"), passingTest);
    writeTestScripts(root, { unit: "#!/bin/bash\necho from-the-project; exit 3\n" });
    const verdict = await verifyUnitSuite(code, [], script());
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.prompt).toContain("from-the-project");
  });

  it("sends back why the tests failed however much a verbose script printed first, and keeps all of it", async () => {
    writeFileSync(join(code, "test_app.py"), failingTest);
    const noisy = UNIT_SCRIPT.replace(
      "python3 -m unittest discover",
      'for i in $(seq 3000); do echo "Downloading dependency $i of 3000"; done\npython3 -m unittest discover',
    );
    writeTestScripts(root, { unit: noisy });
    const verdict = await verifyUnitSuite(code, [], script());
    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.prompt).toContain("test_broken");
    expect(verdict.prompt).toContain("AssertionError");
    const id = /the whole is kept as `([^`]+)`: call read_output with that id/.exec(verdict.prompt)![1]!;
    expect(readFileSync(join(root, "plain_modules", ".turri", "logs", id), "utf8")).toContain("Downloading dependency 1 of 3000");
  });

  it("counts a run past the time limit as failed, stops it with what it started, and says what most often keeps tests from ending", async () => {
    setScriptTimeoutForTests(3000);
    onTestFinished(() => setScriptTimeoutForTests(undefined));
    writeTestScripts(root, { unit: "#!/bin/bash\necho running test_login_waits_for_server\nsleep 301.7\n" });

    const runs: TestRun[] = [];
    const verdict = await verifyUnitSuite(code, runs, script());

    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.prompt).toContain("had not finished after 3 seconds - the");
    expect(verdict.prompt).toContain("counts as failed");
    expect(verdict.prompt).toContain("running test_login_waits_for_server");
    expect(verdict.prompt).toContain("a server or a watcher started in the foreground");
    expect(runs.at(-1)).toMatchObject({ exitCode: 124 });
    // Gone, not only given up on.
    expect(spawnSync("pgrep", ["-f", "sleep 301.7"]).status).not.toBe(0);
  });

  it("stages every run somewhere new, so no run sees a copy an earlier run removed", async () => {
    writeFileSync(join(code, "test_app.py"), passingTest);
    writeTestScripts(root, { unit: '#!/bin/bash\necho "staged in $1"\nls "$1"\n' });
    writeFileSync(join(root, "config.yaml"), "testing-scripts-run-on: copy\n");
    const places = new Set<string>();
    for (let i = 0; i < 3; i += 1) {
      const verdict = await verifyUnitSuite(code, [], script());
      expect(verdict.ok).toBe(true);
    }
    const { runUnitScript } = await import("../../src/workbench/test-scripts.ts");
    for (let i = 0; i < 3; i += 1) {
      const run = await runUnitScript(code, script());
      expect(run.output).toContain("test_app.py");
      places.add(/staged in (\S+)/.exec(run.output)![1]!);
    }
    expect(places.size).toBe(3);
  });

  it("leaves the code as it was: the script works on a copy", async () => {
    writeFileSync(join(code, "test_app.py"), passingTest);
    await verifyUnitSuite(code, [], script());
    expect(readdirSync(code).sort()).toEqual(["test_app.py"]);
  });
});

describe("when a build stops", () => {
  it("asks for an unnamed missing toolchain before suggesting changes for static checks", () => {
    expect(describeStop({ moduleName: "app", at: "unit tests", missingToolchain: {}, staticChecks: true })).toBe(
      [
        "Stopped at the memento change in app: the unit testing script cannot run - a toolchain it needs is not installed on this machine, where the testing scripts run.",
        "This needs you: no change to the memento or the code makes it run, and nothing was built.",
        "",
        "What to do:",
        "- Install it on this machine, so the testing script finds it on its PATH.",
        "",
        "Then build again: it picks up here, and what is built stays built.",
      ].join("\n"),
    );
  });

  it("reports the first eight review findings in order before missing labels when the tests pass", () => {
    const review = Array.from({ length: 9 }, (_, i) => ({ file: `file${i}`, kind: "missing" as const, what: "no assertion" }));
    const text = describeStop({
      moduleName: "app",
      at: "conformance",
      conformance: { runs: [], rounds: 1, unlabelled: ["add"], review: [{ file: "tasks", kind: "bad", test: "adds", what: "  wrong\n  result  " }, ...review] },
    });
    expect(text).toContain("never passed review in 1 round:");
    expect(text.split("\n").slice(1, 9)).toEqual([
      "    - bad · tasks · adds: wrong result",
      ...review.slice(0, 7).map(({ file }) => `    - missing · ${file}: no assertion`),
    ]);
    expect(text).not.toContain("file7");
  });

  it("sets aside an earlier review when tests get stuck, giving conflicts and then missing labels priority", () => {
    const stuck = { failure: "", error: "timeout", times: 2, rounds: 5, changedNothing: true };
    const facts = { moduleName: "app", at: "conformance" as const };
    const failed = { runs: [], review: [], stuck, rounds: 8 };
    const incomplete = { ...failed, unlabelled: ["add", "remove"] };
    const specConflict = {
      functionalities: [
        { module: "base", funcId: "add" },
        { module: "app", funcId: "remove" },
      ],
      reason: "  Only one can win.  ",
    };
    expect(describeStop({ ...facts, conformance: { ...incomplete, specConflict } })).toContain(
      "functionalities base:add and app:remove cannot both hold. Only one can win.\n",
    );
    expect(describeStop({ ...facts, conformance: incomplete })).toContain("Still missing:\n    - add\n    - remove\n");
    expect(describeStop({ ...facts, conformance: failed })).toContain("kept failing with timeout, and the last 2 fixes - in 5 attempts - changed nothing");
  });

  it("says where, why and what to change in the memento, for each gate", () => {
    const unit = describeStop({ moduleName: "app", funcId: "add-task", at: "unit tests", runs: [{ command: "pytest", exitCode: 1 }] });
    expect(unit).toContain("Stopped at functional spec app:add-task: after 20 attempts it still could not be built");
    expect(unit).toContain("What to change in the memento:");
    expect(unit).toContain("break-down-func-spec");
    expect(unit).toContain("implementation reqs");
    expect(unit).toContain("it picks up here");

    const conformance = describeStop({ moduleName: "app", funcId: "add-task", at: "conformance" });
    expect(conformance).toContain("still disagree about what the memento means");
    expect(conformance).toContain("add scenarios to its test plain file");
    expect(conformance).toContain("test reqs");
    // The whole suite is the conformance gate's: an earlier functional spec's tests failing with it is one of its stops.
    expect(conformance).toContain("If it breaks what was built before it");
    expect(conformance).toContain("resolve-spec-conflict");

    const stuck = describeStop({
      moduleName: "app",
      funcId: "add-task",
      at: "conformance",
      conformance: { runs: [], rounds: 9, stuck: { failure: "", rounds: 9, error: '"ConnectionRefused: :8080"', times: 3 } },
    });
    expect(stuck).toContain(
      'kept failing with "ConnectionRefused: :8080" - 3 times more after a debugger looked at the failure with fresh eyes, in 9 attempts',
    );
  });

  it("says how many attempts there really were, not the most there could have been", () => {
    expect(describeStop({ moduleName: "rt_tuples", funcId: "add-tuples", at: "unit tests", attempts: 3 })).toContain(
      "Stopped at functional spec rt_tuples:add-tuples: after 3 attempts it still could not be built",
    );
    expect(describeStop({ moduleName: "app", funcId: "add-task", at: "unit tests", attempts: 1 })).toContain("after 1 attempt it still");
    expect(describeStop({ moduleName: "app", funcId: "add-task", at: "conformance", conformance: { runs: [], rounds: 4 } })).toContain(
      "after 4 rounds, its conformance tests",
    );
  });

  it("never sends the person to the code, the tests or the machine", () => {
    for (const at of ["unit tests", "conformance"] as const) {
      const text = describeStop({ moduleName: "app", funcId: "add-task", at, runs: [{ command: "pytest", exitCode: 1 }] });
      for (const codeLevel of ["/watch", "install_system_packages", "turri doctor", "ALLOWED_HOSTS", "script", "exit 1", "pytest"]) {
        expect(text).not.toContain(codeLevel);
      }
    }
  });

  it("names a memento change for what it is", () => {
    expect(describeStop({ moduleName: "app", at: "unit tests" })).toContain("Stopped at the memento change in app:");
  });
});
