import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { writePlain, writeTestScripts } from "../support/index.ts";
import { NOTES_FILE } from "../../src/project/paths.ts";
import { readNotes } from "../../src/workbench/notes.ts";
import { BEGIN } from "../../src/agent/pi.ts";

/** The agent is stubbed: it writes a unit test and runs the whole suite, and it passes. */
const prompts: string[] = [];
/** The images each agent is made with, by its label. */
const imagesGiven: Array<{ label?: string; images?: unknown[]; system?: string; model?: string }> = [];
type StubSession = { tools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }>; task?: string };
async function agentRunning(command: string, session: StubSession, prompt: string) {
  // Asked to leave notes, it does - and that is not a turn the test is about.
  if (prompt.includes("Before you finish: call update_notes")) {
    await session.tools
      .find((candidate) => candidate.name === "update_notes")!
      .execute("id", {
        changes: [{ section: "where", action: "add", text: "stub agent was here" }],
      });
    return "Done.";
  }
  // Asked to hand the work over once it passes, it does - not a turn the test is about either.
  if (prompt.startsWith("The work passes. Call submit_work")) {
    await session.tools.find((candidate) => candidate.name === "submit_work")?.execute("id", { summary: "Done.", changes: [] });
    return "Handed over.";
  }
  // Its task is its instructions: the turn that begins it reads as the task.
  prompts.push(prompt === BEGIN ? (session.task ?? prompt) : prompt);
  // The conformance agent checks its suite; the coding agent, which has none, its unit tests.
  const check = session.tools.find((tool) => tool.name === "run_conformance_tests") ?? session.tools.find((tool) => tool.name === "run_unit_tests")!;
  await check.execute("id", { command });
  return "Done.";
}
/** As a real agent would: a unit test, then the whole suite - the run the harness then repeats. */
async function passingAgent(session: StubSession, prompt: string) {
  if (prompt.includes("Before you finish: call update_notes")) return agentRunning("", session, prompt);
  // A reviewer passes what it is shown.
  const own = (name: string) => session.tools.find((tool) => tool.name === name);
  if (own("submit_review")) return (await own("submit_review")!.execute("id", { pass: true, problems: [] }), "Done.");
  await session.tools
    .find((tool) => tool.name === "write")!
    .execute("id", {
      path: "test_app.py",
      content: "import unittest\n\nclass AppTest(unittest.TestCase):\n    def test_ok(self):\n        self.assertTrue(True)\n",
    });
  return agentRunning("python3 -m unittest discover", session, prompt);
}
vi.mock("../../src/agent/pi.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/agent/pi.ts")>();
  return {
    ...actual,
    createExecutor: async (opts: {
      customTools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }>;
      task?: string;
      label?: string;
      images?: unknown[];
      system?: string;
      model?: string;
    }) => {
      imagesGiven.push({ label: opts.label, images: opts.images, system: opts.system, model: opts.model });
      return { tools: opts.customTools, task: opts.task, dispose() {} };
    },
    ask: vi.fn(passingAgent),
  };
});

const { applyPlainDiff, snapshotMemento } = await import("../../src/regenerate/plain-diff.ts");
const { describePlainDiff } = await import("../../src/regenerate/plain-diff-result.ts");
const { regeneratePlainDiff } = await import("../../src/regenerate/regenerate.ts");
const { buildPlainDiffPrompt } = await import("../../src/regenerate/prompt.ts");
const { codeTree, readRecord } = await import("../../src/codebase/records.ts");
const { createSteering } = await import("../../src/regenerate/steering.ts");
const { listFiles } = await import("../../src/codebase/code-files.ts");
/** The memento as the parser has it now. */
const parsed = () => plainFileParser("app.plain", resolveTemplateDirs(join(dir, "app.plain")))[1];
const { plainFileParser } = await import("../../src/plain/parser.ts");
const { resolveTemplateDirs } = await import("../../src/plain/files.ts");

let dir: string;
let cwd: string;
/** A functional spec's func-id: the words of its first line, up to a comma. */
const idOf = (text: string) =>
  text
    .split(/[,\n]/)[0]!
    .toLowerCase()
    .match(/[a-z0-9]+/g)!
    .join("-");
const plain = (fs: string[]) =>
  `***implementation reqs***\n\n- Python.\n\n***functional specs***\n\n${fs.map((text) => `# ${idOf(text)}\n${text}`).join("\n\n")}\n`;
/** The change to app.plain: a functional spec it adds has no scenarios, and so no test plain file. */
const diffOf = (before: string, after: string) =>
  [
    "diff --git a/app.plain b/app.plain",
    "--- a/app.plain",
    "+++ b/app.plain",
    `@@ -1,${before.split("\n").length - 1} +1,${after.split("\n").length - 1} @@`,
    ...before
      .split("\n")
      .slice(0, -1)
      .map((line) => `-${line}`),
    ...after
      .split("\n")
      .slice(0, -1)
      .map((line) => `+${line}`),
    "",
  ].join("\n");

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "turri-specdiff-")));
  writeTestScripts(dir);
  cwd = process.cwd();
  process.chdir(dir);
  prompts.length = 0;
  imagesGiven.length = 0;
  // A test that makes the agent fail must not leave it failing for the next one.
  const { ask } = await import("../../src/agent/pi.ts");
  vi.mocked(ask).mockImplementation(passingAgent as never);
});
afterEach(() => {
  process.chdir(cwd);
  rmSync(dir, { recursive: true, force: true });
});

/**
 * A memento the person's git applied a diff to: as their git config writes it - with Git for Windows' core.autocrlf, CRLF,
 * as the rest of their checkout - read with the line endings the parser reads it with.
 */
const plainSourceText = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");

describe("applying the ***plain diff with git", () => {
  it("applies it, accepts it already applied, and refuses one that fits neither way", () => {
    const before = plain(["One."]);
    const after = plain(["One.", "Two."]);
    writePlain(dir, "app.plain", before);
    const diff = diffOf(before, after);

    expect(applyPlainDiff(diff, dir)).toBe("applied");
    expect(plainSourceText(join(dir, "app.plain"))).toBe(after);
    expect(applyPlainDiff(diff, dir)).toBe("already applied");

    writePlain(dir, "app.plain", plain(["Something else entirely."]));
    expect(() => applyPlainDiff(diff, dir)).toThrow(/does not apply/);
  });
});

