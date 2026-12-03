import { describe, expect, it, vi } from "vitest";
import { createJobRegistry, describeJob, firstRegeneration, SCRIPT_REPAIRS, shouldWait, type Job } from "../../src/regenerate/jobs.ts";
import { scriptFaultError } from "../../src/regenerate/environment-error.ts";
import type { ScriptFault, ScriptRepair } from "../../src/regenerate/script-repair.ts";

const outcome = (report: string) => ({ report });

describe("shouldWait", () => {
  it("runs in the background in the interactive TUI", () => {
    expect(shouldWait("tui", undefined)).toBe(false);
  });

  it("blocks everywhere else, where a detached job would not survive the turn", () => {
    for (const mode of ["print", "json", "rpc"]) expect(shouldWait(mode, undefined)).toBe(true);
  });

  it("lets an explicit choice win", () => {
    expect(shouldWait("tui", true)).toBe(true);
    expect(shouldWait("print", false)).toBe(false);
  });
});

describe("the job registry", () => {
  it("returns immediately while the work continues", async () => {
    const registry = createJobRegistry();
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });

    const job = registry.start({
      kind: "render",
      summary: "demo 1",
      run: async () => {
        await blocked;
        return outcome("built it");
      },
    });

    expect(job.status).toBe("running");
    expect(registry.get(job.id)?.status).toBe("running");

    release();
    const finished = await registry.wait(job.id);
    expect(finished.status).toBe("succeeded");
    expect(finished.report).toBe("built it");
  });

  it("records a failure instead of throwing into the session", async () => {
    const registry = createJobRegistry();
    const job = registry.start({
      kind: "render",
      summary: "demo 1",
      run: async () => {
        throw new Error("provider exploded");
      },
    });

    const finished = await registry.wait(job.id);
    expect(finished.status).toBe("failed");
    expect(finished.error).toBe("provider exploded");
  });

  it("notifies once the job settles", async () => {
    const onFinish = vi.fn();
    const registry = createJobRegistry({ onFinish });

    const job = registry.start({ kind: "render", summary: "demo 1", run: async () => outcome("done") });
    await registry.wait(job.id);

    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish.mock.calls[0]![0].id).toBe(job.id);
  });

  it("survives a listener that throws", async () => {
    const registry = createJobRegistry({
      onFinish: () => {
        throw new Error("listener broke");
      },
    });

    const job = registry.start({ kind: "render", summary: "demo 1", run: async () => outcome("done") });

    await expect(registry.wait(job.id)).resolves.toMatchObject({ status: "succeeded" });
  });

  it("keeps a bounded tail of the streamed output", async () => {
    const registry = createJobRegistry({ tailChars: 10 });
    const job = registry.start({
      kind: "render",
      summary: "demo 1",
      run: async (onDelta) => {
        onDelta("0123456789");
        onDelta("abcdef");
        return outcome("done");
      },
    });

    await registry.wait(job.id);
    expect(registry.get(job.id)!.tail).toBe("6789abcdef");
  });

  it("lists newest first", async () => {
    const registry = createJobRegistry();
    const first = registry.start({ kind: "render", summary: "one", run: async () => outcome("a") });
    await registry.wait(first.id);
    const second = registry.start({ kind: "render", summary: "two", run: async () => outcome("b") });
    await registry.wait(second.id);

    expect(registry.list().map((job) => job.summary)).toEqual(["two", "one"]);
  });

  it("rejects a wait on an unknown job", async () => {
    await expect(createJobRegistry().wait("nope")).rejects.toThrow("No such pulse: nope");
  });

  it("shows the latest output while running and the report once done", async () => {
    const registry = createJobRegistry();
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const job = registry.start({
      kind: "regenerate",
      summary: "greeter",
      run: async (onDelta) => {
        onDelta("working on it");
        await blocked;
        return outcome("all done");
      },
    });

    await vi.waitFor(() => expect(registry.get(job.id)!.tail).toContain("working"));
    expect(describeJob(registry.get(job.id)!)).toContain("working on it");

    release();
    expect(describeJob(await registry.wait(job.id))).toContain("all done");
  });
});

