import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeTestScripts } from "../support/index.ts";
import type { Job } from "../../src/pulses/jobs.ts";
import type { StartOverQuestion } from "../../src/pulses/work.ts";

/**
 * A run of work through the session's loop (work.ts): what it planned, how it settles a start over, and how it ends -
 * drained, failed, stopped - with its report and export. The agents are scripted; no model is called.
 */

type StubSession = { tools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }> };
/** The coding agent builds the app and its unit test and runs them; every other agent answers nothing. */
async function scriptedAgent(session: StubSession, prompt: string): Promise<string> {
  const tool = (name: string) => session.tools.find((candidate) => candidate.name === name);
  if (prompt.includes("Before you finish: call update_notes")) {
    await tool("update_notes")?.execute("id", { changes: [{ section: "where", action: "add", text: "stub agent was here" }] });
    return "Done.";
  }
  if (tool("write") === undefined || tool("run_unit_tests") === undefined) return "";
  await tool("write")!.execute("id", { path: "app.py", content: "print('one')\n" });
  await tool("write")!.execute("id", {
    path: "test_app.py",
    content: "import unittest\n\nclass AppTest(unittest.TestCase):\n    def test_ok(self):\n        self.assertTrue(True)\n",
  });
  await tool("run_unit_tests")!.execute("id", {});
  return "Done.";
}
vi.mock("../../src/agent/pi.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/agent/pi.ts")>()),
  createExecutor: vi.fn(async (opts: { customTools?: StubSession["tools"] }) => ({
    tools: opts.customTools ?? [],
    dispose: () => {},
    abort: async () => {},
    turns: 0,
  })),
  ask: vi.fn(scriptedAgent),
}));
/** What the last run report was made from: its atExit is what the process's exit runs, after a signal too. */
const reports: { sources?: import("../../src/pulses/run-report.ts").ReportSources } = {};
vi.mock("../../src/pulses/run-report.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/pulses/run-report.ts")>();
  return {
    ...actual,
    startRunReport: (options: Parameters<typeof actual.startRunReport>[0]) => {
      const reporter = actual.startRunReport({ ...options, onExit: false });
      return {
        ...reporter,
        attach: (sources: import("../../src/pulses/run-report.ts").ReportSources) => ((reports.sources = sources), reporter.attach(sources)),
      };
    },
  };
});

const { runWork } = await import("../../src/pulses/work.ts");
const { isTurriError, TurriError } = await import("../../src/project/errors.ts");
const { createJobRegistry } = await import("../../src/pulses/jobs.ts");
const { createWorkLoop, chainMemento } = await import("../../src/pulses/loop.ts");
const { recordHistory } = await import("../../src/codebase/lineage.ts");
const { writeCodeRecord } = await import("../../src/codebase/records.ts");
const { resolveBaseChain } = await import("../../src/project/requires-chain.ts");

let dir: string;
let cwd: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "turri-work-")));
  cwd = process.cwd();
  process.chdir(dir);
  writeFileSync(join(dir, "config.turri.yaml"), "review: false\n");
  writeTestScripts(dir);
});
afterEach(() => {
  process.chdir(cwd);
  rmSync(dir, { recursive: true, force: true });
});

function writeModule(name: string, text: string, requires?: string): string {
  const file = join(dir, `${name}.plain`);
  writeFileSync(
    file,
    `${requires !== undefined ? `---\nbase:\n  - ${requires}\n---\n\n` : ""}***implementation reqs***\n\n- Python.\n\n***functional specs***\n\n# ${name}-one\n${text}\n`,
  );
  return file;
}

/** A session's loop and registry, as runWork is given them - every job's end heard, as the session's events tell it. */
function session(ask?: (title: string, body: string) => Promise<boolean | undefined>) {
  const finished = new Set<(job: Job) => void>();
  const jobs = createJobRegistry({ retries: 0, onFinish: (job) => finished.forEach((listener) => listener(job)) });
  const loop = createWorkLoop({ registry: jobs, cwd: dir, planner: false });
  return {
    loop,
    jobs,
    finished,
    onFinish: (listener: (job: Job) => void) => (finished.add(listener), () => void finished.delete(listener)),
    ...(ask !== undefined ? { ask } : {}),
  };
}

