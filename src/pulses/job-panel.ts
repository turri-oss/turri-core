import type { Job } from "./jobs.ts";

/** Opens the side panel; ctrl+j would conflict with the editor's newline. */
export const PANEL_KEY = "ctrl+h";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export function spinner(now: number): string {
  return SPINNER[Math.floor(now / 1000) % SPINNER.length]!;
}

/** A pulse that ran to its end and whose build did not pass is not a success. */
export function didNotPass(job: Job): boolean {
  return job.status === "succeeded" && job.details?.passed === false;
}

interface MarkPaint {
  success(text: string): string;
  error(text: string): string;
  warning(text: string): string;
}

const PLAIN_MARKS: MarkPaint = { success: (text) => text, error: (text) => text, warning: (text) => text };

export function finishedMark(job: Job, paint: MarkPaint = PLAIN_MARKS): string {
  if (didNotPass(job) || job.status === "failed") return paint.error("✗");
  if (job.status === "stopped") return paint.warning("■");
  return paint.success("✓");
}

export function pulseCost(job: Pick<Job, "usage">): string {
  return job.usage.cost > 0 ? ` · $${job.usage.cost.toFixed(2)}` : "";
}

import { summarizeDiff, type DiffStyle } from "../plan/index.ts";

export { summarizeDiff, type DiffStyle };
