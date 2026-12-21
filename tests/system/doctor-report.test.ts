import { describe, expect, expectTypeOf, it } from "vitest";
import { describeChecks, verdictOf, type Check, type Level } from "../../src/api/system.ts";

// The replaceable part of doctor starts after the host has collected its checks.
// Keep the contract independent of the code that produces the verdict and text.
interface ReportCheck {
  level: "ok" | "missing" | "limited" | "info";
  name: string;
  detail: string;
  more?: string[];
  fix?: string;
}

interface DoctorReport {
  verdictOf(checks: ReportCheck[]): { ready: boolean; limited: boolean; text: string };
  describeChecks(checks: ReportCheck[]): string;
}

expectTypeOf<Level>().toEqualTypeOf<ReportCheck["level"]>();
expectTypeOf<Check>().toEqualTypeOf<ReportCheck>();
expectTypeOf(verdictOf).toEqualTypeOf<DoctorReport["verdictOf"]>();
expectTypeOf(describeChecks).toEqualTypeOf<DoctorReport["describeChecks"]>();

const report: DoctorReport = { verdictOf, describeChecks };

describe("doctor's verdict and plain-text report", () => {
  const ok: ReportCheck = { level: "ok", name: "Node", detail: "available", fix: "install Node" };
  const info: ReportCheck = { level: "info", name: "Project", detail: "none" };
  const limited: ReportCheck = { level: "limited", name: "Network", detail: "offline" };
  const missing: ReportCheck = { level: "missing", name: "Python", detail: "not found" };

  it("keeps the blank separator before a ready verdict even without checks", () => {
    expect(report.verdictOf([])).toStrictEqual({ ready: true, limited: false, text: "Ready." });
    expect(report.describeChecks([])).toBe("\n\nReady.");
  });

  it("hides unnecessary fixes when every check passes", () => {
    expect(report.verdictOf([ok])).toStrictEqual({ ready: true, limited: false, text: "Ready." });
    expect(report.describeChecks([ok])).toBe("✓ Node: available\n\nReady.");
  });

  it("treats information as neutral", () => {
    expect(report.verdictOf([info])).toStrictEqual({ ready: true, limited: false, text: "Ready." });
    expect(report.describeChecks([ok, info])).toBe("✓ Node: available\n· Project: none\n\nReady.");
  });

  it("remains ready with limits and prints a fix only when supplied", () => {
    const checks = [ok, { ...limited, fix: "connect" }, { ...info, fix: "" }];
    expect(report.verdictOf(checks)).toStrictEqual({ ready: true, limited: true, text: "Ready, with limits (! above)." });
    expect(report.describeChecks(checks)).toBe("✓ Node: available\n! Network: offline\n    → connect\n· Project: none\n\nReady, with limits (! above).");
  });

  it("gives a missing requirement priority over a limitation in either order", () => {
    const verdict = { ready: false, limited: false, text: "Not ready: 1 thing to fix (✗ above)." };
    expect(report.verdictOf([limited, missing])).toStrictEqual(verdict);
    expect(report.verdictOf([missing, limited])).toStrictEqual(verdict);
    expect(report.describeChecks([limited, missing])).toBe("! Network: offline\n✗ Python: not found\n\nNot ready: 1 thing to fix (✗ above).");
  });

  it("counts repeated failures separately and keeps details and fixes with their check in the caller's order", () => {
    const checks = [{ ...missing, more: ["searched PATH", "  no match"], fix: "install Python" }, { ...info, more: [], fix: "choose a folder" }, missing, ok];
    const original = structuredClone(checks);
    expect(report.verdictOf(checks)).toStrictEqual({ ready: false, limited: false, text: "Not ready: 2 things to fix (✗ above)." });
    expect(report.describeChecks(checks)).toBe(
      [
        "✗ Python: not found",
        "    searched PATH",
        "      no match",
        "    → install Python",
        "· Project: none",
        "    → choose a folder",
        "✗ Python: not found",
        "✓ Node: available",
        "",
        "Not ready: 2 things to fix (✗ above).",
      ].join("\n"),
    );
    expect(checks).toStrictEqual(original);
  });
});
