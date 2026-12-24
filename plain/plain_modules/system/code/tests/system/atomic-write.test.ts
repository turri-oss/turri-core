import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeAtomically } from "../../src/system/atomic-write.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "turri-atomic-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("publish-file", () => {
  it("creates missing parents and atomically replaces UTF-8 content without leftover temp files", () => {
    const root = makeTempDir();
    const target = join(root, "nested", "dir", "data.txt");

    writeAtomically(target, "abcdef");
    expect(readFileSync(target, "utf8")).toBe("abcdef");

    writeAtomically(target, "é");
    const bytes = readFileSync(target);
    expect(bytes.length).toBe(2);
    expect(bytes.toString("utf8")).toBe("é");
    expect(readdirSync(join(root, "nested", "dir"))).toEqual(["data.txt"]);
  });

  it("cleans up its temporary sibling and propagates the error when rename fails", () => {
    const root = makeTempDir();
    const dirTarget = join(root, "occupied");
    mkdirSync(dirTarget);

    expect(() => writeAtomically(dirTarget, "hello")).toThrow();
    expect(readdirSync(root)).toEqual(["occupied"]);
  });
});