describe("the change agent's prompt", () => {
  it("carries the diff and every memento as it now stands, the required modules' first", () => {
    const prompt = buildPlainDiffPrompt({
      moduleName: "app",
      diff: "+Two.",
      mementoSections: {
        conformance_tests: [],
        acceptance_tests: [],
        definitions: [],
        "implementation reqs": ["- Python."],
        "test reqs": [],
        "functional specs": ["One.", "Two."],
      },
      funcIds: ["one", "two"],
      required: [{ module: "base", funcId: "base", spec: "Base." }],
      linkedResources: [],
      empty: false,
    });
    // Not told section by section: the raw diff, with which tag each ***heading*** in it is.
    expect(prompt).toContain("+Two.\n</memento change>");
    expect(prompt).toContain("***implementation reqs*** is\n<implementation reqs>");
    expect(prompt.indexOf('module="base" id="base"')).toBeLessThan(prompt.indexOf('module="app" id="two"'));
    expect(prompt).toContain("Implement what the change adds. Update what it changes. Remove what it removes");
  });

  it("says so when there is nothing built to change", () => {
    const prompt = buildPlainDiffPrompt({
      moduleName: "app",
      diff: "+One.",
      linkedResources: [],
      required: [],
      empty: true,
      mementoSections: {
        conformance_tests: [],
        acceptance_tests: [],
        definitions: [],
        "implementation reqs": [],
        "test reqs": [],
        "functional specs": ["One."],
      },
      funcIds: ["one"],
    });
    expect(prompt).toContain("Nothing is built yet");
  });
});