describe("a job that fails", () => {
  it("is run once more; failing again, it is diagnosed and every job queued behind it fails without running", async () => {
    let runs = 0;
    let laterRan = false;
    const diagnose = vi.fn(async (_job: unknown, failures: string[]) => ({ text: `What happened: failed ${failures.length} times.\nTo fix - in the spec:\n  1. Say where the auth data comes from.` }));
    const registry = createJobRegistry({ retries: 1, diagnose });
    const first = registry.start({
      kind: "conformance",
      summary: "backend.plain spec diff conformance",
      lanes: ["queue"],
      run: async () => ((runs += 1), { report: `attempt ${runs}: the tests do not pass`, details: { passed: false } }),
    });
    const second = registry.start({ kind: "render", summary: "backend.plain fs 2", lanes: ["queue"], run: async () => ((laterRan = true), { report: "built" }) });
    const third = registry.start({ kind: "render", summary: "backend.plain fs 3", lanes: ["queue"], run: async () => ((laterRan = true), { report: "built" }) });

    const done = await registry.wait(first.id);
    expect(runs).toBe(2);
    expect(done.status).toBe("failed");
    expect(done.failedForGood).toBe(true);
    expect(diagnose).toHaveBeenCalledWith(expect.objectContaining({ id: first.id }), ["attempt 1: the tests do not pass", "attempt 2: the tests do not pass"], undefined);
    expect(done.error).toContain("Failed 2 times, so it and every pulse queued behind it have stopped.");
    expect(done.error).toContain("Say where the auth data comes from.");

    // Everything behind it fails without running - pointing at it, with its diagnosis.
    for (const later of [second, third]) {
      const settled = await registry.wait(later.id);
      expect(settled.status).toBe("failed");
      expect(settled.error).toMatch(/^Not run: pulse \S+ ahead of it in the queue \(.+\) failed twice/);
    }
    expect(laterRan).toBe(false);
  });

  it("runs as many jobs at once as it has slots - ten modules that share nothing wait their turn, and every one runs", async () => {
    const registry = createJobRegistry({ maxRunning: 3 });
    let running = 0;
    let most = 0;
    const release: Array<() => void> = [];
    const started = Array.from({ length: 10 }, (_, index) =>
      registry.start({
        kind: "regenerate",
        summary: `module${index}.plain render spec diff`,
        lanes: [`plain_modules/module${index}`],
        run: async () => {
          running += 1;
          most = Math.max(most, running);
          await new Promise<void>((resolve) => release.push(resolve));
          running -= 1;
          return { report: "built" };
        },
      }),
    );
    while (release.length < 3) await new Promise((resolve) => setTimeout(resolve, 2));
    expect(started.filter((job) => registry.get(job.id)!.status === "running")).toHaveLength(3);
    const waiting = registry.get(started[5]!.id)!;
    expect(waiting.status).toBe("queued");
    expect(waiting.stage).toContain("waiting for a free slot - 3 of 3 pulses running at once");
    // A job stopped while it waits for a slot gives its turn up, and never runs.
    registry.stop(started[9]!.id);
    for (let done = 0; done < 9; done += 1) {
      while (release.length === 0) await new Promise((resolve) => setTimeout(resolve, 2));
      release.shift()!();
    }
    for (const job of started) await registry.wait(job.id);
    expect(most).toBe(3);
    expect(started.slice(0, 9).every((job) => registry.get(job.id)!.status === "succeeded")).toBe(true);
    expect(registry.get(started[9]!.id)!.status).toBe("stopped");
  });

  it("failing for good stops only what is queued behind it on its own lanes - a module that shares nothing goes on", async () => {
    const registry = createJobRegistry({ retries: 1, diagnose: async () => undefined });
    const failing = registry.start({ kind: "regenerate", summary: "frontend.plain render spec diff", lanes: ["plain_modules/frontend"], run: async () => ({ report: "no", details: { passed: false } }) });
    const behind = registry.start({ kind: "regenerate", summary: "frontend.plain render spec diff", lanes: ["plain_modules/frontend"], run: async () => ({ report: "built" }) });
    const other = registry.start({ kind: "regenerate", summary: "backend.plain render spec diff", lanes: ["plain_modules/backend"], run: async () => ({ report: "built" }) });
    expect((await registry.wait(failing.id)).failedForGood).toBe(true);
    expect((await registry.wait(behind.id)).status).toBe("failed");
    expect((await registry.wait(other.id)).status).toBe("succeeded");
  });

  it("that passes on its second try goes on as if it had passed the first time - and one that throws is retried the same way", async () => {
    let runs = 0;
    const registry = createJobRegistry({ retries: 1 });
    const flaky = registry.start({ kind: "render", summary: "app fs 1", run: async () => { runs += 1; if (runs === 1) throw new Error("provider down"); return { report: "built", details: { passed: true } }; } });
    const done = await registry.wait(flaky.id);
    expect(done.status).toBe("succeeded");
    expect(runs).toBe(2);
    expect(done.transcript.some((entry) => entry.kind === "stage" && entry.text.includes("trying it once more"))).toBe(true);
  });

  it("without retries - a registry that does not ask for them - is reported and the queue goes on", async () => {
    const plain = createJobRegistry();
    let ran = false;
    const failing = plain.start({ kind: "render", summary: "a", lanes: ["q"], run: async () => ({ report: "no", details: { passed: false } }) });
    const next = plain.start({ kind: "render", summary: "b", lanes: ["q"], run: async () => ((ran = true), { report: "yes" }) });
    expect((await plain.wait(failing.id)).status).toBe("succeeded");
    expect((await plain.wait(next.id)).status).toBe("succeeded");
    expect(ran).toBe(true);
  });
});

