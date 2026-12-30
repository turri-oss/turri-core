// conformance tests of plain:find-files
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { expectNamedError, loadPlain, realPath, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario extra-folder of plain:find-files
await test("extra-folder: resolves imported module and resource from extra folder", async () => {
  const { plainFileParser, resolveTemplateDirs, resourceFile } = await loadPlain();

  await withTempDir("plain-find-extra-", (dir) => {
    const entryDir = path.join(dir, "app");
    const extraDir = path.join(dir, "extra");
    const entryFile = writeFixture(
      entryDir,
      "main.plain",
      [
        "---",
        "imports: [shared]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# run",
        "",
        "Use :Shared:.",
      ].join("\n"),
    );
    writeFixture(extraDir, "shared.plain", ["***definitions***", "", "- :Shared: is shared across modules."].join("\n"));
    const guidePath = writeFixture(extraDir, "guide.md", "# Guide\n");

    const dirs = resolveTemplateDirs(entryFile, [extraDir]);
    const [name] = plainFileParser(entryFile, dirs);
    assert.strictEqual(name, "main");

    const found = resourceFile("guide.md", dirs);
    assert.notStrictEqual(found, null);
    if (found !== null) {
      assert.strictEqual(path.isAbsolute(found), true);
      assert.strictEqual(realPath(found), realPath(guidePath));
    }
  });
});

// conformance scenario missing-resource of plain:find-files
await test("missing-resource: returns null when resource is absent from search folders and cwd", async () => {
  const { resourceFile } = await loadPlain();

  await withTempDir("plain-find-missing-", (dir) => {
    const found = resourceFile("absent.md", [dir]);
    assert.strictEqual(found, null);
  });
});

// conformance scenario search-order of plain:find-files
await test("search-order: orders entry dir, template dir and extras without duplicating entry dir", async () => {
  const { resolveTemplateDirs } = await loadPlain();

  await withTempDir("plain-find-order-", (dir) => {
    const entryDir = path.join(dir, "entry");
    const templateDir = path.join(entryDir, "template");
    const extrasDir = path.join(dir, "extras");
    mkdirSync(templateDir, { recursive: true });
    mkdirSync(extrasDir, { recursive: true });
    const entryFile = writeFixture(entryDir, "app.plain", "");

    const dirs = resolveTemplateDirs(entryFile, [entryDir, extrasDir]);
    assert.ok(dirs.length >= 3, `Expected at least 3 search dirs, got ${dirs.length}`);
    assert.strictEqual(realPath(dirs[0] ?? ""), realPath(entryDir));
    assert.strictEqual(realPath(dirs[1] ?? ""), realPath(templateDir));
    assert.strictEqual(realPath(dirs[2] ?? ""), realPath(extrasDir));

    const entryDirCount = dirs.filter((d) => realPath(d) === realPath(entryDir)).length;
    assert.strictEqual(entryDirCount, 1);
  });
});

// acceptance scenario reserved-import of plain:find-files
await test("reserved-import: rejects shadowing a stdlib module in an extra folder with exact diagnostic", async () => {
  const { plainFileParser, resolveTemplateDirs } = await loadPlain();

  await withTempDir("plain-find-reserved-", (dir) => {
    const entryDir = path.join(dir, "app");
    const extraDir = path.join(dir, "extra");
    const entryFile = writeFixture(
      entryDir,
      "main.plain",
      [
        "---",
        "imports: [stdlib/lang/typescript]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Hello.",
      ].join("\n"),
    );
    const shadowPath = writeFixture(extraDir, path.join("stdlib", "lang", "typescript.plain"), ["***implementation reqs***", "", "- Shadow."].join("\n"));

    const dirs = resolveTemplateDirs(entryFile, [extraDir]);
    const error = expectNamedError(() => plainFileParser(entryFile, dirs), "PlainSyntaxError");
    const expected = `Plain syntax error: 'stdlib/lang/typescript' is a reserved name - modules under stdlib/ are turri's standard library - but ${path.resolve(shadowPath)} is a module of that name. Rename it, or the folder it is in.`;
    assert.strictEqual(error.message, expected);
  });
});
