/**
 * Unit tests for file discovery, read tracking, and stdlib resolution (`plain:find-files`).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ModuleDoesNotExistError, PlainSyntaxError, UnsupportedBase64Content } from "../../src/plain/errors.ts";
import { findIn, findLargeBase64Blob, noteReads, openFrom, readsHold, resolveTemplateDirs, resourceFile } from "../../src/plain/files.ts";
import { readModulePlainSource } from "../../src/plain/parser.ts";
import { isStdlibModule, readStdlibModule } from "../../src/plain/stdlib.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-files-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:find-files", () => {
  it("resolves template dirs in order without duplicates and detects large base64 blobs", () => {
    const root = makeTempDir();
    const tpl = path.join(root, "template");
    const extra = path.join(root, "extra");
    fs.mkdirSync(tpl);
    fs.mkdirSync(extra);
    const entry = path.join(root, "app.plain");
    fs.writeFileSync(entry, "");

    const dirs = resolveTemplateDirs(entry, [root, extra]);
    expect(dirs.slice(0, 3)).toEqual([root, tpl, extra]);

    expect(findLargeBase64Blob("A".repeat(8191))).toBeNull();
    expect(findLargeBase64Blob("data:image/png;base64," + "A".repeat(8192))).not.toBeNull();
  });

  it("tracks reads and detects shadowed stdlib modules", () => {
    const dir = makeTempDir();
    const file = path.join(dir, "a.txt");
    fs.writeFileSync(file, "v1");

    const { value, reads } = noteReads(() => openFrom([dir], "a.txt"));
    expect(value).toBe("v1");
    expect(findIn([dir], "a.txt")).toBe(file);
    expect(readsHold(reads)).toBe(true);

    fs.writeFileSync(file, "v2");
    expect(readsHold(reads)).toBe(false);

    expect(isStdlibModule("./stdlib/lang/typescript")).toBe(true);
    const shadowDir = path.join(dir, "stdlib", "lang");
    fs.mkdirSync(shadowDir, { recursive: true });
    fs.writeFileSync(path.join(shadowDir, "typescript.plain"), "fake");
    expect(() => readStdlibModule("stdlib/lang/typescript", [dir])).toThrow(PlainSyntaxError);
  });

  it("reads PLAIN_TEMPLATE_DIRS and rejects missing modules or base64 blobs", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-files-env-"));
    tempDirs.push(dir);
    const prev = process.env["PLAIN_TEMPLATE_DIRS"];
    process.env["PLAIN_TEMPLATE_DIRS"] = dir;
    try {
      const entry = path.join(dir, "app.plain");
      fs.writeFileSync(entry, "");
      expect(resolveTemplateDirs(entry)).toContain(dir);
      expect(() => readModulePlainSource("missing_mod", [dir])).toThrowError(new ModuleDoesNotExistError("Module does not exist (missing_mod)."));
      expect(() => readStdlibModule("stdlib/nonexistent", [dir])).toThrowError(
        new ModuleDoesNotExistError("Standard library module 'stdlib/nonexistent' does not exist."),
      );

      fs.writeFileSync(path.join(dir, "blob.plain"), "A".repeat(8192));
      expect(() => readModulePlainSource("blob", [dir])).toThrow(UnsupportedBase64Content);
    } finally {
      if (prev === undefined) delete process.env["PLAIN_TEMPLATE_DIRS"];
      else process.env["PLAIN_TEMPLATE_DIRS"] = prev;
    }
  });

  it("resolves standalone resources with cwd fallback and checks shadows before missing stdlib", () => {
    const dir = makeTempDir();
    const res = path.join(dir, "guide.md");
    fs.writeFileSync(res, "# Guide\n");

    const found = resourceFile("guide.md", [dir]);
    expect(found).toBe(path.resolve(res));
    expect(path.isAbsolute(found!)).toBe(true);
    expect(resourceFile("absent-resource-xyz.md", [dir])).toBeNull();

    // Shadow check runs before missing stdlib check
    const shadowDir = path.join(dir, "stdlib", "fake");
    fs.mkdirSync(shadowDir, { recursive: true });
    const shadowFile = path.join(shadowDir, "missing.plain");
    fs.writeFileSync(shadowFile, "shadow");
    expect(() => readStdlibModule("stdlib/fake/missing", [dir])).toThrow(
      `Plain syntax error: 'stdlib/fake/missing' is a reserved name - modules under stdlib/ are turri's standard library - but ${path.resolve(shadowFile)} is a module of that name. Rename it, or the folder it is in.`,
    );
  });
});
