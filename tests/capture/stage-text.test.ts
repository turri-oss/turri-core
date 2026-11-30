import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { CAPTURE_PHASES, CAPTURE_STAGES, captureStageText, phaseOf, workOf, type CaptureStatus } from "../../src/capture/progress.ts";

const ROOT = join(sep, "home", "node", "shorty");

function status(over: Partial<CaptureStatus> = {}): CaptureStatus {
  return { root: ROOT, started: 0, stage: "writers", pipeline: "graph", features: { formed: 8, written: 3 }, work: { done: 0, total: 0 }, agents: [], cost: 0, ...over };
}

/** Where the capture is, in words, as a view draws it: with the phase's work as workOf counts it. */
const said = (over: Partial<CaptureStatus>) => {
  const shown = status(over);
  return captureStageText(shown, workOf(shown));
};

describe("a capture's stage in words", () => {
  it("counts the features written and the writers at work on them", () => {
    expect(said({ agents: [{ label: "writer add", since: 0 }, { label: "gap writer gaps-1", since: 0 }, { label: "card x", since: 0 }] })).toBe("3 of 8 features written, 2 at work");
    expect(said({ stage: "sort" })).toBe("sorting the files: captured, carried, evidence or left out");
    expect(said({ stage: "features" })).toBe("forming the features from the interface, along the graph");
  });

  it("says each counted stage's work done, and its words alone while it is not counted", () => {
    expect(said({ stage: "cards", work: { done: 2, total: 5 } })).toBe("2 of 5 cards written");
    expect(said({ stage: "cards", work: { done: 0, total: 1 } })).toBe("0 of 1 card written");
    expect(said({ stage: "per-module", work: { done: 1, total: 3 } })).toBe("1 of 3 modules read, checked against the code and tried on the original");
    expect(said({ stage: "tests", work: { done: 0, total: 2 } })).toBe("linking the original's tests and docs: 0 of 2 done");
    expect(said({ stage: "overview", work: { done: 0, total: 4 } })).toBe("settling the parts, the stack, the rules and the glossary");
    expect(said({ stage: "per-module" })).toBe("reading each module, checking it against the code and trying its scenarios");
  });

  it("puts every step of the graph capture in one of its phases, in their order", () => {
    const phases = CAPTURE_STAGES.map(phaseOf);
    expect(phases).toEqual([...phases].sort((a, b) => a - b));
    expect(new Set(phases).size).toBe(CAPTURE_PHASES.length);
  });
});
