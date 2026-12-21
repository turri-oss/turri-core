import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RegenerateConformanceTestsOptions } from "../../src/conformance/conformance.ts";

/** The conformance agent, stubbed: it records what it was given, and leaves a labelled test where it was asked to. */
const conformanceRuns: Array<{
  plainFile: string;
  funcId: string;
  buildDir: string;
  conformanceDir: string;
  diff?: string;
  module?: string;
  memento?: string;
}> = [];
let passing = true;
vi.mock("../../src/conformance/conformance.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/conformance/conformance.ts")>();
  return {
    ...actual,
    regenerateConformanceTests: async (
      options: {
        plainFile: string;
        funcId: string;
        buildDir: string;
        conformanceDir: string;
        diff?: string;
      } & Pick<RegenerateConformanceTestsOptions, "memento">,
    ) => {
      conformanceRuns.push({
        plainFile: options.plainFile,
        funcId: options.funcId,
        buildDir: options.buildDir,
        conformanceDir: options.conformanceDir,
        diff: options.diff,
        module: options.memento?.moduleName,
        memento: JSON.stringify(options.memento?.tree),
      });
      mkdirSync(options.conformanceDir, { recursive: true });
      writeFileSync(join(options.conformanceDir, "check_1.sh"), "# conformance tests of top:top-one\n# conformance tests of base:base-one\nexit 0\n");
      return {
        moduleName: options.memento?.moduleName ?? "x",
        funcId: options.funcId,
        buildDir: options.buildDir,
        conformanceDir: options.conformanceDir,
        prompt: "",
        response: "Brought the tests in line.",
        files: ["check_1.sh"],
        runs: [{ command: "sh check.sh", exitCode: passing ? 0 : 1 }],
        passed: passing,
        rounds: 1,
        codeChanged: false,
        testRemovals: [],
      };
    },
  };
});

const { regeneratePlainDiffConformance, describePlainDiffConformance } = await import("../../src/conformance/conform.ts");
const { readRecord, writeCodeRecord } = await import("../../src/codebase/records.ts");
const { plainFileParser } = await import("../../src/plain/parser.ts");
const { resolveTemplateDirs } = await import("../../src/plain/files.ts");
const { testPlainFile, writePlain } = await import("../support/index.ts");

/** A functional spec given a conformance scenario in its test plain file: it has conformance tests to write. */
function withScenario(module: string, funcId: string) {
  mkdirSync(join(dir, "tests", module), { recursive: true });
  writeFileSync(join(dir, "tests", module, `${funcId}.plain`), testPlainFile(module, funcId, { conformance: [`# works\n${funcId} works.`] }));
}

let dir: string;
/** A module, its functional specs each a func-id and its text. */
const module_ = (specs: Array<[string, string]>, requires?: string, testReqs = true) =>
  `${requires ? `---\nbase:\n  - ${requires}\n---\n\n` : ""}***implementation reqs***\n\n- Python.\n\n` +
  `${testReqs ? "***test reqs***\n\n- Shell scripts.\n\n" : ""}***functional specs***\n\n${specs.map(([id, text]) => `# ${id}\n${text}`).join("\n\n")}\n`;
const file = (name: string) => join(dir, `${name}.plain`);
const buildOf = (name: string) => join(dir, "plain_modules", name, "code");
const testsOf = (name: string) => join(dir, "plain_modules", name, "tests");
const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" }).stdout;

function built(name: string) {
  const [, tree] = plainFileParser(`${name}.plain`, resolveTemplateDirs(file(name)), { testDir: join(dir, "tests") });
  mkdirSync(buildOf(name), { recursive: true });
  writeFileSync(join(buildOf(name), "app.sh"), `echo ${name}\n`);
  writeCodeRecord(buildOf(name), tree);
}

