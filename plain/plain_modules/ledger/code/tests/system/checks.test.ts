import { afterEach, describe, expect, it } from "vitest";
import { MARK, checkNode, describeChecks, verdictOf, type Check } from "../../src/system/checks.ts";

const originalNodeVersion = process.versions.node;

function setNodeVersion(version: string): void {
  Object.defineProperty(process.versions, "node", { value: version, configurable: true });
}

afterEach(() => {
  setNodeVersion(originalNodeVersion);
});

describe("checkNode", () => {
  it("reports ok for the running supported Node version", () => {
    expect(checkNode()).toEqual({
      level: "ok",
      name: "Node",
      detail: originalNodeVersion,
    });
  });

  it("reports missing with minimum and installation advice for older Node", () => {
    setNodeVersion("22.18.9");
    expect(checkNode()).toEqual({
      level: "missing",
      name: "Node",
      detail: "22.18.9 - turri needs 22.19 or newer",
      fix: "install a newer Node (https://nodejs.org, or `brew install node`)",
    });
  });
});

describe("verdictOf and describeChecks", () => {
  it("uses the exact marks for each level", () => {
    expect(MARK).toEqual({ ok: "✓", missing: "✗", limited: "!", info: "·" });
  });

  it("handles missing winning over limited and singular/plural counts", () => {
    const checks: Check[] = [
      { level: "limited", name: "Shell", detail: "slow" },
      { level: "missing", name: "Git", detail: "absent", fix: "install" },
    ];
    expect(verdictOf(checks)).toEqual({
      ready: false,
      limited: false,
      text: "Not ready: 1 thing to fix (✗ above).",
    });
    expect(describeChecks(checks)).toBe("! Shell: slow\n✗ Git: absent\n    → install\n\nNot ready: 1 thing to fix (✗ above).");

    const twoMissing: Check[] = [
      { level: "missing", name: "A", detail: "no" },
      { level: "missing", name: "B", detail: "no" },
    ];
    expect(verdictOf(twoMissing)).toEqual({
      ready: false,
      limited: false,
      text: "Not ready: 2 things to fix (✗ above).",
    });
  });

  it("handles limited-only, empty, info, extra lines and ok fix suppression", () => {
    expect(verdictOf([{ level: "limited", name: "Shell", detail: "slow" }])).toEqual({
      ready: true,
      limited: true,
      text: "Ready, with limits (! above).",
    });
    expect(verdictOf([])).toEqual({ ready: true, limited: false, text: "Ready." });
    expect(describeChecks([])).toBe("\n\nReady.");

    const detailed: Check[] = [
      { level: "ok", name: "Node", detail: "24.0.0", more: ["extra 1", "extra 2"], fix: "ignored" },
      { level: "info", name: "Tip", detail: "note", fix: "optional" },
      { level: "limited", name: "EmptyFix", detail: "meh", fix: "" },
    ];
    expect(describeChecks(detailed)).toBe(
      "✓ Node: 24.0.0\n    extra 1\n    extra 2\n· Tip: note\n    → optional\n! EmptyFix: meh\n\nReady, with limits (! above).",
    );
  });
});
