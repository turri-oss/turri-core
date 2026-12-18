import { existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/** Resolve symlinks as far as the path exists, so a link cannot walk out of a root. */
export function canonicalPath(path: string): string {
  let head = resolve(path);
  const tail: string[] = [];
  for (;;) {
    if (existsSync(head)) return join(realpathSync(head), ...tail.reverse());
    const parent = dirname(head);
    if (parent === head) return resolve(path);
    tail.push(basename(head));
    head = parent;
  }
}

/** For discovery, a path we cannot inspect counts as absent. */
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

/**
 * System folders of this machine that commands need to read beyond project folders and custom toolchains.
 */

/** What of macOS a command needs to read beyond the toolchains, besides `/usr`, `/bin`, `/System`: the loader's caches, the time zone, the developer tools. */
export const MACOS_MACHINE = [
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

/** What of Linux a command needs to read beyond the toolchains. */
export const LINUX_MACHINE = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32", "/etc", "/opt", "/nix", "/snap", "/run/systemd/resolve"];

/** What of the machine an agent's command may read, beside its roots and its toolchains: the system's own folders. */
export function machineReadable(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "win32") {
    const root = process.env.SystemRoot ?? "C:\\Windows";
    return [root, process.env.ProgramFiles ?? "C:\\Program Files", process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)"];
  }
  return [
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
}
