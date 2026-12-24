import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalPath, isFileAt, isFolder, LINUX_MACHINE, machineReadable, MACOS_MACHINE } from "../../src/system/machine-paths.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "turri-paths-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("inspect-paths", () => {
  it("resolves through the longest existing symlink prefix and preserves missing tails", () => {
    const root = makeTempDir();
    const real = join(root, "real");
    const alias = join(root, "alias");
    mkdirSync(real);
    symlinkSync(real, alias);

    const expected = join(realpathSync(real), "new", "file");
    expect(canonicalPath(join(alias, "new", "file"))).toBe(expected);

    expect(isFolder(alias)).toBe(true);
    expect(isFileAt(alias)).toBe(false);
    expect(isFolder(join(alias, "new"))).toBe(false);
    expect(isFileAt(join(alias, "new"))).toBe(false);

    const file = join(real, "item.txt");
    const fileLink = join(root, "item-link.txt");
    writeFileSync(file, "ok");
    symlinkSync(file, fileLink);
    expect(isFileAt(fileLink)).toBe(true);
    expect(isFolder(fileLink)).toBe(false);

    const broken = join(root, "broken-link");
    symlinkSync(join(root, "missing"), broken);
    expect(isFileAt(broken)).toBe(false);
    expect(isFolder(broken)).toBe(false);
  });
});

describe("machine-roots", () => {
  it("provides distinct macOS, Linux and readable platform lists", () => {
    expect(MACOS_MACHINE).toContain("/System");
    expect(MACOS_MACHINE).toContain("/dev");
    expect(LINUX_MACHINE).toContain("/opt");
    expect(LINUX_MACHINE).toContain("/run/systemd/resolve");

    const linuxReadable = machineReadable("linux");
    const macReadable = machineReadable("darwin");
    expect(linuxReadable).not.toContain("/opt");
    expect(linuxReadable).toContain("/proc/self");
    expect(linuxReadable).toEqual(macReadable);

    // Default platform argument matches process.platform
    expect(machineReadable()).toEqual(machineReadable(process.platform));

    // Mutating returned list does not affect subsequent calls
    const before = [...linuxReadable];
    linuxReadable.push("/mutated");
    expect(machineReadable("linux")).toEqual(before);
  });

  it("uses configured Windows environment folders and falls back to defaults when unset", () => {
    const saved = {
      SystemRoot: process.env.SystemRoot,
      ProgramFiles: process.env.ProgramFiles,
      ProgramFilesX86: process.env["ProgramFiles(x86)"],
    };
    try {
      process.env.SystemRoot = "D:\\Win";
      process.env.ProgramFiles = "D:\\Apps";
      process.env["ProgramFiles(x86)"] = "D:\\Apps86";
      expect(machineReadable("win32")).toEqual(["D:\\Win", "D:\\Apps", "D:\\Apps86"]);

      delete process.env.SystemRoot;
      delete process.env.ProgramFiles;
      delete process.env["ProgramFiles(x86)"];
      expect(machineReadable("win32")).toEqual(["C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)"]);
    } finally {
      if (saved.SystemRoot === undefined) delete process.env.SystemRoot;
      else process.env.SystemRoot = saved.SystemRoot;
      if (saved.ProgramFiles === undefined) delete process.env.ProgramFiles;
      else process.env.ProgramFiles = saved.ProgramFiles;
      if (saved.ProgramFilesX86 === undefined) delete process.env["ProgramFiles(x86)"];
      else process.env["ProgramFiles(x86)"] = saved.ProgramFilesX86;
    }
  });
});
