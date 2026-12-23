/**
 * Unit tests for atomic-write.ts: atomic UTF-8 file publication and cleanup.
 * Covers system:publish-file.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeAtomically } from "../../src/system/atomic-write.ts";

describe("system:publish-file", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("creates missing parents, writes UTF-8, and replaces existing file without leaving temp files", () => {
    const base = mkdtempSync(join(tmpdir(), "turri-atomic-"));
    dirs.push(base);
    const target = join(base, "nested", "dir", "file.txt");

    writeAtomically(target, "first");
    expect(readFileSync(target, "utf8")).toBe("first");

    writeAtomically(target, "é");
    expect(readFileSync(target, "utf8")).toBe("é");
    expect(readdirSync(join(base, "nested", "dir"))).toEqual(["file.txt"]);
  });

  it("cleans up temporary file and propagates error when rename fails", () => {
    const base = mkdtempSync(join(tmpdir(), "turri-atomic-err-"));
    dirs.push(base);
    const existingDir = join(base, "existing-dir");
    mkdirSync(existingDir);

    expect(() => writeAtomically(existingDir, "data")).toThrow();
    expect(readdirSync(base)).toEqual(["existing-dir"]);
  });
});
