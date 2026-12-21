import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testPlainFile } from "../support/index.ts";
import { setConfigOverrides, readProjectConfig, booleanOption } from "../../src/project/config.ts";
import { projectModels, roleModel, parseModelChoice } from "../../src/project/config-models.ts";
import { reportModelEvent, reportUsage } from "../../src/context/activity.ts";
import { createJobRegistry } from "../../src/pulses/jobs.ts";
import { conformanceDirFor } from "../../src/conformance/conformance.ts";
import { chainMemento, functionalityCompletion } from "../../src/pulses/loop.ts";
import { modulesRoot } from "../../src/project/paths.ts";
import { writeCodeRecord, writeTestsRecord } from "../../src/codebase/records.ts";
import { resolveBaseChain } from "../../src/project/requires-chain.ts";
import { writeAtomically } from "../../src/system/atomic-write.ts";
import { startRunReport, type UsageTotals } from "../../src/pulses/run-report.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "turri-report-"));
});
afterEach(() => {
  setConfigOverrides(dir, undefined);
  rmSync(dir, { recursive: true, force: true });
});

const spent = (input: number, output: number, cost: number) => ({ input, output, cacheRead: input * 10, cacheWrite: input * 2, cost });

/** A report that is never written as the process exits: the test asks for it. */
function report(file = join(dir, "report.json")) {
  return startRunReport({
    file,
    command: ["regenerate", "app.plain"],
    plainFile: join(dir, "app.plain"),
    projectDir: dir,
    models: { harness: { model: "p/big", thinking: "medium" }, coding: { model: "p/small", thinking: "low" }, judge: { model: "p/big", thinking: "medium" } },
    onExit: false,
  });
}

describe("the run report's usage", () => {
  it("adds up to the pulses' own usage - what their lines print - and the calls made outside any pulse", async () => {
    const reporter = report();
    const registry = createJobRegistry();
    reporter.attach({ jobs: () => registry.list() });
    // Two pulses, their agents' calls reported as pi.ts reports them: the job's usage, and the event beside it.
    const pulse = (kind: string, calls: Array<ReturnType<typeof spent>>, landed: boolean) =>
      registry.start({
        kind,
        summary: kind,
        module: "app",
        run: async () => {
          reportModelEvent({ kind: "turn", model: "p/small:low", role: "coding", label: "app coding agent" });
          for (const usage of calls) {
            reportUsage(usage);
            reportModelEvent({ kind: "call", model: "p/small:low", role: "coding", label: "app coding agent", usage, ms: 1500 });
          }
          return { report: "done", details: { landed } };
        },
      });
    const code = pulse("regenerate", [spent(100, 20, 0.5), spent(200, 30, 0.25)], true);
    const tests = pulse("conformance", [spent(50, 5, 0.125)], false);
    await registry.wait(code.id);
    await registry.wait(tests.id);
    // The planner, outside any pulse.
    reportModelEvent({ kind: "turn", model: "p/big:medium", role: "planner" });
    reportModelEvent({ kind: "call", model: "p/big:medium", role: "planner", usage: spent(1000, 100, 2), ms: 4000 });

    const built = reporter.build() as {
      usage: Record<"total" | "in_pulses" | "outside_pulses", UsageTotals> & Record<"by_model" | "by_role" | "by_pulse_kind", Record<string, UsageTotals>>;
      pulses: { counts: Record<string, number>; list: Array<{ kind: string; landed: boolean; usage: UsageTotals }> };
    };
    const jobTokens = registry.list().reduce((sum, job) => sum + job.usage.input, 0);
    expect(built.usage.in_pulses.input_tokens).toBe(jobTokens);
    expect(built.usage.in_pulses).toMatchObject({
      input_tokens: 350,
      output_tokens: 55,
      cache_read_tokens: 3500,
      cache_write_tokens: 700,
      cost_usd: 0.875,
      llm_calls: 3,
      agent_turns: 2,
      model_seconds: 4.5,
    });
    expect(built.usage.outside_pulses).toMatchObject({ input_tokens: 1000, output_tokens: 100, cost_usd: 2, llm_calls: 1, agent_turns: 1, model_seconds: 4 });
    expect(built.usage.total).toMatchObject({ input_tokens: 1350, output_tokens: 155, cost_usd: 2.875, llm_calls: 4, agent_turns: 3 });
    expect(built.usage.by_model["p/small:low"]).toMatchObject({ input_tokens: 350, llm_calls: 3 });
    expect(built.usage.by_role.planner).toMatchObject({ input_tokens: 1000, cost_usd: 2 });
    expect(built.usage.by_pulse_kind.code).toMatchObject({ input_tokens: 300, llm_calls: 2, agent_turns: 1 });
    expect(built.usage.by_pulse_kind.conformance).toMatchObject({ input_tokens: 50, llm_calls: 1 });
    expect(built.pulses.counts).toMatchObject({ total: 2, landed: 1, failed: 0, rolled_back: 1, running: 0 });
    expect(built.pulses.list.map((one) => [one.kind, one.landed, one.usage.input_tokens])).toEqual([
      ["code", true, 300],
      ["conformance", false, 50],
    ]);
  });
});

