import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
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
  STDLIB_LANGUAGES,
  toolchainCheck,
  versionHere,
  versionHereAsync,
  versionIn,
} from "../../src/system/toolchains.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "turri-tc-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("infer-stack", () => {
  it("returns toolchains in catalogue order with deduplicated lowercase words and highest pin", () => {
    expect(stackOf("Go 1.9 Go 1.25 React REACT Node.js 22 Python 3.12")).toEqual([
      { toolchain: "Python", commands: ["python3", "python"], words: ["python"] },
      { toolchain: "Node", commands: ["node"], words: ["react", "node.js"], version: "22" },
      { toolchain: "Go", commands: ["go"], words: ["go 1.9", "go 1.25"], version: "1.25" },
    ]);
  });

  it("keeps the first pin on ties", () => {
    expect(stackOf("Node 22.0 and Node 22")).toEqual([{ toolchain: "Node", commands: ["node"], words: ["node"], version: "22.0" }]);
  });
});

describe("compare-needs", () => {
  it("compares numeric components through the requested precision", () => {
    expect(olderThan("1.24.9", "1.25")).toBe(true);
    expect(olderThan("1.25.0", "1.25")).toBe(false);
    expect(olderThan("1.25", "1.25.1")).toBe(true);
    expect(olderThan("21", "21")).toBe(false);
  });

  it("reports missing and older toolchains per module in input order across multi-line requirements", () => {
    const present = new Set(["python", "go", "node"]);
    const versions = new Map<string, string | undefined>([
      ["Go", "1.24.9"],
      ["Java", "17"],
    ]);
    const res = needsAgainst(
      [
        { module: "app", reqs: ["Python", "Go 1.25", "Java 21 Node 24"] },
        { module: "cli", reqs: ["Rust 1.85", "Node 20"] },
      ],
      (cmd) => present.has(cmd),
      versions,
    );
    expect(res.map((r) => r.module)).toEqual(["app", "cli"]);
    expect(res[0]!.missing.map((m) => m.toolchain)).toEqual(["Java"]);
    expect(res[0]!.older).toEqual([{ toolchain: "Go", commands: ["go"], words: ["go 1.25"], version: "1.25", found: "1.24.9" }]);
    expect(res[1]!.needs.map((n) => n.toolchain)).toEqual(["Node", "Rust"]);
    expect(res[1]!.missing.map((m) => m.toolchain)).toEqual(["Rust"]);
    expect(res[1]!.older).toEqual([]);
  });
});

describe("find-command host presence", () => {
  it("checks command presence on the current host PATH via onMachinePath", () => {
    const dir = makeTempDir();
    const cmdName = "turri-host-path-probe-cmd";
    const cmdPath = join(dir, cmdName);
    writeFileSync(cmdPath, "#!/bin/sh\n");
    chmodSync(cmdPath, 0o755);

    const prevPath = process.env.PATH;
    try {
      process.env.PATH = `${dir}${delimiter}${prevPath ?? ""}`;
      expect(onMachinePath(cmdName)).toBe(true);
      expect(onMachinePath("turri-definitely-absent-cmd-xyz")).toBe(false);
    } finally {
      if (prevPath === undefined) delete process.env.PATH;
      else process.env.PATH = prevPath;
    }
  });
});

describe("available-languages", () => {
  it("partitions stdlib languages with custom, combined and default checks", () => {
    expect(STDLIB_LANGUAGES.map((l) => l.language)).toEqual(["Python", "TypeScript", "Go", "Rust", "Java"]);
    const present = new Set(["uv", "node", "java"]);
    const has = (cmd: string): boolean => present.has(cmd);

    const noJdk = languagesOnMachine(toolchainCheck(has, () => false));
    expect(noJdk.ready.map((l) => l.language)).toEqual(["Python"]);
    expect(noJdk.missing.map((l) => l.language)).toEqual(["TypeScript", "Go", "Rust", "Java"]);

    const withJdk = languagesOnMachine(toolchainCheck(has, () => true));
    expect(withJdk.ready.map((l) => l.language)).toEqual(["Python", "Java"]);
    expect(withJdk.missing.map((l) => l.language)).toEqual(["TypeScript", "Go", "Rust"]);

    const pathOnly = languagesOnMachine(has);
    expect(pathOnly.ready.map((l) => l.language)).toEqual(["Python", "Java"]);

    const defaults = languagesOnMachine();
    expect(defaults.ready.length + defaults.missing.length).toBe(STDLIB_LANGUAGES.length);
  });

  it("returns boolean JDK availability synchronously and asynchronously", async () => {
    const syncResult = jdkHere();
    const asyncResult = await jdkHereAsync();
    expect(typeof syncResult).toBe("boolean");
    expect(asyncResult).toBe(syncResult);
  });
});

