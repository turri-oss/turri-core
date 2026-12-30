// Readiness check reporting and Node runtime compatibility check.
import { MIN_NODE, nodeVersionOk } from "./environment.ts";

export type Level = "ok" | "missing" | "limited" | "info";

export interface Check {
  level: Level;
  name: string;
  detail: string;
  /** More about it, a line each, shown under the detail. */
  more?: string[];
  /** What to run or do about it. */
  fix?: string;
}

export const MARK: Record<Level, string> = {
  ok: "✓",
  missing: "✗",
  limited: "!",
  info: "·",
};

/** The first doctor result, available even before the CLI loads pi or asks about providers. */
export function checkNode(): Check {
  const version = process.versions.node;
  if (nodeVersionOk(version)) {
    return { level: "ok", name: "Node", detail: version };
  }
  return {
    level: "missing",
    name: "Node",
    detail: `${version} - turri needs ${MIN_NODE[0]}.${MIN_NODE[1]} or newer`,
    fix: "install a newer Node (https://nodejs.org, or `brew install node`)",
  };
}

/** What the checks add up to: whether turri can run here, and a line saying so - with its marks, uncoloured. */
export function verdictOf(checks: Check[]): { ready: boolean; limited: boolean; text: string } {
  const missing = checks.filter((check) => check.level === "missing").length;
  if (missing > 0) {
    const noun = missing === 1 ? "thing" : "things";
    return { ready: false, limited: false, text: `Not ready: ${missing} ${noun} to fix (✗ above).` };
  }
  const limited = checks.some((check) => check.level === "limited");
  if (limited) {
    return { ready: true, limited: true, text: "Ready, with limits (! above)." };
  }
  return { ready: true, limited: false, text: "Ready." };
}

/** The checks as plain text, a line each and what to do under it, and the verdict - for a reader that is not a terminal. */
export function describeChecks(checks: Check[]): string {
  const lines: string[] = [];
  for (const check of checks) {
    lines.push(`${MARK[check.level]} ${check.name}: ${check.detail}`);
    for (const extra of check.more ?? []) {
      lines.push(`    ${extra}`);
    }
    if (check.level !== "ok" && check.fix) {
      lines.push(`    → ${check.fix}`);
    }
  }
  return `${lines.join("\n")}\n\n${verdictOf(checks).text}`;
}
