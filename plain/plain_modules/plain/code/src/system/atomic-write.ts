// Atomic UTF-8 text file publication using an exclusively created sibling temp file.
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function writeAtomically(file: string, text: string): void {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  const tempFile = join(dir, `.turri-${randomUUID()}.tmp`);
  let fd: number | undefined;
  try {
    fd = openSync(tempFile, "wx");
    writeFileSync(fd, text, "utf8");
    closeSync(fd);
    fd = undefined;
    renameSync(tempFile, file);
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close errors during cleanup.
      }
    }
    try {
      unlinkSync(tempFile);
    } catch {
      // Ignore cleanup errors if the temp file was never created.
    }
    throw error;
  }
}
