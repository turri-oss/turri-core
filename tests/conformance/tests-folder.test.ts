import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Where a `build-into:` folder's conformance tests go: chosen by a read-only agent, once, and checked by the harness.
 */

interface StubSession {
  tools: Array<{ name: string; execute: (id: string, params: unknown) => Promise<{ content: Array<{ text: string }> }> }>;
  task?: string;
}

/** What the stub agent submits, in turn, and what it was told back. */
let submits: Array<{ folder: string; why: string }> = [];
const told: string[] = [];
const tasks: string[] = [];

vi.mock("../../src/agent/pi.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/agent/pi.ts")>();
  return {
    ...actual,
    createExecutor: vi.fn(async (opts: { customTools: StubSession["tools"]; task?: string }) => ({ tools: opts.customTools, task: opts.task, dispose() {} })),
    ask: vi.fn(async (session: StubSession, given: string) => {
      if (given === actual.BEGIN && session.task !== undefined) tasks.push(session.task);
      const submit = session.tools.find((tool) => tool.name === "submit_tests_folder")!;
      while (submits.length > 0) {
        const result = await submit.execute("id", submits.shift()!);
        const text = result.content[0]!.text;
        told.push(text);
        if (text === "Recorded.") break;
      }
      return "Done.";
    }),
  };
});

const { buildIntoOf, testsDirOf } = await import("../../src/project/place.ts");
const { chooseTestsFolder, testsFolderRefusal } = await import("../../src/conformance/tests-folder.ts");

let root: string;
let app: string;
let project: string;
beforeEach(() => {
  submits = [];
  told.length = 0;
  tasks.length = 0;
  root = mkdtempSync(join(tmpdir(), "turri-tests-folder-"));
  app = join(root, "app");
  project = join(app, "plain");
  mkdirSync(join(app, "src"), { recursive: true });
  mkdirSync(join(app, "tests", "unit"), { recursive: true });
  mkdirSync(project, { recursive: true });
  writeFileSync(join(app, "src", "main.py"), "print('hello')\n");
  writeFileSync(join(app, "tests", "unit", "test_main.py"), "def test_ok(): pass\n");
  writeFileSync(join(project, "config.turri.yaml"), "build-into: ..\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("the conformance tests' folder of a folder built into", () => {
  it("is refused where it would hold the code, the project, the .git, files already, or what the unit testing script runs", () => {
    const place = buildIntoOf(project)!;
    expect(testsFolderRefusal(place, "")).toMatch(/relative path/);
    expect(testsFolderRefusal(place, join(app, "x"))).toMatch(/relative path/);
    expect(testsFolderRefusal(place, "..")).toMatch(/not a folder inside the codebase/);
    expect(testsFolderRefusal(place, ".")).toMatch(/not a folder inside the codebase/);
    expect(testsFolderRefusal(place, "plain/tests")).toMatch(/\*\*\*plain project/);
    expect(testsFolderRefusal(place, ".git/tests")).toMatch(/\.git/);
    expect(testsFolderRefusal(place, "tests/unit")).toMatch(/not empty/);
    expect(testsFolderRefusal(place, "tests/conformance", "pytest tests/conformance\n")).toMatch(/unit testing script names tests\/conformance/);
    expect(testsFolderRefusal(place, "tests/conformance", "pytest tests/unit\n")).toBeUndefined();
  });

  it("is the one the agent chose, once its choice holds - told why it did not before - and kept for the place", async () => {
    const script = join(project, "run_unittests_python.sh");
    writeFileSync(script, "#!/bin/bash\npytest tests/unit\n");
    submits = [
      { folder: "tests/unit", why: "beside the unit tests" },
      { folder: "tests/conformance/", why: "the application's tests are under tests/" },
    ];
    const place = buildIntoOf(project)!;
    const chosen = await chooseTestsFolder({ place, unitScript: script, label: "app" });

    expect(chosen).toBe(join(app, "tests", "conformance"));
    expect(told).toEqual([expect.stringMatching(/not empty/), "Recorded."]);
    // It was shown the codebase and the script, and not the project.
    expect(tasks[0]).toContain("src/main.py");
    expect(tasks[0]).toContain("pytest tests/unit");
    expect(tasks[0]).not.toContain("config.turri.yaml");
    // Kept: the place says so from now on, read again or not.
    expect(JSON.parse(readFileSync(join(app, ".turri", "build-into", "place.json"), "utf8")).tests).toBe("tests/conformance");
    expect(buildIntoOf(project)!.testsChosen).toBe(true);
    expect(testsDirOf(app)).toBe(join(app, "tests", "conformance"));
  });

  it("is a folder of their own at the top when the agent chose none that holds", async () => {
    submits = [{ folder: "src", why: "the code" }];
    const place = buildIntoOf(project)!;
    const chosen = await chooseTestsFolder({ place, label: "app" });
    expect(chosen).toBe(join(app, "conformance_tests"));
    expect(existsSync(join(app, ".turri", "build-into", "place.json"))).toBe(true);
  });
});
