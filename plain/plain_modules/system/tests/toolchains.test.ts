// conformance tests of system:infer-stack
// conformance tests of system:compare-needs
// conformance tests of system:available-languages
// conformance tests of system:probe-versions
// conformance tests of system:inspect-script

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const systemEntryUrl = pathToFileURL(
  path.resolve(process.cwd(), "src/system/index.ts"),
).href;
const {
  stackOf,
  needsAgainst,
  toolchainCheck,
  languagesOnMachine,
  versionHere,
  versionHereAsync,
  probeCommandVersion,
  scriptAgainstMachine,
} = await import(systemEntryUrl);

// conformance scenario pins of system:infer-stack
test("conformance scenario pins of system:infer-stack", () => {
  const needs = stackOf("Go 1.9 Go 1.25 React REACT Node.js 22 Python 3.12");

  assert.strictEqual(needs.length, 3);
  assert.strictEqual(needs[0].toolchain, "Python");
  assert.strictEqual(needs[0].version, undefined);
  assert.deepStrictEqual(needs[0].words, ["python"]);

  assert.strictEqual(needs[1].toolchain, "Node");
  assert.strictEqual(needs[1].version, "22");
  assert.deepStrictEqual(needs[1].words, ["react", "node.js"]);

  assert.strictEqual(needs[2].toolchain, "Go");
  assert.strictEqual(needs[2].version, "1.25");
  assert.deepStrictEqual(needs[2].words, ["go 1.9", "go 1.25"]);
});

// conformance scenario alternatives of system:compare-needs
test("conformance scenario alternatives of system:compare-needs", () => {
  const present = new Set(["python", "go", "node"]);
  const versions = new Map<string, string | undefined>([
    ["Go", "1.24.9"],
    ["Java", "17"],
  ]);

  const results = needsAgainst(
    [{ module: "app", reqs: ["Python Go 1.25 Java 21 Node 24"] }],
    (command: string) => present.has(command),
    versions,
  );

  assert.strictEqual(results.length, 1);
  assert.strictEqual(results[0].module, "app");
  assert.deepStrictEqual(
    results[0].missing.map((need: { toolchain: string }) => need.toolchain),
    ["Java"],
  );
  assert.strictEqual(results[0].older.length, 1);
  assert.strictEqual(results[0].older[0].toolchain, "Go");
  assert.strictEqual(results[0].older[0].version, "1.25");
  assert.strictEqual(results[0].older[0].found, "1.24.9");
});

// conformance scenario combined-check of system:available-languages
test("conformance scenario combined-check of system:available-languages", () => {
  const present = new Set(["uv", "node", "java"]);
  const has = (command: string) => present.has(command);

  const combined = languagesOnMachine(toolchainCheck(has, () => false));
  assert.deepStrictEqual(
    combined.ready.map((entry: { language: string }) => entry.language),
    ["Python"],
  );
  assert.deepStrictEqual(
    combined.missing.map((entry: { language: string }) => entry.language),
    ["TypeScript", "Go", "Rust", "Java"],
  );

  const commandOnly = languagesOnMachine(has);
  assert.deepStrictEqual(
    commandOnly.ready.map((entry: { language: string }) => entry.language),
    ["Python", "Java"],
  );
  assert.deepStrictEqual(
    commandOnly.missing.map((entry: { language: string }) => entry.language),
    ["TypeScript", "Go", "Rust"],
  );
});

// conformance scenario banner-and-number of system:probe-versions
test("conformance scenario banner-and-number of system:probe-versions", async () => {
  const previousPath = process.env.PATH;
  const nodeDir = path.dirname(process.execPath);
  process.env.PATH = previousPath
    ? `${nodeDir}${path.delimiter}${previousPath}`
    : nodeDir;

  try {
    const expectedNumeric = process.versions.node;
    const expectedBanner = process.version;

    assert.strictEqual(versionHere("Node"), expectedNumeric);
    assert.strictEqual(await versionHereAsync("Node"), expectedNumeric);
    assert.strictEqual(probeCommandVersion("node"), expectedBanner);
  } finally {
    if (previousPath === undefined) {
      delete process.env.PATH;
    } else {
      process.env.PATH = previousPath;
    }
  }
});

// conformance scenario wrapped-command of system:inspect-script
test("conformance scenario wrapped-command of system:inspect-script", () => {
  const findings = scriptAgainstMachine(
    "timeout 5s npm test && npm run lint; /usr/bin/java # cargo",
    {
      has: () => false,
      exists: () => false,
    },
  );

  assert.deepStrictEqual(findings, [
    "names `/usr/bin/java`, which this machine does not have",
    "runs `npm`, which is not on this machine's PATH",
  ]);
});
