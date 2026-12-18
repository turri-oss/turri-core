import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { captureWorkDir } from "./capture.ts";

/**
 * How far a capture has got, as its agent says it with capture_progress (docs/capture.md): its plan - phases, each with
 * its share of the work - the phase it is in, how many of that phase's items are done, and what it is doing now. turri
 * works out the fraction of the whole from that, so every front end draws the same bar; the agent only says where it is.
 */

export interface CapturePhase {
  /** The phase in a few words, as the agent named it. */
  title: string;
  /** Its share of the whole work, against the other phases' - the agent's estimate. */
  share: number;
}

/** A capture's progress, for a front end to draw as it draws: a view chooses its own width, colours and animation. */
export interface CaptureProgress {
  /** The codebase being captured. */
  root: string;
  /** The project it is captured into. */
  plainDir: string;
  /** The agent's plan, phase by phase in order; empty until it gives one. */
  phases: readonly CapturePhase[];
  /** The phase it is in, zero based: -1 before the first, `phases.length` once the capture is done. */
  current: number;
  /** How many of the current phase's items are done, of `total` - none said, both undefined. */
  done?: number;
  /** How many items the current phase has. */
  total?: number;
  /** What it is doing now, in a few words, as it last said. */
  doing?: string;
  /** How far through the whole capture, 0 to 1: the phases before the current one and its done part, by their shares. */
  fraction: number;
  /** Whether the agent is working on it now - false while its turn is over: waiting on the person, or stopped. */
  working: boolean;
  /** When this run of the capture started, in milliseconds since the epoch. */
  started: number;
}

/** What the agent says with capture_progress: any of these, the plan first. */
export interface CaptureProgressReport {
  phases?: ReadonlyArray<{ title: string; share?: number }>;
  /** The phase it starts now, numbered from 1. */
  phase?: number;
  done?: number;
  total?: number;
  doing?: string;
}

const PROGRESS_FILE = "progress.json";

/** Where a capture's progress is kept, so a capture that goes on shows where it was. */
export function captureProgressFile(plainDir: string): string {
  return join(captureWorkDir(plainDir), PROGRESS_FILE);
}

/** The progress of a capture starting now - its plan and place as it was left, when it goes on from one. */
export function startedProgress(root: string, plainDir: string, now = Date.now()): CaptureProgress {
  const kept = keptProgress(plainDir);
  const progress: CaptureProgress = { root, plainDir, phases: [], current: -1, fraction: 0, working: true, started: now };
  // A plan every phase of which is done is a finished run's: this one gives its own.
  if (kept === undefined || kept.current >= kept.phases.length) return progress;
  return withFraction({
    ...progress,
    phases: kept.phases,
    current: kept.current,
    ...(kept.done !== undefined && kept.total !== undefined ? { done: kept.done, total: kept.total } : {}),
  });
}

/** The progress kept on disk for a capture into `plainDir`, or none - one that does not read is none. */
function keptProgress(plainDir: string): Pick<CaptureProgress, "phases" | "current" | "done" | "total"> | undefined {
  try {
    const kept = JSON.parse(readFileSync(captureProgressFile(plainDir), "utf8")) as Partial<CaptureProgress>;
    if (!Array.isArray(kept.phases) || typeof kept.current !== "number") return undefined;
    const phases = kept.phases.filter((phase) => typeof phase?.title === "string").map((phase) => ({ title: phase.title, share: shareOf(phase.share) }));
    const current = Math.max(-1, Math.min(phases.length, Math.floor(kept.current)));
    return { phases, current, ...(typeof kept.done === "number" && typeof kept.total === "number" ? { done: kept.done, total: kept.total } : {}) };
  } catch {
    return undefined;
  }
}

/** Whether the plan kept for the capture into `plainDir` was done, every phase of it: a finished run's. */
export function progressFinished(plainDir: string): boolean {
  const kept = keptProgress(plainDir);
  return kept !== undefined && kept.phases.length > 0 && kept.current >= kept.phases.length;
}

/** The plan kept forgotten: a new piece of a capture starts with none - the one kept is a piece's before it. */
export function forgetProgress(plainDir: string): void {
  rmSync(captureProgressFile(plainDir), { force: true });
}

/** Keeps the plan and place on disk - never failing the agent's call for it. */
export function keepProgress(progress: CaptureProgress): void {
  try {
    const file = captureProgressFile(progress.plainDir);
    mkdirSync(dirname(file), { recursive: true });
    const { phases, current, done, total } = progress;
    writeFileSync(file, `${JSON.stringify({ phases, current, done, total }, null, 2)}\n`);
  } catch {
    /* observation only */
  }
}

