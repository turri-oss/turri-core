import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONFIG_FILE } from "../../src/project/config-files.ts";
import { readConfigFile } from "../../src/project/config-read.ts";
import { openProject, projectPlaceFor } from "../../src/project/open-project.ts";
import {
  buildDirUnder,
  defaultBuildDir,
  distDirFor,
  ensureInModulesScratch,
  ensureInScratch,
  modulesRoot,
  projectDirOf,
  SCRATCH_IGNORE,
  sessionsDir,
  skillRunDir,
  testsDirUnder,
  turriDirOf,
} from "../../src/project/paths.ts";
import {
  buildIntoOf,
  buildIntoProblem,
  buildsIntoCapturedCodebase,
  chooseTests,
  historiesOf,
  historyOf,
  isSealed,
  markUnderWay,
  notCodeIn,
  placeContaining,
  recordDirOf,
  recordedTop,
  recordTop,
  sealOldCode,
  treeAt,
  walledOff,
  workUnderWay,
} from "../../src/project/place.ts";

describe("project paths, build place and openProject", () => {
  let tmp: string;
  let origHome: string | undefined;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "turri-proj-place-"));
    origHome = process.env.TURRI_HOME;
    process.env.TURRI_HOME = join(tmp, "global-home");
  });

  afterEach(() => {
    if (origHome === undefined) delete process.env.TURRI_HOME;
    else process.env.TURRI_HOME = origHome;
    rmSync(tmp, { recursive: true, force: true });
  });

  it("locates project paths, migrates state for strict-ancestor build-into and prepares scratch", () => {
    const proj = join(tmp, "p1");
    mkdirSync(join(proj, "src"), { recursive: true });
    writeFileSync(join(proj, "config.old.yaml"), "review: true\n");
    expect(projectDirOf(join(proj, "src", "api.plain"))).toBe(resolve(proj));
    expect(defaultBuildDir("api", proj)).toBe(join(proj, "plain_modules", "api", "code"));
    expect(buildDirUnder(modulesRoot(proj), "api")).toBe(join(proj, "plain_modules", "api", "code"));
    expect(testsDirUnder(modulesRoot(proj), "api")).toBe(join(proj, "plain_modules", "api", "tests"));
    expect(distDirFor(proj, "api")).toBe(join(proj, "dist", "api"));

    const codeRoot = join(tmp, "code-root");
    const nestedPlain = join(codeRoot, "plain");
    mkdirSync(join(nestedPlain, ".turri", "build-into"), { recursive: true });
    mkdirSync(join(codeRoot, ".turri", "build-into"), { recursive: true });
    writeFileSync(join(nestedPlain, ".turri", "log"), "hi");
    writeFileSync(join(nestedPlain, CONFIG_FILE), "build-into: ..\n");
    expect(turriDirOf(nestedPlain)).toBe(resolve(nestedPlain, ".turri"));
    expect(existsSync(join(codeRoot, ".turri", "log"))).toBe(true);

    const scratchProj = join(tmp, "scratch");
    mkdirSync(join(scratchProj, ".turri"), { recursive: true });
    writeFileSync(join(scratchProj, ".turri", ".gitignore"), "logs/\n");
    expect(sessionsDir(scratchProj)).toBe(resolve(scratchProj, ".turri", "sessions"));
    expect(skillRunDir(scratchProj, "lint")).toBe(resolve(scratchProj, ".turri", "runs", "lint"));
    expect(readFileSync(join(scratchProj, ".turri", ".gitignore"), "utf8")).toBe("logs/\n");

    const modTmp = ensureInModulesScratch(join(scratchProj, "plain_modules", "app", "code"), join(scratchProj, "plain_modules", ".turri", "tmp"));
    expect(existsSync(modTmp)).toBe(true);
    expect(readFileSync(join(scratchProj, "plain_modules", ".turri", ".gitignore"), "utf8")).toBe(SCRATCH_IGNORE);
    expect(ensureInScratch(join(scratchProj, ".turri"), join(scratchProj, ".turri", "extra"))).toBe(join(scratchProj, ".turri", "extra"));
  });

  it("discovers, opens and promotes capture projects", async () => {
    const repo = join(tmp, "repo");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "config.yaml"), "port: 4000\napp: custom\n");

    const preview = projectPlaceFor(repo);
    expect(preview).toEqual({ dir: resolve(repo, "plain"), found: "set-up", codebase: resolve(repo), buildsInto: false });
    expect(existsSync(join(repo, "plain"))).toBe(false);

    const opened = await openProject(repo, { captureConformance: false, pulseMode: "module" });
    expect(opened.found).toBe("set-up");
    expect(opened.buildsInto).toBe(false);
    expect(readFileSync(join(repo, "config.yaml"), "utf8")).toBe("port: 4000\napp: custom\n");
    const cfg = readConfigFile(join(repo, "plain", CONFIG_FILE));
    expect(cfg.captureFrom).toBe("..");
    expect(cfg.buildInto).toBeUndefined();
    expect(cfg.captureConformance).toBe(false);
    expect(cfg.pulseMode).toBe("module");

    const fromSrc = projectPlaceFor(join(repo, "src"));
    expect(fromSrc.found).toBe("built-into");
    expect(fromSrc.dir).toBe(resolve(repo, "plain"));
    expect(fromSrc.buildsInto).toBe(false);

    const promoted = await openProject(join(repo, "plain"), { buildInto: true });
    expect(promoted.buildsInto).toBe(true);
    expect(promoted.codebase).toBe(resolve(repo));
    expect(readConfigFile(join(repo, "plain", CONFIG_FILE)).buildInto).toBe("..");
  });

  it("registers build-into places, remembers state, checks obstacles, locates histories and seals old code", () => {
    const root = join(tmp, "bi");
    const plain = join(root, "plain");
    mkdirSync(plain, { recursive: true });
    writeFileSync(join(plain, CONFIG_FILE), "build-into: ..\ncapture-from: ..\nbase-folder: base\n");

    const place = buildIntoOf(plain)!;
    expect(place.code).toBe(resolve(root));
    expect(place.testsChosen).toBe(false);
    expect(placeContaining(join(root, "src"))?.code).toBe(resolve(root));
    expect(recordDirOf(place.code)).toBe(join(place.state, "code"));
    expect(buildsIntoCapturedCodebase(plain)).toBe(true);
    expect(buildIntoProblem(plain)).toBeUndefined();

    const chosen = chooseTests(place, "suite");
    expect(chosen).toBe(resolve(root, "suite"));
    recordTop(place, "ui");
    const reopened = buildIntoOf(plain)!;
    expect(reopened.testsChosen).toBe(true);
    expect(reopened.tests).toBe(resolve(root, "suite"));
    expect(recordedTop(reopened)).toBe("ui");

    const hists = historiesOf(reopened.tests);
    expect(hists).toHaveLength(2);
    expect(treeAt(hists[0]!, "HEAD")).toBe("HEAD:suite");
    expect(treeAt(hists[1]!, "HEAD")).toBe("HEAD:tests");
    expect(hists[0]!.excludes).toEqual(["/.git/", "/plain/"]);
    expect(treeAt(historyOf(reopened.code), "HEAD")).toBe("HEAD^{tree}");

    mkdirSync(hists[0]!.gitDir, { recursive: true });
    expect(workUnderWay(hists[0]!)).toBe(false);
    markUnderWay(hists[0]!, true);
    expect(workUnderWay(hists[0]!)).toBe(true);
    markUnderWay(hists[0]!, false);
    expect(workUnderWay(hists[0]!)).toBe(false);

    expect(notCodeIn(reopened.code)).toContain(resolve(plain));
    expect(notCodeIn(reopened.code)).toContain(resolve(root, "suite"));
    const release1 = sealOldCode(reopened.code, [join(root, "dist")]);
    const release2 = sealOldCode(reopened.code, [join(root, "other")]);
    expect(isSealed(reopened.code)).toBe(true);
    release2();
    expect(isSealed(reopened.code)).toBe(true);
    expect(walledOff([reopened.code]).sealed).toEqual([join(reopened.code, ".git"), join(root, "dist")]);
    release1();
    expect(isSealed(reopened.code)).toBe(false);
    expect(walledOff([reopened.code]).readOnly).toEqual([join(reopened.code, ".git")]);
  });
});