describe("a job that stops on its testing script", () => {
  const fixedIt: ScriptRepair = { files: ["test_scripts/run_conformance_tests_python.sh"], wrong: "isort takes no --isolated", change: "took --isolated off the isort line" };
  const scriptsFault = { text: "What happened: isort refused --isolated.\nTo fix - in the project's testing scripts:\n  1. Take --isolated off.", testingScript: true };

  it("has the script repaired where the registry repairs them, and runs again - nothing queued behind it fails", async () => {
    let fixed = false;
    let runs = 0;
    let laterRan = false;
    const repair = vi.fn(async (_job: Job, _fault: ScriptFault, _moduleDir?: string) => ((fixed = true), fixedIt));
    const registry = createJobRegistry({ retries: 1, diagnose: async () => scriptsFault, repair });
    const first = registry.start({
      kind: "conformance",
      summary: "source.plain spec diff conformance",
      lanes: ["/project/plain_modules/source"],
      run: async () => ((runs += 1), fixed ? { report: "landed", details: { passed: true, landed: true } } : { report: "exit 80: isort: error: unrecognized arguments: --isolated", details: { passed: false } }),
    });
    const behind = registry.start({ kind: "render", summary: "source.plain fs 8", lanes: ["/project/plain_modules/source"], run: async () => ((laterRan = true), { report: "built" }) });

    const done = await registry.wait(first.id);
    expect(runs).toBe(3);
    expect(done.status).toBe("succeeded");
    expect(done.failedForGood).toBeUndefined();
    expect(done.diagnosis).toBeUndefined();
    expect(done.repairs).toEqual([fixedIt]);
    // Told what the diagnosis found and how the last attempt ended, with the module it works in.
    const [, fault, moduleDir] = repair.mock.calls[0]!;
    expect(fault.why).toContain("Take --isolated off.");
    expect(fault.why).toContain("unrecognized arguments: --isolated");
    expect(moduleDir).toBe("/project/plain_modules/source");
    expect(done.transcript.some((entry) => entry.kind === "stage" && entry.text.includes("repaired test_scripts/run_conformance_tests_python.sh: isort takes no --isolated - running the pulse again"))).toBe(true);
    expect((await registry.wait(behind.id)).status).toBe("succeeded");
    expect(laterRan).toBe(true);
  });

  it("has a script the debugger found at fault repaired at once - no second try and no diagnosis first", async () => {
    let runs = 0;
    const diagnose = vi.fn(async () => undefined);
    const repair = vi.fn(async () => fixedIt);
    const registry = createJobRegistry({ retries: 1, diagnose, repair });
    const job = registry.start({
      kind: "conformance",
      summary: "source.plain spec diff conformance",
      run: async () => {
        runs += 1;
        if (runs === 1) throw scriptFaultError("script", { moduleName: "source", script: "/project/test_scripts/run_conformance_tests_python.sh", kind: "conformance", reason: "isort takes no --isolated", fix: "take it off" });
        return { report: "landed", details: { passed: true, landed: true } };
      },
    });

    const done = await registry.wait(job.id);
    expect(done.status).toBe("succeeded");
    expect(runs).toBe(2);
    expect(diagnose).not.toHaveBeenCalled();
    expect(repair).toHaveBeenCalledWith(expect.objectContaining({ id: job.id }), expect.objectContaining({ kind: "conformance", script: "/project/test_scripts/run_conformance_tests_python.sh" }), undefined);
  });

  it("fails for good, as before, when the script was not repaired", async () => {
    const registry = createJobRegistry({ retries: 1, diagnose: async () => scriptsFault, repair: async () => undefined });
    const job = registry.start({ kind: "conformance", summary: "source.plain spec diff conformance", run: async () => ({ report: "exit 80", details: { passed: false } }) });
    const done = await registry.wait(job.id);
    expect(done.status).toBe("failed");
    expect(done.failedForGood).toBe(true);
    expect(done.error).toContain("Take --isolated off.");
    expect(done.repairs).toBeUndefined();
  });

  it(`is repaired at most ${SCRIPT_REPAIRS} times - a script still at fault after that fails the pulse for good`, async () => {
    let runs = 0;
    const repair = vi.fn(async () => fixedIt);
    const registry = createJobRegistry({ retries: 1, diagnose: async () => scriptsFault, repair });
    const job = registry.start({ kind: "conformance", summary: "source.plain spec diff conformance", run: async () => ((runs += 1), { report: "exit 80", details: { passed: false } }) });
    const done = await registry.wait(job.id);
    expect(repair).toHaveBeenCalledTimes(SCRIPT_REPAIRS);
    // Each repair gives the pulse its tries again: once, and once more.
    expect(runs).toBe(2 * (SCRIPT_REPAIRS + 1));
    expect(done.status).toBe("failed");
    expect(done.repairs).toHaveLength(SCRIPT_REPAIRS);
    expect(done.error).toContain("Failed 2 times");
  });

  it("is not repaired where the registry repairs nothing - a session with a front end, whose sentinel or chat fixes it", async () => {
    let runs = 0;
    const registry = createJobRegistry({ retries: 1, diagnose: async () => scriptsFault });
    const job = registry.start({ kind: "conformance", summary: "source.plain spec diff conformance", run: async () => ((runs += 1), { report: "exit 80", details: { passed: false } }) });
    const done = await registry.wait(job.id);
    expect(runs).toBe(2);
    expect(done.status).toBe("failed");
    expect(done.error).toContain("Take --isolated off.");
  });
});

