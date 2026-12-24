import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { digestFiles, hasFiles, listFiles } from "../../src/codebase/index.ts";
import { misplacedConformanceTests } from "../../src/plan/test-kinds.ts";
import { inventoryTests } from "../../src/workbench/testing.ts";

// Intervene at the next filesystem operation on a specific path, without racing a timer.
const before = vi.hoisted(() => vi.fn<(operation: string, path: unknown) => void>());
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    statSync(path: string) {
      before("stat", path);
      return fs.statSync(path);
    },
    readdirSync(...args: Parameters<typeof fs.readdirSync>) {
      before("readdir", args[0]);
      return fs.readdirSync(...args);
    },
    readFileSync(path: string, encoding?: BufferEncoding) {
      before("read", path);
      return fs.readFileSync(path, encoding);
    },
  };
});

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "turri-discovery-"));
});
afterEach(() => {
  before.mockReset();
  rmSync(root, { recursive: true, force: true });
});

function write(...parts: string[]): string {
  const path = join(root, ...parts);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "content");
  return path;
}

function disappear(operation: string, path: string): void {
  before.mockImplementation((op, target) => {
    if (op === operation && target === path) rmSync(path, { recursive: true });
  });
}

describe("discovering files in a live codebase", () => {
  it("never descends into turri histories, even inside the application's tests", () => {
    write(".plaingit", "HEAD");
    write("tests", ".plaingit", "objects", "46", "object");
    expect(hasFiles(root)).toBe(false);
    expect(listFiles(root)).toEqual([]);
    expect(before).not.toHaveBeenCalledWith("readdir", join(root, "tests", ".plaingit"));
  });

  for (const discover of [hasFiles, listFiles]) {
    it(`${discover.name} skips a file removed after its directory was listed`, () => {
      disappear("stat", write("dist", "conformance", "conformance.d.ts"));
      expect(discover(root)).toEqual(discover === hasFiles ? false : []);
    });

    it(`${discover.name} skips a directory removed after it was identified`, () => {
      disappear("readdir", dirname(write("objects", "46", "object")));
      expect(discover(root)).toEqual(discover === hasFiles ? false : []);
    });
  }

  it("continues listing siblings and keeps application files in dist in sorted order", () => {
    write("dist", "z.js");
    disappear("stat", write("dist", "middle.js"));
    write("dist", "a.js");
    expect(listFiles(root)).toEqual(["dist/a.js", "dist/z.js"]);
  });

  it("follows directory links and reports paths under their linked names", () => {
    const target = dirname(write("src", "app.ts"));
    symlinkSync(target, join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
    expect(listFiles(root)).toEqual(["linked/app.ts", "src/app.ts"]);
  });

  it("treats a missing root as empty", () => {
    const missing = join(root, "missing");
    expect(hasFiles(missing)).toBe(false);
    expect(listFiles(missing)).toEqual([]);
  });

  it("omits a file removed after discovery while digesting the remaining files", () => {
    disappear("read", write("gone.ts"));
    write("kept.ts");
    expect([...digestFiles(root).keys()]).toEqual(["kept.ts"]);
  });

  it("does not inspect a disappearing object directory in a nested history", () => {
    disappear("stat", dirname(write("tests", ".plaingit", "objects", "46", "object")));
    write("tests", "app.test.ts");
    expect(listFiles(root)).toEqual(["tests/app.test.ts"]);
  });

  it("does not hide unexpected read failures during conformance preparation", () => {
    const file = write("app.test.ts");
    const error = new Error("unexpected read failure");
    before.mockImplementation((op, path) => {
      if (op === "read" && path === file) throw error;
    });
    for (const scan of [inventoryTests, misplacedConformanceTests, digestFiles]) expect(() => scan(root)).toThrow(error);
  });

  it.each(["stat", "readdir", "read"])("propagates permission errors from %s", (operation) => {
    const file = write("src", "app.ts");
    const error = Object.assign(new Error("permission denied"), { code: "EACCES" });
    before.mockImplementation((op, path) => {
      if (op === operation && path === (op === "readdir" ? dirname(file) : file)) throw error;
    });
    expect(() => digestFiles(root)).toThrow(error);
  });
});
