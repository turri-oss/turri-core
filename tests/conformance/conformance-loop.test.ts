import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { testPlainFile, writePlain, writeTestScripts } from "../support/index.ts";

/**
 * The conformance step: one agent - the conformance agent - writes the tests from the memento, and where a test shows the
 * code does not do what the memento says, fixes the code. The harness's own runs decide; a failure that keeps coming back
 * gets a debugger's fresh look. Stubbed agents, but every run is real, on this machine.
 */
type StubSession = { tools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }>; role: string; task?: string; asked?: boolean };
/** What each agent was asked, by who it is. */
const asked: Array<{ role: string; prompt: string }> = [];
let codeDir = "";
let testsDir = "";
let changeHost: (() => void) | undefined;
/** Which functionality the stubbed conformance agent labels its tests for. */
let testedFuncId = "print-hello";
/** What the stubbed conformance agent does with a failing run the harness sends it. */
let onFailure: "fix code" | "fix test" | "touch tests" | "nothing" | "ping-pong" = "fix code";
/** How many of its code fixes miss before one makes the app print hello. */
let coderMisses = 0;
/** When set, the stubbed conformance agent writes nothing at all - it only looks. */
let writesNothing = false;
/** When set, its first tests carry a `BAD` the checking script finds - until it is sent back with exit 80. */
let staticBad = false;
/** When set, its first test asserts "Hello!" - a test bug, fixed once a failing run comes back. */
let firstTestWrong = false;
/** When set, its first tests carry a marker the script waits on - until the time limit's run comes back. */
let hangsFirst = false;
/** When set, it reports a memento conflict between these two every turn. */
let reportsConflict: string[] | undefined;
/** When set, its first tests are written into the code folder too - once. */
let misplaces = false;
let misplaced = false;
/** More labels its acceptance test file carries: a file's and a scenario's, of another functional spec. */
let extraLabels: string[] = [];
/** When set, its first code fix breaks the code's unit tests. */
let breaksUnitOnce = false;
/** What the stubbed test reviewer says. */
let reviewSays: () => Record<string, unknown> = () => ({ pass: true, problems: [] });
/** What the stand-in arbiter rules on each review it weighs; nothing: it gives no ruling, and the review stands. */
let arbiterRules: (() => Array<{ problem: number; uphold: boolean; why: string }>) | undefined;
/** What the stubbed debugger finds. */
let debuggerSays: (prompt: string) => Record<string, unknown> = () => ({
  root_cause: "The test runner does not put the build on its path.",
  fix: "Run the app from the build folder.",
});
/** The tests' notes as they were when the debugger was asked: the journal of the attempts. */
let notesAtDebug = "";
let pingPong = 0;
let touches = 0;
const fixed = { test: false, static: false, hang: false, unit: false };

/** The main conformance test file, as the stub writes it - wrong, flagged or hanging as the test asks. */
const mainTest = (extra: string[] = []) =>
  `# conformance tests of app:${testedFuncId}\n${extra.map((line) => `${line}\n`).join("")}` +
  `${staticBad && !fixed.static ? "# BAD\n" : ""}${hangsFirst && !fixed.hang ? "# WAIT_FOREVER\n" : ""}` +
  "import subprocess, sys, unittest\n\nclass Hello(unittest.TestCase):\n" +
  `    # conformance scenario checks of app:${testedFuncId}\n` +
  "    def test_prints_hello(self):\n" +
  "        out = subprocess.run([sys.executable, 'app.py'], capture_output=True, text=True).stdout\n" +
  `        self.assertEqual(out.strip(), '${firstTestWrong && !fixed.test ? "Hello!" : "hello"}')\n`;

vi.mock("../../src/agent/pi.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/agent/pi.ts")>();
  return {
    ...actual,
    createExecutor: vi.fn(async (opts: { customTools: StubSession["tools"]; label?: string; task?: string }) => ({
      tools: opts.customTools,
      task: opts.task,
      role: opts.label?.split(" ").at(-1) === "agent" ? opts.label.split(" ").slice(-2).join(" ") : (opts.label?.split(" ").at(-1) ?? ""),
      dispose() {},
    })),
    ask: vi.fn(async (session: StubSession, given: string) => {
      // Its task is its instructions: an agent's first turn reads as it and what it is asked, and a reviewer's every review too.
      const first = session.asked !== true;
      session.asked = true;
      const prompt =
        session.task !== undefined && (first || session.role === "reviewer") ? (given === actual.BEGIN ? session.task : `${session.task}\n\n${given}`) : given;
      const tool = (name: string) => session.tools.find((candidate) => candidate.name === name)!;
      // Asked to leave notes, it does - and that is not a turn the test is about.
      if (prompt.includes("Before you finish: call update_notes")) {
        await tool("update_notes").execute("id", { changes: [{ section: "where", action: "add", text: "stub agent was here" }] });
        return "Done.";
      }
      asked.push({ role: session.role, prompt });
      if (session.role === "debugger") {
        const notes = join(testsDir, ".turri-notes.md");
        notesAtDebug = existsSync(notes) ? readFileSync(notes, "utf8") : "";
        await tool("submit_diagnosis").execute("id", debuggerSays(prompt));
        return "Done.";
      }
      if (session.role === "reviewer") {
        await tool("submit_review").execute("id", reviewSays());
        return "Done.";
      }
      if (session.role === "arbiter") {
        if (arbiterRules !== undefined) await tool("submit_ruling").execute("id", { rulings: arbiterRules() });
        return "Ruled.";
      }
      // The conformance agent.
      if (first) changeHost?.();
      const write = (path: string, content: string) => tool("write").execute("id", { path, content });
      if (reportsConflict !== undefined) {
        await write("test_conformance_hello.py", mainTest());
        await tool("report_spec_conflict").execute("id", { functional_specs: reportsConflict, reason: "One says it prints goodbye, the other hello." });
        return "Reported.";
      }
      if (writesNothing) {
        await tool("run_conformance_tests").execute("id", {});
        return "The tests are already there.";
      }
      if (prompt.includes("The harness ran the project's conformance testing script")) {
        // A failing run: what it shows is fixed where it is - the static findings and a hanging test in the tests.
        if (prompt.includes("Exit 80")) fixed.static = true;
        if (prompt.includes("The time limit stopped")) fixed.hang = true;
        if (prompt.includes("Exit 80") || prompt.includes("The time limit stopped")) await write("test_conformance_hello.py", mainTest());
        if (onFailure === "fix code") {
          const missed = coderMisses > 0;
          if (missed) coderMisses -= 1;
          await write(join(codeDir, "app.py"), missed ? "print('hell')\n" : "print('hello')\n");
          if (breaksUnitOnce && !fixed.unit)
            await write(
              join(codeDir, "test_app.py"),
              "import unittest\n\nclass Unit(unittest.TestCase):\n    def test_runs(self):\n        self.fail('broken by the fix')\n",
            );
          await tool("run_unit_tests").execute("id", {});
        } else if (onFailure === "fix test") {
          fixed.test = true;
          await write("test_conformance_hello.py", mainTest());
        } else if (onFailure === "touch tests") {
          await write("test_conformance_hello.py", mainTest([`# fix ${(touches += 1)}`]));
        } else if (onFailure === "ping-pong") {
          pingPong += 1;
          await write(
            "test_conformance_hello.py",
            `# conformance tests of app:${testedFuncId}\nimport unittest\n\nclass Hello(unittest.TestCase):\n    # conformance scenario checks of app:${testedFuncId}\n    def test_side(self):\n        self.fail("depends on artifact ${pingPong % 2 === 0 ? "alpha" : "beta"}")\n`,
          );
        }
        return "Done.";
      }
      if (prompt.includes("the code's unit tests do not")) {
        fixed.unit = true;
        await write(
          join(codeDir, "test_app.py"),
          "import unittest\n\nclass Unit(unittest.TestCase):\n    def test_runs(self):\n        self.assertTrue(True)\n",
        );
        await tool("run_unit_tests").execute("id", {});
        return "Done.";
      }
      if (prompt.includes("These are conformance tests, in the code folder")) {
        rmSync(join(codeDir, "test_conformance_app.py"), { force: true });
        return "Moved.";
      }
      if (prompt.includes("These labels name no functional spec")) {
        // Sent back for a label that names nothing: the test it was on, of a scenario taken out, is gone.
        await write("test_gone.py", "# A helper, no longer a test.\n");
        return "Done.";
      }
      if (prompt.includes("are not labelled yet")) {
        // Sent back for the acceptance test it left out: written as a test of its own.
        await write(
          "test_acceptance_hello.py",
          extraLabels.map((line) => `${line}\n`).join("") +
            "import subprocess, sys, unittest\n\nclass Acceptance(unittest.TestCase):\n" +
            "    # acceptance scenario prints-hello of app:print-hello\n" +
            "    def test_prints_hello_and_exits_0(self):\n" +
            "        run = subprocess.run([sys.executable, 'app.py'], capture_output=True, text=True)\n" +
            "        self.assertEqual((run.stdout.strip(), run.returncode), ('hello', 0))\n",
        );
      } else {
        await write("test_conformance_hello.py", mainTest());
        if (misplaces && !misplaced) {
          misplaced = true;
          await write(join(codeDir, "test_conformance_app.py"), mainTest());
        }
      }
      await tool("run_conformance_tests").execute("id", {});
      return "Done.";
    }),
  };
});

