/**
 * Unit tests for checks.ts: checkNode, MARK, verdictOf, and describeChecks.
 * Covers system:node-support (checkNode) and system:report-checks.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MARK, checkNode, describeChecks, verdictOf } from "../../src/system/checks.ts";

describe("system:node-support checkNode", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns an ok Check on supported Node", () => {
    const res = checkNode();
    expect(res.name).toBe("Node");
    expect(res.level).toBe("ok");
    expect(res.detail).toBe(process.versions.node);
  });

  it("returns a missing Check with minimum and fix when Node is below 22.19", () => {
    vi.spyOn(process.versions, "node", "get").mockReturnValue("22.18.0");
    const res = checkNode();
    expect(res).toEqual({
      level: "missing",
      name: "Node",
      detail: "22.18.0 - turri needs 22.19 or newer",
      fix: "install a newer Node (https://nodejs.org, or `brew install node`)",
    });
  });
});

describe("system:report-checks", () => {
  it("maps each level to its mark", () => {
    expect(MARK).toEqual({ ok: "✓", missing: "✗", limited: "!", info: "·" });
  });

  it("computes verdictOf for empty, ok, limited, and missing checks", () => {
    expect(verdictOf([])).toEqual({ ready: true, limited: false, text: "Ready." });
    expect(verdictOf([{ level: "ok", name: "A", detail: "1" }])).toEqual({
      ready: true,
      limited: false,
      text: "Ready.",
    });
    expect(verdictOf([{ level: "limited", name: "A", detail: "1" }])).toEqual({
      ready: true,
      limited: true,
      text: "Ready, with limits (! above).",
    });
    expect(verdictOf([{ level: "missing", name: "A", detail: "1" }])).toEqual({
      ready: false,
      limited: false,
      text: "Not ready: 1 thing to fix (✗ above).",
    });
    expect(
      verdictOf([
        { level: "missing", name: "A", detail: "1" },
        { level: "missing", name: "B", detail: "2" },
        { level: "limited", name: "C", detail: "3" },
      ]),
    ).toEqual({
      ready: false,
      limited: false,
      text: "Not ready: 2 things to fix (✗ above).",
    });
  });

  it("formats checks with extra lines, non-ok fixes, and verdict", () => {
    const out = describeChecks([
      { level: "ok", name: "Node", detail: "22.19.0", fix: "ignored" },
      { level: "limited", name: "Shell", detail: "slow", more: ["extra line"], fix: "tune" },
    ]);
    expect(out).toBe("✓ Node: 22.19.0\n! Shell: slow\n    extra line\n    → tune\n\nReady, with limits (! above).");
    expect(describeChecks([])).toBe("\n\nReady.");
  });
});
