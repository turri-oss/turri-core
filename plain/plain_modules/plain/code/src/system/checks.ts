/**
 * Readiness check types, Node runtime check, and plain-text verdict reporting.
 * Implements system:node-support (checkNode) and system:report-checks.
 */
import { nodeVersionOk } from "./environment.ts";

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

// system:report-checks - status markers for each check level
export const MARK: Record<Level, string> = {
  ok: "✓",
  missing: "✗",
  limited: "!",
  info: "·",
};

/** The first doctor result, available even before the CLI loads pi or asks about providers. */
// system:node-support - build Check for running Node.js version
export function checkNode(): Check {
  const version = process.versions.node;
  if (nodeVersionOk(version)) {
    return { level: "ok", name: "Node", detail: version };
  }
  return {
    level: "missing",
    name: "Node",
    detail: `${version} - turri needs 22.19 or newer`,
    fix: "install a newer Node (https://nodejs.org, or `brew install node`)",
  };
}

/** What the checks add up to: whether turri can run here, and a line saying so - with its marks, uncoloured. */
// system:report-checks - summarise missing and limited counts into readiness verdict
export function verdictOf(checks: Check[]): { ready: boolean; limited: boolean; text: string } {
  const missingCount = checks.filter((c) => c.level === "missing").length;
  if (missingCount > 0) {
    const noun = missingCount === 1 ? "thing" : "things";
    return {
      ready: false,
      limited: false,
      text: `Not ready: ${missingCount} ${noun} to fix (✗ above).`,
    };
  }
  const hasLimited = checks.some((c) => c.level === "limited");
  if (hasLimited) {
    return {
      ready: true,
      limited: true,
      text: "Ready, with limits (! above).",
    };
  }
  return {
    ready: true,
    limited: false,
    text: "Ready.",
  };
}

/** The checks as plain text, a line each and what to do under it, and the verdict - for a reader that is not a terminal. */
// system:report-checks - render checks with marks, indented details/fixes, and verdict
export function describeChecks(checks: Check[]): string {
  const lines: string[] = [];
  for (const check of checks) {
    lines.push(`${MARK[check.level]} ${check.name}: ${check.detail}`);
    if (check.more) {
      for (const extra of check.more) {
        lines.push(`    ${extra}`);
      }
    }
    if (check.level !== "ok" && check.fix && check.fix.length > 0) {
      lines.push(`    → ${check.fix}`);
    }
  }
  return `${lines.join("\n")}\n\n${verdictOf(checks).text}`;
}