describe("regenerating code from a ***plain diff", () => {
  it.each([
    { failures: ["alpha", "beta", "alpha", "beta", "alpha"], visits: [] },
    { failures: ["alpha", "alpha", "alpha", "alpha", "alpha", "alpha"], visits: [3, 6] },
  ])("asks the debugger after each consecutive streak, not across different failures: $failures", async ({ failures, visits }) => {
    writePlain(dir, "app.plain", plain(["One."]));
    writeTestScripts(dir, { unit: `#!/bin/bash\ngrep -q '^ok' "$1/state.txt" && exit 0\ncat "$1/state.txt"\nexit 1\n` });
    const { ask } = await import("../../src/agent/pi.ts");
    const debuggedAt: number[] = [];
    let turns = 0;
    vi.mocked(ask).mockImplementation((async (session: StubSession, prompt: string) => {
      const diagnosis = session.tools.find((tool) => tool.name === "submit_diagnosis");
      if (diagnosis) {
        debuggedAt.push(turns);
        await diagnosis.execute("id", { root_cause: "Wrong state.", fix: "Write ok." });
        return "Diagnosed.";
      }
      if (prompt.includes("call update_notes") || prompt.startsWith("The work passes.")) return agentRunning("", session, prompt);
      const failure = failures[turns++];
      await session.tools.find((tool) => tool.name === "write")!.execute("id", { path: "state.txt", content: failure ? `error: ${failure}\n` : "ok\n" });
      return "Updated.";
    }) as never);
    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["Two."])), cwd: dir, unitReview: false });
    expect(result.passed).toBe(true);
    expect(result.attempts).toBe(failures.length + 1);
    expect(debuggedAt).toEqual(visits);
    expect(result.diagnosed).toEqual(visits.map(() => "Wrong state."));
  });

  it("rechecks a steer received during review before landing the newer memento", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    const memento = snapshotMemento("app.plain", { cwd: dir });
    const steering = createSteering(memento.tree);
    writePlain(dir, "app.plain", plain(["One.\n  - Twice."]));
    const newer = parsed();
    const { ask } = await import("../../src/agent/pi.ts");
    vi.mocked(ask).mockImplementation((async (session: StubSession, prompt: string) => {
      if (session.tools.some((tool) => tool.name === "submit_review")) {
        steering.target = steering.agent = newer;
        steering.steers = 1;
        steering.notes.push("changed during review");
      }
      return passingAgent(session, prompt);
    }) as never);
    const result = await regeneratePlainDiff({
      plainFile: "app.plain",
      diff: diffOf(plain(["One."]), plain(["One."])),
      cwd: dir,
      applied: "already applied",
      memento,
      steering,
      unitReview: true,
    });
    expect(result).toMatchObject({ passed: true, attempts: 2, steered: ["changed during review"] });
    expect(steering.told).toBe(newer);
    expect(readRecord(result.buildDir)).toEqual(codeTree(newer));
  });

  it("disconnects steering when the coding agent throws before its first unit run", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    const steering = createSteering(parsed());
    const { ask } = await import("../../src/agent/pi.ts");
    vi.mocked(ask).mockImplementationOnce(async () => {
      expect(steering.deliver).toBeDefined();
      throw new Error("coding turn interrupted");
    });
    await expect(regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["Two."])), cwd: dir, steering })).rejects.toThrow(
      "coding turn interrupted",
    );
    expect(steering.deliver).toBeUndefined();
  });

  it("has a debugger look at a failure that repeats 3 times running, and gives the coding agent its root cause and fix", async () => {
    writeFileSync(join(dir, "config.yaml"), "review: false\n");
    writePlain(dir, "app.plain", plain(["One."]));
    await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One."])), cwd: dir, applied: "already applied" });
    const failing = "import unittest\n\nclass AppTest(unittest.TestCase):\n    def test_ok(self):\n        raise RuntimeError('no such table: users')\n";
    const passing = "import unittest\n\nclass AppTest(unittest.TestCase):\n    def test_two(self):\n        self.assertEqual(2, 1 + 1)\n";
    const debuggerSaw: string[] = [];
    let coderTurns = 0;
    const { ask } = await import("../../src/agent/pi.ts");
    vi.mocked(ask).mockImplementation((async (session: StubSession, prompt: string) => {
      const own = (name: string) => session.tools.find((tool) => tool.name === name);
      if (own("submit_diagnosis")) {
        debuggerSaw.push(session.task ?? "");
        await own("submit_diagnosis")!.execute("id", {
          root_cause: "every connection opens its own in-memory database",
          fix: "use StaticPool in the test engine",
        });
        return "Done.";
      }
      if (prompt.includes("Before you finish: call update_notes")) return agentRunning("", session, prompt);
      if (prompt.startsWith("The work passes. Call submit_work")) return agentRunning("", session, prompt);
      coderTurns += 1;
      // It keeps failing the same way until it is told the cause.
      const told = prompt.includes("use StaticPool in the test engine");
      await own("write")!.execute("id", { path: "test_app.py", content: told ? passing : failing });
      return agentRunning("python3 -m unittest discover", session, prompt);
    }) as never);

    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One.", "Two."])), cwd: dir });

    expect(result.passed).toBe(true);
    // Once, after the third failure in a row: the run it saw, and the testing script that decides.
    expect(debuggerSaw).toHaveLength(1);
    expect(debuggerSaw[0]).toContain("have failed the same way 3 times in a row");
    expect(debuggerSaw[0]).toContain("no such table: users");
    expect(debuggerSaw[0]).toContain("<testing script path=");
    // How long the run took against its limit: it ended on its own, and the limit had no part in it.
    expect(debuggerSaw[0]).toMatch(/This run ended on its own - exit 1, after \d+\.\ds of the 120\.0s a test run may take\. The time limit did not stop it/);
    expect(debuggerSaw[0]).not.toContain("<timed out>");
    expect(imagesGiven.some((agent) => agent.label === "app memento change debugger")).toBe(true);
    const told = prompts.find((prompt) => prompt.includes("a debugger looked at it with fresh eyes"));
    expect(told).toContain("<root cause>\nevery connection opens its own in-memory database\n</root cause>");
    expect(told).toContain("<fix>\nuse StaticPool in the test engine\n</fix>");
    expect(coderTurns).toBe(4);
    // What it found is kept for every agent after, whatever the coding agent writes down - and said in the pulse's story.
    expect(readNotes(result.buildDir).pitfalls).toContainEqual(
      expect.stringContaining(
        "the debugger, after 3 failing runs: every connection opens its own in-memory database - the fix: use StaticPool in the test engine",
      ),
    );
    expect(result.diagnosed).toEqual(["every connection opens its own in-memory database"]);
  });

  describe("a unit run the time limit stopped", () => {
    /** The suite, slow or hanging: it gets on - two tests pass - then sleeps past the limit while the code says HANG. */
    const SLOW_SCRIPT =
      "#!/bin/bash\ncd \"$1\" || exit 2\necho 'test_one ... ok'\necho 'test_two ... ok'\nif grep -q HANG test_app.py; then sleep 30; fi\npython3 -m unittest discover\n";
    const hanging = "import unittest\n\nclass AppTest(unittest.TestCase):\n    def test_ok(self):\n        self.assertTrue(True)  # HANG\n";
    const setUp = async (diagnosis: Record<string, unknown>) => {
      writeFileSync(join(dir, "config.yaml"), "review: false\n");
      writePlain(dir, "app.plain", plain(["One."]));
      await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One."])), cwd: dir, applied: "already applied" });
      writeTestScripts(dir, { unit: SLOW_SCRIPT });
      const { setScriptTimeoutForTests } = await import("../../src/workbench/test-scripts.ts");
      setScriptTimeoutForTests(2000);
      onTestFinished(() => setScriptTimeoutForTests(undefined));
      const debuggerSaw: string[] = [];
      const { ask } = await import("../../src/agent/pi.ts");
      vi.mocked(ask).mockImplementation((async (session: StubSession, prompt: string) => {
        const own = (name: string) => session.tools.find((tool) => tool.name === name);
        if (own("submit_diagnosis")) {
          debuggerSaw.push(session.task ?? "");
          await own("submit_diagnosis")!.execute("id", diagnosis);
          return "Done.";
        }
        if (prompt.includes("Before you finish: call update_notes")) return agentRunning("", session, prompt);
        if (prompt.startsWith("The work passes. Call submit_work")) return agentRunning("", session, prompt);
        // It hangs until it is told what hangs.
        const told = prompt.includes("drop the HANG marker");
        await own("write")!.execute("id", { path: "test_app.py", content: told ? hanging.replace("# HANG", "# no longer hangs") : hanging });
        return agentRunning("python3 -m unittest discover", session, prompt);
      }) as never);
      return debuggerSaw;
    };

    it("is looked at by the debugger at once, told how long it ran against its limit, and fixed when something hangs", async () => {
      const debuggerSaw = await setUp({ root_cause: "the test waits on a marker that never clears", fix: "drop the HANG marker" });
      const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One.", "Two."])), cwd: dir });
      expect(result.passed).toBe(true);
      // At the first timeout, not the third.
      expect(debuggerSaw).toHaveLength(1);
      expect(debuggerSaw[0]).toMatch(/The time limit stopped this run: it had run \d+\.\ds of the 2\.0s a test run may take, and had not finished\./);
      expect(debuggerSaw[0]).toContain("<timed out>");
    });

    it("stops the pulse, rolled back, when the debugger finds nothing hangs and the suite only needs more time", async () => {
      const debuggerSaw = await setUp({ root_cause: "two tests passed and it was still going: the suite needs longer than 2s", fix: "none", too_slow: true });
      const { EnvironmentError, describeEnvironmentError } = await import("../../src/sandbox/environment-error.ts");
      const stopped = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One.", "Two."])), cwd: dir }).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(stopped).toBeInstanceOf(EnvironmentError);
      expect(debuggerSaw).toHaveLength(1);
      const said = describeEnvironmentError(stopped as InstanceType<typeof EnvironmentError>);
      expect(said).toContain("the environment lacks more time for a test run than its 2s limit");
      expect(said).toContain("two tests passed and it was still going");
      expect(said).toContain("raise `command-timeout`, in seconds, above 2 (e.g. `command-timeout: 6`) in config.turri.yaml");
      // Rolled back: the change's test is gone.
      expect(readFileSync(join(dir, "plain_modules", "app", "code", "test_app.py"), "utf8")).not.toContain("HANG");
    });
  });

  describe("a unit testing script no code could pass", () => {
    /** A script that runs the tests, then throws their exit code away. */
    const BROKEN_SCRIPT = '#!/bin/bash\ncd "$1" || exit 2\npython3 -m unittest discover\nTESTS=1\nexit $TESTS\n';
    const passing = "import unittest\n\nclass AppTest(unittest.TestCase):\n    def test_two(self):\n        self.assertEqual(2, 1 + 1)\n";
    const setUp = async (diagnosis: Record<string, unknown>) => {
      writeFileSync(join(dir, "config.yaml"), "review: false\n");
      writePlain(dir, "app.plain", plain(["One."]));
      await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One."])), cwd: dir, applied: "already applied" });
      writeTestScripts(dir, { unit: BROKEN_SCRIPT });
      const seen = { debugger: [] as string[], coderTurns: 0 };
      const { ask } = await import("../../src/agent/pi.ts");
      vi.mocked(ask).mockImplementation((async (session: StubSession, prompt: string) => {
        const own = (name: string) => session.tools.find((tool) => tool.name === name);
        if (own("submit_diagnosis")) {
          seen.debugger.push(session.task ?? "");
          await own("submit_diagnosis")!.execute("id", diagnosis);
          return "Done.";
        }
        if (prompt.includes("Before you finish: call update_notes")) return agentRunning("", session, prompt);
        if (prompt.startsWith("The work passes. Call submit_work")) return agentRunning("", session, prompt);
        seen.coderTurns += 1;
        await own("write")!.execute("id", { path: "test_app.py", content: passing });
        return agentRunning("python3 -m unittest discover", session, prompt);
      }) as never);
      return seen;
    };
    const stop = () =>
      regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One.", "Two."])), cwd: dir }).then(
        () => undefined,
        (error: unknown) => error,
      );

    it("stops the pulse at the debugger's first look, rolled back, when it finds the testing script itself is wrong - saying what to change in it", async () => {
      const seen = await setUp({
        root_cause: "the script sets TESTS=1 after the run, throwing the tests' exit code away",
        fix: "remove the line TESTS=1",
        at_fault: "script",
      });
      const { EnvironmentError, describeEnvironmentError } = await import("../../src/sandbox/environment-error.ts");
      const testFile = join(dir, "plain_modules", "app", "code", "test_app.py");
      const before = existsSync(testFile) ? readFileSync(testFile, "utf8") : undefined;
      expect(before).not.toBe(passing);
      const stopped = await stop();
      expect(stopped).toBeInstanceOf(EnvironmentError);
      // The third failure alike brings the debugger, and its verdict ends the rounds: no fourth turn, no twenty.
      expect(seen.debugger).toHaveLength(1);
      expect(seen.debugger[0]).toContain("Set\nat_fault when no code and no tests could pass it");
      expect(seen.coderTurns).toBe(3);
      const said = describeEnvironmentError(stopped as InstanceType<typeof EnvironmentError>);
      expect(said).toContain("the environment lacks a unit testing script that can pass - `run_unittests_python.sh` fails whatever the code and its tests are");
      expect(said).toContain("the script sets TESTS=1 after the run");
      expect(said).toContain("remove the line TESTS=1");
      expect(said).toContain("turri's agents may not change the testing scripts");
      // Rolled back: the code is as it was before the change.
      expect(existsSync(testFile) ? readFileSync(testFile, "utf8") : undefined).toBe(before);
    });

    it("stops the pulse when the debugger finds this machine lacks what the script runs", async () => {
      const seen = await setUp({ root_cause: "`python: command not found` - this machine has no python", fix: "install Python 3.12", at_fault: "machine" });
      const { EnvironmentError, describeEnvironmentError } = await import("../../src/sandbox/environment-error.ts");
      const stopped = await stop();
      expect(stopped).toBeInstanceOf(EnvironmentError);
      expect(seen.debugger).toHaveLength(1);
      const said = describeEnvironmentError(stopped as InstanceType<typeof EnvironmentError>);
      expect(said).toContain("the environment lacks what the unit testing script, `run_unittests_python.sh`, runs on this machine");
      expect(said).toContain("install Python 3.12 - install it on this machine");
    });
  });

  it("ends the coding agent's turn when it goes round in circles in its own runs, and has a debugger on the harness model look at it", async () => {
    writeFileSync(join(dir, "config.yaml"), "review: false\nharness-model: test/strong\n");
    writePlain(dir, "app.plain", plain(["One."]));
    await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One."])), cwd: dir, applied: "already applied" });
    const variant = (signature: string) =>
      `import unittest\n\nclass AppTest(unittest.TestCase):\n    def test_ok(self):\n        def mock_get(${signature}): pass\n        mock_get(self, 'url', params={})\n`;
    const variants = ["url, params=None", "url, **kwargs", "url, params=None, **kwargs"];
    const runsInTurn: number[] = [];
    const toldInRuns: string[] = [];
    const { ask } = await import("../../src/agent/pi.ts");
    vi.mocked(ask).mockImplementation((async (session: StubSession, prompt: string) => {
      const own = (name: string) => session.tools.find((tool) => tool.name === name);
      if (own("submit_diagnosis")) {
        await own("submit_diagnosis")!.execute("id", { root_cause: "the stand-in replaces a method, so it is given self", fix: "take self first" });
        return "Done.";
      }
      if (prompt.includes("Before you finish: call update_notes")) return agentRunning("", session, prompt);
      if (prompt.startsWith("The work passes. Call submit_work")) return agentRunning("", session, prompt);
      prompts.push(prompt === BEGIN ? (session.task ?? prompt) : prompt);
      if (prompt.includes("take self first")) {
        await own("write")!.execute("id", { path: "test_app.py", content: variant("self, url, params=None") });
        await own("run_unit_tests")!.execute("id", {});
        return "Done.";
      }
      // Each signature in turn, the tests run after each - until its turn is ended, or it gives up after 40.
      let runs = 0;
      for (; runs < 40; runs += 1) {
        await own("write")!.execute("id", { path: "test_app.py", content: variant(variants[runs % variants.length]!) });
        const result = (await own("run_unit_tests")!.execute("id", {})) as { terminate?: boolean; content: Array<{ text: string }> };
        if (result.content[0]!.text.includes("You are going round in circles")) toldInRuns.push("warn");
        if (result.terminate === true) break;
      }
      runsInTurn.push(runs + 1);
      return "Done.";
    }) as never);

    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One.", "Two."])), cwd: dir });

    expect(result.passed).toBe(true);
    // Told once at the first state it had failed in before, its turn ended at the second - not 40 runs later.
    expect(toldInRuns).toEqual(["warn"]);
    expect(runsInTurn).toEqual([5]);
    // The debugger came at once, on the stronger model - the harness model, no judge model set.
    expect(imagesGiven.find((agent) => agent.label === "app memento change debugger")?.model).toBe("test/strong");
    const told = prompts.find((prompt) => prompt.includes("a debugger looked at it with fresh eyes"));
    expect(told).toContain("You went round in circles");
    expect(told).toContain("<fix>\ntake self first\n</fix>");
  });

  it("previews the coding task without starting a turn or reporting any files changed", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    const count = prompts.length;
    const result = await regeneratePlainDiff({
      plainFile: "app.plain",
      diff: diffOf(plain(["One."]), plain(["One."])),
      cwd: dir,
      applied: "already applied",
      dryRun: true,
    });
    expect(result).toMatchObject({ attempts: 0, runs: [], passed: false, files: { added: [], changed: [], removed: [] } });
    expect(result.task).toContain("One.");
    expect(prompts).toHaveLength(count);
  });

  it("says the memento gaps its agent met in its report, for the conversation to put to the person", async () => {
    writeFileSync(join(dir, "config.yaml"), "review: false\n");
    writePlain(dir, "app.plain", plain(["One."]));
    await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One."])), cwd: dir, applied: "already applied" });
    const { ask } = await import("../../src/agent/pi.ts");
    vi.mocked(ask).mockImplementation((async (session: StubSession, prompt: string) => {
      const own = (name: string) => session.tools.find((tool) => tool.name === name);
      if (prompt === BEGIN) await own("report_memento_gap")!.execute("id", { question: "Should Two be case-sensitive?", assumption: "Two is case-sensitive" });
      return passingAgent(session, prompt);
    }) as never);
    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One.", "Two."])), cwd: dir });
    expect(result.mementoGaps).toEqual([{ question: "Should Two be case-sensitive?", assumption: "Two is case-sensitive" }]);
    expect(describePlainDiff(result)).toContain("Put each to the user");
    expect(describePlainDiff(result)).toContain("- Should Two be case-sensitive? Meanwhile: Two is case-sensitive");
  });

  it("gives the agent the memento the code is built from - the state before the change - and the change, never the memento after it", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One."])), cwd: dir, applied: "already applied" });
    prompts.length = 0;
    const diff = diffOf(plain(["One."]), plain(["One, loudly.", "Two."]));
    await regeneratePlainDiff({ plainFile: "app.plain", diff, cwd: dir });
    expect(prompts[0]).toContain('<already implemented>\n<module name="app" role="current">');
    expect(prompts[0]).toContain('<functionality module="app" id="one" status="implemented">\nOne.');
    expect(prompts[0]).not.toContain('<functionality module="app" id="two">');
    expect(prompts[0]).not.toContain("One, loudly.\n</functionality>");
    // The change section by section - one reworded, two added - not the raw diff.
    expect(prompts[0]).toContain('<memento change>\n<functional specs change="1 added, 1 changed">');
    expect(prompts[0]).toContain("  functional spec `app:one`\n    before:\n      One.\n    now:\n      One, loudly.");
    expect(prompts[0]).toContain("Added:\n  functional spec `app:two`:\n  Two.");
  });

  it("copies a new base file before briefing the coder on a later diff, but never during its preview", async () => {
    writeFileSync(join(dir, "config.turri.yaml"), "base-folder: base\n");
    mkdirSync(join(dir, "base"));
    const before = plain(["One."]);
    const after = plain(["One.", "Two, using [the model list](base/models.md)."]);
    const options = { plainFile: "app.plain", cwd: dir, applied: "already applied" as const, unitReview: false };
    writePlain(dir, "app.plain", before);
    const first = await regeneratePlainDiff({ ...options, diff: diffOf(before, before) });
    expect(first.passed).toBe(true);
    writeFileSync(join(dir, "base", "models.md"), "Mage.glb\n");
    writePlain(dir, "app.plain", after);
    const diff = diffOf(before, after);
    await regeneratePlainDiff({ ...options, diff, dryRun: true });
    const target = join(first.buildDir, "models.md");
    expect(existsSync(target)).toBe(false);
    prompts.length = 0;
    const next = await regeneratePlainDiff({ ...options, diff });
    expect(next.passed).toBe(true);
    expect(prompts[0]).toContain('in-codebase="models.md"');
    expect(readFileSync(target, "utf8")).toBe("Mage.glb\n");
    expect(next.files.added).not.toContain("models.md");
  });

  it("hands the coding agent a linked image to look at, and its prompt says which attachment it is", async () => {
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489", "hex");
    writeFileSync(join(dir, "mockup.png"), png);
    writePlain(dir, "app.plain", plain(["One."]));
    const diff = diffOf(plain(["One."]), plain(["One.", "Two, as [the mockup](mockup.png) shows."]));

    await regeneratePlainDiff({ plainFile: "app.plain", diff, cwd: dir });

    const coder = imagesGiven.find((agent) => agent.label?.endsWith("coding agent"));
    expect(coder?.images).toEqual([{ type: "image", data: png.toString("base64"), mimeType: "image/png" }]);
    expect(prompts[0]).toContain('<resource name="the mockup" path="mockup.png" type="image/png">\n[an image: attached to your first message, image 1]');
  });

  it("gives the coding agent can_it_fail where the testing scripts run in place, and its run leaves the code as the agent wrote it", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    const { ask } = await import("../../src/agent/pi.ts");
    let checked = "";
    let task = "";
    vi.mocked(ask).mockImplementation((async (session: StubSession & { task?: string }, prompt: string) => {
      const own = (name: string) => session.tools.find((tool) => tool.name === name);
      if (prompt === BEGIN && own("can_it_fail") !== undefined) {
        task = session.task ?? "";
        await own("write")!.execute("id", { path: "app.py", content: "def add(a, b):\n    return a + b\n" });
        await own("write")!.execute("id", {
          path: "test_app.py",
          content:
            "import unittest\nfrom app import add\n\nclass AddTest(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(1, 2), 3)\n",
        });
        const result = (await own("can_it_fail")!.execute("id", { file: "app.py", find: "a + b", replace: "a - b" })) as { content: Array<{ text: string }> };
        checked = result.content[0]!.text;
        return agentRunning("python3 -m unittest discover", session, prompt);
      }
      return passingAgent(session, prompt);
    }) as never);
    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One.", "Two."])), cwd: dir });
    expect(task).toContain("check with can_it_fail that a test fails when it breaks");
    expect(checked).toContain("The unit tests fail with app.py changed: something catches it.");
    expect(result.passed).toBe(true);
    expect(readFileSync(join(dir, "plain_modules", "app", "code", "app.py"), "utf8")).toBe("def add(a, b):\n    return a + b\n");
  });

  it("gives the coding agent no can_it_fail, nor tells it to use one, under mutation-testing: false", async () => {
    writeFileSync(join(dir, "config.yaml"), "mutation-testing: false\n");
    writePlain(dir, "app.plain", plain(["One."]));
    const { ask } = await import("../../src/agent/pi.ts");
    const coders: Array<{ tools: string[]; task: string }> = [];
    vi.mocked(ask).mockImplementation((async (session: StubSession, prompt: string) => {
      if (prompt === BEGIN && session.tools.some((tool) => tool.name === "submit_work"))
        coders.push({ tools: session.tools.map((tool) => tool.name), task: session.task ?? "" });
      return passingAgent(session, prompt);
    }) as never);
    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One.", "Two."])), cwd: dir });
    expect(result.passed).toBe(true);
    expect(coders.length).toBeGreaterThan(0);
    for (const coder of coders) {
      expect(coder.tools).not.toContain("can_it_fail");
      expect(coder.task).not.toContain("can_it_fail");
    }
  });

  it("tells the coding agent up front about its folder and this machine, beside its walls", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    const diff = diffOf(plain(["One."]), plain(["One.", "Two."]));
    await regeneratePlainDiff({ plainFile: "app.plain", diff, cwd: dir });
    const coder = imagesGiven.find((agent) => agent.label?.endsWith("coding agent"))!;
    expect(coder.system).toContain("<sandbox>");
    expect(coder.system).toContain("<your folder and this machine>");
    expect(coder.system).toContain("It is not a git repository, and none above it is yours: `my_diff` shows what you have changed in this pulse.");
  });

  it("stops at once, saying what to install, when the unit testing script on this machine cannot find its toolchain - its agent never asked for notes", async () => {
    writeTestScripts(dir, { unit: "#!/bin/bash\necho 'run_unittests.sh: line 3: flutter: command not found'\nexit 127\n" });
    writePlain(dir, "app.plain", plain(["One."]));
    const { ask } = await import("../../src/agent/pi.ts");
    vi.mocked(ask).mockClear();
    const diff = diffOf(plain(["One."]), plain(["One.", "Two."]));

    const stopped = await regeneratePlainDiff({ plainFile: "app.plain", diff, cwd: dir }).then(
      () => undefined,
      (error: unknown) => error,
    );

    const { EnvironmentError, describeEnvironmentError } = await import("../../src/sandbox/environment-error.ts");
    expect(stopped).toBeInstanceOf(EnvironmentError);
    const said = describeEnvironmentError(stopped as InstanceType<typeof EnvironmentError>);
    expect(said).toContain("**app stopped: the environment lacks `flutter`.**");
    expect(said).toContain("install flutter on this machine");
    // The work is rolled back, notes and all: there is nothing to leave them in.
    expect(vi.mocked(ask).mock.calls.some(([, prompt]) => String(prompt).includes("Before you finish: call update_notes"))).toBe(false);
  });

  it("gives a steer that came between turns as the agent's next turn, runs the tests again, and lands the memento as it was steered to", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    const diff = diffOf(plain(["One."]), plain(["One.", "Two."]));
    const regenerated = snapshotMemento("app.plain", { cwd: dir });
    // While it works, the memento gains a sub-bullet under what it regenerates: the loop steered it, the agent not yet told.
    writePlain(dir, "app.plain", plain(["One.", "Two.\n  - Twice."]));
    const steered = parsed();
    const steering = createSteering(regenerated.tree);
    steering.target = steered;
    steering.agent = steered;
    steering.steers = 1;
    steering.notes.push("functional spec two reads otherwise now");

    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff, cwd: dir, applied: "already applied", memento: regenerated, steering });

    expect(result.passed).toBe(true);
    expect(prompts.some((prompt) => prompt.includes("The memento changed while you work") && prompt.includes("Twice."))).toBe(true);
    expect(result.steered).toEqual(["functional spec two reads otherwise now"]);
    expect(describePlainDiff(result)).toContain("Steered while it ran - the memento changed inside what it was regenerating");
    expect(JSON.stringify(readRecord(result.buildDir))).toContain("Twice.");
    // Told, nothing waits; and the job no longer reaches its agent once it is done.
    expect(steering.told).toBe(steered);
    expect(steering.deliver).toBeUndefined();
  });

  it("from scratch: applies the diff, regenerates the code, and records the current memento", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    const diff = diffOf(plain(["One."]), plain(["One.", "Two."]));

    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff, cwd: dir });

    expect(result.diff).toBe("applied");
    expect(result.passed).toBe(true);
    expect(result.buildDir).toBe(join(dir, "plain_modules", "app", "code"));
    expect(prompts[0]).toContain("<memento change>");
    // Nothing is built: there is no memento before the change - the change is all of it.
    expect(prompts[0]).toContain("Nothing is built yet");
    expect(prompts[0]).not.toContain("<already implemented>\n");
    // What the code is built from: the memento with the change in, and nothing else in the file.
    expect(readRecord(result.buildDir)).toEqual(codeTree(parsed()));
    expect(Object.keys(JSON.parse(readFileSync(join(result.buildDir, ".turri.json"), "utf8"))).sort()).toEqual(["functional specs", "implementation reqs"]);
  });

  it("lands on its unit tests without a review when the config turns the review off - and is reviewed when it does not, shown the unit testing script", async () => {
    const { ask } = await import("../../src/agent/pi.ts");
    let reviews = 0;
    let reviewerTask = "";
    vi.mocked(ask).mockImplementation((async (session: StubSession, prompt: string) => {
      if (session.tools.some((tool) => tool.name === "submit_review")) ((reviews += 1), (reviewerTask = session.task ?? ""));
      return passingAgent(session, prompt);
    }) as never);
    writePlain(dir, "app.plain", plain(["One."]));
    writeFileSync(join(dir, "config.yaml"), "review: false\n");
    const off = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One.", "Two."])), cwd: dir });
    expect(off.passed).toBe(true);
    expect(reviews).toBe(0);

    writeFileSync(join(dir, "config.yaml"), "review: true\n");
    const on = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One.", "Two."]), plain(["One.", "Two.", "Three."])), cwd: dir });
    expect(on.passed).toBe(true);
    expect(reviews).toBeGreaterThan(0);
    // Which tests the script runs, and how, is part of whether they test anything: the reviewer reads it word for word.
    expect(reviewerTask).toMatch(/<unit testing script path="[^"]*run_unittests_python\.sh">\n[\s\S]+\n<\/unit testing script>/);
  });

  it("is judged by its unit tests alone - the conformance testing script is not in its prompt, and the conformance tests are not run", async () => {
    const withTests = (fs: string[]) => plain(fs).replace("***functional specs***", "***test reqs***\n\n- unittest.\n\n***functional specs***");
    writePlain(dir, "app.plain", withTests(["One."]));
    // Conformance tests already here that would fail: the code job does not run them - the conformance job does.
    const tests = join(dir, "plain_modules", "app", "tests");
    mkdirSync(tests, { recursive: true });
    writeFileSync(join(tests, "test_conformance_one.py"), "import unittest\n\nclass T(unittest.TestCase):\n    def test_x(self):\n        self.fail()\n");

    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(withTests(["One."]), withTests(["One.", "Two."])), cwd: dir });

    expect(prompts[0]).toContain('<script kind="unit tests"');
    expect(prompts[0]).not.toContain('conformance tests" path=');
    expect(result.passed).toBe(true);
  });

  it("reports what its agent handed over with submit_work, not what it said along the way", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    const { ask } = await import("../../src/agent/pi.ts");
    vi.mocked(ask).mockImplementation((async (session: StubSession, prompt: string) => {
      if (prompt.includes("Before you finish: call update_notes")) return passingAgent(session, prompt);
      await passingAgent(session, prompt);
      await session.tools.find((tool) => tool.name === "submit_work")!.execute("id", { summary: "Built Two, with a unit test for it." });
      // Its words came before its last tool calls: a plan, not an account.
      return "I'll set the package up.\n\nNext I'll check that a test catches a broken behaviour.";
    }) as never);
    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One.", "Two."])), cwd: dir });
    expect(result.passed).toBe(true);
    expect(describePlainDiff(result)).toContain("Built Two, with a unit test for it.");
    expect(describePlainDiff(result)).not.toContain("Next I'll check");
  });

  it("starts from the notes earlier agents left, and leaves its own, labelled as the memento change - told first that its unit tests passed", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    const { ask } = await import("../../src/agent/pi.ts");
    vi.mocked(ask).mockClear();
    const code = join(dir, "plain_modules", "app", "code");
    mkdirSync(code, { recursive: true });
    writeFileSync(join(code, NOTES_FILE), "# Working notes\n\n## Assumptions\n\n- [2026-09-24 09:00 · app 1] One means exactly one\n");
    const diff = diffOf(plain(["One."]), plain(["One.", "Two."]));

    await regeneratePlainDiff({ plainFile: "app.plain", diff, cwd: dir });

    expect(prompts[0]).toContain("<notes from earlier agents>");
    expect(prompts[0]).toContain("- [2026-09-24 09:00 · app 1] One means exactly one");
    expect(readNotes(code).where).toEqual([expect.stringMatching(/^\[[\d: -]+ · app memento change\] stub agent was here$/)]);
    const asked = vi
      .mocked(ask)
      .mock.calls.map(([, prompt]) => String(prompt))
      .find((prompt) => prompt.includes("Before you finish: call update_notes"));
    expect(asked).toMatch(/^The harness ran the project's unit testing script on your work itself, and it passed: your work is done and accepted\./);
    expect(readNotes(code).assumptions).toEqual(["[2026-09-24 09:00 · app 1] One means exactly one"]);
  });

  it("stops at the unit tests when they do not pass, and undoes the change - no code, no tree, its agent never asked for notes", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    mkdirSync(join(dir, "plain_modules", "app", "code"), { recursive: true });
    const { ask } = await import("../../src/agent/pi.ts");
    vi.mocked(ask).mockClear();
    // It writes code, and its unit tests fail.
    vi.mocked(ask).mockImplementation((async (session: StubSession, prompt: string) => {
      if (!prompt.includes("Before you finish: call update_notes"))
        await session.tools.find((tool) => tool.name === "write")!.execute("id", { path: "app.py", content: "print('uno')\n" });
      return agentRunning("false", session, prompt);
    }) as never);
    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["Uno."])), cwd: dir });
    expect(result.stoppedAt).toBe("unit tests");
    expect(readRecord(result.buildDir)).toBeNull();
    expect(listFiles(result.buildDir)).toEqual([]);
    expect(vi.mocked(ask).mock.calls.some(([, prompt]) => String(prompt).includes("Before you finish: call update_notes"))).toBe(false);
  });
});

