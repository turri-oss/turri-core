import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writePlain, writeTestScripts } from "../support/index.ts";

/**
 * Regenerating from scratch in a `build-into:` folder: the code map says where each functional spec's code is, one
 * pulse takes it out and builds it again - the two landing together or not at all - and while it runs every copy of
 * the old code the folder holds is out of reach. The agents are stubbed; the testing scripts run on this machine.
 */

type Tool = { name: string; execute: (...args: unknown[]) => Promise<unknown> };
type StubSession = { tools: Tool[]; task?: string; label?: string; model?: string };

/** Every agent started, as it was started. */
const started: StubSession[] = [];
/** What the coding agent found when it reached for the old code, a line a try. */
const reached: string[] = [];
/** The files the coding agent writes, by func-id, the next time it runs. */
let writes: Record<string, string> = {};
/** What the coding agent says it changed. */
let claims: Array<{ file: string; funcIds: string[]; what: string }> = [];
let stopped: string[] = [];
/** The rebuild's functional specs still to build again, as each coding agent started found them. */
const markers: Array<string[] | undefined> = [];

const tool = (session: StubSession, name: string) => session.tools.find((candidate) => candidate.name === name)!;

vi.mock("../../src/agent/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/agent/index.ts")>();
  return {
    ...actual,
    createExecutor: async (opts: { customTools: Tool[]; task?: string; label?: string; model?: string }) => {
      const session: StubSession = { tools: opts.customTools, task: opts.task, label: opts.label, model: opts.model };
      started.push(session);
      return { ...session, dispose() {} };
    },
    stopTurn: (_session: unknown, reason: string) => void stopped.push(reason),
    ask: vi.fn(async (session: StubSession, prompt: string) => {
      if (prompt.includes("Before you finish: call update_notes")) {
        await tool(session, "update_notes").execute("id", { changes: [{ section: "where", action: "add", text: "stub agent was here" }] });
        return "Done.";
      }
      // The take-out: deletes what the map says each functional spec's pulses added.
      if (session.label?.includes("take-out agent") === true) {
        for (const file of NAMES.flatMap((name) => [`${name}.py`, `test_${name}.py`])) await tool(session, "delete").execute("id", { path: file });
        return "Took out one.py and two.py, and their tests.";
      }
      if (prompt.startsWith("The work passes. Call submit_work")) return "Handed over.";
      markers.push(readTakeOut(app)?.specs.slice().sort());
      // The coding agent: reaches for the old code first, then writes what it is to write and hands it over.
      for (const path of [".git/HEAD", "dist/bundle.js"]) {
        try {
          await tool(session, "read").execute("id", { path });
          reached.push(`${path}: read`);
        } catch (error) {
          reached.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      for (const [file, content] of Object.entries(writes)) await tool(session, "write").execute("id", { path: file, content });
      await tool(session, "submit_work").execute("id", { summary: "Built it.", changes: claims });
      return "Done.";
    }),
  };
});

const { createJobRegistry } = await import("../../src/pulses/jobs.ts");
const { createWorkLoop, describeDrift, takeOutNote } = await import("../../src/pulses/loop.ts");
const { readRecord } = await import("../../src/codebase/records.ts");
const { RECORD_FILE } = await import("../../src/project/paths.ts");
const { historyLog } = await import("../../src/codebase/lineage.ts");
const { buildIntoOf, historyOf } = await import("../../src/project/place.ts");
const { mapPulse, readCodeMap, readTakeOut, withoutGone, writeCodeMap } = await import("../../src/codebase/code-map.ts");
const { TAKE_OUT_MS, takeOut } = await import("../../src/regenerate/take-out.ts");

let root: string;
let app: string;
let project: string;
let cwd: string;

const PY = (name: string) => `def ${name}():\n    return 1\n`;
const TEST = (name: string) =>
  `import unittest\nfrom ${name} import ${name}\n\nclass T(unittest.TestCase):\n    def test_it(self):\n        self.assertEqual(${name}(), 1)\n`;
