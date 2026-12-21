import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openProject, projectPlaceFor } from "../../src/project/open-project.ts";
import { projectModels } from "../../src/project/config-models.ts";
import { readProjectConfig } from "../../src/project/config.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "turri-open-project-"));
  // The person's global config, with both models: a project set up names none of its own.
  mkdirSync(join(dir, "turri-home"));
  writeFileSync(join(dir, "turri-home", "config.turri.yaml"), "harness-model: anthropic/claude-opus-5-5:high\ncoding-model: anthropic/claude-haiku-5-5:low\n");
  vi.stubEnv("TURRI_HOME", join(dir, "turri-home"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

/** A codebase of the person's: code, and no project. */
const codebase = (name = "app") => {
  const root = join(dir, name);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "main.py"), "print('hi')\n");
  return root;
};

describe("where turri opens", () => {
  it("sets a codebase's project up in its plain/, captured from it and building into nothing, with the global config's models - and opens there from then on", async () => {
    const app = codebase();
    // Asked first, nothing is written.
    expect(projectPlaceFor(app)).toEqual({ dir: join(app, "plain"), found: "set-up", codebase: app, buildsInto: false });
    expect(existsSync(join(app, "plain"))).toBe(false);

    const opened = await openProject(app);
    expect(opened).toMatchObject({ dir: join(app, "plain"), found: "set-up", codebase: app, buildsInto: false });
    expect(opened.note).toContain("capture-from: ..");
    expect(opened.note).toContain("turri --in-place");
    const config = readProjectConfig(join(app, "plain"));
    expect(config.captureFrom).toBe("..");
    expect(config.buildInto).toBeUndefined();
    expect(readFileSync(join(app, "plain", "config.turri.yaml"), "utf8")).not.toMatch(/^coding-model:/m);
    expect(projectModels(config).coding?.model).toBe("anthropic/claude-haiku-5-5");
    expect(readFileSync(join(app, "src", "main.py"), "utf8")).toBe("print('hi')\n");

    // Started again in the codebase, in its project, or anywhere in its code: the same project.
    expect(await openProject(app)).toMatchObject({ dir: join(app, "plain"), found: "plain-folder", codebase: app, buildsInto: false });
    expect(await openProject(join(app, "plain"))).toEqual({ dir: join(app, "plain"), found: "project", codebase: app, buildsInto: false });
    expect(await openProject(join(app, "src"))).toMatchObject({ dir: join(app, "plain"), found: "built-into", codebase: app, buildsInto: false });
  });

  it("sets a codebase's project up building into it when asked", async () => {
    const app = codebase();
    const opened = await openProject(app, { buildInto: true });
    expect(opened).toMatchObject({ dir: join(app, "plain"), found: "set-up", codebase: app, buildsInto: true });
    expect(opened.note).toContain("build-into: ..");
    const config = readProjectConfig(join(app, "plain"));
    expect(config.buildInto).toBe("..");
    expect(config.captureFrom).toBe("..");
    expect(await openProject(join(app, "src"))).toMatchObject({ dir: join(app, "plain"), found: "built-into", codebase: app, buildsInto: true });
  });

  it("makes a project captured from a codebase build into it when asked - unless modules are built in plain_modules already", async () => {
    const app = codebase();
    await openProject(app);
    const turned = await openProject(app, { buildInto: true });
    expect(turned).toMatchObject({ dir: join(app, "plain"), found: "plain-folder", codebase: app, buildsInto: true });
    expect(turned.note).toContain("It builds into the codebase now (build-into: ..)");
    expect(readProjectConfig(join(app, "plain")).buildInto).toBe("..");
    // Asked again: it builds into it already, and nothing more is said.
    expect((await openProject(app, { buildInto: true })).note).not.toContain("now");

    const built = codebase("built");
    await openProject(built);
    mkdirSync(join(built, "plain", "plain_modules", "app", "code"), { recursive: true });
    const kept = await openProject(built, { buildInto: true });
    expect(kept).toMatchObject({ buildsInto: false });
    expect(kept.note).toContain("app is built there already");
    expect(readProjectConfig(join(built, "plain")).buildInto).toBeUndefined();

    // A project captured from no codebase has none to build into.
    const project = join(dir, "todo");
    mkdirSync(project);
    writeFileSync(join(project, "config.turri.yaml"), "module: todo\n");
    expect((await openProject(project, { buildInto: true })).note).toContain("captured from no codebase");
    expect(readProjectConfig(project).buildInto).toBeUndefined();
  });

  it("says when the global config names no models yet", async () => {
    vi.stubEnv("TURRI_HOME", join(dir, "nowhere"));
    const opened = await openProject(codebase());
    expect(opened.found).toBe("set-up");
    expect(opened.note).toContain("turri login --global");
  });

  it("opens in a folder's plain/ that holds ***plain and no config yet", () => {
    const app = codebase();
    mkdirSync(join(app, "plain"));
    writeFileSync(join(app, "plain", "app.plain"), "***functional specs***\n");
    expect(projectPlaceFor(app)).toEqual({ dir: join(app, "plain"), found: "plain-folder" });
  });

  it("opens in a project where it is started, and in the project a folder inside it belongs to - its import modules' folder too", () => {
    const project = join(dir, "todo");
    mkdirSync(join(project, "template"), { recursive: true });
    writeFileSync(join(project, "config.turri.yaml"), "module: todo\n");
    writeFileSync(join(project, "template", "base.plain"), "***implementation reqs***\n");
    expect(projectPlaceFor(project)).toEqual({ dir: project, found: "project" });
    expect(projectPlaceFor(join(project, "template"))).toEqual({ dir: project, found: "project" });
    // A folder of ***plain with no config is a project too.
    const loose = join(dir, "loose");
    mkdirSync(loose);
    writeFileSync(join(loose, "app.plain"), "***functional specs***\n");
    expect(projectPlaceFor(loose)).toEqual({ dir: loose, found: "project" });
  });

  it("takes another tool's config.yaml for no project: the codebase is set up as any other", () => {
    const app = codebase();
    writeFileSync(join(app, "config.yaml"), "port: 8080\n");
    expect(projectPlaceFor(app)).toMatchObject({ found: "set-up", dir: join(app, "plain") });
  });

  it("sets no project up in a plain/ that holds files of the person's, and says so - an empty one it does", async () => {
    const app = codebase();
    mkdirSync(join(app, "plain"));
    writeFileSync(join(app, "plain", "notes.txt"), "mine\n");
    expect(projectPlaceFor(app)).toEqual({ dir: app, found: "none" });
    const opened = await openProject(app, { buildInto: true });
    expect(opened).toMatchObject({ dir: app, found: "none" });
    expect(opened.note).toBe(
      "plain holds files of yours and no project, so turri sets no project up in it and runs here - move them out of the way to have one set up there.",
    );
    expect(existsSync(join(app, "plain", "config.turri.yaml"))).toBe(false);

    rmSync(join(app, "plain", "notes.txt"));
    writeFileSync(join(app, "plain", ".DS_Store"), "");
    expect(await openProject(app)).toMatchObject({ dir: join(app, "plain"), found: "set-up", codebase: app });
  });

  it("opens where it is, setting nothing up, in an empty folder and in the home folder", async () => {
    const empty = join(dir, "empty");
    mkdirSync(join(empty, ".git"), { recursive: true });
    expect(await openProject(empty)).toEqual({ dir: empty, found: "none" });
    // Asked to build into a codebase, it says there is none here, and still sets nothing up.
    expect(await openProject(empty, { buildInto: true })).toEqual({
      dir: empty,
      found: "none",
      note: "This folder holds no codebase to build into - --in-place does nothing here.",
    });
    expect(existsSync(join(empty, "plain"))).toBe(false);

    const home = codebase("home");
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    expect(await openProject(home)).toEqual({ dir: home, found: "none" });
    expect(existsSync(join(home, "plain"))).toBe(false);
  });

  it("writes capture-conformance and pulse-mode into config.turri.yaml when given on startup", async () => {
    const app = codebase();
    const opened = await openProject(app, { buildInto: true, captureConformance: false, pulseMode: "module" });
    expect(opened.dir).toBe(join(app, "plain"));
    const config = readFileSync(join(app, "plain", "config.turri.yaml"), "utf8");
    expect(config).toMatch(/^build-into: \.\.$/m);
    expect(config).toMatch(/^capture-conformance: false$/m);
    expect(config).toMatch(/^pulse-mode: module$/m);
  });
});