const addUserDefinition = [
  "diff --git a/app.plain b/app.plain",
  "--- a/app.plain",
  "+++ b/app.plain",
  "@@ -1,3 +1,7 @@",
  "+***definitions***",
  "+",
  "+- :User: is a person.",
  "+",
  " ***implementation reqs***",
  " ",
  " - Python.",
  "",
].join("\n");

describe("regenerating code from a ***plain diff before any functional spec exists", () => {
  it("regenerates code for a change that only adds definitions, and records the sections", async () => {
    const before = "***implementation reqs***\n\n- Python.\n";
    const after = "***definitions***\n\n- :User: is a person.\n\n***implementation reqs***\n\n- Python.\n";
    writePlain(dir, "app.plain", before);

    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: addUserDefinition, cwd: dir });

    expect(plainSourceText(join(dir, "app.plain"))).toBe(after);
    expect(prompts.at(-1)).toContain('<definitions change="1 added">\nAdded:\n  - :User: is a person.\n</definitions>');
    expect(result.passed).toBe(true);
    expect(readRecord(result.buildDir)).toEqual({
      definitions: [{ markdown: "- :User: is a person." }],
      "implementation reqs": [{ markdown: "- Python." }],
    });
  });
});

describe("conformance for a memento change", () => {
  it("adapts the tests there are to a change with no functional spec written yet - a definition - and writes none of its own", async () => {
    const before = "***implementation reqs***\n\n- Python.\n\n***test reqs***\n\n- :ConformanceTests: use unittest.\n";
    const after = "***definitions***\n\n- :User: is a person.\n\n" + before;
    writePlain(dir, "app.plain", before);
    const diff = addUserDefinition;

    // The code first, then its conformance job - given the change section by section, as the work loop gives it.
    const treeOf = () => plainFileParser("app.plain", resolveTemplateDirs(join(dir, "app.plain")), { allowNoFunctionalities: true })[1];
    const treeBefore = treeOf();
    expect((await regeneratePlainDiff({ plainFile: "app.plain", diff, cwd: dir })).passed).toBe(true);
    const { regeneratePlainDiffConformance } = await import("../../src/conformance/conform.ts");
    const { changesBetween, serializeTree } = await import("../../src/plan/plain-steps.ts");
    const { describeMementoChange } = await import("../../src/regenerate/prompt.ts");
    const change = describeMementoChange(changesBetween(serializeTree(treeBefore), serializeTree(treeOf())));
    const result = await regeneratePlainDiffConformance({ plainFile: "app.plain", diff, change, cwd: dir, applied: "already applied" });

    expect(plainSourceText(join(dir, "app.plain"))).toBe(after);
    // The conformance agent was asked, and the whole suite with it passes.
    const conformancePrompt = prompts.find((prompt) => prompt.includes("You are the conformance agent"))!;
    // The conformance agent is shown the change section by section, as the coding agent was.
    expect(conformancePrompt).toContain('<definitions change="1 added">\nAdded:\n  - :User: is a person.\n</definitions>');
    expect(conformancePrompt).toContain("adapt the tests there are");
    expect(conformancePrompt).toContain("write no test that is not a scenario's");
    expect(conformancePrompt).not.toContain("conformance tests of the memento");
    expect(result.passed).toBe(true);
  });
});

