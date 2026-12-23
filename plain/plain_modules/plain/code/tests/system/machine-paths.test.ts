/**
 * Unit tests for machine-paths.ts: canonicalPath, isFileAt, isFolder, and machine roots.
 * Covers system:inspect-paths and system:machine-roots.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LINUX_MACHINE, MACOS_MACHINE, canonicalPath, isFileAt, isFolder, machineReadable } from "../../src/system/machine-paths.ts";

describe("system:inspect-paths", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves existing prefix through symlinks and preserves missing tail", () => {
    const base = mkdtempSync(join(tmpdir(), "turri-paths-"));
    dirs.push(base);
    const real = join(base, "real.txt");
    writeFileSync(real, "ok");
    const link = join(base, "link.txt");
    symlinkSync(real, link);

    expect(isFileAt(link)).toBe(true);
    expect(isFolder(base)).toBe(true);
    expect(isFileAt(join(base, "missing"))).toBe(false);
    expect(isFolder(join(base, "missing"))).toBe(false);

    const resolved = canonicalPath(join(base, "missing", "tail"));
    expect(resolved).toBe(join(canonicalPath(base), "missing", "tail"));

    const realDir = join(base, "real-dir");
    mkdirSync(realDir);
    const dirLink = join(base, "dir-link");
    symlinkSync(realDir, dirLink);
    expect(canonicalPath(join(dirLink, "new-sub", "file.txt"))).toBe(join(canonicalPath(realDir), "new-sub", "file.txt"));
  });
});

describe("system:machine-roots", () => {
  it("provides distinct macOS, Linux, and platform readable lists", () => {
    expect(MACOS_MACHINE).toContain("/System");
    expect(LINUX_MACHINE).toContain("/opt");
    expect(machineReadable("linux")).not.toContain("/opt");
    expect(machineReadable("linux")).toEqual(machineReadable("darwin"));
    expect(machineReadable()).toEqual(machineReadable(process.platform));
    expect(machineReadable("win32")).toEqual([
      process.env.SystemRoot ?? "C:\\Windows",
      process.env.ProgramFiles ?? "C:\\Program Files",
      process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    ]);
  });
});
