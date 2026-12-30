import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkModule } from "../../src/project/module-check.ts";
import { baseFiles, MissingBaseFolderError } from "../../src/project/base-folder-config.ts";
import { baseFolderDrift, baseOfCodebase, inCodebaseOf, readBaseRecord, refreshBaseFolder, seedFromBaseFolder } from "../../src/codebase/base-folder.ts";
import { createJobRegistry } from "../../src/pulses/jobs.ts";
import { recordHistory } from "../../src/codebase/lineage.ts";
import { createWorkLoop, describeDrift, type JobRunner } from "../../src/pulses/loop.ts";
import { baseFolderBlock, buildConformancePrompt, buildPlainDiffPrompt, reviewedMemento } from "../../src/regenerate/prompt.ts";
import { writeCodeRecord } from "../../src/codebase/records.ts";
import { listFiles } from "../../src/codebase/code-files.ts";
import { checkBaseFolders } from "../../src/doctor/setup.ts";
import { writeTestScripts } from "../support/index.ts";

// A project whose code starts from a base folder: an existing app's source, an image, and what never belongs in a
// codebase - installed dependencies.
let dir: string;
let cwd: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "turri-base-folder-")));
  cwd = process.cwd();
  process.chdir(dir);
  writeFileSync(join(dir, "config.turri.yaml"), "module: app.plain\nbase-folder: existing\n");
  writeTestScripts(dir);
  file("existing/src/main.py", "print('hello')\n");
  file("existing/assets/logo.svg", "<svg/>\n");
  file("existing/node_modules/left-pad/index.js", "module.exports = 1;\n");
  file("app.plain", app(["Say hello."]));
});
afterEach(() => {
  process.chdir(cwd);
  rmSync(dir, { recursive: true, force: true });
});

