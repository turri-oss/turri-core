import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createJobRegistry } from "../../src/pulses/jobs.ts";
import { createWorkLoop, type JobRunner } from "../../src/pulses/loop.ts";
import { readRecord, writeCodeRecord } from "../../src/codebase/records.ts";
import { abandonWork, historyLog, landWork, recordHistory, startWork } from "../../src/codebase/lineage.ts";
import { buildIntoOf, chooseTests, historyOf, recordedTop, recordTop, workUnderWay } from "../../src/project/place.ts";
import { ensureInScratch, SCRATCH_IGNORE, slashed, turriDirOf } from "../../src/project/paths.ts";
import { exportModule } from "../../src/codebase/export.ts";
import { agentShell } from "../../src/sandbox/agent-shell.ts";
import { confinedTools } from "../../src/agent/confine.ts";
import { bubblewrapArgs, sandboxAvailable, seatbeltProfile } from "../../src/sandbox/os-sandbox.ts";
import { listFiles } from "../../src/codebase/code-files.ts";
import { checkModule } from "../../src/project/module-check.ts";
import { createMementoMapSource } from "../../src/pulses/memento-map.ts";
import { workspaceBlock } from "../../src/regenerate/workspace.ts";
import { resolveBaseChain } from "../../src/project/requires-chain.ts";
import { startFromScratch } from "../../src/codebase/requires.ts";
import { FUNCTIONAL_REQUIREMENTS } from "../../src/plain/memento.ts";
import { writePlain } from "../support/index.ts";

/**
 * `build-into:` - every requires chain of the project built in one folder: here an application, `app/`, with the
 * project in it, `app/plain/`, as `build-into: ..`.
 */

let root: string;
let app: string;
let project: string;
let cwd: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "turri-build-into-"));
  app = join(root, "app");
  project = join(app, "plain");
  mkdirSync(join(app, "src"), { recursive: true });
  mkdirSync(project, { recursive: true });
  // The application as it was before turri: its code, and a file of the person's.
  writeFileSync(join(app, "src", "main.py"), "print('hello')\n");
  writeFileSync(join(app, "NOTES.txt"), "mine\n");
  writeFileSync(join(project, "config.turri.yaml"), "build-into: ..\n");
  cwd = process.cwd();
  process.chdir(project);
});
afterEach(() => {
  process.chdir(cwd);
  rmSync(root, { recursive: true, force: true });
});

const slug = (text: string) =>
  text
    .split("\n")[0]!
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const module = (specs: string[], requires?: string) =>
  `${requires !== undefined ? `---\nbase:\n  - ${requires}\n---\n\n` : ""}***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n${specs.map((spec) => `# ${slug(spec)}\n${spec}`).join("\n\n")}\n`;

/** A runner that lands what it is given, as a pulse does: a file of code, the record, committed. */
function runner() {
  const ran: Array<{ module: string; buildDir: string; add: string[]; patch: string[] }> = [];
  const run: JobRunner = async (job) => {
    ran.push({
      module: job.moduleName,
      buildDir: job.buildDir,
      add: job.planned.cases.add.map((spec) => `${spec.module ?? job.moduleName}:${spec.funcId}`),
      patch: job.planned.cases.patch.map((spec) => `${spec.module ?? job.moduleName}:${spec.funcId}`),
    });
    writeFileSync(join(job.buildDir, "src", "built.py"), `# ${job.planned.title}\n`, { flag: "a" });
    writeCodeRecord(job.buildDir, job.memento.tree);
    recordHistory(job.buildDir, job.planned.title);
    return { landed: true, report: "landed" };
  };
  return { ran, run };
}