const { regenerateConformanceTests } = await import("../../src/conformance/conformance.ts");
const { withActivity } = await import("../../src/context/activity.ts");
const { recordNote } = await import("../../src/workbench/notes.ts");

/** app.plain up to its functional specs. */
const APP =
  "***implementation reqs***\n\n- Python.\n\n***test reqs***\n\n- :ConformanceTests: use unittest and run the app as a subprocess.\n\n***functional specs***\n\n";

/** A functional spec of app's test plain file, with the acceptance scenarios given. */
function acceptanceTests(funcId: string, ...scenarios: string[]): void {
  mkdirSync(join(root, "tests", "app"), { recursive: true });
  writeFileSync(join(root, "tests", "app", `${funcId}.plain`), testPlainFile("app", funcId, { acceptance: scenarios }));
}

/** A conformance run of app:print-hello, as the tests below run it. */
const run = (extra: Record<string, unknown> = {}) =>
  regenerateConformanceTests({ plainFile: join(root, "app.plain"), funcId: "print-hello", buildDir: codeDir, conformanceDir: testsDir, ...extra });
/** The same, for what it throws. */
const stopped = (extra: Record<string, unknown> = {}) =>
  run(extra).then(
    () => undefined,
    (error: unknown) => error,
  );

let root: string;
beforeEach(() => {
  changeHost = undefined;
  root = realpathSync(mkdtempSync(join(tmpdir(), "turri-conformance-loop-")));
  writeTestScripts(root);
  // The review is off unless the config turns it on: these tests are of the review too.
  writeFileSync(join(root, "config.turri.yaml"), "review: true\n");
  codeDir = join(root, "plain_modules", "app", "code");
  testsDir = join(root, "plain_modules", "app", "tests");
  mkdirSync(codeDir, { recursive: true });
  writeFileSync(join(codeDir, "app.py"), "print('goodbye')\n");
  writeFileSync(join(codeDir, "test_app.py"), "import unittest\n\nclass Unit(unittest.TestCase):\n    def test_runs(self):\n        self.assertTrue(True)\n");
  acceptanceTests("print-hello", "# prints-hello\nRunning the app prints hello and exits 0.");
  writePlain(root, "app.plain", APP + "# print-hello\nThe app prints hello.\n");
  asked.length = 0;
  testedFuncId = "print-hello";
  onFailure = "fix code";
  coderMisses = 0;
  writesNothing = false;
  staticBad = false;
  firstTestWrong = false;
  hangsFirst = false;
  reportsConflict = undefined;
  misplaces = false;
  misplaced = false;
  extraLabels = [];
  breaksUnitOnce = false;
  pingPong = 0;
  touches = 0;
  Object.assign(fixed, { test: false, static: false, hang: false, unit: false });
  reviewSays = () => ({ pass: true, problems: [] });
  arbiterRules = undefined;
  debuggerSays = () => ({ root_cause: "The test runner does not put the build on its path.", fix: "Run the app from the build folder." });
  notesAtDebug = "";
});
afterEach(async () => {
  rmSync(root, { recursive: true, force: true });
});