describe("the work loop regenerating code from ***plain diffs", () => {
  it("builds the memento as the files have it, a job at a time - what is built changed first, then a functional spec a job - each told only its own part", async () => {
    const { createWorkLoop, chainMemento } = await import("../../src/pulses/loop.ts");
    const { createJobRegistry } = await import("../../src/pulses/jobs.ts");
    const { codeTree, readRecord } = await import("../../src/codebase/records.ts");
    const { resolveBaseChain } = await import("../../src/project/requires-chain.ts");
    writePlain(dir, "app.plain", plain(["Say one number."]));
    const registry = createJobRegistry();
    const loop = createWorkLoop({ registry, cwd: dir, planner: false });
    await loop.bringUp("app.plain");
    await loop.drain();
    prompts.length = 0;

    // Changes made while nothing runs, one on top of another: the loop sees only the memento as it now is.
    writePlain(dir, "app.plain", plain(["Say one number, loudly.", "Two.", "Three."]));
    await loop.bringUp("app.plain");
    await loop.drain();

    const built = readRecord(join(dir, "plain_modules", "app", "code"));
    expect(built).toEqual(codeTree(chainMemento(resolveBaseChain(join(dir, "app.plain"))).tree));
    const changes = prompts.flatMap((prompt) => [...prompt.matchAll(/<memento change>\n([\s\S]*?)<\/memento change>/g)].map((match) => match[1]!));
    expect(changes).toHaveLength(3);
    expect(changes[0]).toContain("Say one number, loudly.");
    expect(changes[0]).not.toContain("Two.");
    expect(changes[1]).toContain("Two.");
    expect(changes[2]).toContain("Three.");
    expect(changes[2]).not.toContain("loudly");
    // Each coding agent is told its job's case: the changed functional spec changed in place, the new ones built.
    const tasks = prompts.filter((prompt) => prompt.includes("<memento change>"));
    expect(tasks[0]).toContain("Changed - its text, or a concept it uses: `app:say-one-number` (Say one number, loudly.)");
    expect(tasks[0]).toContain("Do not build it again from scratch.");
    expect(tasks[1]).toContain("New - build each, and write its unit tests: `app:two` (Two.)");
    expect(tasks[2]).toContain("New - build each, and write its unit tests: `app:three` (Three.)");
    // Each job's report is what it did, the agent's own account as it wrote it - no offer to try it, no tags around it.
    const reports = registry.list().map((job) => job.report ?? "");
    expect(reports).toHaveLength(4);
    for (const report of reports) {
      expect(report).not.toContain("Want to try it?");
      expect(report).not.toContain("agent report>");
      // The tags are gone, not what the agent said: its last answer ends the report.
      expect(report.endsWith("\nDone.")).toBe(true);
    }
  });

  it("says a job that does not land did not", async () => {
    const { createWorkLoop } = await import("../../src/pulses/loop.ts");
    const { createJobRegistry } = await import("../../src/pulses/jobs.ts");
    const { ask } = await import("../../src/agent/pi.ts");
    // An agent that writes nothing, so the unit tests never pass.
    vi.mocked(ask).mockImplementation(async () => "Done.");
    writePlain(dir, "app.plain", plain(["Say one number."]));
    const registry = createJobRegistry();
    const loop = createWorkLoop({ registry, cwd: dir, planner: false });
    await loop.bringUp("app.plain");
    await loop.drain();
    const [job] = registry.list();
    expect(job!.details).toMatchObject({ landed: false });
    expect(loop.status()[0]!.why).toMatch(/did not land/);
  });

  it("record the memento the change was written against - every section - and the diff", async () => {
    const one = plain(["One."]);
    const two = "***definitions***\n\n- :User: is a person.\n\n" + plain(["One.", ":User: signs in."]);
    const three = plain(["Something else."]);
    writePlain(dir, "app.plain", one);
    const change = diffOf(one, two);
    expect(applyPlainDiff(change, dir)).toBe("applied");
    const memento = snapshotMemento("app.plain", { cwd: dir });
    // A later change goes into the file before this one's regeneration starts.
    writePlain(dir, "app.plain", three);

    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: change, cwd: dir, applied: "applied", memento });

    expect(result.diff).toBe("applied");
    // The memento as it stood with this change in - not the file as it is now.
    expect(readRecord(result.buildDir)).toEqual(codeTree(memento.tree));
    expect((readRecord(result.buildDir)!["functional specs"] as Array<{ markdown: string }>).map((f) => f.markdown)).toEqual(["One.", ":User: signs in."]);
  });

  it("leave each ***plain diff in the history, oldest first - and the tree as the last one left it", async () => {
    const one = plain(["One."]);
    const two = plain(["One.", "Two."]);
    const three = plain(["One.", "Two.", "Three."]);
    writePlain(dir, "app.plain", one);
    const first = diffOf(one, two);
    const second = diffOf(two, three);

    await regeneratePlainDiff({ plainFile: "app.plain", diff: first, cwd: dir });
    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff: second, cwd: dir });

    const { historyLog } = await import("../../src/codebase/lineage.ts");
    expect(
      historyLog(result.buildDir)
        .split("\n")
        .filter((line) => line.includes("plain diff:")),
    ).toHaveLength(2);
    expect(readRecord(result.buildDir)).toEqual(codeTree(parsed()));
  });
});