describe("a project built into one folder", () => {
  it("shows on the map what the folder's record says now - the code started from scratch, a pulse landed", async () => {
    writePlain(project, "a.plain", module(["Store a task."]));
    // Its conformance tests' folder chosen, in the code: their record is kept apart from it, beside the code's.
    chooseTests(buildIntoOf(project)!, "conformance");
    const { run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry(), cwd: project, planner: false, run });
    await loop.bringUp("a.plain");
    await loop.drain();
    const source = createMementoMapSource({ files: () => [join(project, "a.plain")], plan: () => ({ files: [], codebases: [] }), every: 0 });
    const states = () =>
      source
        .read()[0]!
        .items.filter((item) => item.section === FUNCTIONAL_REQUIREMENTS)
        .map((item) => item.state);
    expect(states()).toEqual(["built"]);

    startFromScratch(resolveBaseChain(join(project, "a.plain"), [])[0]!, "asked for");
    expect(states()).toEqual(["new"]);

    await loop.bringUp("a.plain");
    await loop.drain();
    expect(states()).toEqual(["built"]);
    // Its coding agent is told so too: the record is in turri's own folder, not in the code.
    expect(workspaceBlock({ dir: app, hasMyDiff: true, implementationReqs: [], probe: () => undefined })).toContain("holds the code built so far");
  });

  it("builds the whole chain in that folder, bottom first, with nothing in plain_modules and turri's records kept in its .turri, at the folder's root", async () => {
    writePlain(project, "c.plain", module(["Store a task."]));
    writePlain(project, "b.plain", module(["List the tasks."], "c"));
    writePlain(project, "a.plain", module(["Show the tasks on a page."], "b"));
    const { ran, run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry(), cwd: project, planner: false, run });
    await loop.bringUp("a.plain");
    await loop.drain();

    expect(ran.map((job) => job.buildDir)).toEqual([app, app, app]);
    expect(ran.flatMap((job) => job.add)).toEqual(["c:store-a-task", "b:list-the-tasks", "a:show-the-tasks-on-a-page"]);
    expect(existsSync(join(project, "plain_modules", "a", "code"))).toBe(false);
    expect(existsSync(join(project, "plain_modules", "c", "code"))).toBe(false);
    // The application's own files as they were, its code built on; turri's record in its own .turri - the project's,
    // at the application's root - none among the code.
    expect(readFileSync(join(app, "src", "main.py"), "utf8")).toBe("print('hello')\n");
    expect(readFileSync(join(app, "NOTES.txt"), "utf8")).toBe("mine\n");
    expect(existsSync(join(app, ".turri.json"))).toBe(false);
    expect(existsSync(join(app, ".turri", "build-into", "code", ".turri.json"))).toBe(true);
    expect(existsSync(join(project, ".turri"))).toBe(false);
    expect(readRecord(app)).not.toBeNull();
    // turri's history of the folder never touches its own .git, nor keeps the project in it.
    expect(existsSync(join(app, ".turri", "build-into", "history"))).toBe(true);
    expect(historyLog(app)).toContain("Show the tasks on a page.");
  });

  it("lands a change to a module below in the same folder, whichever module is asked for, and then has nothing left to do", async () => {
    writePlain(project, "c.plain", module(["Store a task."]));
    writePlain(project, "b.plain", module(["List the tasks."], "c"));
    const { ran, run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry(), cwd: project, planner: false, run });
    await loop.bringUp("b.plain");
    await loop.drain();
    expect(ran).toHaveLength(2);

    // The functional spec of c reworded, its func-id kept.
    writePlain(project, "c.plain", module(["Store a task, with its due date."]).replace("# store-a-task-with-its-due-date", "# store-a-task"));
    await loop.bringUp("c.plain");
    await loop.drain();
    expect(ran).toHaveLength(3);
    expect(ran[2]!.buildDir).toBe(app);
    expect(ran[2]!.patch).toEqual(["c:store-a-task"]);
    expect(existsSync(join(project, "plain_modules", "c", "code"))).toBe(false);

    const [status] = await loop.bringUp("b.plain");
    await loop.drain();
    expect(ran).toHaveLength(3);
    expect(status!.planned).toHaveLength(0);
  });

  it("builds only what a module put on top adds, the records relabelled with no pulse", async () => {
    writePlain(project, "c.plain", module(["Store a task."]));
    const { ran, run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry(), cwd: project, planner: false, run });
    await loop.bringUp("c.plain");
    await loop.drain();
    expect(ran.map((job) => job.add)).toEqual([["c:store-a-task"]]);

    // b put on top: c's functional spec is built, as c's - only b's is new.
    writePlain(project, "b.plain", module(["List the tasks."], "c"));
    await loop.bringUp("b.plain");
    await loop.drain();
    expect(ran.slice(1).map((job) => [job.module, job.add, job.patch])).toEqual([["b", ["b:list-the-tasks"], []]]);
    // The records relabelled, with no pulse: c's functional spec is a required one now, in the records' own history.
    expect(readRecord(app)!["base functional specs"]).toEqual([expect.objectContaining({ id: "store-a-task", module: "c" })]);
    expect(historyLog(join(app, ".turri", "build-into", "code"))).toContain("b is the last module of the chain now, not c");

    // Asked again with nothing changed: nothing to build.
    const [status] = await loop.bringUp("c.plain");
    expect(status!.planned).toHaveLength(0);
  });

  it("refuses to build into a folder not there, beside a base folder, or in a project already built in plain_modules - and parse says so", async () => {
    writePlain(project, "c.plain", module(["Store a task."]));
    const { ran, run } = runner();
    const refused = async () => createWorkLoop({ registry: createJobRegistry(), cwd: project, planner: false, run }).bringUp("c.plain");

    writeFileSync(join(project, "config.turri.yaml"), "build-into: ../missing\n");
    await expect(refused()).rejects.toThrow(/the folder it builds into, \.\.\/missing \(build-into:\), is not there/);
    expect(checkModule(join(project, "c.plain")).warnings).toEqual(expect.arrayContaining([expect.stringMatching(/is not there/)]));

    mkdirSync(join(project, "assets"));
    writeFileSync(join(project, "config.turri.yaml"), "build-into: ..\nbase-folder: assets\n");
    await expect(refused()).rejects.toThrow(/build-into: and base-folder: are both set/);
    // Captured from another folder than it builds into: the base folder is still refused.
    writeFileSync(join(project, "config.turri.yaml"), "build-into: ..\ncapture-from: ../elsewhere\nbase-folder: assets\n");
    await expect(refused()).rejects.toThrow(/build-into: and base-folder: are both set/);

    writeFileSync(join(project, "config.turri.yaml"), "build-into: ..\n");
    mkdirSync(join(project, "plain_modules", "c", "code"), { recursive: true });
    await expect(refused()).rejects.toThrow(
      /c is built in plain_modules\/, before build-into: was set - remove plain_modules\/ to build into \.\. from the start/,
    );
    expect(ran).toHaveLength(0);
  });

  it("launches what it built where it is built - nothing exported, no dist - and exports it whole into a folder named", async () => {
    writePlain(project, "c.plain", module(["Store a task."]));
    const { run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry(), cwd: project, planner: false, run });
    await loop.bringUp("c.plain");
    await loop.drain();
    const launched = exportModule(join(project, "c.plain"));
    expect(launched).toMatchObject({ dir: app, buildDir: app, inPlace: true, unfinished: false });
    expect(launched.short).toMatch(/^[0-9a-f]{7,}$/);
    expect(existsSync(join(project, "dist"))).toBe(false);
    expect(readFileSync(join(app, "src", "main.py"), "utf8")).toBe("print('hello')\n");
    // Into a folder named - `--build-dir` - the commit is exported, the project, .git and turri's own left out.
    const out = join(root, "out");
    const exported = exportModule(join(project, "c.plain"), { into: out });
    expect(exported.inPlace).toBeUndefined();
    expect(readFileSync(join(out, "src", "built.py"), "utf8")).toContain("Store a task.");
    expect(readFileSync(join(out, "src", "main.py"), "utf8")).toBe("print('hello')\n");
    expect(existsSync(join(out, "plain"))).toBe(false);
    expect(existsSync(join(out, ".turri"))).toBe(false);
  });

  it("refuses a project whose modules make two chains, as one folder holds one", async () => {
    writePlain(project, "c.plain", module(["Store a task."]));
    writePlain(project, "b.plain", module(["List the tasks."], "c"));
    writePlain(project, "x.plain", module(["Export the tasks."], "c"));
    const { ran, run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry(), cwd: project, planner: false, run });
    await expect(loop.bringUp("c.plain")).rejects.toThrow(/b and x are each the last of one/);
    expect(ran).toHaveLength(0);
  });
});

