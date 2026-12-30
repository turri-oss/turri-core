// Chat run persistence, resumption and cleanup in .turri/chats.json.
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeAtomically } from "../system/index.ts";
import { isProjectDir, turriDirOf } from "./paths.ts";

/**
 * Which chats a turri session has open, so `turri --continue` opens them all again, in their order: `.turri/chats.json`
 * in the project, a run a turri process. A chat is pi's session file - its conversation - with the title turri shows
 * it by; one with nothing said in it has no file, and is not recorded.
 *
 * Nothing piles up: a chat closed is gone from it, its session file deleted; a run's chats are kept until five newer
 * runs have been recorded, then deleted with it. In debug mode nothing is deleted.
 */
export interface ChatRecord {
  id: string;
  title: string;
  /** pi's session file: the chat's conversation. */
  sessionFile: string;
  /** `sentinel` for the session's sentinel. */
  role?: "sentinel";
}

export interface RunRecord {
  run: string;
  /** The turri process: a run whose process still runs is that turri's, and is never reopened by another. */
  pid: number;
  started: string;
  chats: ChatRecord[];
}

/** How many runs' chats are kept: the most recent, the one `--continue` reopens, among them. */
export const RUNS_KEPT = 5;

export function chatsFile(project: string): string {
  return join(turriDirOf(project), "chats.json");
}

function isLivePid(pid: number): boolean {
  if (pid === process.pid) return true;
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** A chat's saved conversation it no longer has - the sentinel's, before a pulse's fresh one - deleted, unless kept. */
export function forgetSessionFile(file: string, options: { keep?: boolean } = {}): void {
  if (options.keep) return;
  try {
    rmSync(file, { force: true });
  } catch {
    // Best-effort cleanup.
  }
}

/** The runs recorded here, the most recent first. */
export function recordedRuns(project: string): RunRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(chatsFile(project), "utf8")) as unknown;
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  const runs = (parsed as { runs?: unknown }).runs;
  if (!Array.isArray(runs)) return [];
  return runs.filter(
    (item): item is RunRecord =>
      Boolean(item) && typeof item === "object" && typeof (item as { run?: unknown }).run === "string" && Array.isArray((item as { chats?: unknown }).chats),
  );
}

function writeRuns(project: string, runs: RunRecord[]): void {
  const file = chatsFile(project);
  if (runs.length === 0) {
    try {
      rmSync(file, { force: true });
    } catch {
      // Ignore deletion errors.
    }
    return;
  }
  if (!isProjectDir(project)) return;
  try {
    writeAtomically(file, `${JSON.stringify({ runs }, null, 2)}\n`);
  } catch {
    // Best-effort ledger write.
  }
}

/**
 * The run `--continue` reopens: the most recent whose turri has ended and that has a chat whose conversation is still
 * there. Its chats, in their order, those still there alone.
 */
export function lastRun(project: string): RunRecord | undefined {
  const sorted = [...recordedRuns(project)].sort((a, b) => b.started.localeCompare(a.started));
  for (const run of sorted) {
    if (isLivePid(run.pid)) continue;
    const surviving = run.chats.filter((chat) => existsSync(chat.sessionFile));
    if (surviving.length > 0) return { ...run, chats: surviving };
  }
  return undefined;
}

/**
 * This run's record: its chats written as they are now, in their order, and the runs past the newest RUNS_KEPT dropped
 * with their conversations - unless `keep`, in debug mode.
 */
export function recordRun(project: string, run: RunRecord, options: { keep?: boolean } = {}): void {
  const others = recordedRuns(project)
    .filter((entry) => entry.run !== run.run && entry.chats.length > 0)
    .sort((a, b) => b.started.localeCompare(a.started));
  const combined = run.chats.length > 0 ? [run, ...others] : others;
  const kept: RunRecord[] = [];
  for (let i = 0; i < combined.length; i++) {
    const entry = combined[i]!;
    if (i < RUNS_KEPT || options.keep || isLivePid(entry.pid)) {
      kept.push(entry);
    } else {
      for (const chat of entry.chats) forgetSessionFile(chat.sessionFile, options);
    }
  }
  writeRuns(project, kept);
}

/** A run's record taken over by this one: its chats are this run's now, and it is gone. */
export function adoptRun(project: string, adopted: string): void {
  const remaining = recordedRuns(project).filter((entry) => entry.run !== adopted);
  writeRuns(project, remaining);
}

/** A chat closed: out of its run's record, and its conversation deleted - unless `keep`, in debug mode. */
export function forgetChat(project: string, run: string, chat: ChatRecord | undefined, options: { keep?: boolean } = {}): void {
  if (!chat) return;
  const updated = recordedRuns(project)
    .map((entry) => (entry.run === run ? { ...entry, chats: entry.chats.filter((c) => c.id !== chat.id) } : entry))
    .filter((entry) => entry.chats.length > 0);
  writeRuns(project, updated);
  forgetSessionFile(chat.sessionFile, options);
}