describe("a run of work", () => {
  it("reports a planning fault, detaches from the session and rethrows the same error without exporting", async () => {
    const plainFile = writeModule("app", "Print one.");
    const context = session();
    const fault = new TypeError("planner fault");
    const report = join(dir, "report.json");
    vi.spyOn(context.loop, "bringUp").mockRejectedValue(fault);
    await expect(runWork(context, "regenerate", { plainFile, report, exportTo: join(dir, "out") })).rejects.toBe(fault);
    expect(context.finished.size).toBe(0);
    expect(reports.sources?.atExit?.()).toBeUndefined();
    expect(JSON.parse(readFileSync(report, "utf8"))).toMatchObject({ outcome: { status: "crashed", error: fault.message } });
  });

  it("asks once in plan order and returns every module without draining when nobody answers", async () => {
    const plainFile = writeModule("app", "Print one.");
    const context = session();
    const drain = vi.spyOn(context.loop, "drain");
    vi.spyOn(context.loop, "bringUp").mockResolvedValue([
      { module: "lib", plainFile, planned: [], startOver: { base: [], codebases: ["lib"], old: true } },
      { module: "app", plainFile, planned: [], startOver: { base: ["core"], codebases: ["app", "lib"] } },
    ]);
    vi.spyOn(context.loop, "drift").mockReturnValue([
      { module: "core", plainFile, code: null, conformance: null },
      { module: "app", plainFile, code: undefined, conformance: undefined, why: "waiting" },
    ]);
    const why =
      "lib was built when functional specs were numbered, before they had func-ids: nothing more can be built on it.\n" +
      "app, lib was built without core, which it now builds on: no change to its code can bring it in.";
    const startOver = vi.fn(async (_question: StartOverQuestion) => undefined);
    const run = await runWork(context, "regenerate", { plainFile, startOver, report: join(dir, "report.json") });
    expect(startOver.mock.calls).toEqual([
      [
        {
          title: "Start over?",
          codebases: ["lib", "app"],
          body: `${why}\nStarting over takes its code and conformance tests out - they stay in its history - and builds it again from the bottom of the chain.`,
        },
      ],
    ]);
    expect(await run.done).toEqual({
      plainFile,
      status: "incomplete",
      jobs: [],
      failed: [],
      unfinished: [
        { module: "core", state: "complete" },
        { module: "app", state: "halted", why: "waiting" },
      ],
      reason: `${why}\nNobody answered whether to start over: run again with startOver true to start over, or false to regenerate the rest of the chain without it.`,
    });
    expect(drain).not.toHaveBeenCalled();
    expect(context.finished.size).toBe(0);
  });

  it("halts the replacement plan before draining if aborted while starting over, even if one halt fails", async () => {
    const plainFile = writeModule("app", "Print one.");
    const context = session();
    const controller = new AbortController();
    const report = join(dir, "report.json");
    const events: string[] = [];
    const replacement = ["base", "app"].map((module) => ({ module, plainFile, planned: [] }));
    vi.spyOn(context.loop, "bringUp").mockResolvedValue([{ module: "app", plainFile, planned: [], startOver: { base: ["base"], codebases: ["app"] } }]);
    const restart = vi.spyOn(context.loop, "startOver").mockImplementation(async () => {
      controller.abort();
      return replacement;
    });
    vi.spyOn(context.loop, "halt").mockImplementation((name, reason) => {
      events.push(`${name}: ${reason}`);
      if (name === "base") throw new Error("nothing to halt");
      return name;
    });
    let release!: () => void;
    const drain = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(context.loop, "drain").mockImplementation(() => {
      events.push("drain");
      return drain;
    });
    const run = await runWork(context, "regenerate", { plainFile, report, signal: controller.signal, startOver: true, model: "vendor/model" });
    expect(restart).toHaveBeenCalledWith(plainFile, { model: "vendor/model" });
    expect(run.planned).toEqual(replacement);
    expect(events).toEqual(["base: stopped", "app: stopped", "drain"]);
    expect(context.finished.size).toBe(1);
    release();
    expect((await run.done).status).toBe("stopped");
    expect(context.finished.size).toBe(0);
    expect(JSON.parse(readFileSync(report, "utf8"))).toMatchObject({ outcome: { status: "interrupted" } });
  });

  it("lands its pulse and ends completed, its report and export written", async () => {
    const app = writeModule("app", "Print one.");
    const run = await runWork(session(), "regenerate", { plainFile: app, report: join(dir, "out", "report.json"), exportTo: join(dir, "out", "build") });
    expect(run.planned.map((status) => status.module)).toEqual(["app"]);
    const result = await run.done;
    expect(result).toMatchObject({ status: "completed", failed: [], unfinished: [], exported: { exported: true, module: "app" } });
    expect(result.jobs.map((job) => job.status)).toEqual(["succeeded"]);
    expect(existsSync(join(dir, "out", "build", "app.py"))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "out", "report.json"), "utf8"))).toMatchObject({ outcome: { status: "completed" } });
  });

  it("exports the code as the process exits when a signal ends it before it finishes - from the last commit", async () => {
    const app = writeModule("app", "Print one.");
    await (
      await runWork(session(), "regenerate", { plainFile: app })
    ).done;
    writeModule("app", "Print one, and then two.");
    const build = join(dir, "out", "build");
    const run = await runWork(session(), "regenerate", { plainFile: app, report: join(dir, "out", "report.json"), exportTo: build });
    // SIGTERM now: the process exits while the pulse is under way, and the report's last write runs atExit.
    expect(reports.sources?.atExit?.()).toMatchObject({ build_dir_export: { exported: true, module: "app", dir: build } });
    expect(existsSync(join(build, "app.py"))).toBe(true);
    await run.done;
  });

  it("is refused, not crashed, in its report when it names a functional spec that is not one", async () => {
    const app = writeModule("app", "Print one.");
    const report = join(dir, "out", "report.json");
    await expect(runWork(session(), "regenerate", { plainFile: app, funcIds: ["2"], report })).rejects.toSatisfy((error) => isTurriError(error, "refused"));
    expect(JSON.parse(readFileSync(report, "utf8"))).toMatchObject({
      outcome: {
        status: "refused",
        error: expect.stringMatching(/^2 names no functional spec: name one as <module>:<func-id>. app's are app:[a-z0-9-]+\. Nothing was done\.$/),
      },
    });
  });

  it("refuses, as a TurriError, a config that does not parse and an export into the project", async () => {
    const app = writeModule("app", "Print one.");
    await expect(runWork(session(), "regenerate", { plainFile: app, exportTo: dir })).rejects.toSatisfy((error) => isTurriError(error, "refused"));
    writeFileSync(join(dir, "config.turri.yaml"), "models: [\n");
    await expect(runWork(session(), "regenerate", { plainFile: app })).rejects.toSatisfy((error) => isTurriError(error, "config-invalid"));
  });

  it("refuses conformance tests while they are off, and a test plain file asked to be built", async () => {
    const app = writeModule("app", "Print one.");
    await expect(runWork(session(), "conform", { plainFile: app })).rejects.toSatisfy((error) => isTurriError(error, "refused"));
    mkdirSync(join(dir, "tests", "app"), { recursive: true });
    const tested = join(dir, "tests", "app", "app-one.plain");
    writeFileSync(tested, "---\nmodule: app\nfunc_id: app-one\n---\n\n***conformance tests***\n\n# prints\nIt prints one.\n");
    await expect(runWork(session(), "regenerate", { plainFile: tested })).rejects.toSatisfy((error) => isTurriError(error, "refused"));
  });

  it("tells a step of adding tests still to take apart from its other refusals, with the steps, as /conform has them", async () => {
    writeFileSync(join(dir, "config.turri.yaml"), "review: false\nconformance-tests: true\n");
    rmSync(join(dir, "test_scripts", "run_conformance_tests_python.sh"));
    const app = writeModule("app", "Print one.");
    const refusal = async (request: { funcIds?: string[] } = {}) => {
      try {
        await runWork(session(), "conform", { plainFile: app, ...request });
      } catch (error) {
        return error;
      }
      throw new Error("conform started");
    };

    // No scenarios yet: the three steps, in their order.
    const none = await refusal();
    expect(isTurriError(none, "testing-steps")).toBe(true);
    expect((none as InstanceType<typeof TurriError>).testingSteps).toEqual({ module: "app", steps: ["test reqs", "conformance testing script", "scenarios"] });
    expect((none as Error).message).toContain("Next step: write the module's own ***test reqs***");

    // Scenarios, and neither test reqs nor a conformance testing script: the two steps skipped.
    mkdirSync(join(dir, "tests", "app"), { recursive: true });
    writeFileSync(
      join(dir, "tests", "app", "app-one.plain"),
      "---\nmodule: app\nfunc_id: app-one\n---\n\n***conformance tests***\n\n# prints\nIt prints one.\n",
    );
    expect(((await refusal()) as InstanceType<typeof TurriError>).testingSteps).toEqual({ module: "app", steps: ["test reqs", "conformance testing script"] });

    // Test reqs: the script alone.
    writeFileSync(app, readFileSync(app, "utf8").replace("***functional specs***", "***test reqs***\n\n- unittest.\n\n***functional specs***"));
    expect(((await refusal()) as InstanceType<typeof TurriError>).testingSteps).toEqual({ module: "app", steps: ["conformance testing script"] });

    // A functional spec that is not there, and one named without its module: refusals of their own, no steps.
    const missing = await refusal({ funcIds: ["app:app-two"] });
    expect(isTurriError(missing, "not-found")).toBe(true);
    expect((missing as Error).message).toBe("app has no functional spec app:app-two. Nothing was started.");
    const bare = await refusal({ funcIds: ["app-one"] });
    expect(isTurriError(bare, "refused")).toBe(true);
    expect((bare as InstanceType<typeof TurriError>).testingSteps).toBeUndefined();
  });

  it("ends incomplete at a codebase it would have to start over, unless told to or the person agrees", async () => {
    writeModule("base", "Base one.");
    const app = writeModule("app", "App one.");
    const code = join(dir, "plain_modules", "app", "code");
    mkdirSync(code, { recursive: true });
    writeFileSync(join(code, "main.py"), "print(1)\n");
    writeCodeRecord(code, chainMemento(resolveBaseChain(app, [], undefined, { allowNoFunctionalities: true })).tree);
    recordHistory(code, "app pulse 1 landed");
    writeModule("app", "App one.", "base");

    const unasked = await (await runWork(session(), "regenerate", { plainFile: app })).done;
    expect(unasked).toMatchObject({ status: "incomplete", jobs: [] });
    expect(unasked.reason).toContain("was built without base");

    const asked: string[] = [];
    const declined = await (
      await runWork(
        session(async (title) => (asked.push(title), false)),
        "regenerate",
        { plainFile: app, startOver: "ask" },
      )
    ).done;
    expect(asked).toEqual(["Start over?"]);
    expect(declined.status).toBe("incomplete");

    const run = await runWork(session(), "regenerate", { plainFile: app, startOver: true });
    expect(run.planned.some((status) => status.startOver !== undefined)).toBe(false);
    expect((await run.done).status).toBe("completed");
  });

  it("puts a start over to the run's own answerer - yes starts over, no regenerates the rest, no answer ends it at once", async () => {
    writeModule("base", "Base one.");
    const app = writeModule("app", "App one.");
    const code = join(dir, "plain_modules", "app", "code");
    mkdirSync(code, { recursive: true });
    writeFileSync(join(code, "main.py"), "print(1)\n");
    writeCodeRecord(code, chainMemento(resolveBaseChain(app, [], undefined, { allowNoFunctionalities: true })).tree);
    recordHistory(code, "app pulse 1 landed");
    writeModule("app", "App one.", "base");
    const said: StartOverQuestion[] = [];
    const answering = (answer: boolean | undefined) => async (question: StartOverQuestion) => (said.push(question), answer);

    // No answer: nothing more runs - the person's "no" is not guessed.
    const unanswered = await (await runWork(session(), "regenerate", { plainFile: app, startOver: answering(undefined) })).done;
    expect(said[0]).toMatchObject({ title: "Start over?", codebases: ["app"] });
    expect(said[0]!.body).toContain("was built without base");
    expect(unanswered).toMatchObject({ status: "incomplete", jobs: [] });
    expect(unanswered.reason).toContain("Nobody answered");

    // No - as `false` given outright too: the run drains what else there is, and ends with app left as it is.
    for (const no of [answering(false), false] as const) {
      const declined = await (await runWork(session(), "regenerate", { plainFile: app, startOver: no })).done;
      expect(declined).toMatchObject({ status: "incomplete", unfinished: [{ module: "app", state: "start_over_needed" }] });
      expect(declined.reason).toBeUndefined();
    }

    // Yes: started over, then built.
    const run = await runWork(session(), "regenerate", { plainFile: app, startOver: answering(true) });
    expect(run.planned.some((status) => status.startOver !== undefined)).toBe(false);
    expect((await run.done).status).toBe("completed");
  });

  it("says why a pulse that stopped at its unit tests did not land, from its details", async () => {
    const app = writeModule("app", "Print one.");
    const jobs = createJobRegistry({ retries: 1 });
    const loop = createWorkLoop({
      registry: jobs,
      cwd: dir,
      planner: false,
      run: async () => ({ landed: false, report: "Its unit tests never passed.", stoppedAt: "unit tests" }),
    });
    const result = await (await runWork({ loop, jobs, onFinish: () => () => {} }, "regenerate", { plainFile: app })).done;
    expect(result.jobs[0]).toMatchObject({ status: "failed", details: { passed: false, landed: false, stoppedAt: "unit tests" } });
    expect(loop.mapPlan().codebases[0]?.stuck?.cause).toBe("its unit tests never passed");
  });

  it("lands a pulse that failed on its unit testing script once the script is repaired - the run completed, the repair in its report", async () => {
    const app = writeModule("app", "Print one.");
    const unitScript = join(dir, "test_scripts", "run_unittests_python.sh");
    const working = readFileSync(unitScript, "utf8");
    writeFileSync(unitScript, "#!/usr/bin/env bash\necho 'isort: error: unrecognized arguments: --isolated'\nexit 1\n");
    const finished = new Set<(job: Job) => void>();
    const jobs = createJobRegistry({
      retries: 1,
      onFinish: (job) => finished.forEach((listener) => listener(job)),
      repair: async () => (
        writeFileSync(unitScript, working),
        { files: ["test_scripts/run_unittests_python.sh"], wrong: "isort takes no --isolated", change: "took it off" }
      ),
    });
    const loop = createWorkLoop({ registry: jobs, cwd: dir, planner: false });
    const onFinish = (listener: (job: Job) => void) => (finished.add(listener), () => void finished.delete(listener));
    const result = await (await runWork({ loop, jobs, onFinish }, "regenerate", { plainFile: app, report: join(dir, "out", "report.json") })).done;
    expect(result).toMatchObject({ status: "completed", failed: [], unfinished: [] });
    expect(result.jobs.map((job) => job.status)).toEqual(["succeeded"]);
    expect(JSON.parse(readFileSync(join(dir, "out", "report.json"), "utf8")).script_repairs).toEqual([
      {
        module: "app",
        pulse: 1,
        pulse_id: result.jobs[0]!.id,
        landed: true,
        files: ["test_scripts/run_unittests_python.sh"],
        what_was_wrong: "isort takes no --isolated",
        what_changed: "took it off",
      },
    ]);
  });

  it("ends stopped when its signal is aborted, what was running rolled back", async () => {
    const app = writeModule("app", "Print one.");
    const controller = new AbortController();
    const run = await runWork(session(), "regenerate", { plainFile: app, signal: controller.signal });
    controller.abort();
    const result = await run.done;
    expect(result.status).toBe("stopped");
    expect(existsSync(join(dir, "plain_modules", "app", "code", "app.py"))).toBe(false);
  });
});
