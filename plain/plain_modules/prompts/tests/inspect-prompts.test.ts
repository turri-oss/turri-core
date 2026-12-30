// conformance tests of prompts:inspect-prompts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { withTempDir, writeFixture } from "./support/plain.ts";
import {
  compiledPromptsEntryPath,
  createIsolatedPackageCopy,
  expectedInstallationFailure,
  loadPrompts,
  nativePromptsDir,
  promptsEntryPath,
} from "./support/prompts.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// conformance scenario nested-inclusion of prompts:inspect-prompts
void test("nested-inclusion: bundled questioning/note ignores cwd decoy and expands nested partials", async () => {
  await withTempDir("prompts-nested-inclusion-", (tempDir) => {
    writeFixture(tempDir, "genome/prompts/questioning/note.md", "wrong checkout\n");
    const entryUrl = pathToFileURL(promptsEntryPath()).href;
    const script = [
      `const { formatPrompt } = await import(${JSON.stringify(entryUrl)});`,
      `const rendered = formatPrompt("questioning/note", {`,
      `  level: "low",`,
      `  first: false,`,
      `  capped: true,`,
      `  hasCap: true,`,
      `  cap: "2",`,
      `  breadth: "b",`,
      `  phases: "all",`,
      `});`,
      `process.stdout.write(JSON.stringify({ rendered }));`,
    ].join("\n");
    const stdout = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: tempDir,
      encoding: "utf8",
    });
    const parsed: unknown = JSON.parse(stdout);
    assert.ok(isRecord(parsed), "expected JSON payload from child process");
    const rendered = parsed["rendered"];
    assert.ok(typeof rendered === "string", "expected string for rendered");
    assert.ok(!rendered.includes("wrong checkout"), "bundled prompt must not read cwd decoy");
    assert.ok(
      rendered.includes("What the questions leave open: Decide what is left yourself,"),
      `expected nested partial text in rendered output, got: ${rendered}`,
    );
  });
});

// conformance scenario build-local-templates of prompts:inspect-prompts
void test("build-local-templates: source and compiled entries snapshot their own prompts at import", async () => {
  await withTempDir("prompts-build-local-", (tempDir) => {
    const pkgDir = path.join(tempDir, "pkg");
    createIsolatedPackageCopy(pkgDir, true);
    const sourcePromptPath = writeFixture(pkgDir, "genome/prompts/fixture/version.md", "checkout\n");
    writeFixture(pkgDir, "dist/genome/prompts/fixture/version.md", "build\n");

    const sourceEntryUrl = pathToFileURL(promptsEntryPath(pkgDir)).href;
    const compiledEntryUrl = pathToFileURL(compiledPromptsEntryPath(pkgDir)).href;

    const firstProcessScript = [
      `import { writeFileSync } from "node:fs";`,
      `const srcMod = await import(${JSON.stringify(sourceEntryUrl)});`,
      `const distMod = await import(${JSON.stringify(compiledEntryUrl)});`,
      `writeFileSync(${JSON.stringify(sourcePromptPath)}, "edited\\n", "utf8");`,
      `process.stdout.write(JSON.stringify({`,
      `  source: srcMod.formatPrompt("fixture/version"),`,
      `  compiled: distMod.formatPrompt("fixture/version"),`,
      `}));`,
    ].join("\n");

    const firstStdout = execFileSync(process.execPath, ["--input-type=module", "-e", firstProcessScript], {
      cwd: tempDir,
      encoding: "utf8",
    });
    const firstParsed: unknown = JSON.parse(firstStdout);
    assert.ok(isRecord(firstParsed), "expected JSON payload from first process");
    assert.strictEqual(firstParsed["source"], "checkout");
    assert.strictEqual(firstParsed["compiled"], "build");

    const secondProcessScript = [
      `const srcMod = await import(${JSON.stringify(sourceEntryUrl)});`,
      `const distMod = await import(${JSON.stringify(compiledEntryUrl)});`,
      `process.stdout.write(JSON.stringify({`,
      `  source: srcMod.formatPrompt("fixture/version"),`,
      `  compiled: distMod.formatPrompt("fixture/version"),`,
      `}));`,
    ].join("\n");

    const secondStdout = execFileSync(process.execPath, ["--input-type=module", "-e", secondProcessScript], {
      cwd: tempDir,
      encoding: "utf8",
    });
    const secondParsed: unknown = JSON.parse(secondStdout);
    assert.ok(isRecord(secondParsed), "expected JSON payload from second process");
    assert.strictEqual(secondParsed["source"], "edited");
    assert.strictEqual(secondParsed["compiled"], "build");
  });
});

// conformance scenario installation-cause of prompts:inspect-prompts
void test("installation-cause: PromptError preserves cause identity and formats catalogue diagnostic", async () => {
  const { PromptError } = await loadPrompts();
  const cause = new Error("cannot read prompts");
  const error = new PromptError(cause);

  assert.ok(error instanceof Error);
  assert.ok(error instanceof PromptError);
  assert.strictEqual(error.cause, cause);
  assert.strictEqual(error.name, "PromptError");
  assert.strictEqual(error.message, expectedInstallationFailure(nativePromptsDir(), "cannot read prompts"));
});
