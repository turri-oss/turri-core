import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildIntoOf, chooseTests, testsDirOf } from "../../src/project/place.ts";
import { chooseTestsFolder } from "../../src/conformance/tests-folder.ts";

let app: string;
let project: string;
beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), "turri-tests-folder-"));
  project = join(app, "plain");
  mkdirSync(join(app, "tests", "unit"), { recursive: true });
  mkdirSync(project);
  writeFileSync(join(app, "tests", "unit", "app.test.ts"), "// unit tests\n");
  writeFileSync(join(project, "config.turri.yaml"), "build-into: ..\n");
});
afterEach(() => rmSync(app, { recursive: true, force: true }));

describe("conformance placement in an existing application", () => {
  it("reserves a top-level suite and keeps it across sessions", () => {
    const chosen = chooseTestsFolder(buildIntoOf(project)!);
    expect(chosen).toBe(join(app, "conformance_tests"));
    mkdirSync(chosen);
    writeFileSync(join(chosen, "app.test.ts"), "// suite");
    const reopened = buildIntoOf(project)!;
    expect(testsDirOf(reopened.code)).toBe(chosen);
    expect(chooseTestsFolder(reopened)).toBe(chosen);
  });

  it("skips an empty application directory, an occupied name, and a Git-ignored name", () => {
    execFileSync("git", ["init", "-q"], { cwd: app });
    mkdirSync(join(app, "conformance_tests"));
    writeFileSync(join(app, "conformance_tests_2"), "mine");
    writeFileSync(join(app, ".gitignore"), "/conformance_tests_3/\n");
    expect(chooseTestsFolder(buildIntoOf(project)!)).toBe(join(app, "conformance_tests_4"));
    expect(readFileSync(join(app, "conformance_tests_2"), "utf8")).toBe("mine");
  });

  it("does not claim an explicit host test target even when its folder is not there yet", () => {
    const script = join(project, "run_unittests.sh");
    writeFileSync(script, "pytest tests conformance_tests\n");
    expect(chooseTestsFolder(buildIntoOf(project)!, script)).toBe(join(app, "conformance_tests_2"));
  });

  it("reselects an empty or removed legacy folder without deleting its parent", () => {
    const place = buildIntoOf(project)!;
    const old = chooseTests(place, "tests/e2e");
    mkdirSync(old);
    expect(chooseTestsFolder(place)).toBe(join(app, "conformance_tests"));
    expect(existsSync(old)).toBe(true);
    expect(existsSync(join(app, "tests", "unit", "app.test.ts"))).toBe(true);
  });

  it("refuses a recorded folder replaced by a directory link", () => {
    const place = buildIntoOf(project)!;
    const chosen = chooseTestsFolder(place);
    symlinkSync(join(app, "tests"), chosen, process.platform === "win32" ? "junction" : "dir");
    expect(() => chooseTestsFolder(place)).toThrow(/Unsafe conformance folder/);
  });
});