describe("the run report's sources", () => {
  it("lists pulses and their script repairs in start order, leaving out a job queued again as another", async () => {
    const reporter = report();
    const registry = createJobRegistry();
    const job = registry.start({ kind: "regenerate", summary: "app", run: async () => ({ report: "done", details: { landed: true } }) });
    await registry.wait(job.id);
    const repairs = [{ files: ["unit.sh"], wrong: "wrong folder", change: "used the code folder" }];
    const first = { ...job, sequence: 1, repairs, usage: spent(10, 1, 0.1) };
    reporter.attach({
      jobs: () => [
        { ...first, sequence: 3, id: "later", status: "failed", error: "  failed tests\n" },
        { ...first, sequence: 2, id: "old", replacedBy: "later" },
        first,
        { ...job, sequence: 4, id: "waiting", status: "queued" },
      ],
    });
    expect(reporter.build()).toMatchObject({
      usage: { in_pulses: { input_tokens: 20 } },
      pulses: {
        counts: { total: 2, landed: 1, rolled_back: 1, failed: 1, not_started: 1 },
        list: [
          { id: job.id, landed: true },
          { id: "later", landed: false, error: "failed tests" },
          { id: "waiting", started_at: null, duration_seconds: null },
        ],
      },
      script_repairs: [
        { pulse_id: job.id, landed: true, files: ["unit.sh"], what_was_wrong: "wrong folder", what_changed: "used the code folder" },
        { pulse_id: "later", landed: false },
      ],
    });
  });

  it("still reports completion and observed models when the jobs and module states cannot be read", () => {
    const reporter = report();
    const unavailable = () => {
      throw new Error("unavailable");
    };
    reporter.attach({
      jobs: unavailable,
      modules: unavailable,
      completion: () => [
        { codebase: dir, modules: [{ module: "app", specified: 2, withScenarios: 1, completed: 1, conformanceTested: 1, incomplete: ["add-task"] }] },
      ],
    });
    reportModelEvent({ kind: "provider_stall", waitMs: 12500 });
    for (const model of ["p/z", "p/a", "p/z"]) reportModelEvent({ kind: "turn", role: "coding", model });
    const built = reporter.build(7);
    expect(built).toMatchObject({
      outcome: { status: "crashed", error: "exited with 7 before the run ended", modules: null },
      pulses: { list: [] },
      functionalities: {
        codebases: ["."],
        total: { specified: 2, with_scenarios: 1, completed: 1, conformance_tested: 1 },
        modules: [{ incomplete_func_ids: ["add-task"] }],
      },
      turn_incidents: [{ kind: "provider_stall", role: null, model: null, silent_seconds: 13 }],
    });
    expect(Object.entries((built.models as { observed: Record<string, string[]> }).observed)).toEqual([
      ["coding", ["p/a", "p/z"]],
      ["unknown", ["unknown"]],
    ]);
  });
});