const NAMES = ["one", "two", "three"];
const plain = `***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# one\nOne.\n\n# two\nTwo.\n\n# three\nThree.\n`;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "turri-from-scratch-")));
  app = join(root, "app");
  project = join(app, "plain");
  mkdirSync(project, { recursive: true });
  // The application before turri: code of the person's, a built bundle the .gitignore keeps out, and their .git.
  writeFileSync(join(app, "main.py"), "print('mine')\n");
  writeFileSync(join(app, ".gitignore"), "dist/\nnode_modules/\n");
  mkdirSync(join(app, "dist"), { recursive: true });
  writeFileSync(join(app, "dist", "bundle.js"), "the old code, built\n");
  mkdirSync(join(app, ".git"), { recursive: true });
  writeFileSync(join(app, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeTestScripts(project);
  writeFileSync(
    join(project, "config.turri.yaml"),
    "build-into: ..\nreview: false\nmutation-testing: false\ntesting-scripts-run-on: in-place\nunittests-script: test_scripts/run_unittests_python.sh\n",
  );
  writePlain(project, "a.plain", plain);
  cwd = process.cwd();
  process.chdir(project);
  buildIntoOf(project);
  started.length = 0;
  reached.length = 0;
  markers.length = 0;
  stopped = [];
  writes = {};
  claims = [];
});
afterEach(() => {
  process.chdir(cwd);
  rmSync(root, { recursive: true, force: true });
});

/**
 * Run the loop to its end, each coding pulse writing the next functional spec's file and its test - one.py and
 * test_one.py, ... - and saying what it is (`what`).
 */
async function pulses(run: () => Promise<void>, what = (name: string) => `Adds ${name}(), which returns 1.`) {
  let pulse = 0;
  const { ask, BEGIN } = await import("../../src/agent/index.ts");
  const original = vi.mocked(ask).getMockImplementation()!;
  vi.mocked(ask).mockImplementation(async (session, prompt) => {
    if (prompt === BEGIN && "label" in session && typeof session.label === "string" && session.label.includes("coding agent")) {
      const name = NAMES[pulse++]!;
      writes = { [`${name}.py`]: PY(name), [`test_${name}.py`]: TEST(name) };
      claims = [
        { file: `${name}.py`, funcIds: [name], what: what(name) },
        { file: "ghost.py", funcIds: [name], what: "Never written." },
      ];
    }
    return original(session, prompt);
  });
  try {
    await run();
  } finally {
    vi.mocked(ask).mockImplementation(original);
  }
}

/** Build one, two and three, a pulse each: one.py, two.py and three.py, with their tests. */
async function built() {
  const loop = createWorkLoop({ registry: createJobRegistry(), cwd: project, planner: false });
  await pulses(async () => {
    await loop.bringUp("a.plain");
    await loop.drain();
  });
  return loop;
}

describe("the code map", () => {
  it("lands code beside the application's existing conformance files and label examples without asking for their removal", async () => {
    mkdirSync(join(app, "conformance"));
    writeFileSync(join(app, "conformance", "test-placement.ts"), "// Checks the test layout.\n");
    writeFileSync(join(app, "guide.md"), "Example: conformance tests of app:hello\n");
    await built();
    expect(markers).toHaveLength(3);
    expect(readCodeMap(app)["a:three"]).toHaveProperty(["three.py"]);
  });

  it("keeps the files the diff changed - not the ones the agent names - with what the agent said each added", async () => {
    await built();
    const map = readCodeMap(app);
    expect(map["a:one"]).toEqual({ "one.py": "Adds one(), which returns 1.", "test_one.py": "" });
    expect(map["a:two"]).toEqual({ "two.py": "Adds two(), which returns 1.", "test_two.py": "" });
    expect(map["a:three"]).toEqual({ "three.py": "Adds three(), which returns 1.", "test_three.py": "" });
    // In turri's records of the folder, committed with the application - never among the code.
    expect(existsSync(join(app, ".turri", "build-into", "code", ".turri-codemap.json"))).toBe(true);
    expect(existsSync(join(app, ".turri-codemap.json"))).toBe(false);
  });

  it("replaces an older entry for a file with the newest, and drops a functional spec taken out and a file gone", () => {
    const first = mapPulse({}, { files: ["x.py", "y.py"], built: ["a:one"], taken: [], claims: [{ file: "x.py", funcIds: ["one"], what: "Adds x." }] });
    const second = mapPulse(first, {
      files: ["x.py"],
      built: ["a:one", "a:two"],
      taken: [],
      claims: [{ file: "./x.py", funcIds: ["a:two"], what: "Adds two to x." }],
    });
    expect(second).toEqual({ "a:one": { "x.py": "Adds x.", "y.py": "" }, "a:two": { "x.py": "Adds two to x." } });
    const third = mapPulse(second, { files: [], built: [], taken: ["a:two"], claims: [] });
    expect(third).toEqual({ "a:one": { "x.py": "Adds x.", "y.py": "" } });
    writeFileSync(join(app, "x.py"), "x\n");
    expect(withoutGone(third, app)).toEqual({ "a:one": { "x.py": "Adds x." } });
  });

  it("survives turri's history of the folder being made again, as on a clone, and shows in the drift", async () => {
    const loop = await built();
    rmSync(historyOf(app).gitDir, { recursive: true, force: true });
    expect(readCodeMap(app)["a:one"]).toEqual({ "one.py": "Adds one(), which returns 1.", "test_one.py": "" });
    expect(describeDrift(loop.drift("a.plain"))).toContain("    a:one:\n      one.py - Adds one(), which returns 1.\n      test_one.py");
  });
});

