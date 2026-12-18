import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { onThisMachine, spawnAsync } from "./process.ts";

/**
 * Toolchains on this machine: what implementation requirements and testing scripts ask of the machine, and how the
 * machine's installed toolchains and their versions are probed.
 */

/**
 * A toolchain the reqs name: its name, the commands any one of which shows it is there, the words that named it - and
 * the version they pin it to, the highest they name, when they name one (`Go 1.25`, `Java 21`).
 */
export interface StackNeed {
  toolchain: string;
  commands: string[];
  words: string[];
  version?: string;
}

/** A toolchain this machine has, older than the version its reqs pin: what it has. */
export type OlderNeed = StackNeed & { version: string; found: string };

/** What a project's modules need of this machine: each module's needs, those the machine lacks, and those it has older. */
export type MachineNeeds = Array<{ module: string; needs: StackNeed[]; missing: StackNeed[]; older: OlderNeed[] }>;

/**
 * The toolchains whose version the reqs pin and this machine is asked for: how the reqs name it, and how its command
 * says its own. Not Python: its stacks run through uv, which finds or fetches the Python a project asks for itself.
 */
const PINNED: Record<string, { named: RegExp; command: string; args: string[]; read: RegExp }> = {
  Go: { named: /\bgo (\d+\.\d+(?:\.\d+)?)\b/gi, command: "go", args: ["version"], read: /\bgo(\d+\.\d+(?:\.\d+)?)/ },
  Java: { named: /\bjava (\d+)\b/gi, command: "java", args: ["-version"], read: /version "(\d+(?:\.\d+)*)/ },
  Node: { named: /\bnode(?:\.js)? (\d+(?:\.\d+)*)\b/gi, command: "node", args: ["--version"], read: /\bv(\d+(?:\.\d+)*)/ },
  Rust: { named: /\brust (\d+\.\d+(?:\.\d+)?)\b/gi, command: "cargo", args: ["--version"], read: /\bcargo (\d+\.\d+(?:\.\d+)?)/ },
};

/** Whether version `a` is older than `b`, segment by segment, as far as `b` says: 1.24.3 is older than 1.25, 1.25.1 is not. */
export function olderThan(a: string, b: string): boolean {
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let at = 0; at < y.length; at += 1) {
    const [p, q] = [x[at] ?? 0, y[at]!];
    if (p !== q) return p < q;
  }
  return false;
}

/** What a toolchain's command says its version is - from its whole output - or nothing when it says none. */
export function versionIn(toolchain: string, output: string): string | undefined {
  return PINNED[toolchain]?.read.exec(output)?.[1];
}

/** Words in implementation reqs, and the toolchain each means. */
const STACKS: Array<{ toolchain: string; commands: string[]; words: RegExp }> = [
  { toolchain: "Python", commands: ["python3", "python"], words: /\b(python|fastapi|django|flask|pytest|pydantic|sqlalchemy|uvicorn)\b/gi },
  {
    toolchain: "Node",
    commands: ["node"],
    words: /\b(node(\.js)?|typescript|javascript|react|vite|next\.js|express|vue|svelte|npm|vitest|jest|playwright)\b/gi,
  },
  { toolchain: "Java", commands: ["java"], words: /\b(java|spring( boot)?|maven|gradle|junit|kotlin)\b/gi },
  { toolchain: "Go", commands: ["go"], words: /\b(golang|go \d+\.\d+|go modules?|written in go)\b/gi },
  { toolchain: "Rust", commands: ["cargo"], words: /\b(rust|cargo|tokio|axum)\b/gi },
  { toolchain: "C/C++", commands: ["cc", "gcc", "clang"], words: /(\bc\+\+|\bcmake\b|\bgcc\b|\bclang\b|\bwritten in c\b)/gi },
  { toolchain: "Zig", commands: ["zig"], words: /\bzig\b/gi },
  { toolchain: "Odin", commands: ["odin"], words: /\bodin\b/gi },
  { toolchain: "Ruby", commands: ["ruby"], words: /\b(ruby|rails)\b/gi },
  { toolchain: "PHP", commands: ["php"], words: /\b(php|laravel|symfony)\b/gi },
  { toolchain: "Elixir", commands: ["elixir"], words: /\b(elixir|phoenix)\b/gi },
];

