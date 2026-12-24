import { describe, expect, it } from "vitest";
import { describeChecks, MARK, verdictOf, type Check } from "../../src/system/checks.ts";

describe("report-checks", () => {
  it("uses the exact level marks", () => {
    expect(MARK).toEqual({ ok: "✓", missing: "✗", limited: "!", info: "·" });
  });

  it("computes verdicts with missing winning over limited", () => {
    expect(verdictOf([])).toEqual({ ready: true, limited: false, text: "Ready." });
    expect(verdictOf([{ level: "ok", name: "Node", detail: "22.19.0" }])).toEqual({ ready: true, limited: false, text: "Ready." });
    expect(verdictOf([{ level: "info", name: "Mode", detail: "local" }])).toEqual({ ready: true, limited: false, text: "Ready." });
    expect(verdictOf([{ level: "limited", name: "Shell", detail: "slow" }])).toEqual({
      ready: true,
      limited: true,
      text: "Ready, with limits (! above).",
    });
    expect(
      verdictOf([
        { level: "limited", name: "Shell", detail: "slow" },
        { level: "missing", name: "Git", detail: "absent", fix: "install" },
      ]),
    ).toEqual({
      ready: false,
      limited: false,
      text: "Not ready: 1 thing to fix (✗ above).",
    });
    expect(
      verdictOf([
        { level: "missing", name: "Git", detail: "absent" },
        { level: "missing", name: "Node", detail: "old" },
      ]),
    ).toEqual({
      ready: false,
      limited: false,
      text: "Not ready: 2 things to fix (✗ above).",
    });
  });

  it("formats checks in input order with indented extras, non-ok fixes and verdict", () => {
    const checks: Check[] = [
      { level: "ok", name: "Node", detail: "22.19.0", more: ["extra line"], fix: "ignored on ok" },
      { level: "info", name: "Cache", detail: "empty", fix: "warm it" },
      { level: "limited", name: "Shell", detail: "slow", fix: "" },
      { level: "missing", name: "Git", detail: "absent", more: ["line 1", "line 2"], fix: "install" },
    ];
    expect(describeChecks(checks)).toBe(
      [
        "✓ Node: 22.19.0",
        "    extra line",
        "· Cache: empty",
        "    → warm it",
        "! Shell: slow",
        "✗ Git: absent",
        "    line 1",
        "    line 2",
        "    → install",
        "",
        "Not ready: 1 thing to fix (✗ above).",
      ].join("\n"),
    );
  });

  it("keeps two leading line feeds for empty checks", () => {
    expect(describeChecks([])).toBe("\n\nReady.");
  });
});
