// Pulse file tracking and end-of-pulse cleanup.
// func-id: clean-pulse-files

import { rmSync } from "node:fs";
import { basename, join } from "node:path";
import { debugMode, modulesScratchDir } from "../project/index.ts";
import { isFolder } from "../system/index.ts";
import { currentJob } from "./activity.ts";

const trackedFiles = new Map<string, Set<string>>();

function removeQuietly(target: string): void {
  try {
    rmSync(target, { recursive: true, force: true });
  } catch {
    // Ignore failures separately for each path.
  }
}

/** A file the running pulse wrote for a person to read - removed as it ends, unless in debug mode. Outside a pulse, nothing. */
export function pulseWrote(file: string, job: string | undefined = currentJob()?.id): void {
  if (job === undefined) return;
  let files = trackedFiles.get(job);
  if (!files) {
    files = new Set<string>();
    trackedFiles.set(job, files);
  }
  files.add(file);
}

/**
 * A pulse has ended. Unless the project is in debug mode, what it wrote for a person goes - its files, and its module's
 * temporary folder and the copies of its linked files its agents read (`resourceFolderOf`) - and so do the dependencies installed in the modules below its own in its chain. `lanes` are the
 * pulse's (`plain_modules/<module>` of its whole chain), still held: no other pulse works in them. Returns whether
 * everything was kept.
 */
export function pulseEnded(options: { job: string; project: string; module?: string; lanes: string[] }): boolean {
  const files = trackedFiles.get(options.job);
  trackedFiles.delete(options.job);
  if (debugMode(options.project)) return true;
  if (files) {
    for (const file of files) {
      removeQuietly(file);
    }
  }
  for (const lane of options.lanes) {
    const codeDir = join(lane, "code");
    if (!isFolder(codeDir)) continue;
    const laneName = basename(lane);
    if (laneName === options.module) {
      const scratch = modulesScratchDir(lane);
      removeQuietly(join(scratch, "tmp", laneName));
      removeQuietly(join(scratch, "memento", laneName));
    } else {
      removeQuietly(join(codeDir, "node_modules"));
      removeQuietly(join(codeDir, ".venv"));
      removeQuietly(join(codeDir, "venv"));
    }
  }
  return false;
}