/** A change to a .plain file as git writes it - and the file put back, so the diff is still to be applied. */
function diffOf(name: string, content: string): string {
  git("init", "-q");
  git("add", "-A");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "specs");
  writeFileSync(file(name), content);
  const diff = git("diff", "--", `${name}.plain`);
  git("checkout", "--", `${name}.plain`);
  return diff;
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "turri-conform-conformance-")));
  writeFileSync(join(dir, "config.turri.yaml"), "conformance-tests: true\n");
  writePlain(
    dir,
    "base.plain",
    module_([
      ["base-one", "Base one."],
      ["base-two", "Base two."],
    ]),
  );
  writePlain(dir, "top.plain", module_([["top-one", "Top one."]], "base"));
  // The project's scripts: every check in the suite, run from the build.
  mkdirSync(join(dir, "test_scripts"), { recursive: true });
  writeFileSync(join(dir, "test_scripts", "run_unittests_sh.sh"), "exit 0\n");
  writeFileSync(
    join(dir, "test_scripts", "run_conformance_tests_sh.sh"),
    'cd "$1" || exit 2\nfor check in $(cd "$2" && find . -name "*.sh" | sort); do sh "$2/$check" || exit 1; done\n',
  );
  conformanceRuns.length = 0;
  passing = true;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("conformance for a ***plain diff", () => {
  it("applies the diff and brings the tests of the latest codebase in line with it, even for a change to a module it requires", async () => {
    for (const name of ["base", "top"]) built(name);
    const diff = diffOf(
      "base",
      module_([
        ["base-one", "Base one."],
        ["base-two", "Base two, now with a limit of ten."],
      ]),
    );

    const result = await regeneratePlainDiffConformance({ plainFile: file("base"), diff, cwd: dir });

    // The change went into the file, and the tests into top's codebase - where base's code now lives.
    expect(readFileSync(file("base"), "utf8")).toContain("now with a limit of ten");
    expect(result.diff).toBe("applied");
    expect(conformanceRuns).toHaveLength(1);
    expect(conformanceRuns[0]).toMatchObject({ plainFile: file("top"), buildDir: buildOf("top"), conformanceDir: testsOf("top"), diff, module: "top" });
    // Given the memento as it stands with the change in.
    expect(conformanceRuns[0]!.memento).toContain("now with a limit of ten");
    // The conformance run - the whole suite, with the unit tests - passed; top's labelled functionality is recorded as passing.
    expect(result.passed).toBe(true);
    expect(result.stoppedAt).toBeNull();
    expect(result.tested).toEqual(["top-one"]);
    // No code was regenerated: the record still says what the code was built from.
    const inherited = readRecord(buildOf("top"))!["base functional specs"] as Array<{ markdown: string; module: string; id: string }>;
    expect(inherited.find((spec) => spec.module === "base" && spec.id === "base-two")!.markdown).toBe("Base two.");
    // The tests it wrote are committed.
    expect(existsSync(join(testsOf("top"), "check_1.sh"))).toBe(true);
    expect(describePlainDiffConformance(result)).toContain("in line with the memento change");
  });

  it("runs no suite of its own after the conformance run - that run was the whole suite, with the unit tests, and no repair agent follows it", async () => {
    for (const name of ["base", "top"]) built(name);
    const diff = diffOf(
      "base",
      module_([
        ["base-one", "Base one."],
        ["base-two", "Base two, now with a limit of ten."],
      ]),
    );
    const result = await regeneratePlainDiffConformance({ plainFile: file("base"), diff, cwd: dir });
    expect(result.passed).toBe(true);
    expect(result).not.toHaveProperty("regression");
    // The suite's only run was the conformance run's: the check it wrote, run once.
    expect(result.conformance.runs).toHaveLength(1);
  });

  it("stops at a conformance step that does not pass, and undoes it", async () => {
    built("base");
    passing = false;
    const diff = diffOf(
      "base",
      module_([
        ["base-one", "Base one."],
        ["base-two", "Base two, now with a limit of ten."],
      ]),
    );
    const result = await regeneratePlainDiffConformance({ plainFile: file("base"), diff, cwd: dir });
    expect(result).toMatchObject({ passed: false, stoppedAt: "conformance" });
    expect(existsSync(join(testsOf("base"), "check_1.sh"))).toBe(false);
  });

  it("says what the debugger found, and the tests removed - unit tests too - in what the conformance for the change did", async () => {
    for (const name of ["base", "top"]) built(name);
    const diff = diffOf(
      "base",
      module_([
        ["base-one", "Base one."],
        ["base-two", "Base two, now with a limit of ten."],
      ]),
    );
    const result = await regeneratePlainDiffConformance({ plainFile: file("base"), diff, cwd: dir });
    const said = describePlainDiffConformance({
      ...result,
      conformance: {
        ...result.conformance,
        diagnosed: ["the runner did not put the build on its path"],
        testRemovals: [{ file: "test_old.py", before: 2, after: 0 }] as never,
      },
    });
    expect(said).toContain("The debugger looked at a failure that kept coming back: the runner did not put the build on its path");
    expect(said).toContain("Tests removed and justified: test_old.py.");
  });

  it("tests a change with no functional spec written yet - a definition - rather than refusing it", async () => {
    const none = "***implementation reqs***\n\n- Python.\n\n***test reqs***\n\n- Shell scripts.\n";
    writePlain(dir, "base.plain", none);
    mkdirSync(buildOf("base"), { recursive: true });
    writeFileSync(join(buildOf("base"), "app.sh"), "echo base\n");
    const diff = diffOf("base", "***definitions***\n\n- :User: is a person.\n\n" + none);

    const result = await regeneratePlainDiffConformance({ plainFile: file("base"), diff, cwd: dir });

    expect(conformanceRuns).toHaveLength(1);
    expect(conformanceRuns[0]).toMatchObject({ funcId: undefined, diff, module: "base" });
    expect(result.passed).toBe(true);
  });

  it("needs test reqs to write conformance tests from", async () => {
    writePlain(dir, "base.plain", module_([["base-one", "Base one."]], undefined, false));
    built("base");
    const diff = diffOf("base", module_([["base-one", "Base one, changed."]], undefined, false));
    await expect(regeneratePlainDiffConformance({ plainFile: file("base"), diff, cwd: dir })).rejects.toThrow("has no test reqs");
    expect(conformanceRuns).toHaveLength(0);
  });
});

