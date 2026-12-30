import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LINUX_MACHINE, MACOS_MACHINE, canonicalPath, isFileAt, isFolder, machineReadable } from "../../src/system/machine-paths.ts";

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

describe("inspect-paths", () => {
  it("resolves symlinked prefixes while preserving nonexistent trailing segments", () => {
    const root = makeTempDir("turri-paths-");
    const real = join(root, "real");
    const alias = join(root, "alias");
    mkdirSync(real);
    symlinkSync(real, alias, process.platform === "win32" ? "junction" : "dir");

    const realCanonical = realpathSync(real);
    expect(canonicalPath(join(alias, "new", "file"))).toBe(join(realCanonical, "new", "file"));
    expect(canonicalPath(join(alias, "..", "alias", "sub"))).toBe(join(realCanonical, "sub"));

    expect(isFolder(alias)).toBe(true);
    expect(isFileAt(alias)).toBe(false);
    expect(isFolder(join(alias, "new"))).toBe(false);
    expect(isFileAt(join(alias, "new"))).toBe(false);
  });

  it("distinguishes regular files, symlinks to files, broken symlinks and directories", () => {
    const root = makeTempDir("turri-stat-");
    const file = join(root, "a.txt");
    const fileLink = join(root, "link.txt");
    const broken = join(root, "broken.txt");
    writeFileSync(file, "hi", "utf8");
    symlinkSync(file, fileLink);
    symlinkSync(join(root, "missing.txt"), broken);

    expect(isFileAt(file)).toBe(true);
    expect(isFolder(file)).toBe(false);
    expect(isFileAt(fileLink)).toBe(true);
    expect(isFolder(fileLink)).toBe(false);
    expect(isFileAt(broken)).toBe(false);
    expect(isFolder(broken)).toBe(false);
  });
});

describe("machine-roots", () => {
  it("provides distinct macOS and Linux lists and a separate shared readable list", () => {
    expect(MACOS_MACHINE).toContain("/System");
    expect(MACOS_MACHINE).toContain("/dev");
    expect(LINUX_MACHINE).toContain("/opt");
    expect(LINUX_MACHINE).toContain("/run/systemd/resolve");

    const linuxReadable = machineReadable("linux");
    const macosReadable = machineReadable("darwin");
    expect(linuxReadable).not.toContain("/opt");
    expect(linuxReadable).toContain("/proc/self");
    expect(linuxReadable).toEqual(macosReadable);

    linuxReadable.push("/mutated");
    expect(machineReadable("linux")).not.toContain("/mutated");
  });

  it("uses Windows environment variables with nullish defaults", () => {
    const savedRoot = process.env.SystemRoot;
    const savedPf = process.env.ProgramFiles;
    const savedPf86 = process.env["ProgramFiles(x86)"];
    try {
      process.env.SystemRoot = "D:\\Win";
      process.env.ProgramFiles = "D:\\PF";
      delete process.env["ProgramFiles(x86)"];
      expect(machineReadable("win32")).toEqual(["D:\\Win", "D:\\PF", "C:\\Program Files (x86)"]);

      delete process.env.SystemRoot;
      delete process.env.ProgramFiles;
      expect(machineReadable("win32")).toEqual(["C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)"]);
    } finally {
      if (savedRoot === undefined) delete process.env.SystemRoot;
      else process.env.SystemRoot = savedRoot;
      if (savedPf === undefined) delete process.env.ProgramFiles;
      else process.env.ProgramFiles = savedPf;
      if (savedPf86 === undefined) delete process.env["ProgramFiles(x86)"];
      else process.env["ProgramFiles(x86)"] = savedPf86;
    }
  });
});