function file(path: string, text: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

const slug = (line: string) =>
  line
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const app = (specs: string[], requires?: string) =>
  `${requires !== undefined ? `---\nbase:\n  - ${requires}\n---\n\n` : ""}***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n${specs.map((line) => `# ${slug(line)}\n${line}`).join("\n\n")}\n`;

/** A runner that lands what it is given, noting the files each pulse found its codebase holding as it started. */
function runner(touch?: (buildDir: string) => void) {
  const ran: Array<{ module: string; files: string[] }> = [];
  const run: JobRunner = async (job) => {
    ran.push({ module: job.moduleName, files: listFiles(job.buildDir).sort() });
    touch?.(job.buildDir);
    writeFileSync(join(job.buildDir, `${job.moduleName}.py`), `# ${job.planned.title}\n`, { flag: "a" });
    writeCodeRecord(job.buildDir, job.memento.tree);
    recordHistory(job.buildDir, job.planned.title);
    return { landed: true, report: "landed" };
  };
  return { ran, run };
}

const codeOf = (module: string) => join(dir, "plain_modules", module, "code");

describe("a base folder", () => {
  it("is what a codebase that requires nothing starts from - every file but installed dependencies - recorded, and never written to", () => {
    const record = seedFromBaseFolder(codeOf("app"), join(dir, "app.plain"), "app");
    expect(record).toMatchObject({ folder: "existing", files: ["assets/logo.svg", "src/main.py"] });
    expect(readFileSync(join(codeOf("app"), "src", "main.py"), "utf8")).toBe("print('hello')\n");
    expect(existsSync(join(codeOf("app"), "node_modules"))).toBe(false);
    expect(readBaseRecord(codeOf("app"))).toEqual(record);
    // The record is never code: not listed, not shown, not copied as a file the agents wrote.
    expect(listFiles(codeOf("app")).sort()).toEqual(["assets/logo.svg", "src/main.py"]);
  });

  it("taken from a git repo, is what git sees: tracked files, and untracked ones it does not ignore", () => {
    const git = (...args: string[]) => spawnSync("git", ["-C", join(dir, "existing"), ...args], { encoding: "utf8" });
    git("init", "-q");
    file("existing/.turri-notes.md", "old notes\n");
    file("existing/.gitignore", "build/\n");
    file("existing/build/out.bin", "x");
    git("add", "src/main.py", ".gitignore");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "start");
    expect(baseFiles(join(dir, "existing"))).toEqual([".gitignore", "assets/logo.svg", "node_modules/left-pad/index.js", "src/main.py"]);
    file("existing/.gitignore", "build/\nnode_modules/\n");
    expect(baseFiles(join(dir, "existing"))).toEqual([".gitignore", "assets/logo.svg", "src/main.py"]);
  });

  it("brings new models into the next pulse without replacing the work of earlier pulses", async () => {
    const { ran, run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry({ maxRunning: 1 }), cwd: dir, planner: false, run });
    await loop.bringUp("app.plain");
    await loop.drain();
    expect(ran[0]).toEqual({ module: "app", files: ["assets/logo.svg", "src/main.py"] });
    const model = "public/models/characters/Mage.glb";
    const bytes = Buffer.from([0x67, 0x6c, 0x54, 0x46, 0, 0xff, 13, 10]);
    mkdirSync(dirname(join(dir, "existing", model)), { recursive: true });
    writeFileSync(join(dir, "existing", model), bytes);
    const build = codeOf("app");
    const plain = join(dir, "app.plain");
    const main = join(build, "src", "main.py");
    writeFileSync(main, "# generated\n");
    rmSync(join(build, "assets", "logo.svg"));
    file("app.plain", app(["Say hello.", `Show ${model}.`]));
    expect(describeDrift(loop.drift("app.plain"))).toContain("next code pulse");
    expect(existsSync(join(build, model))).toBe(false);
    await loop.bringUp("app.plain");
    await loop.drain();
    expect(ran[1]!.files).toEqual(["app.py", model, "src/main.py"]);
    expect(readFileSync(join(build, model))).toEqual(bytes);
    expect(readFileSync(main, "utf8")).toBe("# generated\n");
    expect(inCodebaseOf(join(dir, "existing", model), build, plain)).toBe(model);
    expect(baseFolderDrift(build, plain)).toBeUndefined();
  });

  it("keeps collisions and other base folder drift visible when bringing in a new file", async () => {
    const { run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry({ maxRunning: 1 }), cwd: dir, planner: false, run });
    await loop.bringUp("app.plain");
    await loop.drain();
    file("existing/app.py", "# from the folder\n");
    file("existing/assets/logo.svg", "<svg>changed</svg>");
    file("existing/assets/icon.png", "png");
    file("app.plain", app(["Say hello.", "Show the icon."]));
    await loop.bringUp("app.plain");
    await loop.drain();
    const build = codeOf("app");
    expect(readFileSync(join(build, "app.py"), "utf8")).not.toContain("from the folder");
    expect(baseOfCodebase(build)?.files).toEqual(["assets/icon.png", "assets/logo.svg", "src/main.py"]);
    rmSync(join(dir, "existing", "app.py"));
    expect(baseFolderDrift(build, join(dir, "app.plain"))).toContain("from scratch");
    file("existing/assets/logo.svg", "<svg/>\n");
    expect(baseFolderDrift(build, join(dir, "app.plain"))).toBeUndefined();
    file("existing/assets/icon.png", "changed");
    expect(baseFolderDrift(build, join(dir, "app.plain"))).toContain("from scratch");
  });

  it("skips new files behind a link in the codebase and ignores a different base folder", () => {
    const build = codeOf("app");
    const plain = join(dir, "app.plain");
    seedFromBaseFolder(build, plain, "app");
    const outside = join(dir, "outside");
    mkdirSync(outside);
    symlinkSync(outside, join(build, "public"), process.platform === "win32" ? "junction" : "dir");
    file("existing/public/model.glb", "model");
    refreshBaseFolder(build, plain);
    expect(existsSync(join(outside, "model.glb"))).toBe(false);
    file("another/new.txt", "new");
    file("config.turri.yaml", "base-folder: another\n");
    refreshBaseFolder(build, plain);
    expect(existsSync(join(build, "new.txt"))).toBe(false);
  });

  it("reaches a module built on the codebase that started from it as that codebase finished it - changed files and all", async () => {
    file("app.plain", app(["Say hello."], "core"));
    file("core.plain", app(["Store the greeting."]));
    // The core's pulse changes a file that came from the base folder.
    const { ran, run } = runner((buildDir) => {
      if (buildDir === codeOf("core")) appendFileSync(join(buildDir, "src", "main.py"), "print('changed by core')\n");
    });
    const loop = createWorkLoop({ registry: createJobRegistry({ maxRunning: 1 }), cwd: dir, planner: false, run });
    await loop.bringUp("app.plain");
    await loop.drain();
    expect(ran.map((pulse) => pulse.module)).toEqual(["core", "app"]);
    expect(ran[1]!.files).toEqual(["assets/logo.svg", "core.py", "src/main.py"]);
    expect(readFileSync(join(codeOf("app"), "src", "main.py"), "utf8")).toContain("changed by core");
    // What it started from comes up with the code: the app's agents are told of the base folder too.
    expect(baseOfCodebase(codeOf("app"))).toEqual({ folder: "existing", files: ["assets/logo.svg", "src/main.py"] });
    expect(readFileSync(join(dir, "existing", "src", "main.py"), "utf8")).toBe("print('hello')\n");
    file("existing/assets/icon.png", "png");
    file("app.plain", app(["Say hello.", "Show the icon."], "core"));
    await loop.bringUp("app.plain");
    await loop.drain();
    expect(ran.at(-1)?.files).toContain("assets/icon.png");
    expect(baseOfCodebase(codeOf("app"))?.files).toContain("assets/icon.png");
    expect(existsSync(join(codeOf("core"), "assets", "icon.png"))).toBe(false);
  });

  it("is started from again when the module is regenerated from scratch, as it is then", async () => {
    const { ran, run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry({ maxRunning: 1 }), cwd: dir, planner: false, run });
    await loop.bringUp("app.plain");
    await loop.drain();
    file("existing/assets/icon.png", "png");
    file("existing/.turri-notes.md", "# Working notes\n\n## Pitfalls\n\n- from another build\n");
    expect(describeDrift(loop.drift("app.plain"))).toContain("next code pulse");
    await loop.fromScratch("app.plain");
    await loop.drain();
    expect(ran.at(-1)!.files).toEqual(["assets/icon.png", "assets/logo.svg", "src/main.py"]);
    expect(readFileSync(join(codeOf("app"), ".turri-notes.md"), "utf8")).not.toContain("from another build");
    expect(baseFolderDrift(codeOf("app"), join(dir, "app.plain"))).toBeUndefined();
  });

  it("is ignored by a project that builds into the codebase it is captured from - nothing seeded, nothing said - and used by one that builds into nothing", async () => {
    const folder = join(dir, "codebase");
    mkdirSync(folder);
    writeFileSync(join(dir, "config.turri.yaml"), "module: app.plain\nbase-folder: existing\nbuild-into: codebase\ncapture-from: codebase\n");
    expect(seedFromBaseFolder(join(dir, "seeded"), join(dir, "app.plain"), "app")).toBeUndefined();
    expect(existsSync(join(dir, "seeded"))).toBe(false);
    expect(checkModule(join(dir, "app.plain")).warnings ?? []).toEqual([]);
    expect(await checkBaseFolders(dir)).toEqual([]);

    writeFileSync(join(dir, "config.turri.yaml"), "module: app.plain\nbase-folder: existing\ncapture-from: codebase\n");
    expect(seedFromBaseFolder(codeOf("app"), join(dir, "app.plain"), "app")).toMatchObject({ folder: "existing", files: ["assets/logo.svg", "src/main.py"] });
  });

  it("not there stops the first pulse before it starts - and parse, doctor and drift say so beforehand", async () => {
    writeFileSync(join(dir, "config.turri.yaml"), "module: app.plain\nbase-folder: nowhere\n");
    expect(() => seedFromBaseFolder(codeOf("app"), join(dir, "app.plain"), "app")).toThrow(MissingBaseFolderError);
    expect(checkModule(join(dir, "app.plain")).warnings).toEqual([
      "its base folder nowhere (base-folder:) is not there - its codebase's first pulse stops until it is",
    ]);
    expect(await checkBaseFolders(dir)).toEqual([expect.objectContaining({ level: "missing", name: "base folder nowhere" })]);
    const { ran, run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry({ maxRunning: 1 }), cwd: dir, planner: false, run });
    expect(describeDrift(loop.drift("app.plain"))).toContain("its base folder nowhere is not there - its first pulse stops until it is");
    await loop.bringUp("app.plain");
    await loop.drain();
    expect(ran).toEqual([]);
  });

  it("is in the status a host reads of the module: the folder, and how many of its files the codebase has still", async () => {
    const { run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry({ maxRunning: 1 }), cwd: dir, planner: false, run });
    // Nothing built yet: no code, so none.
    expect(loop.status().find((status) => status.module === "app")?.baseFolder).toBeUndefined();
    await loop.bringUp("app.plain");
    await loop.drain();
    expect(loop.status().find((status) => status.module === "app")!.baseFolder).toEqual({ folder: "existing", files: 2 });
    // A file from it taken out by a pulse that lands: counted again.
    const { run: removing } = runner((buildDir) => rmSync(join(buildDir, "assets", "logo.svg")));
    const again = createWorkLoop({ registry: createJobRegistry({ maxRunning: 1 }), cwd: dir, planner: false, run: removing });
    file("app.plain", app(["Say hello.", "Say goodbye."]));
    await again.bringUp("app.plain");
    await again.drain();
    expect(again.status().find((status) => status.module === "app")!.baseFolder).toEqual({ folder: "existing", files: 1 });
  });

  it("is in the status of a module built on the codebase that started from it - and of none that did not", async () => {
    file("app.plain", app(["Say hello."], "core"));
    file("core.plain", app(["Store the greeting."]));
    const { run } = runner();
    const loop = createWorkLoop({ registry: createJobRegistry({ maxRunning: 1 }), cwd: dir, planner: false, run });
    await loop.bringUp("app.plain");
    await loop.drain();
    expect(loop.status().find((status) => status.module === "app")!.baseFolder).toEqual({ folder: "existing", files: 2 });

    writeFileSync(join(dir, "config.turri.yaml"), "module: other.plain\n");
    file("other.plain", app(["Say other."]));
    await loop.bringUp("other.plain");
    await loop.drain();
    expect(loop.status().find((status) => status.module === "other")).toBeDefined();
    expect(loop.status().find((status) => status.module === "other")!.baseFolder).toBeUndefined();
  });

  it("is said by doctor with its files when it is there", async () => {
    expect(await checkBaseFolders(dir)).toEqual([
      { level: "ok", name: "base folder existing", detail: "2 files to start a codebase from - named in config.turri.yaml" },
    ]);
  });
});

