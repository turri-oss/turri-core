/**
 * Atomic UTF-8 text file publication via an exclusively created sibling temp file.
 * Implements system:publish-file.
 */
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// system:publish-file - create parents, write to .turri-<uuid>.tmp, close, and rename
export function writeAtomically(file: string, text: string): void {
  const parent = dirname(file);
  mkdirSync(parent, { recursive: true });
  const tmp = join(parent, `.turri-${randomUUID()}.tmp`);
  let fd: number | undefined;
  try {
    fd = openSync(tmp, "wx");
    writeFileSync(fd, text, "utf8");
    closeSync(fd);
    fd = undefined;
    renameSync(tmp, file);
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // ignore close error on cleanup
      }
    }
    try {
      unlinkSync(tmp);
    } catch {
      // ignore unlink error on cleanup
    }
    throw err;
  }
}