describe("the time to first regeneration", () => {
  const job = (over: Partial<Job>): Job => ({ kind: "regenerate", status: "running", queuedAt: 1000, startedAt: 1000, ...over }) as Job;

  it("is how soon the first code pulse queued since then started, and how soon the first landed", () => {
    const jobs = [
      job({ queuedAt: 100, startedAt: 100, status: "succeeded", finishedAt: 400, details: { landed: true } }),
      job({ queuedAt: 1500, startedAt: 2000, status: "succeeded", finishedAt: 9000, details: { landed: true } }),
      job({ queuedAt: 1600, startedAt: 9000, status: "succeeded", finishedAt: 12000, details: { landed: true } }),
    ];
    expect(firstRegeneration(jobs, 1000)).toEqual({ started: 1000, landed: 8000 });
  });

  it("counts no conformance pulse, none still queued, and none that did not land", () => {
    const jobs = [
      job({ kind: "conformance", queuedAt: 1100, startedAt: 1100 }),
      job({ status: "queued", queuedAt: 1200, startedAt: 1200 }),
      job({ queuedAt: 1300, startedAt: 1500, status: "succeeded", finishedAt: 3000, details: { landed: false } }),
    ];
    expect(firstRegeneration(jobs, 1000)).toEqual({ started: 500 });
  });

  it("is nothing before a pulse has started", () => {
    expect(firstRegeneration([], 1000)).toEqual({});
  });
});
