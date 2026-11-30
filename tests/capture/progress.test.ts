import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { activityLine, CAPTURE_PHASES, capturePhases, CaptureTracker, duration, workOf, type CaptureStatus } from "../../src/capture/progress.ts";

const ROOT = join(sep, "home", "node", "shorty");

function status(over: Partial<CaptureStatus> = {}): CaptureStatus {
  return { root: ROOT, started: 0, stage: "writers", pipeline: "graph", features: { formed: 8, written: 3 }, work: { done: 0, total: 0 }, agents: [], cost: 0, ...over };
}

/** Where a capture is among its phases, as its first line says it (turri's captureStatusLines): the phase, and how far through them. */
function phaseAt(over: Partial<CaptureStatus> = {}): string {
  const { phases, current } = capturePhases(status(over));
  return `${phases[current]}, phase ${current + 1} of ${phases.length}`;
}

describe("a capture's status", () => {
  it("puts each step in its phase, and says how far through the seven phases it is", () => {
    expect(CAPTURE_PHASES).toEqual(["sort", "cards", "overview", "features", "writers", "per module", "files"]);
    expect(phaseAt()).toBe("writers, phase 5 of 7");
    expect(phaseAt({ stage: "edges" })).toBe("cards, phase 2 of 7");
    expect(phaseAt({ stage: "checkpoint-a" })).toBe("overview, phase 3 of 7");
    expect(phaseAt({ stage: "checkpoint-b" })).toBe("features, phase 4 of 7");
    expect(phaseAt({ stage: "per-module" })).toBe("per module, phase 6 of 7");
    expect(phaseAt({ stage: "files" })).toBe("files, phase 7 of 7");
  });

  it("counts the phase's work for its strip - the features written, the writers at work - and none while its stage is not counted", () => {
    expect(workOf(status({ agents: [{ label: "writer add", since: 0 }] }))).toEqual({ total: 8, done: 3, running: 1 });
    expect(workOf(status({ stage: "overview" }))).toBeUndefined();
  });

  it("says a tool call without the agent's role, the model's time or the codebase's own folder", () => {
    expect(activityLine(`(capture) ○ read ${join(ROOT, "app", "main.py")}   (model 3.2s)`, ROOT)).toBe(`○ read ${join("app", "main.py")}`);
    expect(activityLine("  ✗ read failed", ROOT)).toBe("✗ read failed");
  });

  it("says a duration in seconds, minutes or hours", () => {
    expect([duration(9_400), duration(130_000), duration(3_900_000)]).toEqual(["9s", "2m 10s", "1h 05m"]);
  });

  it("follows each agent from its start to its end, and counts the features formed and written", () => {
    const changes: string[] = [];
    const tracker = new CaptureTracker(ROOT, undefined, (now) => changes.push(`${now.stage} ${now.agents.map((agent) => `${agent.label}:${agent.did ?? ""}`).join(",")}`));
    const agent = tracker.agent("card src", "Write the card of src");
    agent.did("(capture) ○ read pyproject.toml");
    agent.started();
    agent.did("(capture) ○ read pyproject.toml");
    agent.spent(0.5);
    expect(tracker.status.agents).toMatchObject([{ label: "card src", did: "○ read pyproject.toml" }]);
    agent.ended();
    expect(tracker.status.agents).toEqual([]);
    expect(tracker.status.cost).toBe(0.5);
    // What an agent says before it starts, or after it ends, is not shown.
    expect(changes).toEqual(["sort ", "sort card src:", "sort card src:", "sort card src:○ read pyproject.toml", "sort card src:○ read pyproject.toml", "sort "]);

    tracker.counted({ formed: 4, written: 1 });
    expect(tracker.status.features).toEqual({ formed: 4, written: 1 });
    tracker.stage("per-module", 2);
    tracker.worked();
    expect(tracker.status.work).toEqual({ done: 1, total: 2 });
    tracker.stage("files");
    expect(tracker.status.work).toEqual({ done: 0, total: 0 });
  });
});
