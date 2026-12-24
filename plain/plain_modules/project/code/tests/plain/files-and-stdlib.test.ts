import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ModuleDoesNotExistError, PlainSyntaxError, UnsupportedBase64Content } from "../../src/plain/errors.ts";
import { findIn, findLargeBase64Blob, openFrom, relativeResourcePath, resolveTemplateDirs, resourceFile } from "../../src/plain/files.ts";
import { modulePlainFile, readModulePlainSource } from "../../src/plain/parser.ts";
import { isStdlibModule, readStdlibModule, STDLIB_DIR, stdlibModuleFile } from "../../src/plain/stdlib.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:find-files", () => {
  it("resolves template dirs in order without duplicates including PLAIN_TEMPLATE_DIRS", () => {
    const root = makeTempDir("plain-dirs-");
    const tpl = join(root, "template");
    const extra = join(root, "extra");
    const envDir = join(root, "envdir");
    mkdirSync(tpl);
    mkdirSync(extra);
    mkdirSync(envDir);

    const prevEnv = process.env["PLAIN_TEMPLATE_DIRS"];
    process.env["PLAIN_TEMPLATE_DIRS"] = `${extra}${delimiter}${envDir}`;
    try {
      const entry = join(root, "app.plain");
      const dirs = resolveTemplateDirs(entry, [root, extra]);
      expect(dirs).toEqual([resolve(root), resolve(tpl), resolve(extra), resolve(envDir)]);
    } finally {
      if (prevEnv === undefined) delete process.env["PLAIN_TEMPLATE_DIRS"];
      else process.env["PLAIN_TEMPLATE_DIRS"] = prevEnv;
    }
  });

  it("finds and opens files in search order and reflects filesystem changes dynamically", () => {
    const a = makeTempDir("plain-find-a-");
    const b = makeTempDir("plain-find-b-");
    writeFileSync(join(b, "shared.plain"), "from-b");

    expect(findIn([a, b], "shared.plain")).toBe(resolve(b, "shared.plain"));
    expect(openFrom([a, b], "shared.plain")).toBe("from-b");

    writeFileSync(join(a, "shared.plain"), "from-a");
    expect(findIn([a, b], "shared.plain")).toBe(resolve(a, "shared.plain"));
    expect(openFrom([a, b], "shared.plain")).toBe("from-a");

    rmSync(join(a, "shared.plain"));
    expect(findIn([a, b], "shared.plain")).toBe(resolve(b, "shared.plain"));
    expect(findIn([a, b], "absent.plain")).toBeNull();
  });

  it("looks up standalone resources checking search dirs then cwd and returns null on miss", () => {
    const dir = makeTempDir("plain-res-");
    const extra = makeTempDir("plain-res-extra-");
    writeFileSync(join(extra, "guide.md"), "# Guide");

    expect(resourceFile("guide.md", [dir, extra])).toBe(resolve(extra, "guide.md"));
    expect(resourceFile("absent.md", [dir, extra])).toBeNull();
    expect(relativeResourcePath(dir, join(dir, "docs"), "a.md")).toBe("docs/a.md");
  });

  it("recognizes stdlib modules including ./stdlib/ prefix and resolves them from package stdlib", () => {
    expect(isStdlibModule("stdlib/lang/typescript")).toBe(true);
    expect(isStdlibModule("./stdlib/lang/typescript")).toBe(true);
    expect(isStdlibModule("local/mod")).toBe(false);

    const file = stdlibModuleFile("./stdlib/lang/typescript");
    expect(file).toBe(resolve(STDLIB_DIR, "lang/typescript.plain"));
    expect(modulePlainFile("stdlib/lang/typescript", [])).toBe(file);
  });

  it("rejects shadowing a stdlib module with the exact reserved-name PlainSyntaxError", () => {
    const extra = makeTempDir("plain-shadow-");
    const shadowFile = join(extra, "stdlib", "lang", "typescript.plain");
    mkdirSync(join(extra, "stdlib", "lang"), { recursive: true });
    writeFileSync(shadowFile, "***implementation reqs***\n- fake");

    const expected = `Plain syntax error: 'stdlib/lang/typescript' is a reserved name - modules under stdlib/ are turri's standard library - but ${resolve(shadowFile)} is a module of that name. Rename it, or the folder it is in.`;
    expect(() => readStdlibModule("stdlib/lang/typescript", [extra])).toThrow(PlainSyntaxError);
    expect(() => readModulePlainSource("stdlib/lang/typescript", [extra])).toThrow(expected);
  });

  it("distinguishes missing ordinary modules from missing standard modules", () => {
    const dir = makeTempDir("plain-missing-");
    expect(() => readModulePlainSource("missing", [dir])).toThrow(ModuleDoesNotExistError);
    expect(() => readModulePlainSource("missing", [dir])).toThrow(/^Module does not exist \(missing\)\.$/);
    expect(() => readModulePlainSource("stdlib/no/such-stack", [dir])).toThrow(ModuleDoesNotExistError);
    expect(() => readModulePlainSource("stdlib/no/such-stack", [dir])).toThrow(
      /^Module does not exist \(stdlib\/no\/such-stack\): the standard library has no stdlib\/no\/such-stack\.$/,
    );
  });

  it("detects large base64 blobs and raises UnsupportedBase64Content", () => {
    const dir = makeTempDir("plain-b64-");
    const blob = `data:image/png;base64,${"A".repeat(8192)}=`;
    expect(findLargeBase64Blob(`prefix ${blob} suffix`)).toBe(blob);
    expect(findLargeBase64Blob("A".repeat(8191))).toBeNull();

    writeFileSync(join(dir, "huge.plain"), blob);
    expect(() => readModulePlainSource("huge", [dir])).toThrow(UnsupportedBase64Content);
  });
});