describe("the run report's time to first regeneration", () => {
  it("is how long after the run's start its first code pulse started, and its first landed - nothing before", async () => {
    const reporter = report();
    const registry = createJobRegistry();
    reporter.attach({ jobs: () => registry.list() });
    const before = reporter.build() as { pulses: Record<string, unknown> };
    expect(before.pulses).toMatchObject({ first_started_seconds: null, first_landed_seconds: null });

    const code = registry.start({
      kind: "regenerate",
      summary: "the first functional spec",
      module: "app",
      run: async () => ({ report: "done", details: { landed: true } }),
    });
    await registry.wait(code.id);
    const after = reporter.build() as { duration_seconds: number; pulses: { first_started_seconds: number; first_landed_seconds: number } };
    expect(after.pulses.first_started_seconds).toBeGreaterThanOrEqual(0);
    expect(after.pulses.first_landed_seconds).toBeGreaterThanOrEqual(after.pulses.first_started_seconds);
    expect(after.pulses.first_landed_seconds).toBeLessThanOrEqual(after.duration_seconds);
  });
});

describe("the run report's memento gaps", () => {
  it("lists each gap a pulse's agents met, with its pulse and whether that pulse landed", async () => {
    const reporter = report();
    const registry = createJobRegistry();
    reporter.attach({ jobs: () => registry.list() });
    const pulse = (pulse: number, landed: boolean, mementoGaps?: Array<{ question: string; assumption: string }>) =>
      registry.start({
        kind: "regenerate",
        summary: "app",
        module: "app",
        pulse,
        run: async () => ({ report: "done", details: { landed, ...(mementoGaps !== undefined ? { mementoGaps } : {}) } }),
      });
    const first = pulse(1, true, [{ question: "Are names case-sensitive?", assumption: "Names are case-sensitive" }]);
    const quiet = pulse(2, true);
    const second = pulse(3, false, [{ question: "What happens to an archived contact?", assumption: "It is left as synced" }]);
    for (const job of [first, quiet, second]) await registry.wait(job.id);

    expect((reporter.build() as { memento_gaps: unknown }).memento_gaps).toEqual([
      { module: "app", pulse: 1, pulse_id: first.id, landed: true, question: "Are names case-sensitive?", assumption: "Names are case-sensitive" },
      { module: "app", pulse: 3, pulse_id: second.id, landed: false, question: "What happens to an archived contact?", assumption: "It is left as synced" },
    ]);
  });

  it("is an empty list when no agent met one", () => {
    expect((report().build() as { memento_gaps: unknown }).memento_gaps).toEqual([]);
  });
});

describe("the run report's turn incidents", () => {
  it("lists each provider failure waited out and each turn turri stopped, and counts them in the usage", () => {
    const reporter = report();
    reportModelEvent({ kind: "provider_retry", model: "p/small:low", role: "coding", error: "529 overloaded", attempt: 1, of: 6, waitMs: 15000 });
    reportModelEvent({ kind: "stopped", model: "p/small:low", role: "conformance explorer", reason: "10 submit_exploration calls failed in a row" });
    const built = reporter.build() as { turn_incidents: unknown; usage: { total: UsageTotals } };
    expect(built.turn_incidents).toEqual([
      { kind: "provider_retry", pulse_id: null, role: "coding", model: "p/small:low", error: "529 overloaded", attempt: 1, of: 6, wait_seconds: 15 },
      { kind: "stopped", pulse_id: null, role: "conformance explorer", model: "p/small:low", reason: "10 submit_exploration calls failed in a row" },
    ]);
    expect(built.usage.total).toMatchObject({ provider_retries: 1, turns_stopped: 1, compactions: 0 });
  });
});

