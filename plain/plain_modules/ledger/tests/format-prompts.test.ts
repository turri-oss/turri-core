// conformance tests of prompts:format-prompts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { createIsolatedPackageCopy, expectedInstallationFailure, loadPrompts, nativePromptsDir, promptsEntryPath } from "./support/prompts.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function captureError(run: () => unknown): unknown {
  let caught: unknown;
  let threw = false;
  try {
    run();
  } catch (error: unknown) {
    threw = true;
    caught = error;
  }
  assert.strictEqual(threw, true, "expected call to throw");
  return caught;
}

// conformance scenario raw-text of prompts:format-prompts
void test("raw-text: rules/plain-rules inserts raw text without escaping or trailing newline", async () => {
  const { formatPrompt } = await loadPrompts();
  const rendered = formatPrompt("rules/plain-rules", { rules: "<a>&" });
  assert.strictEqual(rendered.endsWith("\n"), false, "expected no trailing newline");
  assert.ok(rendered.endsWith("<a>&\n</plain-rules>"), `expected raw text before closing tag, got: ${rendered.slice(-40)}`);
});

// acceptance scenario malformed-bundled-template of prompts:format-prompts
void test("malformed-bundled-template: import succeeds and formatting broken bundled template throws PromptError", async () => {
  await withTempDir("prompts-malformed-bundled-", (tempDir) => {
    const pkgDir = path.join(tempDir, "pkg");
    createIsolatedPackageCopy(pkgDir, false);
    writeFixture(pkgDir, "genome/prompts/fixture/broken.md", "{{{");

    const entryUrl = pathToFileURL(promptsEntryPath(pkgDir)).href;
    const script = [
      `const mod = await import(${JSON.stringify(entryUrl)});`,
      `let threw = false;`,
      `let isPromptError = false;`,
      `let outerName = "";`,
      `let outerMessage = "";`,
      `let causeIsOrdinaryError = false;`,
      `let causeMessage = "";`,
      `try {`,
      `  mod.formatPrompt("fixture/broken");`,
      `} catch (error) {`,
      `  threw = true;`,
      `  isPromptError = error instanceof mod.PromptError;`,
      `  if (error instanceof Error) {`,
      `    outerName = error.name;`,
      `    outerMessage = error.message;`,
      `    const cause = error.cause;`,
      `    if (cause instanceof Error) {`,
      `      causeIsOrdinaryError = cause.constructor === Error && !(cause instanceof mod.PromptError);`,
      `      causeMessage = cause.message;`,
      `    }`,
      `  }`,
      `}`,
      `process.stdout.write(JSON.stringify({`,
      `  threw,`,
      `  isPromptError,`,
      `  outerName,`,
      `  outerMessage,`,
      `  causeIsOrdinaryError,`,
      `  causeMessage,`,
      `}));`,
    ].join("\n");

    const stdout = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: tempDir,
      encoding: "utf8",
    });
    const parsed: unknown = JSON.parse(stdout);
    assert.ok(isRecord(parsed), "expected JSON payload from child process");
    assert.strictEqual(parsed["threw"], true);
    assert.strictEqual(parsed["isPromptError"], true);
    assert.strictEqual(parsed["outerName"], "PromptError");
    assert.strictEqual(parsed["causeIsOrdinaryError"], true);

    const outerMessage = parsed["outerMessage"];
    const causeMessage = parsed["causeMessage"];
    assert.ok(typeof outerMessage === "string", "expected string for outerMessage");
    assert.ok(typeof causeMessage === "string", "expected string for causeMessage");

    assert.ok(causeMessage.includes("fixture/broken"), `expected prompt name in cause: ${causeMessage}`);
    assert.ok(causeMessage.includes("three braces"), `expected three braces diagnostic in cause: ${causeMessage}`);
    assert.ok(outerMessage.includes("fixture/broken"), `expected prompt name in outer message: ${outerMessage}`);
    assert.ok(outerMessage.includes("three braces"), `expected three braces diagnostic in outer message: ${outerMessage}`);
    assert.ok(outerMessage.includes(causeMessage), `expected full cause message in outer message: ${outerMessage}`);
    assert.ok(outerMessage.includes(nativePromptsDir(pkgDir)), `expected copy prompts dir ${nativePromptsDir(pkgDir)} in outer message: ${outerMessage}`);
  });
});

// acceptance scenario invalid-bundled-name of prompts:format-prompts
void test("invalid-bundled-name: formatting Rules.md throws PromptError with invalid-name cause", async () => {
  const { formatPrompt, PromptError } = await loadPrompts();
  const caught = captureError(() => formatPrompt("Rules.md"));

  assert.ok(caught instanceof PromptError);
  assert.strictEqual(caught.name, "PromptError");
  const cause: unknown = caught.cause;
  assert.ok(cause instanceof Error);
  assert.strictEqual(cause.constructor, Error);
  assert.strictEqual(cause.message, 'prompt "Rules.md": a prompt is named by its path in its folder, lowercase, without .md');
  assert.strictEqual(caught.message, expectedInstallationFailure(nativePromptsDir(), cause.message));
});

// acceptance scenario absent-bundled-template of prompts:format-prompts
void test("absent-bundled-template: formatting missing bundled template throws PromptError with snapshot-miss cause", async () => {
  const { formatPrompt, PromptError } = await loadPrompts();
  const caught = captureError(() => formatPrompt("rules/no-such-authoring-rule"));

  assert.ok(caught instanceof PromptError);
  assert.strictEqual(caught.name, "PromptError");
  const cause: unknown = caught.cause;
  assert.ok(cause instanceof Error);
  assert.strictEqual(cause.constructor, Error);
  assert.strictEqual("code" in cause, false, "expected ordinary error, not a filesystem error");
  assert.strictEqual(cause.message, "prompt rules/no-such-authoring-rule: missing from the prompt snapshot");
});

// acceptance scenario wrong-bundled-value of prompts:format-prompts
void test("wrong-bundled-value: passing boolean for text value throws PromptError with type-mismatch cause", async () => {
  const { formatPrompt, PromptError } = await loadPrompts();
  const caught = captureError(() => formatPrompt("rules/plain-rules", { rules: true }));

  assert.ok(caught instanceof PromptError);
  assert.strictEqual(caught.name, "PromptError");
  const cause: unknown = caught.cause;
  assert.ok(cause instanceof Error);
  assert.strictEqual(cause.constructor, Error);
  assert.strictEqual(cause.message, "prompt rules/plain-rules: rules is a text, a string - given a boolean");
  assert.strictEqual(caught.message, expectedInstallationFailure(nativePromptsDir(), cause.message));
});