describe("regenerating from scratch in a folder built into", () => {
  it("takes the code out in the first pulse, pointed at the code map, and builds again as planned - every pulse sealed, the marker going with the last", async () => {
    const loop = await built();
    // Built as usual, the person's .git is read and the ignored bundle too.
    expect(reached.slice(0, 2)).toEqual([".git/HEAD: read", "dist/bundle.js: read"]);
    const record = readFileSync(join(app, ".turri", "build-into", "code", RECORD_FILE), "utf8");
    const testNotes = join(app, ".turri", "build-into", "tests", ".turri-notes.md");
    mkdirSync(join(app, ".turri", "build-into", "tests"), { recursive: true });
    writeFileSync(testNotes, "# Working notes\n\n## Pitfalls\n\n- stale test advice\n");
    started.length = 0;
    reached.length = 0;
    markers.length = 0;
    await pulses(
      async () => {
        await loop.fromScratch("a.plain");
        // Old notes are gone; the marker changes how the unchanged record is read.
        expect(existsSync(testNotes)).toBe(false);
        expect(readTakeOut(app)).toEqual({ specs: ["a:one", "a:two", "a:three"], top: "a", takenOut: false });
        expect(readFileSync(join(app, ".turri", "build-into", "code", RECORD_FILE), "utf8")).toBe(record);
        expect(takeOutNote(loop.drift("a.plain"))).toBe("a: 3 functional specs taken out of 6 files, then built again; code no memento describes is kept.");
        await loop.drain();
      },
      (name) => `Adds ${name}() anew.`,
    );

    // The planner's pulses, one a functional spec here: three coding agents, one take-out, in the first.
    const agents = started.map((session) => session.label ?? "");
    expect(agents.filter((label) => label.includes("coding agent"))).toHaveLength(3);
    expect(agents.filter((label) => label.includes("take-out agent"))).toHaveLength(1);
    expect(agents.findIndex((label) => label.includes("take-out agent"))).toBeLessThan(agents.findIndex((label) => label.includes("coding agent")));
    const out = started.find((session) => session.label?.includes("take-out agent"))!;
    // Pointed at the code map: each file and what each pulse added there.
    expect(out.task).toContain("- one.py: a:one - Adds one(), which returns 1.");
    expect(out.task).toContain("- test_three.py: a:three");
    // No shell - nothing installed, built or tested - and thinking little.
    expect(out.tools.map((each) => each.name)).not.toContain("bash");
    expect(out.tools.map((each) => each.name)).toContain("delete");
    expect(out.model).toMatch(/:low$/);
    // Each build is told where its own functional spec's code was.
    const builds = started.filter((session) => session.label?.includes("coding agent"));
    expect(builds[0]!.task).not.toContain("<notes from earlier agents>");
    expect(builds[1]!.task).toContain("stub agent was here");
    expect(builds[0]!.task).toContain("<taken out>");
    expect(builds[0]!.task).toContain("- one.py: a:one - Adds one(), which returns 1.");
    expect(builds[0]!.task).not.toContain("two.py");

    // Every pulse sealed: the person's .git and the ignored bundle out of reach, in each of the three.
    expect(reached).toHaveLength(6);
    for (const [index, line] of reached.entries())
      expect(line).toMatch(new RegExp(`^${index % 2 === 0 ? "\\.git/HEAD" : "dist/bundle\\.js"}: .*holds the code this pulse replaces`));
    // The marker lost each functional spec as its pulse landed, and went with the last.
    expect(markers).toEqual([["a:one", "a:three", "a:two"], ["a:three", "a:two"], ["a:three"]]);
    expect(readTakeOut(app)).toBeUndefined();
    // The take-out landed with the first pulse in one commit; the others are ordinary pulses.
    const records = historyLog(join(app, ".turri", "build-into", "code"));
    expect(records.match(/take out and build again: a/g)).toHaveLength(1);
    // The record and the code map back, whole.
    expect(readRecord(app)).not.toBeNull();
    expect(loop.drift("a.plain")[0]?.code).toBeNull();
    expect(Object.keys(readCodeMap(app)).sort()).toEqual(["a:one", "a:three", "a:two"]);
    expect(readCodeMap(app)["a:two"]).toEqual({ "two.py": "Adds two() anew.", "test_two.py": "" });
    expect(readFileSync(join(app, "main.py"), "utf8")).toBe("print('mine')\n");
    expect(readFileSync(join(app, ".git", "HEAD"), "utf8")).toBe("ref: refs/heads/main\n");
  });

  it("leaves the record and the code as they were when the first pulse does not land, and the drift says so", async () => {
    const loop = await built();
    const record = readFileSync(join(app, ".turri", "build-into", "code", RECORD_FILE), "utf8");
    const map = readCodeMap(app);
    // A build that cannot land: the unit testing script cannot run on this machine.
    writeFileSync(join(project, "test_scripts", "run_unittests_python.sh"), "#!/bin/bash\necho 'nosuchtool: command not found'\nexit 127\n");
    await pulses(async () => {
      await loop.fromScratch("a.plain");
      await loop.drain();
    });
    expect(started.some((session) => session.label?.includes("take-out agent"))).toBe(true);
    // The code, its record and its code map as they were: the take-out put back with the build.
    for (const name of NAMES) expect(readFileSync(join(app, `${name}.py`), "utf8")).toBe(PY(name));
    expect(readFileSync(join(app, ".turri", "build-into", "code", RECORD_FILE), "utf8")).toBe(record);
    expect(readCodeMap(app)).toEqual(map);
    expect(historyLog(join(app, ".turri", "build-into", "code"))).not.toContain("take out and build again");
    // The drift: every functional spec still built where the map says, the rebuild still to do, nothing taken out yet.
    const [report] = loop.drift("a.plain");
    expect(report?.takingOut).toEqual(["a:one", "a:two", "a:three"]);
    expect(report?.takenOut).toBeUndefined();
    expect(report?.codeMap?.map((entry) => entry.spec)).toEqual(["a:one", "a:three", "a:two"]);
    expect(describeDrift(loop.drift("a.plain"))).toContain("the next pulse takes out the code of 3 functional specs");
    expect(readTakeOut(app)).toEqual({ specs: ["a:one", "a:two", "a:three"], top: "a", takenOut: false });
  });

  it("gives the take-out 30 seconds, then ends its turn and goes on to the build", async () => {
    vi.useFakeTimers();
    try {
      const { ask } = await import("../../src/agent/index.ts");
      let finish: () => void = () => undefined;
      vi.mocked(ask).mockImplementationOnce(() => new Promise<string>((resolve) => (finish = () => resolve("Stopped."))));
      const going = takeOut({ buildDir: app, moduleName: "a", specs: ["a:one"], map: { "a:one": { "one.py": "Adds one()." } } });
      await vi.advanceTimersByTimeAsync(TAKE_OUT_MS - 1);
      expect(stopped).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(TAKE_OUT_MS).toBe(30_000);
      expect(stopped).toEqual(["the take-out's 30 seconds are up"]);
      finish();
      expect(await going).toEqual({ response: "Stopped.", timedOut: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes nothing to take out for a codebase with nothing built", async () => {
    const loop = createWorkLoop({ registry: createJobRegistry(), cwd: project, planner: false, run: async () => ({ landed: false, report: "" }) });
    writeCodeMap(app, {});
    await loop.fromScratch("a.plain");
    expect(readTakeOut(app)).toBeUndefined();
  });
});

describe("the sandbox while a folder is built again from scratch", () => {
  const agentShell = async () => (await import("../../src/sandbox/agent-shell.ts")).agentShell;

  it("lists the folder's ignored build outputs, never its installed dependencies, .env files or turri's own folders", async () => {
    const { ignoredOutputs, startWork } = await import("../../src/codebase/lineage.ts");
    writeFileSync(join(app, ".gitignore"), "dist/\nnode_modules/\n.env\n.wrangler/\n");
    mkdirSync(join(app, "node_modules", "dep"), { recursive: true });
    writeFileSync(join(app, "node_modules", "dep", "index.js"), "dep\n");
    writeFileSync(join(app, ".env"), "KEY=1\n");
    mkdirSync(join(app, ".wrangler", "state"), { recursive: true });
    writeFileSync(join(app, ".wrangler", "state", "db"), "old\n");
    startWork([app], "a");
    expect(ignoredOutputs(app).sort()).toEqual([join(app, ".wrangler"), join(app, "dist")]);
  });

  it("refuses git's history and the old code's paths in a command, saying why - and lets them be outside it", async () => {
    const { sealOldCode } = await import("../../src/project/place.ts");
    const shellOf = await agentShell();
    const outside = shellOf({ workdir: app }, { wall: { kind: "none", why: "for the test" } });
    expect((await outside.run("cat .git/HEAD")).output).toContain("ref: refs/heads/main");

    const open = sealOldCode(app, [join(app, "dist")]);
    try {
      const shell = shellOf({ workdir: app }, { wall: { kind: "none", why: "for the test" } });
      for (const command of ["git show HEAD~1:src/x.ts", "git -C . log -p", "git restore one.py", "git stash"]) {
        const refused = await shell.run(command);
        expect(refused.exitCode, command).toBe(126);
        expect(refused.output, command).toMatch(/reads the git history, and this pulse builds the functional specs again from scratch/);
      }
      for (const command of ["cat .git/objects/ab/cdef", "cat dist/bundle.js", `cat ${join(app, ".git", "HEAD")}`]) {
        const refused = await shell.run(command);
        expect(refused.exitCode, command).toBe(126);
        expect(refused.output, command).toMatch(/holds the code this pulse replaces/);
      }
      expect((await shell.run("cat main.py")).output).toContain("print('mine')");
    } finally {
      open();
    }
    // Over, the .git is the person's again: read, never written.
    expect((await shellOf({ workdir: app }, { wall: { kind: "none", why: "for the test" } }).run("cat .git/HEAD")).output).toContain("ref: refs/heads/main");
  });

  // Seatbelt's and bubblewrap's rules: macOS's and Linux's sandboxes - Windows has none turri drives.
  it.skipIf(process.platform === "win32")(
    "closes the .git and the ignored outputs in the OS sandbox's rules - an ignored file covered by an empty one",
    async () => {
      const { bubblewrapArgs, seatbeltProfile } = await import("../../src/sandbox/os-sandbox.ts");
      writeFileSync(join(app, "app.min.js"), "old\n");
      const fence = {
        cwd: app,
        read: [],
        write: [app],
        writable: [],
        machine: [],
        deny: [],
        closed: [join(app, ".git"), join(app, "dist"), join(app, "app.min.js")],
      };
      const profile = seatbeltProfile(fence, {});
      expect(profile).toContain(
        `(deny file-read-data file-read-xattr file-write* (subpath "${join(app, ".git")}") (subpath "${join(app, "dist")}") (subpath "${join(app, "app.min.js")}"))`,
      );
      const args = bubblewrapArgs(fence).join(" ");
      expect(args).toContain(`--tmpfs ${join(app, ".git")}`);
      expect(args).toContain(`--tmpfs ${join(app, "dist")}`);
      expect(args).toContain(`--ro-bind /dev/null ${join(app, "app.min.js")}`);
    },
  );

  it.runIf(process.platform !== "win32")("is kept from the old code by the OS sandbox, a path the check cannot read included", async () => {
    const { sandboxAvailable } = await import("../../src/sandbox/os-sandbox.ts");
    if (sandboxAvailable().kind === "none") return;
    const { sealOldCode } = await import("../../src/project/place.ts");
    const open = sealOldCode(app, [join(app, "dist")]);
    try {
      const shell = (await agentShell())({ workdir: app });
      const read = await shell.run('D="di""st"; cat "$D/bundle.js"; G=".g""it"; cat "$G/HEAD"');
      expect(read.output).not.toContain("the old code, built");
      expect(read.output).not.toContain("ref: refs/heads/main");
    } finally {
      open();
    }
  });
});
