import { describe, expect, it, vi } from "vitest";
import { reportStage, reportTranscript } from "../../src/context/activity.ts";
import { createJobRegistry, describeJob, firstRegeneration, SCRIPT_REPAIRS, shouldWait, type Job } from "../../src/pulses/jobs.ts";
import { EnvironmentError, scriptFaultError } from "../../src/sandbox/environment-error.ts";
import type { ScriptFault, ScriptRepair } from "../../src/healing/script-repair.ts";
import { MissingBaseFolderError } from "../../src/project/base-folder-config.ts";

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
  it("drains down to a reduced limit before granting the next slot", async () => {
    const jobs = createJobRegistry({ maxRunning: 3 });
    const started: number[] = [];
    const release: Array<() => void> = [];
    const pulses = [0, 1, 2, 3].map((index) => {
      const wait = new Promise<void>((resolve) => release.push(resolve));
      return jobs.start({
        kind: "regenerate",
        summary: String(index),
        run: async () => {
          started.push(index);
          await wait;
          return outcome("done");
        },
      });
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(started).toEqual([0, 1, 2]);
    jobs.setMaxRunning(1);
    for (const index of [0, 1, 2, 3]) {
      release[index]!();
      await jobs.wait(pulses[index]!.id);
      if (index < 2) expect(started).toEqual([0, 1, 2]);
    }
    expect(started).toEqual([0, 1, 2, 3]);
  });

  it("joins reply fragments within a stage and keeps a new stage separate", async () => {
    const registry = createJobRegistry();
    const job = registry.start({
      kind: "regenerate",
      summary: "demo",
      run: async () => {
        reportTranscript({ kind: "text", text: "first " });
        reportTranscript({ kind: "text", text: "reply" });
        reportStage("checking");
        reportTranscript({ kind: "text", text: "second" });
        return outcome("done");
      },
    });
    const finished = await registry.wait(job.id);
    expect(finished.transcript.map((entry) => entry.text)).toEqual(["first reply", "checking", "second"]);
  });
  it("releases the only slot after a failure and skips a stopped waiter", async () => {
    const registry = createJobRegistry({ maxRunning: 1 });
    const ran: string[] = [];
    const start = (summary: string) =>
      registry.start({
        kind: "regenerate",
        summary,
        run: async () => {
          ran.push(summary);
          if (summary === "bad") throw new Error("broken");
          return outcome(summary);
        },
      });
    const bad = start("bad"),
      stopped = start("skip"),
      last = start("last");
    registry.stop(stopped.id);
    expect((await registry.wait(bad.id)).status).toBe("failed");
    expect((await registry.wait(stopped.id)).status).toBe("stopped");
    expect((await registry.wait(last.id)).report).toBe("last");
    expect(ran).toEqual(["bad", "last"]);
  });

  it("holds a lane through a retry and tells the host only the final results", async () => {
    const finished: string[] = [];
    const registry = createJobRegistry({
      retries: 1,
      onFinish: (job) => {
        finished.push(job.summary);
      },
    });
    const order: string[] = [];
    const first = registry.start({
      kind: "regenerate",
      lanes: ["app"],
      summary: "first",
      run: async () => {
        order.push("attempt");
        if (order.length === 1) throw new Error("temporary");
        return outcome("ok");
      },
    });
    const next = registry.start({
      kind: "regenerate",
      lanes: ["app"],
      summary: "next",
      run: async () => {
        order.push("next");
        return outcome("done");
      },
    });
    await registry.wait(next.id);
    expect(registry.get(first.id)?.status).toBe("succeeded");
    expect(order).toEqual(["attempt", "attempt", "next"]);
    expect(finished).toEqual(["first", "next"]);
  });

  it("returns immediately while the work continues", async () => {
    const registry = createJobRegistry();
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });

    const job = registry.start({
      kind: "regenerate",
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
      kind: "regenerate",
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

    const job = registry.start({ kind: "regenerate", summary: "demo 1", run: async () => outcome("done") });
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

    const job = registry.start({ kind: "regenerate", summary: "demo 1", run: async () => outcome("done") });

    await expect(registry.wait(job.id)).resolves.toMatchObject({ status: "succeeded" });
  });

  it("releases the lane even when reading the finished job's details throws", async () => {
    const registry = createJobRegistry();
    const lanes = ["queue"];
    const job = registry.start({
      kind: "regenerate",
      summary: "first",
      lanes,
      run: async () => ({
        report: "done",
        details: {
          get landed(): boolean {
            throw new Error("cannot read the result");
          },
        },
      }),
    });
    await expect(registry.wait(job.id)).rejects.toThrow("cannot read the result");
    expect(registry.stop(job.id)).toBeUndefined();
    const next = registry.start({ kind: "regenerate", summary: "next", lanes, run: async () => outcome("done") });
    expect(next.waitingOn).toEqual([]);
    await expect(registry.wait(next.id)).resolves.toMatchObject({ status: "succeeded" });
  });

  it("keeps a bounded tail of the streamed output", async () => {
    const registry = createJobRegistry({ tailChars: 10 });
    const job = registry.start({
      kind: "regenerate",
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
    const first = registry.start({ kind: "regenerate", summary: "one", run: async () => outcome("a") });
    await registry.wait(first.id);
    const second = registry.start({ kind: "regenerate", summary: "two", run: async () => outcome("b") });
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
    const diagnose = vi.fn(
      async (_job: unknown, failures: string[]) =>
        `What happened: failed ${failures.length} times.\nTo fix - in the memento:\n  1. Say where the auth data comes from.`,
    );
    const registry = createJobRegistry({ retries: 1, diagnose });
    const first = registry.start({
      kind: "conformance",
      summary: "backend.plain ***plain diff conformance",
      lanes: ["queue"],
      run: async () => ((runs += 1), { report: `attempt ${runs}: the tests do not pass`, details: { passed: false } }),
    });
    const second = registry.start({
      kind: "regenerate",
      summary: "backend.plain fs 2",
      lanes: ["queue"],
      run: async () => ((laterRan = true), { report: "built" }),
    });
    const third = registry.start({
      kind: "regenerate",
      summary: "backend.plain fs 3",
      lanes: ["queue"],
      run: async () => ((laterRan = true), { report: "built" }),
    });

    const done = await registry.wait(first.id);
    expect(runs).toBe(2);
    expect(done.status).toBe("failed");
    expect(done.failedForGood).toBe(true);
    expect(diagnose).toHaveBeenCalledWith(
      expect.objectContaining({ id: first.id }),
      ["attempt 1: the tests do not pass", "attempt 2: the tests do not pass"],
      undefined,
    );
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
        summary: `module${index}.plain regenerate ***plain diff`,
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
    const failing = registry.start({
      kind: "regenerate",
      summary: "frontend.plain regenerate ***plain diff",
      lanes: ["plain_modules/frontend"],
      run: async () => ({ report: "no", details: { passed: false } }),
    });
    const behind = registry.start({
      kind: "regenerate",
      summary: "frontend.plain regenerate ***plain diff",
      lanes: ["plain_modules/frontend"],
      run: async () => ({ report: "built" }),
    });
    const other = registry.start({
      kind: "regenerate",
      summary: "backend.plain regenerate ***plain diff",
      lanes: ["plain_modules/backend"],
      run: async () => ({ report: "built" }),
    });
    expect((await registry.wait(failing.id)).failedForGood).toBe(true);
    expect((await registry.wait(behind.id)).status).toBe("failed");
    expect((await registry.wait(other.id)).status).toBe("succeeded");
  });

  it("that passes on its second try goes on as if it had passed the first time - and one that throws is retried the same way", async () => {
    let runs = 0;
    const registry = createJobRegistry({ retries: 1 });
    const flaky = registry.start({
      kind: "regenerate",
      summary: "app fs 1",
      run: async () => {
        runs += 1;
        if (runs === 1) throw new Error("provider down");
        return { report: "built", details: { passed: true } };
      },
    });
    const done = await registry.wait(flaky.id);
    expect(done.status).toBe("succeeded");
    expect(runs).toBe(2);
    expect(done.transcript.some((entry) => entry.kind === "stage" && entry.text.includes("trying it once more"))).toBe(true);
  });

  it("without retries - a registry that does not ask for them - is reported and the queue goes on", async () => {
    const plain = createJobRegistry();
    let ran = false;
    const failing = plain.start({ kind: "regenerate", summary: "a", lanes: ["q"], run: async () => ({ report: "no", details: { passed: false } }) });
    const next = plain.start({ kind: "regenerate", summary: "b", lanes: ["q"], run: async () => ((ran = true), { report: "yes" }) });
    expect((await plain.wait(failing.id)).status).toBe("succeeded");
    expect((await plain.wait(next.id)).status).toBe("succeeded");
    expect(ran).toBe(true);
  });
});

describe("a job that fails on its testing script", () => {
  const fixedIt: ScriptRepair = {
    files: ["test_scripts/run_conformance_tests_python.sh"],
    wrong: "isort takes no --isolated",
    change: "took --isolated off the isort line",
  };
  const diagnosis = "What happened: the static checks failed on every run.\nTo fix - in the code:\n  1. Sort the imports.";

  it("starts a fresh retry budget after a repair at diagnosis but keeps the repair limit across attempts", async () => {
    const history: string[][] = [];
    const faults: string[] = [];
    const registry = createJobRegistry({
      retries: 1,
      diagnose: async (_job, failures) => {
        history.push([...failures]);
        return diagnosis;
      },
      repair: async (_job, fault) => {
        faults.push(fault.why);
        return faults.length === 2 ? fixedIt : undefined;
      },
    });
    let runs = 0;
    const job = registry.start({ kind: "regenerate", summary: "app", run: async () => ({ report: `failure ${++runs}`, details: { passed: false } }) });
    const done = await registry.wait(job.id);
    expect(history).toEqual([
      ["failure 1", "failure 2"],
      ["failure 3", "failure 4"],
    ]);
    expect(faults).toEqual(["failure 1", `${diagnosis}\n\nThe last attempt ended with:\nfailure 2`]);
    expect(done).toMatchObject({ status: "failed", failedForGood: true, repairs: [fixedIt] });
    expect(done.error).toContain("failure 4");
  });

  it("has its testing scripts looked at as it fails, before it is tried again - repaired, it runs again, and nothing queued behind it fails", async () => {
    let fixed = false;
    let runs = 0;
    let laterRan = false;
    const diagnose = vi.fn(async () => diagnosis);
    const repair = vi.fn(async (_job: Job, _fault: ScriptFault, _moduleDir?: string) => ((fixed = true), fixedIt));
    const registry = createJobRegistry({ retries: 1, diagnose, repair });
    const first = registry.start({
      kind: "conformance",
      summary: "source.plain ***plain diff conformance",
      lanes: ["/project/plain_modules/source"],
      run: async () => (
        (runs += 1),
        fixed
          ? { report: "landed", details: { passed: true, landed: true } }
          : {
              report: "Stopped at the memento change in source: 2 fixes in a row changed nothing\nexit 80: isort: error: unrecognized arguments: --isolated",
              details: { passed: false },
            }
      ),
    });
    const behind = registry.start({
      kind: "regenerate",
      summary: "source.plain fs 8",
      lanes: ["/project/plain_modules/source"],
      run: async () => ((laterRan = true), { report: "built" }),
    });

    const done = await registry.wait(first.id);
    expect(runs).toBe(2);
    expect(done.status).toBe("succeeded");
    expect(done.failedForGood).toBeUndefined();
    expect(diagnose).not.toHaveBeenCalled();
    expect(done.repairs).toEqual([fixedIt]);
    // Told how it failed, whatever it failed on, with the module it works in.
    const [, fault, moduleDir] = repair.mock.calls[0]!;
    expect(fault.why).toContain("2 fixes in a row changed nothing");
    expect(fault.why).toContain("unrecognized arguments: --isolated");
    expect(moduleDir).toBe("/project/plain_modules/source");
    const stages = done.transcript.filter((entry) => entry.kind === "stage").map((entry) => entry.text);
    expect(stages).toContain(`the pulse failed - checking whether its testing scripts are at fault (1 of ${SCRIPT_REPAIRS})`);
    expect(stages).toContain("repaired test_scripts/run_conformance_tests_python.sh: isort takes no --isolated - running the pulse again");
    expect((await registry.wait(behind.id)).status).toBe("succeeded");
    expect(laterRan).toBe(true);
  });

  it("is tried again, then diagnosed, as before when its scripts are not at fault - the diagnosis goes to the second look", async () => {
    let runs = 0;
    const repair = vi.fn(async (_job: Job, _fault: ScriptFault) => undefined);
    const registry = createJobRegistry({ retries: 1, diagnose: async () => diagnosis, repair });
    const job = registry.start({
      kind: "conformance",
      summary: "source.plain ***plain diff conformance",
      run: async () => ((runs += 1), { report: `exit 1: attempt ${runs}`, details: { passed: false } }),
    });
    const done = await registry.wait(job.id);
    expect(runs).toBe(2);
    expect(done.status).toBe("failed");
    expect(done.failedForGood).toBe(true);
    expect(done.error).toContain("Sort the imports.");
    expect(done.repairs).toBeUndefined();
    expect(repair).toHaveBeenCalledTimes(2);
    expect(repair.mock.calls[0]![1].why).toBe("exit 1: attempt 1");
    expect(repair.mock.calls[1]![1].why).toContain("Sort the imports.");
    expect(repair.mock.calls[1]![1].why).toContain("The last attempt ended with:\nexit 1: attempt 2");
    expect(
      done.transcript.some((entry) => entry.kind === "stage" && entry.text === "the testing scripts are not at fault, or were not repaired - going on"),
    ).toBe(true);
  });

  it("fails for good at once on a base folder that is not there - no second try, no repair, no diagnosis", async () => {
    let runs = 0;
    const diagnose = vi.fn(async () => diagnosis);
    const repair = vi.fn(async () => fixedIt);
    let laterRan = false;
    const registry = createJobRegistry({ retries: 1, diagnose, repair });
    const job = registry.start({
      kind: "regenerate",
      summary: "app.plain fs 1",
      lanes: ["/project/plain_modules/app"],
      run: async () => {
        runs += 1;
        throw new MissingBaseFolderError("app", "base", "/project/base");
      },
    });
    const behind = registry.start({
      kind: "regenerate",
      summary: "app.plain fs 2",
      lanes: ["/project/plain_modules/app"],
      run: async () => ((laterRan = true), { report: "built" }),
    });
    const done = await registry.wait(job.id);
    expect(runs).toBe(1);
    expect(done.status).toBe("failed");
    expect(done.failedForGood).toBe(true);
    expect(done.error).toContain("Stopped before building app: its codebase is to start from the base folder base");
    expect(repair).not.toHaveBeenCalled();
    expect(diagnose).not.toHaveBeenCalled();
    expect((await registry.wait(behind.id)).status).toBe("failed");
    expect(laterRan).toBe(false);
  });

  it("is tried again when the model provider failed, then fails for good - its scripts never looked at, and no diagnosis", async () => {
    let runs = 0;
    const diagnose = vi.fn(async () => diagnosis);
    const repair = vi.fn(async () => fixedIt);
    const registry = createJobRegistry({ retries: 1, diagnose, repair });
    const providerDown = () =>
      Object.assign(
        new Error(
          "global.anthropic.claude-haiku-5-5: The pending stream has been canceled (caused by: getaddrinfo ENOTFOUND bedrock-runtime.eu-central-1.amazonaws.com)",
        ),
        { name: "ProviderError" },
      );
    const job = registry.start({
      kind: "regenerate",
      summary: "tally.plain fs 1",
      lanes: ["/project/plain_modules/tally"],
      run: async () => {
        runs += 1;
        throw providerDown();
      },
    });
    const done = await registry.wait(job.id);
    expect(runs).toBe(2);
    expect(done.status).toBe("failed");
    expect(done.failedForGood).toBe(true);
    expect(done.error).toMatch(/^The model provider failed 2 times, so the pulse and every pulse queued behind it have stopped/);
    expect(done.error).toContain("getaddrinfo ENOTFOUND");
    expect(repair).not.toHaveBeenCalled();
    expect(diagnose).not.toHaveBeenCalled();
  });

  it("goes on as any failure when the provider failed once and the work then failed on its own", async () => {
    let runs = 0;
    const repair = vi.fn(async (_job: Job, _fault: ScriptFault) => undefined);
    const registry = createJobRegistry({ retries: 1, diagnose: async () => diagnosis, repair });
    const job = registry.start({
      kind: "regenerate",
      summary: "tally.plain fs 1",
      run: async () => {
        runs += 1;
        if (runs === 1) throw Object.assign(new Error("model: fetch failed"), { name: "ProviderError" });
        return { report: "exit 1: the tests fail", details: { passed: false } };
      },
    });
    const done = await registry.wait(job.id);
    expect(done.status).toBe("failed");
    expect(done.error).toContain("Sort the imports.");
    expect(repair).toHaveBeenCalledTimes(1);
  });

  it("has a script the debugger found at fault repaired at once - no second try and no diagnosis first", async () => {
    let runs = 0;
    const diagnose = vi.fn(async () => undefined);
    const repair = vi.fn(async () => fixedIt);
    const registry = createJobRegistry({ retries: 1, diagnose, repair });
    const job = registry.start({
      kind: "conformance",
      summary: "source.plain ***plain diff conformance",
      run: async () => {
        runs += 1;
        if (runs === 1)
          throw scriptFaultError("script", {
            moduleName: "source",
            script: "/project/test_scripts/run_conformance_tests_python.sh",
            kind: "conformance",
            reason: "isort takes no --isolated",
            fix: "take it off",
          });
        return { report: "landed", details: { passed: true, landed: true } };
      },
    });

    const done = await registry.wait(job.id);
    expect(done.status).toBe("succeeded");
    expect(runs).toBe(2);
    expect(diagnose).not.toHaveBeenCalled();
    expect(repair).toHaveBeenCalledWith(
      expect.objectContaining({ id: job.id }),
      expect.objectContaining({ kind: "conformance", script: "/project/test_scripts/run_conformance_tests_python.sh" }),
      undefined,
    );
    expect(
      done.transcript.some((entry) => entry.kind === "stage" && entry.text === `the testing script is at fault - repairing it (1 of ${SCRIPT_REPAIRS})`),
    ).toBe(true);
  });

  it("has its scripts looked at when its agent says the machine lacks something - with the harness's own run of the script, which did not show it, as an isort flag reported as an isort missing", async () => {
    let runs = 0;
    const repair = vi.fn(async () => fixedIt);
    const registry = createJobRegistry({ retries: 1, diagnose: vi.fn(async () => undefined), repair });
    const script = "/project/test_scripts/run_conformance_tests_python.sh";
    const job = registry.start({
      kind: "conformance",
      summary: "source.plain ***plain diff conformance",
      run: async () => {
        runs += 1;
        if (runs === 1) {
          throw new EnvironmentError({
            moduleName: "source",
            missing: "an isort that accepts the `--isolated` flag",
            neededBy: "the isort static check of the conformance tests",
            source: "agent",
            scriptRun: {
              kind: "conformance",
              path: script,
              exitCode: 80,
              output: "python -m isort: error: unrecognized arguments: --isolated\nStatic checks: FAILED",
            },
          });
        }
        return { report: "landed", details: { passed: true, landed: true } };
      },
    });

    const done = await registry.wait(job.id);
    expect(done.status).toBe("succeeded");
    expect(runs).toBe(2);
    const [, fault] = repair.mock.calls[0] as unknown as [Job, ScriptFault];
    expect(fault).toMatchObject({ kind: "conformance", script });
    expect(fault.why).toContain("the environment lacks an isort that accepts the `--isolated` flag");
    expect(fault.why).toContain("it exited 80, not for want of a toolchain:\npython -m isort: error: unrecognized arguments: --isolated");
    expect(
      done.transcript.some(
        (entry) =>
          entry.kind === "stage" &&
          entry.text === `the pulse stopped on its environment - checking whether its testing scripts are at fault (1 of ${SCRIPT_REPAIRS})`,
      ),
    ).toBe(true);
  });

  it("stops as before on what the machine lacks when its scripts are not at fault - the agent's reason goes to the person as it is", async () => {
    let runs = 0;
    const repair = vi.fn(async () => undefined);
    const registry = createJobRegistry({ retries: 1, repair });
    const job = registry.start({
      kind: "regenerate",
      summary: "d365 fs 1",
      run: async () => ((runs += 1), Promise.reject(new EnvironmentError({ moduleName: "d365", missing: "JDK 21", neededBy: "mvn test", source: "agent" }))),
    });
    const done = await registry.wait(job.id);
    expect(runs).toBe(1);
    expect(repair).toHaveBeenCalledTimes(1);
    expect(done.status).toBe("failed");
    expect(done.error).toMatch(/^\*\*d365 stopped: the environment lacks JDK 21\.\*\*/);
  });

  it(`has its scripts repaired at most ${SCRIPT_REPAIRS} times - one still failing after that is tried again and fails for good`, async () => {
    let runs = 0;
    const repair = vi.fn(async () => fixedIt);
    const registry = createJobRegistry({ retries: 1, diagnose: async () => diagnosis, repair });
    const job = registry.start({
      kind: "conformance",
      summary: "source.plain ***plain diff conformance",
      run: async () => ((runs += 1), { report: "exit 80", details: { passed: false } }),
    });
    const done = await registry.wait(job.id);
    expect(repair).toHaveBeenCalledTimes(SCRIPT_REPAIRS);
    // Each repair runs it again from its start; past the last, its one more try.
    expect(runs).toBe(SCRIPT_REPAIRS + 2);
    expect(done.status).toBe("failed");
    expect(done.repairs).toHaveLength(SCRIPT_REPAIRS);
    expect(done.error).toContain("Failed 2 times");
  });

  it("is not repaired where the registry repairs nothing - a session with a front end, whose sentinel or chat fixes it", async () => {
    let runs = 0;
    const registry = createJobRegistry({ retries: 1, diagnose: async () => diagnosis });
    const job = registry.start({
      kind: "conformance",
      summary: "source.plain ***plain diff conformance",
      run: async () => ((runs += 1), { report: "exit 80", details: { passed: false } }),
    });
    const done = await registry.wait(job.id);
    expect(runs).toBe(2);
    expect(done.status).toBe("failed");
    expect(done.error).toContain("Sort the imports.");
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
