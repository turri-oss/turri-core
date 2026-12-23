/**
 * Host path inspection and platform-specific readable machine root lists.
 * Implements system:inspect-paths and system:machine-roots.
 */
import { realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

// system:inspect-paths - resolve longest existing prefix via realpathSync, keeping missing tail
export function canonicalPath(path: string): string {
  let current = resolve(path);
  const tail: string[] = [];
  while (true) {
    try {
      return join(realpathSync(current), ...tail);
    } catch {
      const parent = dirname(current);
      if (parent === current) {
        return join(current, ...tail);
      }
      tail.unshift(basename(current));
      current = parent;
    }
  }
}

// system:inspect-paths - check whether path resolves to a regular file
export function isFileAt(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// system:inspect-paths - check whether path resolves to a directory
export function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// system:machine-roots - macOS machine root directories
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

// system:machine-roots - Linux machine root directories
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

const READABLE_NON_WINDOWS: string[] = [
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

// system:machine-roots - readable system directories for the selected platform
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
