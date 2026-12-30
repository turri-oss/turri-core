import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeAtomically } from "../../src/system/atomic-write.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("writeAtomically", () => {
  it("creates missing parents, publishes complete UTF-8 text and replaces atomically without leftover temps", () => {
    const root = makeTempDir("turri-atomic-");
    const targetDir = join(root, "nested", "dir");
    const target = join(targetDir, "out.txt");

    writeAtomically(target, "abcdef");
    expect(readFileSync(target, "utf8")).toBe("abcdef");

    writeAtomically(target, "é");
    expect(readdirSync(targetDir)).toEqual(["out.txt"]);
    expect([...readFileSync(target)]).toEqual([0xc3, 0xa9]);
  });

  it("cleans up the sibling temporary file and propagates errors when rename fails", () => {
    const root = makeTempDir("turri-atomic-err-");
    const blockingDir = join(root, "target");
    mkdirSync(blockingDir);
    writeFileSync(join(blockingDir, "keep"), "x", "utf8");

    expect(() => writeAtomically(blockingDir, "content")).toThrow();
    expect(readdirSync(root)).toEqual(["target"]);
  });
});
