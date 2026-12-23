/**
 * Unit tests for environment.ts: Node version support, core/pi identity, and synchronous runs.
 * Covers system:node-support, system:core-identity, and system:run-command (runs).
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_DIR, MIN_NODE, PACKAGE_ROOT, coreIdentity, coreVersion, nodeVersionOk, piVersion, runs } from "../../src/system/environment.ts";

describe("system:node-support", () => {
  it("defines MIN_NODE as [22, 19]", () => {
    expect(MIN_NODE).toEqual([22, 19]);
  });

  it("accepts versions >= 22.19 and rejects older ones", () => {
    expect(nodeVersionOk("22.19.0")).toBe(true);
    expect(nodeVersionOk("22.20.1")).toBe(true);
    expect(nodeVersionOk("23.0.0")).toBe(true);
    expect(nodeVersionOk("22.18.99")).toBe(false);
    expect(nodeVersionOk("20.10.0")).toBe(false);
    expect(nodeVersionOk("22")).toBe(false);
  });
  it("defaults to running Node version when called with no arguments", () => {
    expect(nodeVersionOk()).toBe(true);
  });
});

describe("system:core-identity", () => {
  it("locates PACKAGE_ROOT two folders above src/system and AGENT_DIR under home", () => {
    expect(PACKAGE_ROOT).toBe(resolve(import.meta.dirname, "../.."));
    expect(AGENT_DIR).toBe(join(homedir(), ".pi", "agent"));
  });

  it("reports package version, null git fields when .git is absent, and exact pi version", () => {
    const piPkgPath = join(PACKAGE_ROOT, "node_modules", "@earendil-works", "pi-coding-agent", "package.json");
    const expectedPi = (JSON.parse(readFileSync(piPkgPath, "utf8")) as { version: string }).version;

    const id = coreIdentity();
    expect(id.version).toBe("0.1.0");
    expect(id.git_commit).toBeNull();
    expect(id.git_dirty).toBeNull();

    expect(piVersion()).toBe(expectedPi);
    const ver = coreVersion();
    expect(ver).toEqual({
      version: "0.1.0",
      commit: null,
      changed: null,
      pi: expectedPi,
    });
  });
});

describe("system:run-command runs", () => {
  it("returns true for default --version on node and false on nonzero exit or missing command", () => {
    expect(runs(process.execPath)).toBe(true);
    expect(runs(process.execPath, ["-e", "process.exit(1)"])).toBe(false);
    expect(runs("nonexistent-command-xyz-12345")).toBe(false);
  });
});