describe("the history of a regenerated codebase", () => {
  it("commits the change with the ***plain diff it regenerated from", async () => {
    const { head, historyLog, historyShow } = await import("../../src/codebase/lineage.ts");
    writePlain(dir, "app.plain", plain(["One."]));
    const diff = diffOf(plain(["One."]), plain(["One.", "Two."]));

    const result = await regeneratePlainDiff({ plainFile: "app.plain", diff, cwd: dir });
    writeFileSync(join(result.buildDir, "app.py"), "x\n"); // what an agent would have written
    const { recordHistory } = await import("../../src/codebase/lineage.ts");
    recordHistory(result.buildDir, "regenerate app:two");

    const log = historyLog(result.buildDir);
    expect(log).toMatch(/plain diff: app\.plain \+\d+ −\d+ · .+/);
    const commit = log
      .split("\n")
      .find((line) => line.includes("plain diff:"))!
      .split("  ")[0]!;
    expect(historyShow(result.buildDir, commit)).toContain("+Two.");
    expect(head(result.buildDir)).toBeDefined();
  });
});

describe("a ***plain diff that only restructures the memento", () => {
  it("regenerates no code - a definition moved to a common module - and records the memento as it is now laid out", async () => {
    const withUser = (fs: string[]) => `***definitions***\n\n- :User: is a person.\n\n${plain(fs)}`;
    writePlain(dir, "app.plain", withUser(["A :User: can register."]));
    const first = await regeneratePlainDiff({
      plainFile: "app.plain",
      diff: diffOf(withUser(["A :User: can register."]), withUser(["A :User: can register."])),
      cwd: dir,
      applied: "already applied",
    });
    expect(first.passed).toBe(true);
    const agentTurns = prompts.length;

    // The definition moves into an import module: the memento the code is built from reads the same.
    writePlain(dir, "common.plain", "***definitions***\n\n- :User: is a person.\n");
    const moved = `---\nimports:\n  - common\n---\n\n${plain(["A :User: can register."])}`;
    writePlain(dir, "app.plain", moved);
    const result = await regeneratePlainDiff({
      plainFile: "app.plain",
      diff: diffOf(withUser(["A :User: can register."]), moved),
      cwd: dir,
      applied: "already applied",
    });

    expect(result).toMatchObject({ passed: true, restructured: true, attempts: 0 });
    expect(prompts).toHaveLength(agentTurns);
    expect(readRecord(result.buildDir)).toEqual(codeTree(parsed()));
  });

  it("is refused when the module now requires one its code was not built on - that takes a rebuild from scratch", async () => {
    writePlain(dir, "app.plain", plain(["One."]));
    await regeneratePlainDiff({ plainFile: "app.plain", diff: diffOf(plain(["One."]), plain(["One."])), cwd: dir, applied: "already applied" });
    // One moves into a new module that app now requires.
    writePlain(dir, "accounts.plain", plain(["One."]));
    writePlain(dir, "app.plain", `---\nbase:\n  - accounts\n---\n\n${plain(["Two."])}`);
    await expect(regeneratePlainDiff({ plainFile: "app.plain", diff: "+Two.", cwd: dir, applied: "already applied" })).rejects.toThrow(
      /app now builds on accounts, which its code was not built on[\s\S]*regenerate it from scratch in the chat[\s\S]*--start-over/,
    );
  });
});
