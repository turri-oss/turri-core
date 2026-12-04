import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openProject, projectPlaceFor } from "../src/open-project.ts";
import { projectModels, readProjectConfig } from "../src/config.ts";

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
  it("sets a codebase's project up in its plain/, building into it with the global config's models - and opens there from then on", async () => {
    const app = codebase();
    // Asked first, nothing is written.
    expect(projectPlaceFor(app)).toEqual({ dir: join(app, "plain"), found: "set-up", codebase: app });
    expect(existsSync(join(app, "plain"))).toBe(false);

    const opened = await openProject(app);
    expect(opened).toMatchObject({ dir: join(app, "plain"), found: "set-up", codebase: app });
    expect(opened.note).toContain("plain");
    const config = readProjectConfig(join(app, "plain"));
    expect(config.buildInto).toBe("..");
    expect(readFileSync(join(app, "plain", "config.turri.yaml"), "utf8")).not.toMatch(/^coding-model:/m);
    expect(projectModels(config).coding?.model).toBe("anthropic/claude-haiku-5-5");
    expect(readFileSync(join(app, "src", "main.py"), "utf8")).toBe("print('hi')\n");

    // Started again in the codebase, in its project, or anywhere in its code: the same project.
    expect(await openProject(app)).toMatchObject({ dir: join(app, "plain"), found: "plain-folder", codebase: app });
    expect(await openProject(join(app, "plain"))).toEqual({ dir: join(app, "plain"), found: "project", codebase: app });
    expect(await openProject(join(app, "src"))).toMatchObject({ dir: join(app, "plain"), found: "built-into", codebase: app });
  });

  it("says when the global config names no models yet", async () => {
    vi.stubEnv("TURRI_HOME", join(dir, "nowhere"));
    const opened = await openProject(codebase());
    expect(opened.found).toBe("set-up");
    expect(opened.note).toContain("turri init-config --global");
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

  it("opens where it is, setting nothing up, in an empty folder and in the home folder", async () => {
    const empty = join(dir, "empty");
    mkdirSync(join(empty, ".git"), { recursive: true });
    expect(await openProject(empty)).toEqual({ dir: empty, found: "none" });
    expect(existsSync(join(empty, "plain"))).toBe(false);

    const home = codebase("home");
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    expect(await openProject(home)).toEqual({ dir: home, found: "none" });
    expect(existsSync(join(home, "plain"))).toBe(false);
  });
});