describe("probe-versions", () => {
  it("extracts version numbers from known toolchain outputs", () => {
    expect(versionIn("Go", "go version go1.25.1 darwin/arm64")).toBe("1.25.1");
    expect(versionIn("Java", 'openjdk version "21.0.4" 2024-07-16')).toBe("21.0.4");
    expect(versionIn("Node", "v22.19.0")).toBe("22.19.0");
    expect(versionIn("Rust", "cargo 1.85.0 (d73d2caf9 2024-12-31)")).toBe("1.85.0");
    expect(versionIn("Python", "Python 3.12.0")).toBeUndefined();
    expect(versionIn("Node", "no version here")).toBeUndefined();
  });

  it("probes the running Node version synchronously, asynchronously and as a banner", async () => {
    const expected = process.versions.node;
    const prevPath = process.env.PATH;
    try {
      process.env.PATH = `${dirname(process.execPath)}${delimiter}${prevPath ?? ""}`;
      expect(versionHere("Node")).toBe(expected);
      expect(await versionHereAsync("Node")).toBe(expected);
      expect(probeCommandVersion("node")).toBe(`v${expected}`);
    } finally {
      if (prevPath === undefined) delete process.env.PATH;
      else process.env.PATH = prevPath;
    }
    expect(versionHere("Unknown")).toBeUndefined();
    expect(await versionHereAsync("Unknown")).toBeUndefined();
    expect(probeCommandVersion("nonexistent-cmd-turri-xyz")).toBeUndefined();
  });

  it("extracts versions from stderr and nonzero exits and returns undefined when command is missing", async () => {
    const dir = makeTempDir();
    const fakeGo = join(dir, "go");
    writeFileSync(fakeGo, "#!/bin/sh\necho 'go version go1.25.3 linux/amd64' >&2\nexit 1\n");
    chmodSync(fakeGo, 0o755);

    const prevPath = process.env.PATH;
    try {
      process.env.PATH = dir;
      expect(versionHere("Go")).toBe("1.25.3");
      expect(await versionHereAsync("Go")).toBe("1.25.3");

      process.env.PATH = makeTempDir();
      expect(versionHere("Go")).toBeUndefined();
      expect(await versionHereAsync("Go")).toBeUndefined();
    } finally {
      if (prevPath === undefined) delete process.env.PATH;
      else process.env.PATH = prevPath;
    }
  });

  it("skips Picked up lines and caches both found banners and absence", () => {
    const dir = makeTempDir();
    const fakeCmd = join(dir, "fake-banner-tool");
    writeFileSync(fakeCmd, "#!/bin/sh\necho 'Picked up JAVA_TOOL_OPTIONS: -Xmx1g' >&2\necho '  fake-tool 1.2.3  '\nexit 1\n");
    chmodSync(fakeCmd, 0o755);

    expect(probeCommandVersion(fakeCmd)).toBe("fake-tool 1.2.3");
    rmSync(fakeCmd);
    expect(probeCommandVersion(fakeCmd)).toBe("fake-tool 1.2.3");

    const absentCmd = join(dir, "absent-then-created-tool");
    expect(probeCommandVersion(absentCmd)).toBeUndefined();
    writeFileSync(absentCmd, "#!/bin/sh\necho 'late-tool 9.9.9'\n");
    chmodSync(absentCmd, 0o755);
    expect(probeCommandVersion(absentCmd)).toBeUndefined();
  });
});

describe("inspect-script", () => {
  it("reads existing scripts and returns undefined on read failure", () => {
    const dir = makeTempDir();
    const file = join(dir, "run.sh");
    writeFileSync(file, "#!/bin/sh\necho hi\n", "utf8");
    expect(readScript(file)).toBe("#!/bin/sh\necho hi\n");
    expect(readScript(join(dir, "missing.sh"))).toBeUndefined();
  });

  it("reports missing system paths before missing recognised commands without duplicates", () => {
    const script = ["timeout 5s npm test && npm run lint; /usr/bin/java # cargo", "FOO=bar exec pytest | grep ok"].join("\n");
    const findings = scriptAgainstMachine(script, { has: () => false, exists: () => false });
    expect(findings).toEqual([
      "names `/usr/bin/java`, which this machine does not have",
      "runs `npm`, which is not on this machine's PATH",
      "runs `pytest`, which is not on this machine's PATH",
    ]);

    // Present paths and commands produce no findings
    expect(scriptAgainstMachine(script, { has: () => true, exists: () => true })).toEqual([]);

    // Partial overrides: only `has` supplied (uses host existsSync), or only `exists` supplied (uses host onMachinePath)
    expect(scriptAgainstMachine("/usr/bin/turri-no-such-path-xyz && npm test", { has: () => true })).toEqual([
      "names `/usr/bin/turri-no-such-path-xyz`, which this machine does not have",
    ]);
    const prevPath = process.env.PATH;
    try {
      process.env.PATH = makeTempDir();
      expect(scriptAgainstMachine("/usr/bin/java && npm test", { exists: () => true })).toEqual(["runs `npm`, which is not on this machine's PATH"]);
    } finally {
      if (prevPath === undefined) delete process.env.PATH;
      else process.env.PATH = prevPath;
    }
  });
});
