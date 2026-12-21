import { describe, expect, it, vi } from "vitest";
import { failureTracker } from "../../src/conformance/suite-failures.ts";

describe("when a failing suite needs a debugger", () => {
  it("counts intermittent failures separately and starts every count afresh after the debugger", () => {
    const tracker = failureTracker();
    const loop = { stuck: false, failing: 0, reset: vi.fn() };
    const fail = (signature: string) => tracker.failed(signature, false, loop);
    for (const signature of ["a", "b", "a", "b"]) expect(fail(signature).kind).toBe("repair");
    expect(fail("a")).toMatchObject({ kind: "debug", times: 3 });
    expect(fail("b").kind).toBe("repair");
    expect(fail("b").kind).toBe("repair");
    expect(fail("b")).toEqual({ kind: "stop", times: 3 });
    expect(loop.reset).toHaveBeenCalledOnce();
  });

  it("uses the agent's own run count when it circles, then gives a later timeout no second debugger", () => {
    const tracker = failureTracker();
    const loop = { stuck: true, failing: 7, reset: vi.fn() };
    expect(tracker.failed("a", false, loop)).toMatchObject({ kind: "debug", circling: true, times: 7 });
    expect(tracker.failed("timeout", true, { ...loop, stuck: false })).toEqual({ kind: "repair" });
    expect(loop.reset).toHaveBeenCalledOnce();
  });

  it("ignores a conflict turn between idle fixes but clears the streak after a change or a passing suite", () => {
    const tracker = failureTracker();
    expect(tracker.repaired("idle")).toBe(false);
    expect(tracker.repaired("changed")).toBe(false);
    expect(tracker.repaired("idle")).toBe(false);
    tracker.passed();
    expect(tracker.repaired("idle")).toBe(false);
    expect(tracker.repaired("conflict")).toBe(false);
    expect(tracker.repaired("idle")).toBe(true);
  });
});
