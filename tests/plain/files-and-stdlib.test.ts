import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stdlibCatalogue, stdlibStackCount, stdlibTemplates, describeStdlib, isStack, conformanceOf, STDLIB_KINDS } from "../../src/plain/catalogue.ts";
import { ModuleDoesNotExistError, PlainSyntaxError, UnsupportedBase64Content } from "../../src/plain/errors.ts";
import { findLargeBase64Blob, resolveTemplateDirs, resourceFile } from "../../src/plain/files.ts";
import { readModulePlainSource } from "../../src/plain/parser.ts";
import { isStdlibModule, readStdlibModule, STDLIB_DIR, stdlibModuleFile } from "../../src/plain/stdlib.ts";

const tempDirs: string[] = [];
function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "plain-files-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("find-files", () => {
  it("resolves template search order without duplicates", () => {
    const root = makeTemp();
    const templateDir = join(root, "template");
    const extraDir = join(root, "extra");
    mkdirSync(templateDir);
    mkdirSync(extraDir);
    const entry = join(root, "app.plain");
    writeFileSync(entry, "");

    const dirs = resolveTemplateDirs(entry, [root, extraDir]);
    expect(dirs.slice(0, 3)).toEqual([resolve(root), resolve(templateDir), resolve(extraDir)]);
  });

  it("finds resources in template dirs or returns null when absent", () => {
    const extra = makeTemp();
    const guide = join(extra, "guide.md");
    writeFileSync(guide, "hello");
    expect(resourceFile("guide.md", [extra])).toBe(resolve(guide));
    expect(resourceFile("absent.md", [extra])).toBeNull();
  });

  it("detects stdlib shadows, missing stdlib modules, missing ordinary modules and large base64 blobs", () => {
    const extra = makeTemp();
    const shadowDir = join(extra, "stdlib", "lang");
    mkdirSync(shadowDir, { recursive: true });
    const shadowPath = join(shadowDir, "typescript.plain");
    writeFileSync(shadowPath, "***definitions***\n- :X: is x.\n");

    expect(isStdlibModule("./stdlib/lang/typescript")).toBe(true);
    expect(stdlibModuleFile("stdlib/lang/typescript")).toBe(resolve(STDLIB_DIR, "lang/typescript.plain"));

    expect(() => readStdlibModule("stdlib/lang/typescript", [extra])).toThrow(PlainSyntaxError);
    expect(() => readStdlibModule("stdlib/lang/typescript", [extra])).toThrow(
      `Plain syntax error: 'stdlib/lang/typescript' is a reserved name - modules under stdlib/ are turri's standard library - but ${resolve(shadowPath)} is a module of that name. Rename it, or the folder it is in.`,
    );

    expect(() => readStdlibModule("stdlib/backend/does-not-exist", [])).toThrow(ModuleDoesNotExistError);
    expect(() => readStdlibModule("stdlib/backend/does-not-exist", [])).toThrow(
      "Module does not exist (stdlib/backend/does-not-exist): the standard library has no stdlib/backend/does-not-exist.",
    );

    expect(() => readModulePlainSource("missing", [extra])).toThrow(ModuleDoesNotExistError);
    expect(() => readModulePlainSource("missing", [extra])).toThrow("Module does not exist (missing).");

    const blob = "data:image/png;base64," + "A".repeat(8192) + "==";
    expect(findLargeBase64Blob(blob)).toBe(blob);
    writeFileSync(join(extra, "big.plain"), blob);
    expect(() => readModulePlainSource("big", [extra])).toThrow(UnsupportedBase64Content);
  });
});

describe("list-stacks", () => {
  it("classifies stacks, links only genuine stack/conformance pairs and renders catalogues", () => {
    const dir = makeTemp();
    const write = (rel: string, desc: string, imp?: string): void => {
      const full = join(dir, rel);
      mkdirSync(join(full, ".."), { recursive: true });
      const lines = ["---", `description: ${desc}`];
      if (imp) lines.push(`imports: [${imp}]`);
      lines.push("---", "");
      writeFileSync(full, lines.join("\n"));
    };

    write("lang/python.plain", "Python lang");
    write("lang/conformance/python.plain", "Python lang conf");
    for (const [kind, stack] of [
      ["backend", "python-flask"],
      ["frontend", "react-vite"],
      ["cli", "go-cobra"],
      ["library", "rust"],
    ] as const) {
      write(`${kind}/${stack}.plain`, `${stack} desc`, `stdlib/${kind}/common`);
      write(`${kind}/conformance/${stack}.plain`, `${stack} conf`);
      write(`${kind}/common.plain`, `${kind} common`);
      write(`${kind}/conformance/common.plain`, `${kind} common conf`);
      write(`${kind}/solo.plain`, `${kind} solo`);
      write(`${kind}/conformance/other.plain`, `${kind} orphan`);
    }

    const templates = stdlibTemplates(dir);
    expect(templates).toHaveLength(26);
    expect(stdlibStackCount(templates)).toBe(8);
    expect(STDLIB_KINDS.map((k) => k.kind)).toEqual(["backend", "frontend", "cli", "library", "lang"]);

    const byName = new Map(templates.map((t) => [t.name, t]));
    for (const name of ["stdlib/backend/python-flask", "stdlib/frontend/react-vite", "stdlib/cli/go-cobra", "stdlib/library/rust"]) {
      const stack = byName.get(name)!;
      const partner = byName.get(conformanceOf(name))!;
      expect(isStack(stack)).toBe(true);
      expect(stack.conformance).toBe(partner.name);
      expect("tests" in stack).toBe(false);
      expect(partner.tests).toBe(stack.name);
      expect("conformance" in partner).toBe(false);
    }

    for (const nonPaired of [
      "stdlib/lang/python",
      "stdlib/lang/conformance/python",
      "stdlib/backend/common",
      "stdlib/backend/conformance/common",
      "stdlib/cli/solo",
      "stdlib/cli/conformance/other",
    ]) {
      const entry = byName.get(nonPaired)!;
      expect("conformance" in entry).toBe(false);
      expect("tests" in entry).toBe(false);
    }

    expect(stdlibCatalogue([], dir)).toBe("");
    expect(describeStdlib([], dir)).toBe("The standard library is empty: turri's stdlib/ folder holds no templates.");
    expect(stdlibCatalogue(templates, dir)).toContain("## What there is");
    expect(describeStdlib(templates, dir)).toContain("8 stacks");
  });
});
