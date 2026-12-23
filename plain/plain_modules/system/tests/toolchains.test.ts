// conformance tests of system:infer-stack
// conformance tests of system:compare-needs
// conformance tests of system:available-languages
// conformance tests of system:probe-versions
// conformance tests of system:inspect-script

import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { system } from "./support.ts";

// conformance scenario pins of system:infer-stack
test("infer-stack: pins", () => {
  const needs = system.stackOf(
    "Go 1.9 Go 1.25 React REACT Node.js 22 Python 3.12",
  );
  assert.deepStrictEqual(needs, [
    { toolchain: "Python", commands: ["python3", "python"], words: ["python"] },
    {
      toolchain: "Node",
      commands: ["node"],
      words: ["react", "node.js"],
      version: "22",
    },
    {
      toolchain: "Go",
      commands: ["go"],
      words: ["go 1.9", "go 1.25"],
      version: "1.25",
    },
  ]);
});

// conformance scenario alternatives of system:compare-needs
test("compare-needs: alternatives", () => {
  const present = new Set(["python", "go", "node"]);
  const versions = new Map<string, string | undefined>([
    ["Go", "1.24.9"],
    ["Java", "17"],
  ]);
  const result = system.needsAgainst(
    [{ module: "app", reqs: ["Python Go 1.25 Java 21 Node 24"] }],
    (cmd) => present.has(cmd),
    versions,
  );
  assert.strictEqual(result.length, 1);
  const app = result[0];
  assert.ok(app);
  assert.deepStrictEqual(
    app.missing.map((n) => n.toolchain),
    ["Java"],
  );
  assert.deepStrictEqual(
    app.older.map((n) => ({ toolchain: n.toolchain, found: n.found })),
    [{ toolchain: "Go", found: "1.24.9" }],
  );
});

// conformance scenario combined-check of system:available-languages
test("available-languages: combined-check", () => {
  const present = new Set(["uv", "node", "java"]);
  const combined = system.languagesOnMachine(
    system.toolchainCheck(
      (cmd) => present.has(cmd),
      () => false,
    ),
  );
  assert.deepStrictEqual(
    combined.ready.map((l) => l.language),
    ["Python"],
  );

  const byCommandOnly = system.languagesOnMachine((cmd) => present.has(cmd));
  assert.deepStrictEqual(
    byCommandOnly.ready.map((l) => l.language),
    ["Python", "Java"],
  );
});

// conformance scenario banner-and-number of system:probe-versions
test("probe-versions: banner-and-number", async () => {
  const prevPath = process.env.PATH;
  try {
    process.env.PATH = `${path.dirname(process.execPath)}${path.delimiter}${prevPath ?? ""}`;
    assert.strictEqual(system.versionHere("Node"), process.versions.node);
    assert.strictEqual(
      await system.versionHereAsync("Node"),
      process.versions.node,
    );
    const banner = system.probeCommandVersion("node");
    assert.ok(banner !== undefined && banner.startsWith("v"));
    assert.ok(banner.includes(process.versions.node));
  } finally {
    if (prevPath === undefined) {
      delete process.env.PATH;
    } else {
      process.env.PATH = prevPath;
    }
  }
});

// conformance scenario wrapped-command of system:inspect-script
test("inspect-script: wrapped-command", () => {
  const findings = system.scriptAgainstMachine(
    "timeout 5s npm test && npm run lint; /usr/bin/java # cargo",
    { has: () => false, exists: () => false },
  );
  assert.deepStrictEqual(findings, [
    "names `/usr/bin/java`, which this machine does not have",
    "runs `npm`, which is not on this machine's PATH",
  ]);
});
