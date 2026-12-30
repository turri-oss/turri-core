import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as systemIndex from "../../src/system/index.ts";
import {
  STDLIB_LANGUAGES,
  jdkHere,
  jdkHereAsync,
  languagesOnMachine,
  needsAgainst,
  olderThan,
  onMachinePath,
  probeCommandVersion,
  readScript,
  scriptAgainstMachine,
  stackOf,
  toolchainCheck,
  versionHere,
  versionHereAsync,
  versionIn,
} from "../../src/system/toolchains.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("infer-stack and compare-needs", () => {
  it("lists toolchains once in catalogue order with distinct lowercase words and highest pin", () => {
    const needs = stackOf("Go 1.9 Go 1.25 React REACT Node.js 22 Python 3.12");
    expect(needs).toEqual([
      { toolchain: "Python", commands: ["python3", "python"], words: ["python"] },
      { toolchain: "Node", commands: ["node"], words: ["react", "node.js"], version: "22" },
      { toolchain: "Go", commands: ["go"], words: ["go 1.9", "go 1.25"], version: "1.25" },
    ]);

    expect(stackOf("Go 1.25 Go 1.25.0")[0]?.version).toBe("1.25");
    expect(stackOf("Rust 1.80.0 and Rust 1.80.1")[0]?.version).toBe("1.80.1");
    expect(stackOf("Java 21 with C++ and Zig and Odin and Ruby and PHP and Elixir").map((n) => n.toolchain)).toEqual([
      "Java",
      "C/C++",
      "Zig",
      "Odin",
      "Ruby",
      "PHP",
      "Elixir",
    ]);
  });

  it("compares numeric components through requested precision with zero padding", () => {
    expect(olderThan("1.24.9", "1.25")).toBe(true);
    expect(olderThan("1.25.0", "1.25")).toBe(false);
    expect(olderThan("1.25", "1.25.1")).toBe(true);
    expect(olderThan("1.25", "1.25.0")).toBe(false);
    expect(olderThan("1.9", "1.25")).toBe(true);
    expect(olderThan("1.25", "1.9")).toBe(false);
    expect(olderThan("17", "21")).toBe(true);
  });

  it("checks alternatives and flags only present pinned tools with older known versions", () => {
    const present = new Set(["python", "go", "node"]);
    const versions = new Map<string, string | undefined>([
      ["Go", "1.24.9"],
      ["Java", "17"],
    ]);
    const result = needsAgainst([{ module: "app", reqs: ["Python Go 1.25", "Java 21 Node 24"] }], (cmd) => present.has(cmd), versions);
    expect(result).toHaveLength(1);
    const app = result[0]!;
    expect(app.module).toBe("app");
    expect(app.missing.map((n) => n.toolchain)).toEqual(["Java"]);
    expect(app.older).toEqual([{ toolchain: "Go", commands: ["go"], words: ["go 1.25"], version: "1.25", found: "1.24.9" }]);
  });
});

describe("available-languages", () => {
  it("partitions STDLIB_LANGUAGES in order using custom or combined checks", async () => {
    expect(STDLIB_LANGUAGES.map((l) => l.language)).toEqual(["Python", "TypeScript", "Go", "Rust", "Java"]);

    const present = new Set(["uv", "node", "java"]);
    const has = (cmd: string): boolean => present.has(cmd);

    const combined = languagesOnMachine(toolchainCheck(has, () => false));
    expect(combined.ready.map((l) => l.language)).toEqual(["Python"]);
    expect(combined.missing.map((l) => l.language)).toEqual(["TypeScript", "Go", "Rust", "Java"]);

    const raw = languagesOnMachine(has);
    expect(raw.ready.map((l) => l.language)).toEqual(["Python", "Java"]);
    expect(raw.missing.map((l) => l.language)).toEqual(["TypeScript", "Go", "Rust"]);

    expect(typeof jdkHere()).toBe("boolean");
    expect(typeof (await jdkHereAsync())).toBe("boolean");
    expect(typeof onMachinePath("node")).toBe("boolean");
  });
});