describe("how the run report says the run ended", () => {
  it("is running until the run ends, then what the run decided - unless a crash came after", () => {
    const reporter = report();
    expect((reporter.build() as { outcome: { status: string } }).outcome.status).toBe("running");
    reporter.end("incomplete", "app needs a start over");
    expect((reporter.build(1) as { outcome: unknown }).outcome).toMatchObject({ status: "incomplete", exit_code: 1, error: "app needs a start over" });
    reporter.crashed(new Error("the disk is full"));
    expect((reporter.build(1) as { outcome: unknown }).outcome).toMatchObject({ status: "crashed", error: "the disk is full" });
  });

  it("calls an exit on a signal's code, the run not ended, interrupted", () => {
    expect((report().build(143) as { outcome: unknown }).outcome).toMatchObject({ status: "interrupted", signal: "SIGTERM", exit_code: 143 });
    expect((report().build(130) as { outcome: unknown }).outcome).toMatchObject({ status: "interrupted", signal: "SIGINT" });
  });

  it("is written as a process stopped by SIGTERM exits, the way turri's own handler exits", async () => {
    const file = join(dir, "out", "report.json");
    const child = join(dir, "child.ts");
    writeFileSync(
      child,
      [
        `import { startRunReport } from ${JSON.stringify(pathToFileURL(resolve("src/pulses/run-report.ts")).href)};`,
        `startRunReport({ file: ${JSON.stringify(file)}, command: ["regenerate"], plainFile: "app.plain", projectDir: ${JSON.stringify(dir)}, models: { harness: {}, coding: {}, judge: {} } });`,
        `process.on("SIGTERM", () => process.exit(143));`,
        `console.log("ready");`,
        `setInterval(() => {}, 1000);`,
      ].join("\n"),
    );
    const proc = spawn(process.execPath, [child], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((done) => proc.stdout.once("data", () => done()));
    // Written as it started: a run killed outright still leaves one.
    expect(JSON.parse(readFileSync(file, "utf8")).outcome.status).toBe("running");
    if (process.platform === "win32") {
      // Windows has no signals to send another process: kill ends it outright, no handler run - the report stays "running".
      proc.kill();
      return;
    }
    const code = await new Promise<number | null>((done) => {
      proc.once("exit", (exit) => done(exit));
      proc.kill("SIGTERM");
    });
    expect(code).toBe(143);
    const written = JSON.parse(readFileSync(file, "utf8"));
    expect(written.outcome).toMatchObject({ status: "interrupted", signal: "SIGTERM", exit_code: 143 });
    expect(written.finished_at).not.toBeNull();
    expect(written.schema_version).toBe(2);
  });
});

describe("writing the run report", () => {
  it("cleans up its temporary file if the destination cannot be replaced", () => {
    const folder = join(dir, "existing");
    mkdirSync(folder);
    const before = readdirSync(dir);
    expect(() => writeAtomically(folder, "not a directory")).toThrow();
    expect(readdirSync(dir)).toEqual(before);
  });
  it("replaces the file whole, leaving nothing beside it", () => {
    const file = join(dir, "deep", "report.json");
    writeAtomically(file, '{"a":1}\n');
    writeAtomically(file, '{"a":2}\n');
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ a: 2 });
    expect(readdirSync(join(dir, "deep"))).toEqual(["report.json"]);
  });
});

/** A functional spec's func-id: its first two words - "App one, changed." is still `app-one`. */
const idOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .split(" ")
    .slice(0, 2)
    .join("-");

/** A memento of its own functional specs, requiring another or not. */
function writeModule(name: string, specs: string[], requires?: string): string {
  const file = join(dir, `${name}.plain`);
  writeFileSync(
    file,
    `${requires !== undefined ? `---\nbase:\n  - ${requires}\n---\n\n` : ""}***implementation reqs***\n\n- Python.\n\n***functional specs***\n\n${specs.map((text) => `# ${idOf(text)}\n${text}`).join("\n\n")}\n`,
  );
  return file;
}

/** A functional spec as a record has it. */
const item = (text: string, extra: object = {}) => ({ id: idOf(text), markdown: text, ...extra });