describe("a unit of work in a folder built into", () => {
  beforeEach(() => {
    // The application's own: an ignored folder, and a .gitignore saying so.
    writeFileSync(join(app, ".gitignore"), "node_modules/\n");
    mkdirSync(join(app, "node_modules", "dep"), { recursive: true });
    writeFileSync(join(app, "node_modules", "dep", "index.js"), "dep\n");
    writePlain(project, "c.plain", module(["Store a task."]));
    buildIntoOf(project);
  });

  it("undone, puts back only what it changed: the person's files, what git ignores and the project are as they were", () => {
    const unit = startWork([app], "c");
    writeFileSync(join(app, "src", "main.py"), "print('changed')\n");
    writeFileSync(join(app, "src", "new.py"), "new\n");
    writeFileSync(join(app, "node_modules", "dep", "installed.js"), "installed\n");
    abandonWork(unit, "c", "the memento change did not pass its unit tests");

    expect(readFileSync(join(app, "src", "main.py"), "utf8")).toBe("print('hello')\n");
    expect(existsSync(join(app, "src", "new.py"))).toBe(false);
    expect(readFileSync(join(app, "NOTES.txt"), "utf8")).toBe("mine\n");
    expect(existsSync(join(app, "node_modules", "dep", "installed.js"))).toBe(true);
    expect(existsSync(join(project, "c.plain"))).toBe(true);
    expect(existsSync(join(project, "config.turri.yaml"))).toBe(true);
  });

  it("keeps the person's changes made between units of work, committed as found", () => {
    const first = startWork([app], "c");
    writeFileSync(join(app, "src", "built.py"), "built\n");
    landWork(app, "pulse 1 landed");
    expect(first.modules).toHaveLength(2);

    // The person edits the folder between pulses.
    writeFileSync(join(app, "src", "main.py"), "print('edited by hand')\n");
    writeFileSync(join(app, "TODO.txt"), "theirs\n");
    const second = startWork([app], "c");
    expect(readFileSync(join(app, "src", "main.py"), "utf8")).toBe("print('edited by hand')\n");
    expect(historyLog(app)).toContain("the person's changes, as turri found them");

    // Undoing the next unit goes back to the folder as the person left it, not before.
    writeFileSync(join(app, "src", "built.py"), "half\n");
    abandonWork(second, "c", "stopped");
    expect(readFileSync(join(app, "src", "main.py"), "utf8")).toBe("print('edited by hand')\n");
    expect(readFileSync(join(app, "TODO.txt"), "utf8")).toBe("theirs\n");
    expect(readFileSync(join(app, "src", "built.py"), "utf8")).toBe("built\n");
  });

  it("keeps what the place records of itself, and that a unit is under way, when the records are put back", () => {
    const place = buildIntoOf(project)!;
    startWork([app], "c");
    writeCodeRecord(app, { "functional specs": [] });
    landWork(app, "pulse 1 landed");
    recordTop(place, "c");
    // turri killed under way, the notes half-written - the next unit's start puts them back.
    startWork([app], "c");
    writeFileSync(join(app, ".turri", "build-into", "code", ".turri-notes.md"), "half\n");
    startWork([app], "c");
    expect(existsSync(join(app, ".turri", "build-into", "code", ".turri-notes.md"))).toBe(false);
    expect(recordedTop(place)).toBe("c");
    expect(workUnderWay(historyOf(app))).toBe(true);
    expect(workUnderWay(historyOf(join(app, ".turri", "build-into", "code")))).toBe(true);
  });

  it("starts from records and code a collaborator's turri landed and pulled - never putting them back to this machine's last commit", () => {
    startWork([app], "c");
    writeFileSync(join(app, "src", "main.py"), "print('mine')\n");
    writeCodeRecord(app, { "functional specs": [] });
    landWork(app, "pulse 1 landed");
    // A git pull: a pulse landed on another machine - the code, and its record and notes beside it.
    writeFileSync(join(app, "src", "main.py"), "print('theirs')\n");
    writeFileSync(join(app, ".turri", "build-into", "code", ".turri.json"), '{"functional specs": ["theirs"]}\n');
    writeFileSync(join(app, ".turri", "build-into", "code", ".turri-notes.md"), "# Working notes\n\n- theirs\n");
    startWork([app], "c");
    expect(readFileSync(join(app, "src", "main.py"), "utf8")).toBe("print('theirs')\n");
    expect(readFileSync(join(app, ".turri", "build-into", "code", ".turri.json"), "utf8")).toBe('{"functional specs": ["theirs"]}\n');
    expect(readFileSync(join(app, ".turri", "build-into", "code", ".turri-notes.md"), "utf8")).toContain("- theirs");
  });

  it("puts back what a unit left when turri stopped under way, and only that", () => {
    startWork([app], "c");
    writeFileSync(join(app, "src", "half.py"), "half-written\n");
    // turri killed: the unit neither lands nor is undone. The next one starts from its last commit.
    startWork([app], "c");
    expect(existsSync(join(app, "src", "half.py"))).toBe(false);
    expect(readFileSync(join(app, "NOTES.txt"), "utf8")).toBe("mine\n");
    expect(existsSync(join(app, "node_modules", "dep", "index.js"))).toBe(true);
  });

  it("never commits the folder's own .git, the project nor turri's .turri into turri's history", () => {
    mkdirSync(join(app, ".git"), { recursive: true });
    writeFileSync(join(app, ".git", "HEAD"), "ref: refs/heads/main\n");
    startWork([app], "c");
    writeFileSync(join(app, "src", "built.py"), "built\n");
    landWork(app, "landed");
    const history = join(app, ".turri", "build-into", "history");
    const listed = spawnSync("git", ["--git-dir", history, "ls-tree", "-r", "--full-tree", "--name-only", "HEAD"], { encoding: "utf8" });
    expect(listed.stderr).toBe("");
    const tracked = listed.stdout.split("\n");
    expect(tracked).toContain("src/built.py");
    expect(tracked).toContain("NOTES.txt");
    expect(tracked.some((file) => file.startsWith(".git/") || file.startsWith("plain/") || file.startsWith(".turri/"))).toBe(false);
    expect(readFileSync(join(app, ".git", "HEAD"), "utf8")).toBe("ref: refs/heads/main\n");
  });
});