describe("probe-versions", () => {
  it("extracts supported versions from output and probes running Node", async () => {
    expect(versionIn("Go", "go version go1.25.1 darwin/arm64")).toBe("1.25.1");
    expect(versionIn("Java", 'openjdk version "21.0.4" 2024-07-16')).toBe("21.0.4");
    expect(versionIn("Node", "v22.19.0\n")).toBe("22.19.0");
    expect(versionIn("Rust", "cargo 1.85.0 (abcdef 2025-01-01)")).toBe("1.85.0");
    expect(versionIn("Unknown", "v1.0.0")).toBeUndefined();
    expect(versionIn("Node", "no match here")).toBeUndefined();

    const savedPath = process.env.PATH;
    const sep = process.platform === "win32" ? ";" : ":";
    process.env.PATH = `${dirname(process.execPath)}${sep}${savedPath ?? ""}`;
    try {
      expect(versionHere("Node")).toBe(process.versions.node);
      expect(await versionHereAsync("Node")).toBe(process.versions.node);
      expect(versionHere("Unknown")).toBeUndefined();
      expect(await versionHereAsync("Unknown")).toBeUndefined();
      expect(probeCommandVersion("node")).toBe(`v${process.versions.node}`);
    } finally {
      process.env.PATH = savedPath;
    }

    expect(probeCommandVersion("turri-nonexistent-probe-cmd")).toBeUndefined();
    expect(probeCommandVersion("turri-nonexistent-probe-cmd")).toBeUndefined();
  });

  it("skips Picked up lines, handles nonzero normal exit and caches results", () => {
    if (process.platform === "win32") return;
    const binDir = makeTempDir("turri-probe-bin-");
    const cmdName = `turri-probe-fake-${process.pid}`;
    const scriptPath = join(binDir, cmdName);
    writeFileSync(scriptPath, '#!/bin/sh\necho "Picked up JAVA_TOOL_OPTIONS: -Xmx1g" >&2\necho "  demo-tool 1.2.3  " >&2\nexit 1\n', "utf8");
    chmodSync(scriptPath, 0o755);

    const savedPath = process.env.PATH;
    process.env.PATH = `${binDir}:${savedPath ?? ""}`;
    try {
      expect(probeCommandVersion(cmdName)).toBe("demo-tool 1.2.3");
      rmSync(scriptPath);
      expect(probeCommandVersion(cmdName)).toBe("demo-tool 1.2.3");
    } finally {
      process.env.PATH = savedPath;
    }
  });
});

describe("inspect-script", () => {
  it("reads UTF-8 script text or returns undefined on failure", () => {
    const dir = makeTempDir("turri-script-");
    const file = join(dir, "run.sh");
    writeFileSync(file, "echo café\n", "utf8");
    expect(readScript(file)).toBe("echo café\n");
    expect(readScript(join(dir, "missing.sh"))).toBeUndefined();
  });

  it("reports missing system paths then commands per line without duplicates, ignoring comments", () => {
    const script = "timeout 5s npm test && npm run lint; /usr/bin/java # cargo";
    expect(scriptAgainstMachine(script, { has: () => false, exists: () => false })).toEqual([
      "names `/usr/bin/java`, which this machine does not have",
      "runs `npm`, which is not on this machine's PATH",
    ]);

    const wrapped = "FOO=1 exec python3 app.py | uv run pytest\nexport PATH=/opt/custom/bin\n$(go test ./...)";
    expect(scriptAgainstMachine(wrapped, { has: (c) => c === "python3", exists: () => false })).toEqual([
      "runs `uv`, which is not on this machine's PATH",
      "names `/opt/custom/bin`, which this machine does not have",
      "runs `go`, which is not on this machine's PATH",
    ]);
  });
});

describe("system entry point contract", () => {
  it("exports exactly the declared non-direct-only runtime values", () => {
    const expectedExports = [
      "ConcurrencyGate",
      "LINUX_MACHINE",
      "MACOS_MACHINE",
      "MIN_NODE",
      "PACKAGE_ROOT",
      "STDLIB_LANGUAGES",
      "canonicalPath",
      "checkNode",
      "coreIdentity",
      "coreVersion",
      "describeChecks",
      "isFileAt",
      "isFolder",
      "jdkHere",
      "jdkHereAsync",
      "languagesOnMachine",
      "machineReadable",
      "missingToolchain",
      "needsAgainst",
      "nodeVersionOk",
      "onMachinePath",
      "onThisMachine",
      "probeCommandVersion",
      "readScript",
      "scriptAgainstMachine",
      "spawnAsync",
      "stackOf",
      "toolchainCheck",
      "verdictOf",
      "versionHere",
      "versionHereAsync",
      "writeAtomically",
      "yieldToHost",
    ].sort();
    expect(Object.keys(systemIndex).sort()).toEqual(expectedExports);
  });
});