describe("the conformance step", { timeout: 180_000 }, () => {
  it("previews the suite with existing tests without opening an agent or running scripts", async () => {
    mkdirSync(testsDir, { recursive: true });
    writeFileSync(join(testsDir, "test_existing.py"), "# existing");
    const { createExecutor } = await import("../../src/agent/pi.ts");
    const count = vi.mocked(createExecutor).mock.calls.length;
    const result = await run({ dryRun: true });
    expect(result).toMatchObject({ funcId: "print-hello", files: ["test_existing.py"], runs: [], passed: false, codeChanged: false });
    expect(result.prompt).toContain("print-hello");
    expect(vi.mocked(createExecutor).mock.calls).toHaveLength(count);
  });

  it("has one agent write the tests from the memento and fix the code they find wrong - the harness's runs deciding", async () => {
    const { createExecutor } = await import("../../src/agent/pi.ts");
    const made = (createExecutor as unknown as { mock: { calls: Array<[{ label?: string; task?: string }]> } }).mock.calls;
    const before = made.length;
    const stages: string[] = [];
    const sink = { stage: (label: string) => stages.push(label), activity() {}, now() {}, usage() {}, transcript() {}, spec() {} };
    const result = await withActivity(sink, () => run());

    expect(result.passed).toBe(true);
    expect(result.codeChanged).toBe(true);
    expect(readFileSync(join(codeDir, "app.py"), "utf8")).toBe("print('hello')\n");
    // One agent for the tests and the code: written, sent back once for the acceptance scenario it left out, sent the
    // failing run - which it fixed in the code - and, once the suite and the unit tests pass, the review.
    expect(asked.map((turn) => turn.role)).toEqual(["conformance agent", "conformance agent", "conformance agent", "reviewer"]);
    const agents = made.slice(before).map(([opts]) => opts.label ?? "");
    expect(agents.filter((label) => label.endsWith("conformance agent"))).toHaveLength(1);
    expect(agents.some((label) => /coding agent|explorer|judge/.test(label))).toBe(false);
    const [writer, , failing] = asked;
    expect(writer!.prompt).toContain("You are the conformance agent of the `app` memento: you write its conformance tests, and you\nmake its code pass them.");
    expect(writer!.prompt).toContain(`So is the code, in ${codeDir}: your\nfile tools and your shell read and write both.`);
    expect(writer!.prompt).toContain("acceptance scenario prints-hello of app:print-hello:\nRunning the app prints hello and exits 0.");
    // The failing run as it is, with how to work out whether the test or the code is wrong.
    expect(failing!.prompt).toContain("The harness ran the project's conformance testing script");
    expect(failing!.prompt).toContain("goodbye");
    expect(failing!.prompt).toContain("4. Fix the cause where it is: correct a test to what the memento says, or make the code do it");
    expect(stages).toContain(
      "functional spec app:print-hello: conformance tests failing - the conformance agent works out whether the code or the tests are wrong (round 1 of 20)",
    );
    const review = asked.at(-1)!.prompt;
    expect(review).toContain("<the tests this run wrote - a diff of the tests folder from where the run started>");
    expect(review).toContain("test_acceptance_hello.py");
    expect(review).not.toContain("<how to invoke it>");

    // The harness's own runs decide: failing until the code is fixed, then the suite and the unit tests pass.
    expect(result.rounds).toBe(2);
    expect(result.runs.at(-1)!.exitCode).toBe(0);
    expect(new Set(result.runs.map((each) => each.command))).toEqual(new Set(["test_scripts/run_conformance_tests_python.sh"]));
    expect(readFileSync(join(testsDir, "test_acceptance_hello.py"), "utf8")).toContain("# acceptance scenario prints-hello of app:print-hello");
    // Each attempt journalled in the tests' notes - which the coding agents never read.
    expect(readFileSync(join(testsDir, ".turri-notes.md"), "utf8")).toMatch(
      /attempt 1: failed with "AssertionError[^→]*" → the conformance agent changed code\/app\.py/,
    );
  });

  it("stops at the harness's first run when the conformance testing script cannot find its toolchain - no turn back to the conformance agent", async () => {
    writeTestScripts(root, { conformance: "#!/bin/bash\necho 'run_conformance_tests.sh: line 3: flutter: command not found'\nexit 127\n" });
    const { EnvironmentError, describeEnvironmentError } = await import("../../src/sandbox/environment-error.ts");
    const error = await stopped();
    expect(error).toBeInstanceOf(EnvironmentError);
    const said = describeEnvironmentError(error as InstanceType<typeof EnvironmentError>);
    expect(said).toContain("**app stopped: the environment lacks `flutter`.**");
    expect(said).toContain("Needed by: the conformance testing script, `run_conformance_tests_python.sh`");
    expect(said).toContain("install flutter on this machine");
    // The conformance agent was never sent back to work around what the machine lacks, and no debugger was asked.
    for (const turn of asked) expect(turn.prompt).not.toContain("is not installed on this machine");
    expect(asked.map((turn) => turn.role)).not.toContain("debugger");
  });

  it("lets the conformance agent read and write both the tests and the code - and gives it every testing script its work is run by", async () => {
    const prepare = "#!/bin/bash\n# prepares the build\nexit 0\n";
    writeFileSync(join(root, "test_scripts", "prepare_environment_python.sh"), prepare);
    // What the coding agents left on the code: the conformance agent reads it, and writes the tests' notes alone.
    recordNote(codeDir, "where", "app.py prints the greeting", "app 1");
    const { createExecutor } = await import("../../src/agent/pi.ts");
    const spy = vi.mocked(createExecutor);
    await run();
    const call = spy.mock.calls.find(([opts]) => (opts as { label?: string }).label?.endsWith("conformance agent"))!;
    const opts = call[0] as { customTools: StubSession["tools"]; system?: string; task?: string };
    const tool = (name: string) => opts.customTools.find((candidate) => candidate.name === name)!;
    await expect(tool("read").execute("id", { path: join(codeDir, "app.py") })).resolves.toBeDefined();
    await expect(tool("write").execute("id", { path: join(codeDir, "extra.py"), content: "x = 1\n" })).resolves.toBeDefined();
    expect(readFileSync(join(codeDir, "extra.py"), "utf8")).toBe("x = 1\n");
    await expect(tool("write").execute("id", { path: join(root, "outside.py"), content: "x" })).rejects.toThrow(/outside/);
    // Its system prompt says so: it works in both - the full logs of the runs through read_output, not a path into turri's scratch.
    // Of turri's scratch, it reads the resource folder alone - its linked files whole - and writes none of it.
    const resourceFolder = join(root, "plain_modules", ".turri", "memento", "app");
    expect(opts.system).toContain(
      `You work in \`${testsDir}\` and \`${codeDir}\`. Your file tools read and write them. They also read \`${resourceFolder}\` but never write it.`,
    );
    expect(opts.system!.replaceAll(resourceFolder, "")).not.toContain(".turri");
    const names = opts.customTools.map((candidate) => candidate.name);
    for (const name of [
      "read_output",
      "run_conformance_tests",
      "run_unit_tests",
      "my_diff",
      "start_service",
      "report_spec_conflict",
      "report_memento_gap",
      "update_notes",
      "submit_work",
    ]) {
      expect(names, name).toContain(name);
    }
    expect(names).not.toContain("ask_explorer");
    // Every script its work is run by, word for word: the prepare script before the conformance testing script, and the unit one.
    expect(opts.task).toContain(`<script kind="prepare environment" path="test_scripts/prepare_environment_python.sh">\n${prepare.trimEnd()}\n</script>`);
    expect(opts.task!.indexOf('kind="prepare environment"')).toBeLessThan(opts.task!.indexOf('kind="conformance tests"'));
    expect(opts.task).toContain('<script kind="unit tests" path="test_scripts/run_unittests_python.sh">');
    expect(opts.task).toContain("<notes on the code>");
    expect(opts.task).toContain("app.py prints the greeting");
  });

  it("keeps one session for the run: each failing run goes to the agent that wrote the tests, its task given once", async () => {
    const { createExecutor } = await import("../../src/agent/pi.ts");
    const made = (createExecutor as unknown as { mock: { calls: Array<[{ label?: string; task?: string }]> } }).mock.calls;
    const before = made.length;
    coderMisses = 1;
    const result = await run();
    expect(result.passed).toBe(true);
    expect(result.rounds).toBe(3);
    expect(made.slice(before).filter(([opts]) => opts.label?.endsWith("conformance agent"))).toHaveLength(1);
    const failures = asked.filter((turn) => turn.prompt.includes("The harness ran the project's conformance testing script"));
    expect(failures).toHaveLength(2);
    // Its task is its instructions; each failure is only the run.
    expect(failures[1]!.prompt).not.toContain("You are the conformance agent");
    expect(failures[1]!.prompt).toContain("hell");
  });

  it("stops on a memento conflict only once the agent reports the same two functional specs twice, sent back to check both in between", async () => {
    writeFileSync(join(root, "tests", "app", "print-hello.plain"), testPlainFile("app", "print-hello", { conformance: ["# checks\nIt prints hello."] }));
    writePlain(root, "app.plain", APP + "# say-goodbye\nThe app prints goodbye.\n\n# print-hello\nThe app prints hello.\n");
    reportsConflict = ["app:print-hello", "say-goodbye"];
    const conflicts: unknown[] = [];
    const sink = { stage() {}, activity() {}, now() {}, usage() {}, transcript() {}, spec() {}, specConflict: (conflict: unknown) => conflicts.push(conflict) };

    const result = await withActivity(sink, () => run());

    expect(result.passed).toBe(false);
    expect(result.specConflict).toEqual({
      functionalities: [
        { module: "app", funcId: "print-hello" },
        { module: "app", funcId: "say-goodbye" },
      ],
      reason: "One says it prints goodbye, the other hello.",
    });
    // Reported, sent back once to check the tests and the code of both, reported again: the run stops - no run of the suite between.
    expect(asked.map((turn) => turn.role)).toEqual(["conformance agent", "conformance agent"]);
    expect(asked[1]!.prompt).toContain("You reported that app:print-hello & app:say-goodbye of the memento cannot both hold:");
    expect(asked[1]!.prompt).toContain("check the tests and the code of both against the memento\nonce more");
    expect(result.rounds).toBe(0);
    // The person gets both functional specs as they read, and every time it was raised.
    expect(conflicts).toEqual([
      {
        moduleName: "app",
        plainFile: join(root, "app.plain"),
        specs: [
          { module: "app", funcId: "print-hello", plainFile: join(root, "app.plain"), text: "The app prints hello." },
          { module: "app", funcId: "say-goodbye", plainFile: join(root, "app.plain"), text: "The app prints goodbye." },
        ],
        reasons: ["One says it prints goodbye, the other hello.", "One says it prints goodbye, the other hello."],
      },
    ]);
    // Undone whole.
    expect(existsSync(join(testsDir, "test_conformance_hello.py"))).toBe(false);
  });

  it("counts a missing label repair against the budget but not as a harness run", async () => {
    const result = await run({ maxRounds: 1 });
    expect(result).toMatchObject({ passed: false, rounds: 0, codeChanged: false });
    expect(asked.some((turn) => turn.prompt.includes("are not labelled yet"))).toBe(true);
    expect(asked.some((turn) => turn.role === "debugger")).toBe(false);
  });

  it("rolls back a fix made on the last turn unless the harness has verified it", async () => {
    const result = await run({ maxRounds: 2 });
    expect(result).toMatchObject({ passed: false, rounds: 1, codeChanged: true });
    expect(result.green).toBeUndefined();
    expect(result.stuck).toBeUndefined();
    expect(readFileSync(join(codeDir, "app.py"), "utf8")).toBe("print('goodbye')\n");
    expect(existsSync(join(testsDir, "test_conformance_hello.py"))).toBe(false);
  });

  it("leaves a last-turn fix for the enclosing work to undo when continuing", async () => {
    const result = await run({ maxRounds: 2, continuing: true });
    expect(result.passed).toBe(false);
    expect(result.green).toBeUndefined();
    expect(readFileSync(join(codeDir, "app.py"), "utf8")).toBe("print('hello')\n");
    expect(existsSync(join(testsDir, "test_conformance_hello.py"))).toBe(true);
  });

  it("keeps a diagnosis but does not call a failure stuck until it has repeated again", async () => {
    onFailure = "touch tests";
    const result = await run({ maxRounds: 6 });
    expect(result).toMatchObject({ passed: false, rounds: 5, diagnosed: ["The test runner does not put the build on its path."] });
    expect(result.stuck).toBeUndefined();
    expect(asked.filter((turn) => turn.role === "debugger")).toHaveLength(1);
    expect(asked.filter((turn) => turn.role === "conformance agent" && turn.prompt.includes("<root cause>"))).toHaveLength(1);
  });

  it("stops without another repair turn when the debugger identifies a missing machine dependency", async () => {
    onFailure = "touch tests";
    debuggerSays = () => ({ root_cause: "The system lacks libexample.", fix: "Install libexample.", at_fault: "machine" });
    const { EnvironmentError, describeEnvironmentError } = await import("../../src/sandbox/environment-error.ts");
    const error = await stopped();
    expect(error).toBeInstanceOf(EnvironmentError);
    expect(describeEnvironmentError(error as InstanceType<typeof EnvironmentError>)).toContain("libexample");
    expect(asked.at(-1)?.role).toBe("debugger");
    expect(existsSync(join(testsDir, "test_conformance_hello.py"))).toBe(false);
  });

  it("has a debugger look at a failure that keeps coming back, and stops when it comes back as often again after", async () => {
    // The stub's fixes never touch what fails - so the failure never changes.
    onFailure = "touch tests";
    const result = await run();

    expect(result.passed).toBe(false);
    expect(result.stuck).toBeDefined();
    expect(result.stuck!.failure).toContain("goodbye");
    // Looked at once, after three runs alike; stopped after three more - never all 20 attempts.
    const debuggers = asked.filter((turn) => turn.role === "debugger");
    expect(debuggers).toHaveLength(1);
    expect(debuggers[0]!.prompt).toContain(
      `The conformance tests of the codebase in ${codeDir} have failed the same way 3 times in a row. The conformance agent`,
    );
    expect(debuggers[0]!.prompt).toContain(`The conformance tests are in ${testsDir}`);
    expect(debuggers[0]!.prompt).toContain("<memento>");
    expect(debuggers[0]!.prompt).toContain("- environment: what the run is given, which only the person can provide");
    // What it found goes to the agent with the failure, and into the notes it reads first.
    const told = asked.find((turn) => turn.role === "conformance agent" && turn.prompt.includes("<root cause>"))!;
    expect(told.prompt).toContain("so a debugger looked at it with fresh eyes");
    expect(told.prompt).toContain("The test runner does not put the build on its path.");
    expect(result.diagnosed).toEqual(["The test runner does not put the build on its path."]);
    expect(result.rounds).toBe(6);
    const { describeStop } = await import("../../src/regenerate/stop-report.ts");
    const stop = describeStop({ moduleName: "app", funcId: "print-hello", at: "conformance", conformance: result });
    // The error itself, quoted - not the run's last lines - and how often, in how many attempts.
    expect(stop).toMatch(/kept failing with "[^"]*Error[^"]*"[^-]* - 3 times more after a debugger looked at the failure with fresh eyes, in 6 attempts/);
  });

  it("counts a failure that comes back after another as stuck too - a run swinging between two - and journals cause and effect", async () => {
    onFailure = "ping-pong";
    const result = await run();
    expect(result.passed).toBe(false);
    // goodbye, beta, alpha, beta, alpha...: never three alike in a row, but each keeps coming back.
    expect(result.stuck).toBeDefined();
    expect(result.rounds).toBeLessThanOrEqual(12);
    expect(asked.filter((turn) => turn.role === "debugger")).toHaveLength(1);
    // The journal the debugger came to: what failed, and which files the agent changed for it.
    expect(notesAtDebug).toMatch(/attempt \d+: failed with [^→]*artifact (alpha|beta)[^→]* → the conformance agent changed tests\/test_conformance_hello\.py/);
  });

  it("sends the tests' static findings back to the conformance agent, the tests passing - no debugger asked", async () => {
    // The code is right, so the tests pass; the script's checks find the BAD in them and exit 80 for that alone.
    writeFileSync(join(codeDir, "app.py"), "print('hello')\n");
    writeTestScripts(root, {
      conformance: [
        "#!/bin/bash",
        'WORKING_FOLDER="$(mktemp -d)" && trap \'rm -rf "$WORKING_FOLDER"\' EXIT',
        'cp -R "$1"/. "$WORKING_FOLDER" && cd "$WORKING_FOLDER" || exit 2',
        'python3 -m unittest discover -s "$2" -t "$2" || exit $?',
        'grep -rn BAD "$2" --include=*.py && exit 80',
        "exit 0",
        "",
      ].join("\n"),
    });
    staticBad = true;
    const result = await run();
    expect(result.passed).toBe(true);
    expect(result.codeChanged).toBe(false);
    expect(asked.filter((turn) => turn.role === "debugger")).toHaveLength(0);
    expect(asked.filter((turn) => turn.prompt.includes("Exit 80: the tests pass, and the script's static checks"))).toHaveLength(1);
    expect(readFileSync(join(testsDir, "test_conformance_hello.py"), "utf8")).not.toContain("BAD");
  });

  it("stops once two turns in a row on a failing run change no file - in the code or the tests", async () => {
    onFailure = "nothing";
    const result = await run();
    expect(result.passed).toBe(false);
    expect(result.stuck).toMatchObject({ changedNothing: true, times: 2 });
    expect(result.rounds).toBe(2);
    const { describeStop } = await import("../../src/regenerate/stop-report.ts");
    expect(describeStop({ moduleName: "app", funcId: "print-hello", at: "conformance", conformance: result })).toMatch(
      /the last 2 fixes - in 2 attempts - changed nothing/,
    );
  });

  it("stops the pulse, rolled back and not retried, when the debugger finds the run lacks what only the person can provide - and says what", async () => {
    onFailure = "touch tests";
    debuggerSays = () => ({
      root_cause: "HUBSPOT_ACCESS_TOKEN, read from the shell's environment, is rejected with 401.",
      fix: "Set a valid HUBSPOT_ACCESS_TOKEN",
      at_fault: "environment",
    });
    const { EnvironmentError, describeEnvironmentError } = await import("../../src/sandbox/environment-error.ts");
    const error = await stopped();
    expect(error).toBeInstanceOf(EnvironmentError);
    expect(asked.filter((turn) => turn.role === "debugger")).toHaveLength(1);
    const said = describeEnvironmentError(error as InstanceType<typeof EnvironmentError>);
    expect(said).toContain("HUBSPOT_ACCESS_TOKEN, read from the shell's environment, is rejected with 401.");
    expect(said).toContain("Set a valid HUBSPOT_ACCESS_TOKEN");
    expect(said).toContain("The testing scripts run on this machine in your own environment");
    // Rolled back: the tests it wrote are gone.
    expect(existsSync(join(testsDir, "test_conformance_hello.py"))).toBe(false);
  });

  it("stops the pulse, rolled back, when the debugger finds the conformance testing script itself is wrong - saying what to change in it", async () => {
    onFailure = "touch tests";
    debuggerSays = () => ({
      root_cause: "The script sets TESTS=1 after the run, so it fails whatever the tests do.",
      fix: "Drop the line that sets TESTS=1.",
      at_fault: "script",
    });
    const { EnvironmentError, describeEnvironmentError } = await import("../../src/sandbox/environment-error.ts");
    const error = await stopped();
    expect(error).toBeInstanceOf(EnvironmentError);
    const said = describeEnvironmentError(error as InstanceType<typeof EnvironmentError>);
    expect(said).toContain("a conformance testing script that can pass - `run_conformance_tests_python.sh` fails whatever the code and its tests are");
    expect(said).toContain("The script sets TESTS=1 after the run");
    expect(said).toContain("turri's agents may not change the testing scripts");
    expect(existsSync(join(testsDir, "test_conformance_hello.py"))).toBe(false);
  });

  it("stops after two idle unit repairs even when the conformance suite keeps passing", async () => {
    writeFileSync(join(codeDir, "app.py"), "print('hello')\n");
    writeTestScripts(root, { unit: "#!/bin/bash\necho 'unit discovery failed'\nexit 1\n" });
    const result = await run({ maxRounds: 5 });
    expect(result.passed).toBe(false);
    expect(result.stuck).toMatchObject({ changedNothing: true, times: 2 });
    expect(result.stuck!.failure).toContain("unit discovery failed");
    expect(result.rounds).toBeLessThan(5);
  });

  it("sends unit tests that fail once the suite passes back to the same agent - done is both", async () => {
    breaksUnitOnce = true;
    const result = await run();
    expect(result.passed).toBe(true);
    expect(
      asked.filter((turn) => turn.role === "conformance agent" && turn.prompt.includes("The conformance tests pass, but the code's unit tests do not")),
    ).toHaveLength(1);
    expect(readFileSync(join(codeDir, "test_app.py"), "utf8")).not.toContain("broken by the fix");
  });

  it("has the agent move a conformance test it wrote into the code folder to the tests folder - no unit test removed by it", async () => {
    misplaces = true;
    const result = await run();
    expect(result.passed).toBe(true);
    const moved = asked.find((turn) => turn.prompt.includes("These are conformance tests, in the code folder"))!;
    expect(moved.prompt).toContain(`Conformance tests live in your working directory, ${testsDir}, and nowhere else. Move these there`);
    expect(existsSync(join(codeDir, "test_conformance_app.py"))).toBe(false);
    // Gone from the code folder, it was never a unit test: nothing to justify.
    expect(result.testRemovals).toEqual([]);
  });

  async function existingApplication(folder = "suite") {
    const { buildIntoOf, chooseTests } = await import("../../src/project/place.ts");
    writeFileSync(join(root, "config.turri.yaml"), "build-into: app\nreview: false\n");
    const place = buildIntoOf(root)!;
    const unit = readFileSync(join(codeDir, "test_app.py"));
    codeDir = place.code;
    testsDir = chooseTests(place, folder);
    mkdirSync(codeDir, { recursive: true });
    writeFileSync(join(codeDir, "test_app.py"), unit);
    writeFileSync(join(codeDir, "app.py"), "print('hello')\n");
    writeFileSync(join(codeDir, "guide.md"), "Example: conformance tests of app:print-hello\n");
  }

  it("does not reuse or discard an occupied legacy suite under the unit tree", async () => {
    await existingApplication("tests/e2e");
    mkdirSync(testsDir, { recursive: true });
    writeFileSync(join(testsDir, "kept.py"), "# existing");
    expect(String(await stopped())).toContain("tests/e2e");
    expect(asked).toEqual([]);
    expect(readFileSync(join(testsDir, "kept.py"), "utf8")).toBe("# existing");
  });

  it.each([".prettierignore", "tests/architecture/layout.test.ts", "vitest.config.ts"])(
    "rolls back a conformance workaround in %s even with review off",
    async (file) => {
      await existingApplication();
      const path = join(codeDir, file);
      mkdirSync(join(path, ".."), { recursive: true });
      if (file !== ".prettierignore") writeFileSync(path, "original");
      changeHost = () => writeFileSync(path, "ignore the suite");
      expect(String(await stopped())).toContain(file);
      if (file === ".prettierignore") expect(existsSync(path)).toBe(false);
      else expect(readFileSync(path, "utf8")).toBe("original");
    },
  );

  it("asks to move only the new misplaced test in a folder built into, even on a retry", async () => {
    await existingApplication();
    misplaces = true;
    const result = await run({ maxRounds: 3 });
    const moves = asked.filter((turn) => turn.prompt.includes("These are conformance tests, in the code folder"));
    expect(moves).toHaveLength(1);
    expect(moves[0]!.prompt).toContain("test_conformance_app.py");
    expect(moves[0]!.prompt).not.toContain("guide.md");
    expect(result.passed).toBe(true);
  });

  it("fixes a test bug in the test, leaving the code as it is", async () => {
    writeFileSync(join(codeDir, "app.py"), "print('hello')\n");
    firstTestWrong = true;
    onFailure = "fix test";
    const result = await run();
    expect(result.passed).toBe(true);
    expect(result.codeChanged).toBe(false);
    expect(result.rounds).toBe(2);
    expect(asked.filter((turn) => turn.role === "debugger")).toHaveLength(0);
    expect(readFileSync(join(testsDir, "test_conformance_hello.py"), "utf8")).toContain("'hello'");
  });

  it("does not finish until the tests pass review - a placeholder acceptance test goes back with exactly what is wrong", async () => {
    const { createExecutor } = await import("../../src/agent/pi.ts");
    const made = (createExecutor as unknown as { mock: { calls: Array<[{ label?: string }]> } }).mock.calls;
    const reviewersBefore = made.filter(([opts]) => opts.label?.endsWith("test reviewer")).length;
    let reviews = 0;
    reviewSays = () =>
      (reviews += 1) === 1
        ? {
            pass: false,
            problems: [
              {
                file: "test_acceptance_hello.py",
                test: "test_prints_hello_and_exits_0",
                kind: "bad",
                what: "It asserts nothing: assertTrue(true) is a placeholder, not the acceptance test.",
              },
            ],
          }
        : { pass: true, problems: [] };
    const result = await run();
    expect(result.passed).toBe(true);
    const reviewTurns = asked.filter((turn) => turn.role === "reviewer");
    expect(reviewTurns).toHaveLength(2);
    // The first finds everything at once; the second checks what the first sent back, rather than starting over.
    expect(reviewTurns[0]!.prompt).toContain("The first review finds every problem, in that one review");
    expect(reviewTurns[0]!.prompt).toContain("The conformance suite and the unit tests pass. Review the tests the run added or changed.");
    expect(reviewTurns[0]!.prompt).toContain("never mocks, stubs or replaces any part of the software under test");
    expect(reviewTurns[0]!.prompt).toContain(
      "<scenario>\nacceptance scenario prints-hello of app:print-hello:\nRunning the app prints hello and exits 0.\n</scenario>",
    );
    expect(reviewTurns[1]!.prompt).toContain("The problems of your last review the conformance agent was given:");
    expect(reviewTurns[1]!.prompt).toContain("1. BAD · test_acceptance_hello.py · test_prints_hello_and_exits_0: It asserts nothing");
    expect(reviewTurns[1]!.prompt).toContain("<what changed since your last review - a diff of the tests folder>");
    const feedback = asked.find((turn) => turn.role === "conformance agent" && turn.prompt.includes("found how to make them better"))!;
    expect(feedback.prompt).toContain(
      "1. BAD · test_acceptance_hello.py · test_prints_hello_and_exits_0: It asserts nothing: assertTrue(true) is a placeholder",
    );
    expect(feedback.prompt).toContain("call submit_work, last: an answer for each problem");
    // One reviewer for the run: its task once, its reviews as turns of the same session.
    expect(made.filter(([opts]) => opts.label?.endsWith("test reviewer")).length - reviewersBefore).toBe(1);
  });

  it("for a memento change, labels, shows and reviews the scenarios of the functionalities it touches", async () => {
    const diff = "--- a/app.plain\n+++ b/app.plain\n@@ -1 +1 @@\n-The app prints hi.\n+The app prints hello.\n";
    const result = await run({ diff });
    expect(result.passed).toBe(true);
    const writer = asked.find((turn) => turn.role === "conformance agent")!;
    expect(writer.prompt).toContain("The scenarios of the functional specs the change touches, as they are now:\n<acceptance tests>\n");
    expect(writer.prompt).toContain("acceptance scenario prints-hello of app:print-hello:\nRunning the app prints hello and exits 0.");
    expect(writer.prompt).toContain("and the code, where a test shows it does not\ndo what they say.");
    // Its first tests leave the acceptance scenario out: sent back to label it, as a functionality's own run does.
    expect(asked.some((turn) => turn.role === "conformance agent" && turn.prompt.includes("are not labelled yet"))).toBe(true);
    const review = asked.find((turn) => turn.role === "reviewer")!.prompt;
    expect(review).toContain("the functionalities the change touches (app:print-hello)");
    expect(review).toContain("<scenario>\nacceptance scenario prints-hello of app:print-hello:\nRunning the app prints hello and exits 0.\n</scenario>");
  });

  it("for a memento change, sends back a label that names nothing the tests are written for, and leaves the tests of an unchanged scenario as they are", async () => {
    mkdirSync(join(root, "tests", "app"), { recursive: true });
    writeFileSync(
      join(root, "tests", "app", "print-hello.plain"),
      testPlainFile("app", "print-hello", {
        conformance: ["# checks\nThe app prints hello."],
        acceptance: ["# prints-hello\nRunning the app prints hello and exits 0."],
      }),
    );
    acceptanceTests("take-no-arguments", "# no-arguments\nRunning the app with no arguments exits 0.");
    writePlain(root, "app.plain", APP + "# print-hello\nThe app prints hello.\n\n# take-no-arguments\nThe app takes no arguments.\n");
    // The tests already there: an unchanged scenario's, and one of a scenario taken out.
    mkdirSync(testsDir, { recursive: true });
    const unchanged =
      "# conformance tests of app:take-no-arguments\nimport subprocess, sys, unittest\n\nclass Arguments(unittest.TestCase):\n" +
      "    # acceptance scenario no-arguments of app:take-no-arguments\n    def test_no_arguments(self):\n" +
      "        self.assertEqual(subprocess.run([sys.executable, 'app.py']).returncode, 0)\n";
    writeFileSync(join(testsDir, "test_arguments.py"), unchanged);
    writeFileSync(
      join(testsDir, "test_gone.py"),
      "import unittest\n\nclass Gone(unittest.TestCase):\n    # acceptance scenario waves of app:print-hello\n    def test_waves(self):\n        pass\n",
    );
    const scenario = (id: string, text: string) => ({ id, text, linked_resources: [] });
    const recorded = {
      "functional specs": [
        {
          id: "print-hello",
          markdown: "The app prints hello.",
          linked_resources: [],
          conformance_tests: [scenario("checks", "The app prints hello.")],
          acceptance_tests: [scenario("prints-hello", "Running the app prints hello and exits 0.")],
        },
        {
          id: "take-no-arguments",
          markdown: "The app takes no arguments.",
          linked_resources: [],
          conformance_tests: [],
          acceptance_tests: [scenario("no-arguments", "Running the app with no arguments exits 0.")],
        },
      ],
    };
    const diff = "--- a/app.plain\n+++ b/app.plain\n@@ -1 +1 @@\n-The app prints hi.\n+The app prints hello.\n";
    const result = await regenerateConformanceTests({ plainFile: join(root, "app.plain"), buildDir: codeDir, conformanceDir: testsDir, diff, recorded });
    expect(result.passed).toBe(true);
    const sentBack = asked.find((turn) => turn.role === "conformance agent" && turn.prompt.includes("These labels name no functional spec"))!;
    expect(sentBack.prompt).toContain(`- test_gone.py: "acceptance scenario waves of app:print-hello"`);
    expect(readFileSync(join(testsDir, "test_gone.py"), "utf8")).not.toContain("scenario waves");
    expect(readFileSync(join(testsDir, "test_arguments.py"), "utf8")).toBe(unchanged);
  });

  it("for a memento change, shows the agent and the debugger the scenarios of every functionality it touches, labelled - not only the last one's", async () => {
    acceptanceTests("take-no-arguments", "# no-arguments\nRunning the app with no arguments exits 0.");
    writePlain(root, "app.plain", APP + "# print-hello\nThe app prints hello.\n\n# take-no-arguments\nThe app takes no arguments.\n");
    const diff = "--- a/app.plain\n+++ b/app.plain\n@@ -1 +1 @@\n-The app prints hi.\n+The app prints hello.\n+The app takes no arguments.\n";
    onFailure = "touch tests";
    extraLabels = ["# conformance tests of app:take-no-arguments", "# acceptance scenario no-arguments of app:take-no-arguments"];
    await regenerateConformanceTests({ plainFile: join(root, "app.plain"), buildDir: codeDir, conformanceDir: testsDir, diff, maxRounds: 5 });
    const both =
      "<acceptance tests>\nacceptance scenario prints-hello of app:print-hello:\nRunning the app prints hello and exits 0.\n\nacceptance scenario no-arguments of app:take-no-arguments:\nRunning the app with no arguments exits 0.\n</acceptance tests>";
    expect(asked.find((turn) => turn.role === "conformance agent")!.prompt).toContain(both);
    expect(asked.find((turn) => turn.role === "debugger")!.prompt).toContain(both);
  });

  it("tells an agent that wrote no tests that there are none, and stops after three asks rather than every round", async () => {
    writesNothing = true;
    const result = await run();
    expect(result.passed).toBe(false);
    expect(result.unlabelled).toEqual(expect.arrayContaining([expect.stringContaining('No test file is labelled "conformance tests of app:print-hello"')]));
    const writers = asked.filter((turn) => turn.role === "conformance agent");
    expect(writers).toHaveLength(4);
    expect(writers[1]!.prompt).toContain("There are no tests in your tests folder - nothing ran.");
    const { describeStop } = await import("../../src/regenerate/stop-report.ts");
    expect(describeStop({ moduleName: "app", funcId: "print-hello", at: "conformance", conformance: result })).toContain("were never written and labelled");
  });

  describe("a functional spec regenerated again", () => {
    const again = {
      fresh: false,
      add: [],
      patch: [],
      again: [{ funcId: "print-hello", text: "The app prints hello.", module: "app" }],
      delete: [],
      mechanical: false,
    };
    /** Its tests as the code it replaced left them: labelled, and passing on the new code too. */
    const oldTests = () => {
      writeFileSync(join(codeDir, "app.py"), "print('hello')\n");
      mkdirSync(testsDir, { recursive: true });
      writeFileSync(
        join(testsDir, "test_conformance_hello.py"),
        "# conformance tests of app:print-hello\n# acceptance scenario prints-hello of app:print-hello\n" +
          "import subprocess, sys, unittest\n\nclass Hello(unittest.TestCase):\n    def test_prints_hello(self):\n" +
          "        out = subprocess.run([sys.executable, 'app.py'], capture_output=True, text=True).stdout\n        self.assertEqual(out.strip(), 'hello')\n",
      );
    };

    it("lands on its old tests as they are when they pass on the new code - no test file changed", async () => {
      oldTests();
      writesNothing = true;
      const before = readFileSync(join(testsDir, "test_conformance_hello.py"), "utf8");
      const result = await run({ cases: again });
      expect(result.passed).toBe(true);
      expect(readFileSync(join(testsDir, "test_conformance_hello.py"), "utf8")).toBe(before);
    });

    it("does not land when its old tests fail on the new code and stay failing", async () => {
      oldTests();
      // The new code prints something else, and the agent changes nothing for it.
      writeFileSync(join(codeDir, "app.py"), "print('hi')\n");
      writesNothing = true;
      const result = await run({ cases: again });
      expect(result.passed).toBe(false);
    });
  });

  it("sends the conformance agent what the arbiter upholds of the second review - a functionality not tested black box - and then goes on once the tests pass, without another", async () => {
    const missing = { file: "test_acceptance_hello.py", kind: "missing", what: "The acceptance test skips the backup it checks.", blocking: true };
    reviewSays = () => ({ pass: false, problems: [missing] });
    arbiterRules = () => [{ problem: 1, uphold: true, why: "the acceptance test skips what it checks" }];
    const result = await run({ maxRounds: 15 });
    // An optimiser, not a gate: what the last review sent back is worked on, and once the suite passes the run goes on.
    expect(result.passed).toBe(true);
    expect(asked.filter((turn) => turn.role === "reviewer")).toHaveLength(2);
    // Only the second review that sends them back is weighed: the first goes to the conformance agent as it is.
    expect(asked.filter((turn) => turn.role === "arbiter")).toHaveLength(1);
    const feedback = asked.filter((turn) => turn.role === "conformance agent" && turn.prompt.includes("found how to make them better"));
    expect(feedback).toHaveLength(2);
    expect(feedback.at(-1)!.prompt).toContain("1. BLOCKING · MISSING · test_acceptance_hello.py: The acceptance test skips the backup it checks.");
    // The tests' notes, beside them - never the code's, which the coding agents read.
    expect(readFileSync(join(testsDir, ".turri-notes.md"), "utf8")).toContain(
      "the conformance tests went on after 2 reviews, the last one's problems worked on but not reviewed again",
    );
    expect(existsSync(join(codeDir, ".turri-notes.md")) ? readFileSync(join(codeDir, ".turri-notes.md"), "utf8") : "").not.toContain(
      "the conformance tests went on after 2 reviews",
    );
  });

  it("approves the tests at the second failed review when the arbiter finds the reviewer picky - what it let go is kept in the notes", async () => {
    reviewSays = () => ({ pass: false, problems: [{ file: "test_acceptance_hello.py", kind: "bad", what: "It could log more.", blocking: false }] });
    arbiterRules = () => [{ problem: 1, uphold: false, why: "a nitpick: logging is not what the memento states" }];
    const result = await run();
    expect(result.passed).toBe(true);
    expect(asked.filter((turn) => turn.role === "reviewer")).toHaveLength(2);
    expect(asked.filter((turn) => turn.role === "arbiter")).toHaveLength(1);
    expect(asked.find((turn) => turn.role === "arbiter")!.prompt).toContain("You are the arbiter of the conformance tests of functional spec app:print-hello");
    expect(result.reviewWaived).toEqual([{ file: "test_acceptance_hello.py", kind: "bad", what: "It could log more.", blocking: false }]);
    // The tests' notes, beside them - never the code's, which the coding agents read.
    expect(readFileSync(join(testsDir, ".turri-notes.md"), "utf8")).toContain("the arbiter let go what the conformance test review raised");
    expect(existsSync(join(codeDir, ".turri-notes.md")) ? readFileSync(join(codeDir, ".turri-notes.md"), "utf8") : "").not.toContain(
      "the arbiter let go what the conformance test review raised",
    );
  });

  it("stops with what the review last found when the tests never pass it", async () => {
    reviewSays = () => ({
      pass: false,
      problems: [{ file: "test_acceptance_hello.py", kind: "missing", what: "The acceptance test's exit code check is missing." }],
    });
    const result = await run({ maxRounds: 3 });
    expect(result.passed).toBe(false);
    expect(result.review).toEqual([{ file: "test_acceptance_hello.py", kind: "missing", what: "The acceptance test's exit code check is missing." }]);
    const { describeStop } = await import("../../src/regenerate/stop-report.ts");
    expect(describeStop({ moduleName: "app", funcId: "print-hello", at: "conformance", conformance: result })).toContain("never passed review");
  });

  it("has the debugger look at once at a run the time limit stopped - and stops the pulse when it finds the suite only slow", async () => {
    // The suite gets on - it installs, it builds - and is still going when the limit stops it.
    writeTestScripts(root, { conformance: "#!/bin/bash\necho 'installing packages ... done'\necho 'building ... done'\nsleep 30\n" });
    const { setScriptTimeoutForTests } = await import("../../src/workbench/test-scripts.ts");
    setScriptTimeoutForTests(2000);
    onTestFinished(() => setScriptTimeoutForTests(undefined));
    debuggerSays = () => ({
      root_cause: "It installed and built, and was still going: the suite needs more than 2s.",
      fix: "Give it more time.",
      too_slow: true,
    });
    const { EnvironmentError, describeEnvironmentError } = await import("../../src/sandbox/environment-error.ts");
    const error = await stopped();

    expect(error).toBeInstanceOf(EnvironmentError);
    // Looked at the first timeout - not sent to the conformance agent to guess at, round after round.
    const debuggers = asked.filter((turn) => turn.role === "debugger");
    expect(debuggers).toHaveLength(1);
    expect(debuggers[0]!.prompt).toContain("The conformance testing script of the codebase in");
    expect(debuggers[0]!.prompt).toMatch(/The time limit stopped this run: it had run \d+\.\ds of the 2\.0s a test run may take, and had not finished\./);
    expect(debuggers[0]!.prompt).toContain("building ... done");
    expect(asked.some((turn) => turn.role === "conformance agent" && turn.prompt.includes("The time limit stopped this run"))).toBe(false);
    const said = describeEnvironmentError(error as InstanceType<typeof EnvironmentError>);
    expect(said).toContain("the environment lacks more time for a test run than its 2s limit");
    expect(said).toContain("the suite needs more than 2s");
    expect(said).toContain("raise `command-timeout`, in seconds, above 2 (e.g. `command-timeout: 6`) in config.turri.yaml");
    // Rolled back: the tests it wrote are gone.
    expect(existsSync(join(testsDir, "test_conformance_hello.py"))).toBe(false);
  });

  it("sends a run the time limit stopped back to the agent with what the debugger found when something hangs - the tests, here - and goes on", async () => {
    // A test that waits forever until it is fixed: the stub's first tests are the hanging kind.
    writeFileSync(join(codeDir, "app.py"), "print('hello')\n");
    writeTestScripts(root, {
      conformance:
        '#!/bin/bash\nWORK="$(mktemp -d)" && cp -R "$1"/. "$WORK" && cd "$WORK" || exit 2\ngrep -rq WAIT_FOREVER --include=*.py "$2" && { echo \'test_prints_hello ...\'; sleep 30; }\npython3 -m unittest discover -s "$2" -t "$2"\n',
    });
    const { setScriptTimeoutForTests } = await import("../../src/workbench/test-scripts.ts");
    setScriptTimeoutForTests(2000);
    onTestFinished(() => setScriptTimeoutForTests(undefined));
    hangsFirst = true;
    onFailure = "fix test";
    debuggerSays = () => ({ root_cause: "test_prints_hello waits on a marker nothing clears.", fix: "Take the WAIT_FOREVER marker out of the test." });
    const result = await run();
    expect(result.passed).toBe(true);
    expect(asked.filter((turn) => turn.role === "debugger")).toHaveLength(1);
    const told = asked.find((turn) => turn.role === "conformance agent" && turn.prompt.includes("<root cause>"))!;
    expect(told.prompt).toContain("The time limit stopped");
    expect(told.prompt).toContain("test_prints_hello waits on a marker nothing clears.");
  });
});
