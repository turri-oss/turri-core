import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Publish a complete file by renaming a unique sibling. Callers decide how to handle failed writes. */
export function writeAtomically(file: string, text: string): void {
  const parent = dirname(file);
  mkdirSync(parent, { recursive: true });
  const temporary = join(parent, `.turri-${randomUUID()}.tmp`);
  const fd = openSync(temporary, "wx");
  try {
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}
