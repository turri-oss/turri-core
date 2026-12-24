import { realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export function canonicalPath(path: string): string {
  const abs = resolve(path);
  const tail: string[] = [];
  let cur = abs;
  while (true) {
    try {
      const real = realpathSync(cur);
      return tail.length === 0 ? real : join(real, ...tail.reverse());
    } catch {
      const parent = dirname(cur);
      if (parent === cur) return abs;
      tail.push(basename(cur));
      cur = parent;
    }
  }
}

export function isFileAt(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export const MACOS_MACHINE: string[] = [
  "/usr",
  "/bin",
  "/sbin",
  "/System",
  "/Library/Apple",
  "/Library/Developer",
  "/Library/Java",
  "/Library/Frameworks",
  "/Library/Preferences",
  "/private/etc",
  "/private/var/db/timezone",
  "/private/var/db/dyld",
  "/private/var/select",
  "/opt/homebrew",
  "/opt/local",
  "/Applications/Xcode.app",
  "/dev",
];

export const LINUX_MACHINE: string[] = [
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/lib32",
  "/lib64",
  "/libx32",
  "/etc",
  "/opt",
  "/nix",
  "/snap",
  "/run/systemd/resolve",
];

const READABLE_NON_WINDOWS: readonly string[] = [
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/lib32",
  "/lib64",
  "/libexec",
  "/etc",
  "/private/etc",
  "/opt/homebrew",
  "/opt/local",
  "/System",
  "/Library/Java",
  "/Library/Developer",
  "/Applications/Xcode.app",
  "/nix",
  "/snap",
  "/proc/self",
  "/proc/cpuinfo",
  "/proc/meminfo",
];

export function machineReadable(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "win32") {
    return [
      process.env.SystemRoot ?? "C:\\Windows",
      process.env.ProgramFiles ?? "C:\\Program Files",
      process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    ];
  }
  return [...READABLE_NON_WINDOWS];
}
