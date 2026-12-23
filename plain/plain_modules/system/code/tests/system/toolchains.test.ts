/**
 * Unit tests for toolchains.ts: stack inference, needs comparison, languages, version probing, and script inspection.
 * Covers system:infer-stack, system:compare-needs, system:available-languages,
 * system:probe-versions, and system:inspect-script.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  STDLIB_LANGUAGES,
  jdkHere,
  jdkHereAsync,
  languagesOnMachine,
  needsAgainst,
  olderThan,
  probeCommandVersion,
  readScript,
  scriptAgainstMachine,
  stackOf,
  toolchainCheck,
  versionHere,
  versionHereAsync,
  versionIn,
} from "../../src/system/toolchains.ts";

describe("system:infer-stack", () => {
  it("infers toolchains in catalogue order with distinct lowercase words and highest pin", () => {
    const needs = stackOf("Go 1.9 Go 1.25 React REACT Node.js 22 Python 3.12");
    expect(needs.map((n) => n.toolchain)).toEqual(["Python", "Node", "Go"]);
    expect(needs[0]?.version).toBeUndefined();
    expect(needs[1]?.words).toEqual(["react", "node.js"]);
    expect(needs[1]?.version).toBe("22");
    expect(needs[2]?.version).toBe("1.25");
  });
});

describe("system:compare-needs", () => {
  it("compares numeric version components with zero padding", () => {
    expect(olderThan("1.24.9", "1.25")).toBe(true);
    expect(olderThan("1.25.0", "1.25")).toBe(false);
    expect(olderThan("22.18", "22.19")).toBe(true);
  });

  it("reports missing and older toolchains per module", () => {
    const res = needsAgainst(
      [{ module: "app", reqs: ["Python", "Go 1.25", "Java 21", "Node 24"] }],
      (cmd) => cmd === "python3" || cmd === "go" || cmd === "node",
      new Map([
        ["Go", "1.24.9"],
        ["Java", "17"],
      ]),
    );
    expect(res).toHaveLength(1);
    expect(res[0]?.missing.map((m) => m.toolchain)).toEqual(["Java"]);
    expect(res[0]?.older.map((o) => ({ toolchain: o.toolchain, found: o.found }))).toEqual([{ toolchain: "Go", found: "1.24.9" }]);
  });
});

describe("system:available-languages", () => {
  it("partitions STDLIB_LANGUAGES using custom and combined JDK checks", () => {
    expect(STDLIB_LANGUAGES.length).toBe(5);
    const has = (cmd: string) => cmd === "uv" || cmd === "node" || cmd === "java";
    const combined = languagesOnMachine(toolchainCheck(has, () => false));
    expect(combined.ready.map((l) => l.language)).toEqual(["Python"]);

    const commandsOnly = languagesOnMachine(has);
    expect(commandsOnly.ready.map((l) => l.language)).toEqual(["Python", "Java"]);
  });

  it("checks JDK availability synchronously and asynchronously", async () => {
    expect(typeof jdkHere()).toBe("boolean");
    await expect(jdkHereAsync()).resolves.toBe(jdkHere());
  });
});

describe("system:probe-versions", () => {
  it("extracts versions from output and probes Node synchronously and asynchronously", async () => {
    expect(versionIn("Node", "v22.19.0")).toBe("22.19.0");
    expect(versionIn("Node", "no version here")).toBeUndefined();
    expect(versionIn("Unknown", "1.0.0")).toBeUndefined();
    expect(versionHere("Unknown")).toBeUndefined();
    await expect(versionHereAsync("Unknown")).resolves.toBeUndefined();
    expect(versionHere("Node")).toMatch(/^\d+\.\d+\.\d+/);
    await expect(versionHereAsync("Node")).resolves.toMatch(/^\d+\.\d+\.\d+/);
    expect(probeCommandVersion("node")).toMatch(/^v\d+/);
    expect(probeCommandVersion("nonexistent-turri-probe-xyz")).toBeUndefined();
    expect(probeCommandVersion("nonexistent-turri-probe-xyz")).toBeUndefined();
  });
});

describe("system:inspect-script", () => {
  it("reports missing paths then missing commands, ignoring comments and duplicates", () => {
    const findings = scriptAgainstMachine("timeout 5s npm test && npm run lint; /usr/bin/java # cargo", {
      has: () => false,
      exists: () => false,
    });
    expect(findings).toEqual(["names `/usr/bin/java`, which this machine does not have", "runs `npm`, which is not on this machine's PATH"]);
    expect(readScript("/nonexistent/turri-script-xyz.sh")).toBeUndefined();

    const dir = mkdtempSync(join(tmpdir(), "turri-script-"));
    try {
      const file = join(dir, "test.sh");
      writeFileSync(file, "#!/bin/sh\necho é\n", "utf8");
      expect(readScript(file)).toBe("#!/bin/sh\necho é\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