describe("the work loop's conformance jobs", () => {
  it("write the tests of what the code is built from, run the whole suite with them, and record and commit what they are written for", async () => {
    const { createWorkLoop } = await import("../../src/pulses/loop.ts");
    const { createJobRegistry } = await import("../../src/pulses/jobs.ts");
    const { readRecord, writeCodeRecord } = await import("../../src/codebase/records.ts");
    const { recordHistory, historyLog } = await import("../../src/codebase/lineage.ts");
    // The code, as a coding pulse lands it: its record, committed.
    const run = async (job: { buildDir: string; memento: { tree: object }; planned: { title: string } }) => {
      mkdirSync(job.buildDir, { recursive: true });
      writeFileSync(join(job.buildDir, "app.sh"), "echo base\n", { flag: "a" });
      writeCodeRecord(job.buildDir, job.memento.tree as never);
      recordHistory(job.buildDir, job.planned.title);
      return { landed: true, report: "built" };
    };
    withScenario("base", "base-one");
    withScenario("base", "base-two");
    const loop = createWorkLoop({ registry: createJobRegistry(), cwd: dir, planner: false, run: run });
    await loop.bringUp(file("base"));
    await loop.drain();

    // One conformance job once the module's code is built - both code jobs landed: the conformance agent given the
    // memento whole - its test reqs with it.
    expect(conformanceRuns).toHaveLength(1);
    expect(conformanceRuns[0]!.memento).toContain("Shell scripts.");
    expect(conformanceRuns[0]).toMatchObject({ buildDir: buildOf("base"), conformanceDir: testsOf("base") });
    const tested = JSON.stringify(readRecord(testsOf("base")));
    expect(tested).toContain("Base one.");
    expect(tested).toContain("Base two.");
    expect(tested).toContain("Shell scripts.");
    // What they are written for: the functional specs' scenarios with them.
    expect(tested).toContain("base-two works.");
    expect(historyLog(buildOf("base"))).toContain("conformance tests:");
  });

  it("leave nothing of a conformance job that does not pass, and halt the module - nothing is built on it", async () => {
    const { createWorkLoop } = await import("../../src/pulses/loop.ts");
    const { createJobRegistry } = await import("../../src/pulses/jobs.ts");
    const { readRecord, writeCodeRecord } = await import("../../src/codebase/records.ts");
    const { recordHistory } = await import("../../src/codebase/lineage.ts");
    passing = false;
    const built: string[] = [];
    const run = async (job: { buildDir: string; memento: { tree: object }; planned: { title: string } }) => {
      built.push(job.planned.title);
      mkdirSync(job.buildDir, { recursive: true });
      writeFileSync(join(job.buildDir, "app.sh"), "echo base\n", { flag: "a" });
      writeCodeRecord(job.buildDir, job.memento.tree as never);
      recordHistory(job.buildDir, job.planned.title);
      return { landed: true, report: "built" };
    };
    withScenario("base", "base-one");
    const loop = createWorkLoop({ registry: createJobRegistry(), cwd: dir, planner: false, run: run });
    await loop.bringUp(file("base"));
    await loop.drain();
    // The module's code was built whole, then its conformance tests ran and did not pass.
    expect(built).toEqual(["Base one.", "Base two."]);
    expect(readRecord(testsOf("base"))).toBeNull();
    expect(existsSync(join(testsOf("base"), "check_1.sh"))).toBe(false);
    expect(loop.status()[0]!.why).toMatch(/did not pass/);
  });
});