describe("the functional specs completed", () => {
  it("counts each module's in the furthest-built codebase - what its record has as the memento has it now - and those with scenarios, which are tested", () => {
    writeModule("base", ["Base one.", "Base two."]);
    // app's first has a scenario: it is the one tested.
    mkdirSync(join(dir, "tests", "app"), { recursive: true });
    writeFileSync(join(dir, "tests", "app", "app-one.plain"), testPlainFile("app", "app-one", { acceptance: ["# works\nIt works."] }));
    const app = writeModule("app", ["App one.", "App two.", "App three."], "base");
    const chain = resolveBaseChain(app, [], undefined, { allowNoFunctionalities: true });
    // app's codebase: built on all of base, and its own first two - the third not landed yet.
    const tree = chainMemento(chain).tree;
    const own = tree["functional specs"] as unknown[];
    writeCodeRecord(chain[1]!.buildDir, { ...tree, "functional specs": own.slice(0, 2) });
    mkdirSync(join(chain[1]!.buildDir, "src"), { recursive: true });
    // Conformance tests written for app's first.
    writeTestsRecord(join(dir, "plain_modules", "app", "tests"), {
      "functional specs": [item("App one.", { acceptance_tests: [{ id: "works", text: "It works." }] })],
    });

    const [counted] = functionalityCompletion(app);
    expect(counted!.codebase).toBe(chain[1]!.buildDir);
    expect(counted!.modules).toEqual([
      { module: "base", specified: 2, withScenarios: 0, completed: 2, conformanceTested: 0, tested: [], incomplete: [] },
      { module: "app", specified: 3, withScenarios: 1, completed: 2, conformanceTested: 1, tested: ["app-one"], incomplete: ["app-three"] },
    ]);
    // Its scenario changed: its tests are written for an earlier one, and it is not counted as tested.
    writeFileSync(join(dir, "tests", "app", "app-one.plain"), testPlainFile("app", "app-one", { acceptance: ["# works\nIt works well."] }));
    expect(functionalityCompletion(app)[0]!.modules[1]).toMatchObject({ withScenarios: 1, conformanceTested: 0, tested: [] });

    // base's second functional spec says something else now: what app's code has of it is not what the memento says.
    writeModule("base", ["Base one.", "Base two, changed."]);
    expect(functionalityCompletion(app)[0]!.modules[0]).toMatchObject({ completed: 1, incomplete: ["base-two"] });
  });

  it("counts nothing completed where nothing is built", () => {
    const app = writeModule("app", ["App one."]);
    expect(functionalityCompletion(app)[0]!.modules).toEqual([
      { module: "app", specified: 1, withScenarios: 0, completed: 0, conformanceTested: 0, tested: [], incomplete: ["app-one"] },
    ]);
  });
});

/** The conformance tests recorded as written for these of a module's functional specs, where the loop keeps them. */
function testsFor(
  module: string,
  specs: Array<{ id: string; markdown: string }>,
  required: Array<{ id: string; markdown: string; module: string }> = [],
): void {
  writeTestsRecord(conformanceDirFor(module, modulesRoot(dir)), {
    "functional specs": specs,
    ...(required.length > 0 ? { "base functional specs": required } : {}),
  });
}

/** Each module's conformance-tested functional specs, by func-id - checked against its count on the way. */
function testedOf(app: string): Record<string, string[]> {
  const [counted] = functionalityCompletion(app);
  for (const module of counted!.modules) expect(module.conformanceTested).toBe(module.tested.length);
  return Object.fromEntries(counted!.modules.map((module) => [module.module, module.tested]));
}