function shareOf(share: unknown): number {
  return typeof share === "number" && Number.isFinite(share) && share > 0 ? share : 1;
}

/**
 * The progress after the agent's report - or what is wrong with it, nothing changed. A new plan keeps the phase it is in
 * when that phase is still in it by its title, else starts before its first; a phase started forgets the counts of the
 * one before; counts and what it is doing are kept until said again.
 */
export function reportProgress(progress: CaptureProgress, report: CaptureProgressReport): { progress: CaptureProgress } | { problem: string } {
  let next: CaptureProgress = { ...progress };
  if (report.phases !== undefined) {
    const phases = report.phases.map((phase) => ({ title: phase.title.trim(), share: shareOf(phase.share) })).filter((phase) => phase.title !== "");
    if (phases.length === 0) return { problem: "`phases` is empty: give the plan as the phases you will go through, each with a title." };
    const title = progress.phases[progress.current]?.title;
    const kept = title === undefined ? -1 : phases.findIndex((phase) => phase.title === title);
    next = { ...next, phases, current: kept };
    if (kept === -1) next = withoutCounts(next);
  }
  if (report.phase !== undefined) {
    if (next.phases.length === 0) return { problem: "No plan yet: give `phases` first - the phases you will go through - then the phase you start." };
    if (!Number.isInteger(report.phase) || report.phase < 1 || report.phase > next.phases.length) {
      return { problem: `\`phase\` ${report.phase} is not in the plan: it numbers the phases from 1 to ${next.phases.length}.` };
    }
    if (report.phase - 1 !== next.current) next = withoutCounts({ ...next, current: report.phase - 1 });
  }
  if (report.done !== undefined || report.total !== undefined) {
    const total = report.total ?? next.total;
    const done = report.done ?? next.done ?? 0;
    if (total === undefined) return { problem: "`done` needs `total`, how many items the phase has: give both once, then `done` alone." };
    if (!Number.isInteger(total) || total < 1 || !Number.isInteger(done) || done < 0)
      return { problem: "`done` and `total` are whole numbers: `total` 1 or more, `done` 0 or more." };
    next = { ...next, done: Math.min(done, total), total };
  }
  if (report.doing !== undefined) {
    const doing = report.doing.trim();
    next = doing === "" ? withoutDoing(next) : { ...next, doing };
  }
  return { progress: withFraction(next) };
}

/** The capture done: every phase of its plan behind it. */
export function finishedProgress(progress: CaptureProgress): CaptureProgress {
  return withFraction(withoutDoing(withoutCounts({ ...progress, current: progress.phases.length, working: false })));
}

function withoutCounts(progress: CaptureProgress): CaptureProgress {
  const { done: _done, total: _total, ...rest } = progress;
  return rest;
}

function withoutDoing(progress: CaptureProgress): CaptureProgress {
  const { doing: _doing, ...rest } = progress;
  return rest;
}

/** The fraction of the whole: the shares of the phases before the current one, and the done part of its own. */
function withFraction(progress: CaptureProgress): CaptureProgress {
  const { phases, current } = progress;
  const whole = phases.reduce((sum, phase) => sum + phase.share, 0);
  if (current < 0) return { ...progress, fraction: 0 };
  if (current >= phases.length) return { ...progress, fraction: 1 };
  if (whole === 0) return { ...progress, fraction: 0 };
  const before = phases.slice(0, current).reduce((sum, phase) => sum + phase.share, 0);
  const within = progress.done !== undefined && progress.total !== undefined ? progress.done / progress.total : 0;
  return { ...progress, fraction: (before + phases[current]!.share * within) / whole };
}

/** The progress in a line, for the agent's result and a log: `phase 2 of 5, Write the modules - 3 of 12 - 41% of the capture`. */
export function progressText(progress: CaptureProgress): string {
  const { phases, current } = progress;
  const percent = `${Math.floor(progress.fraction * 100)}% of the capture`;
  if (phases.length === 0) return "no plan yet";
  if (current < 0) return `a plan of ${phases.length} phases, none started - ${percent}`;
  if (current >= phases.length) return `every phase done - ${percent}`;
  const counts = progress.done !== undefined && progress.total !== undefined ? ` - ${progress.done} of ${progress.total}` : "";
  return `phase ${current + 1} of ${phases.length}, ${phases[current]!.title}${counts} - ${percent}`;
}