/** The toolchains a text of implementation reqs names. */
export function stackOf(text: string): StackNeed[] {
  const needs: StackNeed[] = [];
  for (const stack of STACKS) {
    const words = [...new Set([...text.matchAll(stack.words)].map((match) => match[0].toLowerCase()))];
    if (words.length === 0) continue;
    const pinned = PINNED[stack.toolchain];
    const versions = pinned === undefined ? [] : [...text.matchAll(pinned.named)].map((match) => match[1]!);
    const version = versions.reduce<string | undefined>((highest, each) => (highest === undefined || olderThan(highest, each) ? each : highest), undefined);
    needs.push({ toolchain: stack.toolchain, commands: stack.commands, words, ...(version !== undefined ? { version } : {}) });
  }
  return needs;
}

/** Whether a command is on this machine's PATH. */
export const onMachinePath = (command: string): boolean => onThisMachine(command) !== undefined;

/** The version of a toolchain on this machine, as its command says it - nothing when it says none. */
export function versionHere(toolchain: string): string | undefined {
  const pinned = PINNED[toolchain];
  if (pinned === undefined) return undefined;
  const run = spawnSync(pinned.command, pinned.args, { encoding: "utf8", timeout: 10_000, env: { ...process.env, JAVA_TOOL_OPTIONS: "" } });
  return run.error === undefined ? versionIn(toolchain, `${run.stdout ?? ""}\n${run.stderr ?? ""}`) : undefined;
}

/** `versionHere`, without holding the thread up. */
export async function versionHereAsync(toolchain: string): Promise<string | undefined> {
  const pinned = PINNED[toolchain];
  if (pinned === undefined) return undefined;
  const run = await spawnAsync(pinned.command, pinned.args, { env: { ...process.env, JAVA_TOOL_OPTIONS: "" } });
  return versionIn(toolchain, `${run.stdout ?? ""}\n${run.stderr ?? ""}`);
}

export function needsAgainst(
  modules: Array<{ module: string; reqs: string[] }>,
  here: (command: string) => boolean,
  versions: Map<string, string | undefined>,
): MachineNeeds {
  return modules.map(({ module, reqs }) => {
    const needs = stackOf(reqs.join("\n"));
    const missing = needs.filter((need) => !need.commands.some(here));
    // A version the machine's command does not say is not held against it.
    const older = needs.flatMap((need) => {
      const found = versions.get(need.toolchain);
      return need.version !== undefined && found !== undefined && !missing.includes(need) && olderThan(found, need.version)
        ? [{ ...need, version: need.version, found }]
        : [];
    });
    return { module, needs, missing, older };
  });
}

/**
 * The standard library's languages, and what builds and tests their stacks here - every command needed. Python's stacks
 * run through uv, which fetches Python itself; TypeScript's through npm; Java's through the Maven or Gradle wrapper,
 * which needs only Java.
 */
export const STDLIB_LANGUAGES: Array<{ language: string; commands: string[] }> = [
  { language: "Python", commands: ["uv"] },
  { language: "TypeScript", commands: ["node", "npm"] },
  { language: "Go", commands: ["go"] },
  { language: "Rust", commands: ["cargo"] },
  { language: "Java", commands: ["java"] },
];

/** `jdkHere`, without holding the thread up. */
export async function jdkHereAsync(): Promise<boolean> {
  return process.platform !== "darwin" || (await spawnAsync("/usr/libexec/java_home", [])).status === 0;
}

/** Whether this machine has a JDK behind `java`: anywhere but macOS, java found says so; on macOS, `java_home` finding one. */
export function jdkHere(): boolean {
  return process.platform !== "darwin" || spawnSync("/usr/libexec/java_home", [], { stdio: "ignore" }).status === 0;
}

/**
 * Whether a toolchain's command is really there: `has` finds it - and Java has a JDK behind it as well, for macOS keeps a
 * `/usr/bin/java` that only asks to install one.
 */
export function toolchainCheck(has: (command: string) => boolean, jdk: () => boolean = jdkHere): (command: string) => boolean {
  return (command) => has(command) && (command !== "java" || jdk());
}