describe("what a coding agent is told of a base folder", () => {
  it("is that its codebase started from it, and the files from it still there - for code or files alike - capped", () => {
    const files = Array.from({ length: 205 }, (_, at) => `img/${String(at).padStart(3, "0")}.png`);
    const block = baseFolderBlock({ folder: "brand", files })!;
    expect(block).toContain('<base folder name="brand">\nThis codebase started from a copy of the base folder brand.');
    expect(block).toContain("code to build on, files to\nuse, or both");
    expect(block).toContain("- img/199.png\n- ... and 5 more\n</base folder>");
    expect(block).not.toContain("img/200.png");
  });

  it("is in the coding agent's prompt, with what it keeps - and nothing built yet is said as the folder's files, not an empty folder", () => {
    const prompt = buildPlainDiffPrompt({
      moduleName: "app",
      diff: "",
      mementoSections: {
        definitions: [],
        "implementation reqs": [],
        "test reqs": [],
        "functional specs": [],
        "conformance tests": [],
        "acceptance tests": [],
      } as never,
      funcIds: [],
      required: [],
      linkedResources: [{ text: "logo", target: "existing/assets/logo.svg", content: "<svg/>", inCodebase: "assets/logo.svg" }],
      codebase: "src/main.py",
      empty: false,
      base: { folder: "existing", files: ["assets/logo.svg", "src/main.py"] },
    });
    expect(prompt).toContain("Nothing is built from the memento yet: the working directory holds what the base folder had");
    expect(prompt).toContain('<base folder name="existing">');
    expect(prompt).toContain("- What came from the base folder stays, used where it is, unless a functional spec asks otherwise");
    // A linked file from the base folder is in the codebase already: its path there, never a copy.
    expect(prompt).toContain('<resource name="logo" path="existing/assets/logo.svg" in-codebase="assets/logo.svg">');
    expect(prompt).not.toContain("code-copy=");
  });

  it("tells a codebase's first pulse to build on what the base folder had, never to set the project up anew", () => {
    const input = {
      moduleName: "app",
      diff: "",
      mementoSections,
      funcIds: [],
      required: [],
      linkedResources: [],
      codebase: "src/main.py",
      empty: false,
      cases: { fresh: true, add: [{ funcId: "say-hello", text: "Say hello." }], patch: [], again: [], delete: [] } as never,
    };
    const from = buildPlainDiffPrompt({ ...input, base });
    expect(from).toContain("- Nothing is built from the memento yet, and the codebase holds what the base folder had.");
    expect(from).not.toContain("set the project up first");
    expect(buildPlainDiffPrompt(input)).toContain("- Nothing is built yet: set the project up first");
  });

  it("marks a linked file in-codebase only when it came from the base folder and the codebase has it still", () => {
    seedFromBaseFolder(codeOf("app"), join(dir, "app.plain"), "app");
    const plainFile = join(dir, "app.plain");
    expect(inCodebaseOf(join(dir, "existing", "assets", "logo.svg"), codeOf("app"), plainFile)).toBe("assets/logo.svg");
    expect(inCodebaseOf(join(dir, "elsewhere", "logo.svg"), codeOf("app"), plainFile)).toBeUndefined();
    rmSync(join(codeOf("app"), "assets", "logo.svg"));
    expect(inCodebaseOf(join(dir, "existing", "assets", "logo.svg"), codeOf("app"), plainFile)).toBeUndefined();
  });

  const mementoSections = {
    definitions: [],
    "implementation reqs": [],
    "test reqs": [],
    "functional specs": [],
    "conformance tests": [],
    "acceptance tests": [],
  } as never;
  const base = { folder: "existing", files: ["assets/logo.svg", "src/main.py"] };

  it("is told the reviewer too: what came from it is not the work's, kept - neither scope crept in nor left over", () => {
    const plainSource = reviewedMemento({ moduleName: "app", mementoSections, funcIds: [], change: "(a change)", base });
    expect(plainSource).toContain('<base folder name="existing">');
    expect(plainSource).toContain("a file from it that no functional spec names is kept as it is -\nnot scope crept in, nor something left to clean up");
    expect(reviewedMemento({ moduleName: "app", mementoSections, funcIds: [], change: "(a change)" })).not.toContain("<base folder");
  });

  it("is told the conformance agent too, which fixes the code its tests find wrong, with what a fix keeps", () => {
    const prompt = (withBase?: typeof base) =>
      buildConformancePrompt({
        moduleName: "app",
        mementoSections,
        funcIds: [],
        linkedResources: [],
        manifest: ["app.py"],
        codeDir: codeOf("app"),
        diff: "(a change)",
        ...(withBase !== undefined ? { base: withBase } : {}),
      });
    expect(prompt(base)).toContain('<base folder name="existing">\nThis codebase started from a copy of the base folder existing.');
    expect(prompt(base)).toContain("- What came from the base folder stays, used where it is");
    expect(prompt()).not.toContain("<base folder");
    expect(prompt()).not.toContain("What came from the base folder");
  });
});
