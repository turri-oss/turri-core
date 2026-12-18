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

export const MARK: Record<Level, string> = { ok: "✓", missing: "✗", limited: "!", info: "·" };

/** The first doctor result, available even before the CLI loads pi or asks about providers. */
export function checkNode(): Check {
  const version = process.versions.node;
  return nodeVersionOk(version)
    ? { level: "ok", name: "Node", detail: version }
    : {
        level: "missing",
        name: "Node",
        detail: `${version} - turri needs ${MIN_NODE.join(".")} or newer`,
        fix: "install a newer Node (https://nodejs.org, or `brew install node`)",
      };
}

/** What the checks add up to: whether turri can run here, and a line saying so - with its marks, uncoloured. */
export function verdictOf(checks: Check[]): { ready: boolean; limited: boolean; text: string } {
  const missing = checks.filter((check) => check.level === "missing").length;
  if (missing > 0) return { ready: false, limited: false, text: `Not ready: ${missing} thing${missing === 1 ? "" : "s"} to fix (✗ above).` };
  return checks.some((check) => check.level === "limited")
    ? { ready: true, limited: true, text: "Ready, with limits (! above)." }
    : { ready: true, limited: false, text: "Ready." };
}

/** The checks as plain text, a line each and what to do under it, and the verdict - for a reader that is not a terminal. */
export function describeChecks(checks: Check[]): string {
  const lines = checks.flatMap((check) => [
    `${MARK[check.level]} ${check.name}: ${check.detail}`,
    ...(check.more ?? []).map((line) => `    ${line}`),
    ...(check.fix && check.level !== "ok" ? [`    → ${check.fix}`] : []),
  ]);
  return `${lines.join("\n")}\n\n${verdictOf(checks).text}`;
}