const toolchainHere = toolchainCheck(onMachinePath);

/** Which of the standard library's languages this machine can build and test now, and which it lacks a command of. */
export function languagesOnMachine(has: (command: string) => boolean = toolchainHere): { ready: typeof STDLIB_LANGUAGES; missing: typeof STDLIB_LANGUAGES } {
  const ready = STDLIB_LANGUAGES.filter(({ commands }) => commands.every(has));
  return { ready, missing: STDLIB_LANGUAGES.filter((entry) => !ready.includes(entry)) };
}

/** How each command is asked its version when probing its first output line. */
const VERSION_ARGS: Record<string, string[]> = {
  java: ["-version"],
  go: ["version"],
  zig: ["version"],
  odin: ["version"],
  ruby: ["-v"],
  php: ["-v"],
  mvn: ["-v"],
};
const probedVersions = new Map<string, string | undefined>();

/** The first line a command gives for its version on this machine - asked once per process - or nothing when it is not here. */
export function probeCommandVersion(command: string): string | undefined {
  if (probedVersions.has(command)) return probedVersions.get(command);
  const run = spawnSync(command, VERSION_ARGS[command] ?? ["--version"], { encoding: "utf8", timeout: 10_000, env: { ...process.env, JAVA_TOOL_OPTIONS: "" } });
  const first =
    run.status === 0 || (run.status !== null && (run.stdout || run.stderr))
      ? `${run.stdout ?? ""}\n${run.stderr ?? ""}`
          .split("\n")
          .map((line) => line.trim())
          .find((line) => line !== "" && !line.startsWith("Picked up"))
      : undefined;
  const version = run.error === undefined ? first : undefined;
  probedVersions.set(command, version);
  return version;
}

/** The toolchain commands a testing script is checked for. */
const SCRIPT_COMMANDS = new Set([
  "python3",
  "python",
  "pip",
  "pip3",
  "pytest",
  "uv",
  "poetry",
  "node",
  "npm",
  "npx",
  "yarn",
  "pnpm",
  "bun",
  "deno",
  "java",
  "javac",
  "mvn",
  "gradle",
  "go",
  "cargo",
  "rustc",
  "cc",
  "gcc",
  "clang",
  "make",
  "cmake",
  "zig",
  "ruby",
  "bundle",
  "php",
  "composer",
  "elixir",
  "mix",
  "dotnet",
  "flutter",
  "dart",
  "swift",
]);

/** Folders of the system a script names a program in by its whole path. */
const SYSTEM_PATH = /(?:^|[\s"'`$(=])(\/(?:usr|opt|Library|Applications|bin|sbin|lib|etc)\/[\w.+/-]+)/g;

/**
 * What in a testing script this machine does not have: a program named by a whole path that is not there - a
 * macOS-only `/usr/libexec/java_home` on Linux - and a toolchain it runs that is not on the PATH. The script is the
 * person's: this is for them to fix, before an agent ever sees it fail.
 */
export function scriptAgainstMachine(text: string, machine: { has?: (command: string) => boolean; exists?: (path: string) => boolean } = {}): string[] {
  const has = machine.has ?? onMachinePath;
  const exists = machine.exists ?? existsSync;
  const found: string[] = [];
  const lines = text.split("\n").map((line) => line.replace(/(^|\s)#.*$/, ""));
  for (const line of lines) {
    for (const match of line.matchAll(SYSTEM_PATH)) {
      const path = match[1]!;
      if (!exists(path) && !found.some((item) => item.includes(`\`${path}\``))) found.push(`names \`${path}\`, which this machine does not have`);
    }
    for (const part of line.split(/&&|\|\||[;|]|\$\(|`/)) {
      const words = part
        .trim()
        .split(/\s+/)
        .filter((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word) && word !== "exec" && word !== "export" && word !== "timeout" && !/^\d+[smh]?$/.test(word));
      const command = words[0];
      if (command === undefined || !SCRIPT_COMMANDS.has(command) || has(command)) continue;
      const said = `runs \`${command}\`, which is not on this machine's PATH`;
      if (!found.includes(said)) found.push(said);
    }
  }
  return found;
}

/** A testing script's text, or nothing when it cannot be read. */
export function readScript(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}