describe("an agent in a folder built into", () => {
  beforeEach(() => {
    writePlain(project, "c.plain", module(["Store a task."]));
    mkdirSync(join(app, ".git"), { recursive: true });
    writeFileSync(join(app, ".git", "HEAD"), "ref: refs/heads/main\n");
    buildIntoOf(project);
  });

  const execute = (tool: any, params: unknown) => tool.execute("id", params, undefined, undefined, {});

  it("has file tools that neither read nor write the ***plain project, nor write the folder's .git", async () => {
    const { tools } = confinedTools({ workdir: app });
    const tool = (name: string) => tools.find((candidate) => candidate.name === name)!;
    await expect(execute(tool("read"), { path: "plain/c.plain" })).rejects.toThrow(/\*\*\*plain project the code is built from/);
    await expect(execute(tool("read"), { path: join(project, "config.turri.yaml") })).rejects.toThrow(/\*\*\*plain project/);
    await expect(execute(tool("write"), { path: "plain/notes.md", content: "x\n" })).rejects.toThrow(/\*\*\*plain project/);
    await expect(execute(tool("write"), { path: ".git/HEAD", content: "x\n" })).rejects.toThrow(/person's own git repository/);
    await expect(execute(tool("read"), { path: ".turri/ledger/run.jsonl" })).rejects.toThrow(/turri's own records of it/);
    await execute(tool("read"), { path: ".git/HEAD" });
    await execute(tool("write"), { path: "src/new.py", content: "x\n" });
    expect(readFileSync(join(app, "src", "new.py"), "utf8")).toBe("x\n");
  });

  it("has a shell whose commands are refused the ***plain project and turri's .turri, and whose home is in that .turri", async () => {
    const shell = agentShell({ workdir: app });
    const refused = await shell.run("cat plain/c.plain");
    expect(refused.exitCode).toBe(126);
    expect(refused.output).toMatch(/\*\*\*plain project the code is built from/);
    mkdirSync(join(app, ".turri", "ledger"), { recursive: true });
    writeFileSync(join(app, ".turri", "ledger", "run.jsonl"), "{}\n");
    const records = await shell.run("cat .turri/ledger/run.jsonl");
    expect(records.exitCode).toBe(126);
    expect(records.output).toMatch(/turri's own records of it/);
    // Git Bash writes a Windows path its own way (/tmp/..., /c/...): cygpath gives it back as Windows names it.
    const ok = await shell.run('echo "home=$(cygpath -w "$HOME" 2>/dev/null || echo "$HOME")"');
    expect(ok.output).toContain(`home=${join(app, ".turri", "home", "app")}`);
    expect(existsSync(join(project, ".turri"))).toBe(false);
  });

  it("keeps what its command writes in the folder's own tests/ - the code's - and puts back a memento it changed", async () => {
    mkdirSync(join(app, "tests", "unit"), { recursive: true });
    const shell = agentShell({ workdir: app }, { wall: { kind: "none", why: "for the test" } });
    const result = await shell.run('mkdir -p tests/unit && echo "def test_x(): pass" > tests/unit/test_x.py; P="pl""ain"; echo changed > "$P/c.plain"');
    expect(readFileSync(join(app, "tests", "unit", "test_x.py"), "utf8")).toBe("def test_x(): pass\n");
    expect(readFileSync(join(project, "c.plain"), "utf8")).toContain("Store a task.");
    expect(result.output).not.toContain("test_x.py as it was");
  });

  it.runIf(sandboxAvailable().kind !== "none")("is walled off from the ***plain project by the OS sandbox, a path the check cannot read included", async () => {
    const shell = agentShell({ workdir: app });
    const read = await shell.run('P="pl""ain"; cat "$P/c.plain"');
    expect(read.output).not.toContain("Store a task.");
    await shell.run('P="pl""ain"; echo changed > "$P/c.plain"');
    expect(readFileSync(join(project, "c.plain"), "utf8")).toContain("Store a task.");
  });

  // Seatbelt's and bubblewrap's rules: macOS's and Linux's sandboxes - Windows has none turri drives.
  it.skipIf(process.platform === "win32")(
    "closes the project and turri's .turri in the OS sandbox's rules, the shell's own folders in it opened again, and the .git read only",
    () => {
      const home = join(app, ".turri", "home", "app");
      mkdirSync(home, { recursive: true });
      const turri = join(app, ".turri");
      const fence = { cwd: app, read: [], write: [app], writable: [home], machine: [], deny: [], closed: [project, turri], readOnly: [join(app, ".git")] };
      const profile = seatbeltProfile(fence, {});
      const real = (path: string) => realpathSync(path);
      expect(profile).toContain(`(deny file-read-data file-read-xattr file-write* (subpath "${real(project)}") (subpath "${real(turri)}"))`);
      expect(profile).toContain(`(allow file-read-data file-read-xattr file-write* (subpath "${real(home)}"))`);
      expect(profile).toContain(`(deny file-write* (subpath "${real(join(app, ".git"))}"))`);
      const args = bubblewrapArgs(fence).join(" ");
      expect(args).toContain(`--tmpfs ${real(turri)} --bind ${real(home)} ${real(home)}`);
      expect(args).toContain(`--ro-bind ${real(join(app, ".git"))} ${real(join(app, ".git"))}`);
    },
  );

  it("does not count the ***plain project as the folder's code", () => {
    expect(listFiles(app)).toEqual([".gitignore", "NOTES.txt", "src/main.py"].filter((file) => existsSync(join(app, file))));
  });
});

describe("the testing scripts of a folder built into", () => {
  it("the Node conformance runner requires an executed test in each file, including paths with spaces", async () => {
    const { PACKAGE_ROOT } = await import("../../src/system/environment.ts");
    const runner = join(PACKAGE_ROOT, "genome", "skills", "implement-conformance-testing-script", "assets", "node-test-suite.mjs");
    const suite = join(app, "suite with spaces");
    mkdirSync(suite);
    const file = join(suite, "example case.test.ts");
    const run = () => spawnSync(process.execPath, [runner, suite], { cwd: app, encoding: "utf8" });
    expect(run().status).toBe(1);
    writeFileSync(file, 'import test from "node:test";test("works",()=>{});');
    const pass = run();
    expect(pass.status, pass.stderr).toBe(0);
    const another = join(suite, "another.test.ts");
    for (const content of [
      "export {};",
      'import test from "node:test";test.skip("ignored",()=>{});',
      'import test from "node:test";test("fails",()=>{throw Error("expected")});',
    ]) {
      writeFileSync(another, content);
      expect(run().status, content).toBe(1);
    }
  });

  it("tells the unit script which suite to exclude even when the project lives outside the application", async () => {
    const { runUnitScript } = await import("../../src/workbench/test-scripts.ts");
    const external = join(root, "other project");
    mkdirSync(external);
    writeFileSync(join(external, "config.turri.yaml"), "build-into: ../app\n");
    const place = buildIntoOf(external)!;
    const script = join(external, "run_unittests.sh");
    writeFileSync(script, 'echo "suite=$TURRI_CONFORMANCE_REL project=$TURRI_PROJECT_REL"\n');
    chooseTests(place, "conformance_tests_2");
    const result = await runUnitScript(app, script);
    expect(result.output.trim()).toBe("suite=conformance_tests_2 project=");
  });

  it("run in place on the application folder by default so installed dependencies and caches are reused, and on a copy of the code alone when testing-scripts-run-on: copy is set", async () => {
    const { runConformanceScript, runOnCode, runUnitScript } = await import("../../src/workbench/test-scripts.ts");
    const { chooseTests } = await import("../../src/project/place.ts");
    const place = buildIntoOf(project)!;
    const tests = chooseTests(place, "conformance");
    mkdirSync(tests, { recursive: true });
    writeFileSync(join(tests, "test_delete.py"), "# conformance tests of app:delete\n");
    mkdirSync(join(app, "node_modules", "cached"), { recursive: true });
    writeFileSync(join(app, "node_modules", "cached", "index.js"), "export default 1;\n");
    const lists =
      '#!/bin/bash\necho "build=$1"\n[ -d "$1/node_modules/cached" ] && echo "deps=reused"\n(cd "$1" && find . -maxdepth 2 -type f | sort)\n[ -n "$2" ] && (cd "$2" && find . -type f | sort | sed "s/^/tests: /")\nexit 0\n';
    writeFileSync(join(project, "run_unittests_python.sh"), lists, { mode: 0o755 });
    writeFileSync(join(project, "run_conformance_tests_python.sh"), lists, { mode: 0o755 });

    // Default (`in-place`): `$1` is the real application folder, with its existing installed dependencies in reach.
    const unit = await runUnitScript(app, join(project, "run_unittests_python.sh"));
    expect(unit.exitCode).toBe(0);
    expect(unit.output).toContain(`build=${slashed(app)}\n`);
    expect(unit.output).toContain("deps=reused");
    expect(unit.output).toContain("./src/main.py");

    // `can_it_fail` mutates the file in place for the one run and restores it right after.
    writeFileSync(join(project, "check_main.sh"), '#!/bin/bash\ncat "$1/src/main.py"\n', { mode: 0o755 });
    const mutated = await runOnCode(app, join(project, "check_main.sh"), "unit testing script", { file: "src/main.py", text: "mutated\n" });
    expect(mutated.output).toContain("mutated");
    expect(readFileSync(join(app, "src", "main.py"), "utf8")).not.toBe("mutated\n");

    const conformance = await runConformanceScript(app, [tests], {
      unit: join(project, "run_unittests_python.sh"),
      conformance: join(project, "run_conformance_tests_python.sh"),
    });
    expect(conformance.exitCode).toBe(0);
    expect(conformance.output).toContain(`build=${slashed(app)}\n`);
    expect(conformance.output).toContain("tests: ./test_delete.py");

    // `testing-scripts-run-on: copy`: stages a copy of the code alone - neither `plain/` nor `conformance/` nor `node_modules/`.
    writeFileSync(join(project, "config.turri.yaml"), `${readFileSync(join(project, "config.turri.yaml"), "utf8")}\ntesting-scripts-run-on: copy\n`);
    const copiedUnit = await runUnitScript(app, join(project, "run_unittests_python.sh"));
    expect(copiedUnit.exitCode).toBe(0);
    expect(copiedUnit.output).toContain("./src/main.py");
    expect(copiedUnit.output).toContain("./NOTES.txt");
    expect(copiedUnit.output).not.toContain("deps=reused");
    expect(copiedUnit.output).not.toMatch(/\.\/plain\/|\.\/conformance\/|config\.turri\.yaml/);
    expect(copiedUnit.output).not.toContain(`build=${slashed(app)}\n`);

    const copiedConformance = await runConformanceScript(app, [tests], {
      unit: join(project, "run_unittests_python.sh"),
      conformance: join(project, "run_conformance_tests_python.sh"),
    });
    expect(copiedConformance.exitCode).toBe(0);
    expect(copiedConformance.output).toContain("./src/main.py");
    expect(copiedConformance.output).toContain("tests: ./test_delete.py");
    expect(copiedConformance.output).not.toMatch(/\.\/plain\/|\.\/conformance\//);
  });

  it("bundled existing-codebase TypeScript reference scripts reuse node_modules in place, exclude plain/.turri/conformance and leave placement to the pulse baseline", async () => {
    const { copyFileSync } = await import("node:fs");
    const { PACKAGE_ROOT } = await import("../../src/system/environment.ts");
    const { runConformanceScript, runUnitScript } = await import("../../src/workbench/test-scripts.ts");
    const place = buildIntoOf(project)!;
    const tests = chooseTests(place, "conformance_tests");
    mkdirSync(tests, { recursive: true });
    writeFileSync(join(tests, "app.spec.ts"), "// conformance scenario add-task of c:store\n");

    mkdirSync(join(project, "test_scripts"), { recursive: true });
    const unitScript = join(project, "test_scripts", "run_unittests_typescript.sh");
    const confScript = join(project, "test_scripts", "run_conformance_tests_typescript.sh");
    copyFileSync(join(PACKAGE_ROOT, "genome", "skills", "implement-unit-testing-script", "assets", "run_unittests_existing_typescript.sh"), unitScript);
    copyFileSync(
      join(PACKAGE_ROOT, "genome", "skills", "implement-conformance-testing-script", "assets", "run_conformance_tests_existing_typescript.sh"),
      confScript,
    );

    writeFileSync(join(app, "package.json"), '{"name":"demo","private":true}\n');
    writeFileSync(join(app, "package-lock.json"), '{"name":"demo","lockfileVersion":3}\n');
    writeFileSync(join(app, "tsconfig.json"), '{"compilerOptions":{"noEmit":true}}\n');

    // Pre-installed stub tools in ./node_modules, with a stamp newer than package.json / package-lock.json.
    const bin = join(app, "node_modules", ".bin");
    mkdirSync(bin, { recursive: true });
    for (const pkg of ["@playwright/test", "@types/node", "typescript", "typescript-eslint", "eslint", "prettier"]) {
      mkdirSync(join(app, "node_modules", ...pkg.split("/")), { recursive: true });
    }
    const stub = (name: string, body: string) => writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    stub("prettier", 'echo "prettier_args:$*"; exit "${STUB_PRETTIER_EXIT:-0}"');
    stub("eslint", 'echo "eslint_args:$*"; exit 0');
    stub("tsc", 'echo "tsc_args:$*"; exit 0');
    stub("vitest", 'echo "vitest_args:$*"; exit 0');
    stub("playwright", 'if [ "$1" = "install" ]; then exit 0; fi; echo "1 passed (0.1s)"; exit 0');
    await new Promise((done) => setTimeout(done, 25));
    writeFileSync(join(app, "node_modules", ".package-lock.json"), "{}\n");

    const unit = await runUnitScript(app, unitScript);
    expect(unit.exitCode, unit.output).toBe(0);
    expect(unit.output).toContain("skipping install");
    expect(unit.output).toContain("prettier_args:--list-different --ignore-unknown . !.turri/** !plain/** !conformance_tests/**");
    expect(unit.output).toContain("eslint_args:--max-warnings 0 --ignore-pattern .turri/** --ignore-pattern plain/** --ignore-pattern conformance_tests/** .");
    expect(unit.output).toContain("vitest_args:run --exclude .turri/** --exclude plain/** --exclude conformance_tests/** --config ");

    // Static check failure alone returns exit 80 while still running unit tests.
    process.env.STUB_PRETTIER_EXIT = "1";
    try {
      const checksFailed = await runUnitScript(app, unitScript);
      expect(checksFailed.exitCode).toBe(80);
      expect(checksFailed.output).toContain("vitest_args:run");
    } finally {
      delete process.env.STUB_PRETTIER_EXIT;
    }

    // The application's own success command cannot stand in for a missing test runner.
    writeFileSync(join(app, "package.json"), '{"name":"demo","private":true,"scripts":{"test":"exit 0"}}\n');
    writeFileSync(join(app, "node_modules", ".package-lock.json"), "{}\n");
    rmSync(join(bin, "vitest"));
    const noRunner = await runUnitScript(app, unitScript);
    expect(noRunner.exitCode, noRunner.output).not.toBe(0);
    expect(noRunner.output).toContain("No Vitest or Jest runner");

    // The host has its own conformance examples. The script has no pre-pulse inventory; only the harness does.
    writeFileSync(join(app, "guide.md"), "conformance scenario original of app:feature\n");
    const { watchMisplacedTests } = await import("../../src/plan/test-kinds.ts");
    const misplaced = watchMisplacedTests(app);
    // Conformance run in place: does not trip on conformance_tests/ inside app/, reuses node_modules, leaves no files in app/ or conformance_tests/.
    const conf = await runConformanceScript(app, [tests], { unit: unitScript, conformance: confScript });
    expect(conf.exitCode, conf.output).toBe(0);
    expect(conf.output).toContain("reusing in place");
    expect(existsSync(join(app, "tsconfig.conformance.json"))).toBe(false);
    expect(existsSync(join(app, "playwright.conformance.config.mjs"))).toBe(false);

    // The same check used before running the suite catches a newly misplaced test, not the guide.
    writeFileSync(join(app, "src", "misplaced.test.ts"), "// conformance scenario wrong of c:store\n");
    expect(misplaced()).toEqual(["src/misplaced.test.ts"]);
  });

  it("bundled existing-codebase Python reference scripts reuse .venv in place, exclude plain/.turri/conformance, and catch zero-test conformance runs", async () => {
    const { copyFileSync } = await import("node:fs");
    const { PACKAGE_ROOT } = await import("../../src/system/environment.ts");
    const { runConformanceScript, runUnitScript } = await import("../../src/workbench/test-scripts.ts");
    const place = buildIntoOf(project)!;
    const tests = chooseTests(place, "conformance_tests");
    mkdirSync(tests, { recursive: true });
    writeFileSync(join(tests, "test_store.py"), "# conformance scenario add-task of c:store\n");

    mkdirSync(join(project, "test_scripts"), { recursive: true });
    const unitScript = join(project, "test_scripts", "run_unittests_python.sh");
    const confScript = join(project, "test_scripts", "run_conformance_tests_python.sh");
    copyFileSync(join(PACKAGE_ROOT, "genome", "skills", "implement-unit-testing-script", "assets", "run_unittests_existing_python.sh"), unitScript);
    copyFileSync(
      join(PACKAGE_ROOT, "genome", "skills", "implement-conformance-testing-script", "assets", "run_conformance_tests_existing_python.sh"),
      confScript,
    );

    writeFileSync(join(app, "pyproject.toml"), '[project]\nname = "demo"\nversion = "0.1.0"\n');
    const venvBin = join(app, ".venv", process.platform === "win32" ? "Scripts" : "bin");
    mkdirSync(venvBin, { recursive: true });
    const stub = (name: string, body: string) => writeFileSync(join(venvBin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    stub("python", 'echo "python_args:$*"; echo "${STUB_PYTEST_OUT:-1 passed in 0.01s}"; exit "${STUB_PYTEST_EXIT:-0}"');
    stub("pytest", "exit 0");
    stub("ruff", 'echo "ruff_args:$*"; exit 0');
    stub("mypy", 'echo "mypy_args:$*"; exit 0');
    await new Promise((done) => setTimeout(done, 25));
    writeFileSync(join(app, ".venv", ".turri-deps-stamp"), "");

    const unit = await runUnitScript(app, unitScript);
    expect(unit.exitCode, unit.output).toBe(0);
    expect(unit.output).toContain("skipping install");
    expect(unit.output).toContain("ruff_args:format --diff --extend-exclude .turri,plain,conformance_tests .");
    expect(unit.output).toContain("python_args:-m pytest --ignore=.turri --ignore=plain --ignore=conformance_tests");

    const conf = await runConformanceScript(app, [tests], { unit: unitScript, conformance: confScript });
    expect(conf.exitCode, conf.output).toBe(0);
    expect(conf.output).toContain("reusing in place");
    expect(existsSync(join(app, "conformance-mypy.ini"))).toBe(false);

    // Zero tests discovered (pytest exit 5) is caught as exit 1.
    process.env.STUB_PYTEST_EXIT = "5";
    process.env.STUB_PYTEST_OUT = "collected 0 items";
    try {
      const zero = await runConformanceScript(app, [tests], { unit: unitScript, conformance: confScript });
      expect(zero.exitCode).toBe(1);
      expect(zero.output).toContain("no conformance tests discovered");
    } finally {
      delete process.env.STUB_PYTEST_EXIT;
      delete process.env.STUB_PYTEST_OUT;
    }
  });
});

describe("the project of a folder built into", () => {
  it("keeps turri's .turri at the application's root, ignoring what is this machine's - and writes no .gitignore of the person's", () => {
    writeFileSync(join(project, ".gitignore"), "notes.local\n");
    writeFileSync(join(app, ".gitignore"), "*.log\n");
    buildIntoOf(project);
    expect(turriDirOf(project)).toBe(join(app, ".turri"));
    // The project's and the application's own .gitignore are the person's: untouched.
    expect(readFileSync(join(project, ".gitignore"), "utf8")).toBe("notes.local\n");
    expect(readFileSync(join(app, ".gitignore"), "utf8")).toBe("*.log\n");
    // In the application's repository: what turri keeps is not shown, a project skill is.
    spawnSync("git", ["init", "-q"], { cwd: app });
    mkdirSync(join(app, ".turri", "ledger"), { recursive: true });
    writeFileSync(join(app, ".turri", "ledger", "run.jsonl"), "{}\n");
    mkdirSync(join(app, ".turri", "skills", "deploy"), { recursive: true });
    writeFileSync(join(app, ".turri", "skills", "deploy", "SKILL.md"), "---\nname: deploy\n---\n");
    const shown = spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: app, encoding: "utf8" }).stdout;
    expect(shown).toContain(".turri/skills/deploy/SKILL.md");
    expect(shown).not.toMatch(/ledger/);
  });

  it("lets the person's repository commit what turri built of the folder - the records, the notes, the place - and never its histories", () => {
    spawnSync("git", ["init", "-q"], { cwd: app });
    const place = buildIntoOf(project)!;
    startWork([app], "c");
    writeFileSync(join(app, "src", "built.py"), "built\n");
    writeCodeRecord(app, { "functional specs": [] });
    writeFileSync(join(app, ".turri", "build-into", "code", ".turri-notes.md"), "# Working notes\n");
    landWork(app, "pulse 1 landed");
    recordTop(place, "c");
    mkdirSync(join(app, ".turri", "build-into", "tests"), { recursive: true });
    writeFileSync(join(app, ".turri", "build-into", "tests", ".turri.json"), "{}\n");
    // A unit under way, and what turri keeps for this machine.
    startWork([app], "c");
    mkdirSync(join(app, ".turri", "ledger"), { recursive: true });
    writeFileSync(join(app, ".turri", "ledger", "run.jsonl"), "{}\n");

    const shown = spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: app, encoding: "utf8" })
      .stdout.split("\n")
      .map((line) => line.slice(3))
      .filter((path) => path.startsWith(".turri/"))
      .sort();
    expect(shown).toEqual([
      ".turri/.gitignore",
      ".turri/build-into/code/.turri-notes.md",
      ".turri/build-into/code/.turri.json",
      ".turri/build-into/place.json",
      ".turri/build-into/tests/.turri.json",
    ]);
  });

  it("brings a .turri/.gitignore an earlier turri wrote up to date, and leaves one the person changed", () => {
    mkdirSync(join(app, ".turri"), { recursive: true });
    writeFileSync(join(app, ".turri", ".gitignore"), "*\n!skills/\n!skills/**\n");
    buildIntoOf(project);
    expect(readFileSync(join(app, ".turri", ".gitignore"), "utf8")).toBe(SCRATCH_IGNORE);
    writeFileSync(join(app, ".turri", ".gitignore"), "*\n!skills/\n!mine/\n");
    ensureInScratch(join(app, ".turri"), join(app, ".turri", "tmp"));
    expect(readFileSync(join(app, ".turri", ".gitignore"), "utf8")).toBe("*\n!skills/\n!mine/\n");
  });

  it("moves the .turri an earlier turri kept in the project to the application's root, its records with it", () => {
    mkdirSync(join(project, ".turri", "build-into", "code"), { recursive: true });
    writeFileSync(join(project, ".turri", "build-into", "code", ".turri.json"), "{}\n");
    mkdirSync(join(project, ".turri", "ledger"), { recursive: true });
    writeFileSync(join(project, ".turri", "ledger", "run.jsonl"), "{}\n");
    const place = buildIntoOf(project)!;
    expect(place.state).toBe(join(app, ".turri", "build-into"));
    expect(readFileSync(join(app, ".turri", "build-into", "code", ".turri.json"), "utf8")).toBe("{}\n");
    expect(readFileSync(join(app, ".turri", "ledger", "run.jsonl"), "utf8")).toBe("{}\n");
    expect(existsSync(join(project, ".turri"))).toBe(false);
  });

  it("takes into the application's .turri what it lacks of the project's, and keeps turri in the project while its records cannot follow", () => {
    mkdirSync(join(app, ".turri", "ledger"), { recursive: true });
    writeFileSync(join(app, ".turri", "ledger", "theirs.jsonl"), "{}\n");
    mkdirSync(join(project, ".turri", "ledger"), { recursive: true });
    writeFileSync(join(project, ".turri", "ledger", "mine.jsonl"), "{}\n");
    mkdirSync(join(project, ".turri", "build-into"), { recursive: true });
    expect(turriDirOf(project)).toBe(join(app, ".turri"));
    expect(existsSync(join(app, ".turri", "build-into"))).toBe(true);
    // Both had a ledger: the application's kept, the project's left where it was.
    expect(existsSync(join(app, ".turri", "ledger", "theirs.jsonl"))).toBe(true);
    expect(existsSync(join(project, ".turri", "ledger", "mine.jsonl"))).toBe(true);
  });
});