describe("the functional specs conformance tested", () => {
  it("lists exactly the completed ones its conformance tests are written for, in the memento's order", () => {
    const app = writeModule("app", ["App one.", "App two.", "App three.", "App four."]);
    const [entry] = resolveBaseChain(app, [], undefined, { allowNoFunctionalities: true });
    writeCodeRecord(entry!.buildDir, chainMemento([entry!]).tree);
    // Recorded out of order: the memento's order is what is listed.
    testsFor("app", [item("App three."), item("App one.")]);
    expect(testedOf(app)).toEqual({ app: ["app-one", "app-three"] });
  });

  it("leaves out a functional spec that is not completed - not built yet, changed since, or marked to regenerate again", () => {
    const app = writeModule("app", ["App one.", "App two.", "App three."]);
    const [entry] = resolveBaseChain(app, [], undefined, { allowNoFunctionalities: true });
    const tree = chainMemento([entry!]).tree;
    const own = tree["functional specs"] as Array<{ markdown: string }>;
    // The first built, the second marked to regenerate again, the third not built.
    writeCodeRecord(entry!.buildDir, { ...tree, "functional specs": [own[0]!, { ...own[1]!, regenerate_again: true }] });
    testsFor("app", [item("App one."), item("App two."), item("App three.")]);
    expect(testedOf(app)).toEqual({ app: ["app-one"] });

    // The first changed since it was built, its conformance tests already written for the new text.
    writeModule("app", ["App one, changed.", "App two.", "App three."]);
    testsFor("app", [item("App one, changed."), item("App two."), item("App three.")]);
    expect(testedOf(app)).toEqual({ app: [] });
  });

  it("leaves out a completed functional spec whose conformance tests were written for other text", () => {
    const app = writeModule("app", ["App one.", "App two."]);
    const [entry] = resolveBaseChain(app, [], undefined, { allowNoFunctionalities: true });
    writeCodeRecord(entry!.buildDir, chainMemento([entry!]).tree);
    testsFor("app", [item("App one."), item("App two, as it was.")]);
    expect(testedOf(app)).toEqual({ app: ["app-one"] });
  });

  it("is empty for a module with no conformance record", () => {
    const app = writeModule("app", ["App one.", "App two."]);
    const [entry] = resolveBaseChain(app, [], undefined, { allowNoFunctionalities: true });
    writeCodeRecord(entry!.buildDir, chainMemento([entry!]).tree);
    expect(existsSync(conformanceDirFor("app", modulesRoot(dir)))).toBe(false);
    expect(testedOf(app)).toEqual({ app: [] });
  });

  it("leaves out a functional spec regenerated again until its conformance tests are written again for the new code", () => {
    const app = writeModule("app", ["App one.", "App two."]);
    const [entry] = resolveBaseChain(app, [], undefined, { allowNoFunctionalities: true });
    writeCodeRecord(entry!.buildDir, chainMemento([entry!]).tree);
    testsFor("app", [item("App one."), item("App two.", { regenerate_again: true })]);
    expect(testedOf(app)).toEqual({ app: ["app-one"] });
  });

  it("reads each module's from the tests record of the codebase that holds the chain, by module", () => {
    writeModule("base", ["Base one.", "Base two."]);
    const app = writeModule("app", ["App one.", "App two."], "base");
    const chain = resolveBaseChain(app, [], undefined, { allowNoFunctionalities: true });
    writeCodeRecord(chain[1]!.buildDir, chainMemento(chain).tree);
    // base's own codebase, left behind: what its tests record says no longer counts.
    testsFor("base", [item("Base one.")]);
    // app's suite holds base's second too: it is base's, not app's.
    testsFor("app", [item("App two.")], [{ ...item("Base two."), module: "base" }]);
    expect(testedOf(app)).toEqual({ base: ["base-two"], app: ["app-two"] });
  });

  it("is empty for every module where nothing is built", () => {
    writeModule("base", ["Base one."]);
    const app = writeModule("app", ["App one."], "base");
    testsFor("base", [item("Base one.")]);
    testsFor("app", [item("App one.")]);
    expect(testedOf(app)).toEqual({ base: [], app: [] });
  });
});

describe("a headless run's options", () => {
  it("lets an override of harness-model, coding-model, judge-model and review win over the config file, the config's order kept", () => {
    writeFileSync(
      join(dir, "config.yaml"),
      "review: true\njudge-model: p/old\nmodels:\n  test-reviewer: { model: p/own-review, thinking: high }\nunittests-script: run_unittests.sh\n",
    );
    // A session's own models and review, as an unattended run is opened with them.
    setConfigOverrides(dir, {
      harnessModel: parseModelChoice("p/harness"),
      codingModel: parseModelChoice("p/coding:low"),
      judgeModel: parseModelChoice("p/judge"),
      review: false,
    });
    const config = readProjectConfig(dir);
    expect(config).toMatchObject({
      harnessModel: { model: "p/harness" },
      codingModel: { model: "p/coding", thinking: "low" },
      judgeModel: { model: "p/judge" },
      review: false,
      unittestsScript: "run_unittests.sh",
    });
    // A models: entry wins over judge-model, as it does when the file names both.
    expect(roleModel(config, "test-reviewer")).toEqual({ model: "p/own-review", thinking: "high" });
    expect(projectModels(config)).toMatchObject({ harness: { model: "p/harness" }, coding: { model: "p/coding", thinking: "low" } });
  });

  it("takes the config's own values, and only those", () => {
    expect(["true", "false", "off"].map(booleanOption)).toEqual([true, false, undefined]);
  });

  it("lets an override of mutation-testing win over what the config file says", () => {
    writeFileSync(join(dir, "config.turri.yaml"), "mutation-testing: true\n");
    expect(readProjectConfig(dir).mutationTesting).toBe(true);
    // A session's own mutation-testing, as an unattended run is opened with it.
    setConfigOverrides(dir, { mutationTesting: false });
    expect(readProjectConfig(dir).mutationTesting).toBe(false);
  });
});
