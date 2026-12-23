/**
 * Stack inference, requirement comparison, language availability, version probing, and script inspection.
 * Implements system:find-command (onMachinePath), system:infer-stack, system:compare-needs,
 * system:available-languages, system:probe-versions, and system:inspect-script.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { runs } from "./environment.ts";
import { onThisMachine, spawnAsync } from "./process.ts";

export interface StackNeed {
  toolchain: string;
  commands: string[];
  words: string[];
  version?: string;
}

// system:compare-needs - present toolchain whose known version is below requested minimum
export type OlderNeed = StackNeed & { version: string; found: string };

export type MachineNeeds = Array<{
  module: string;
  needs: StackNeed[];
  missing: StackNeed[];
  older: OlderNeed[];
}>;

interface StackSpec {
  toolchain: string;
  commands: string[];
  pattern: RegExp;
  pinPattern?: RegExp;
}

const STACK_CATALOGUE: StackSpec[] = [
  {
    toolchain: "Python",
    commands: ["python3", "python"],
    pattern: /\b(python|fastapi|django|flask|pytest|pydantic|sqlalchemy|uvicorn)\b/gi,
  },
  {
    toolchain: "Node",
    commands: ["node"],
    pattern: /\b(node(\.js)?|typescript|javascript|react|vite|next\.js|express|vue|svelte|npm|vitest|jest|playwright)\b/gi,
    pinPattern: /\bnode(?:\.js)? (\d+(?:\.\d+)*)\b/gi,
  },
  {
    toolchain: "Java",
    commands: ["java"],
    pattern: /\b(java|spring( boot)?|maven|gradle|junit|kotlin)\b/gi,
    pinPattern: /\bjava (\d+)\b/gi,
  },
  {
    toolchain: "Go",
    commands: ["go"],
    pattern: /\b(golang|go \d+\.\d+|go modules?|written in go)\b/gi,
    pinPattern: /\bgo (\d+\.\d+(?:\.\d+)?)\b/gi,
  },
  {
    toolchain: "Rust",
    commands: ["cargo"],
    pattern: /\b(rust|cargo|tokio|axum)\b/gi,
    pinPattern: /\brust (\d+\.\d+(?:\.\d+)?)\b/gi,
  },
  {
    toolchain: "C/C++",
    commands: ["cc", "gcc", "clang"],
    pattern: /(\bc\+\+|\bcmake\b|\bgcc\b|\bclang\b|\bwritten in c\b)/gi,
  },
  {
    toolchain: "Zig",
    commands: ["zig"],
    pattern: /\bzig\b/gi,
  },
  {
    toolchain: "Odin",
    commands: ["odin"],
    pattern: /\bodin\b/gi,
  },
  {
    toolchain: "Ruby",
    commands: ["ruby"],
    pattern: /\b(ruby|rails)\b/gi,
  },
  {
    toolchain: "PHP",
    commands: ["php"],
    pattern: /\b(php|laravel|symfony)\b/gi,
  },
  {
    toolchain: "Elixir",
    commands: ["elixir"],
    pattern: /\b(elixir|phoenix)\b/gi,
  },
];

// system:compare-needs - compare numeric version a against requested precision of b
export function olderThan(a: string, b: string): boolean {
  const pa = a.split(".").map((s) => Number.parseInt(s, 10) || 0);
  const pb = b.split(".").map((s) => Number.parseInt(s, 10) || 0);
  for (let i = 0; i < pb.length; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va < vb) return true;
    if (va > vb) return false;
  }
  return false;
}

function highestPin(text: string, pinPattern: RegExp): string | undefined {
  let best: string | undefined;
  pinPattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pinPattern.exec(text)) !== null) {
    const candidate = match[1];
    if (!candidate) continue;
    if (best === undefined || olderThan(best, candidate)) {
      best = candidate;
    }
  }
  return best;
}

// system:infer-stack - infer recognised toolchains, distinct lowercase words, and highest pin
export function stackOf(text: string): StackNeed[] {
  const results: StackNeed[] = [];
  for (const spec of STACK_CATALOGUE) {
    spec.pattern.lastIndex = 0;
    const words: string[] = [];
    const seen = new Set<string>();
    let match: RegExpExecArray | null;
    while ((match = spec.pattern.exec(text)) !== null) {
      const word = match[0].toLowerCase();
      if (!seen.has(word)) {
        seen.add(word);
        words.push(word);
      }
    }
    if (words.length === 0) continue;
    const need: StackNeed = {
      toolchain: spec.toolchain,
      commands: [...spec.commands],
      words,
    };
    if (spec.pinPattern) {
      const version = highestPin(text, spec.pinPattern);
      if (version !== undefined) {
        need.version = version;
      }
    }
    results.push(need);
  }
  return results;
}

// system:compare-needs - compare module requirements against available commands and versions
export function needsAgainst(
  modules: Array<{ module: string; reqs: string[] }>,
  here: (command: string) => boolean,
  versions: Map<string, string | undefined>,
): MachineNeeds {
  return modules.map(({ module, reqs }) => {
    const needs = stackOf(reqs.join("\n"));
    const missing: StackNeed[] = [];
    const older: OlderNeed[] = [];
    for (const need of needs) {
      const present = need.commands.some((cmd) => here(cmd));
      if (!present) {
        missing.push(need);
        continue;
      }
      if (need.version !== undefined) {
        const found = versions.get(need.toolchain);
        if (found !== undefined && olderThan(found, need.version)) {
          older.push({ ...need, version: need.version, found });
        }
      }
    }
    return { module, needs, missing, older };
  });
}

// system:find-command - presence check for a command on the current host PATH
export const onMachinePath = (command: string): boolean => onThisMachine(command) !== undefined;

// system:available-languages - standard library languages and their required commands
export const STDLIB_LANGUAGES: Array<{ language: string; commands: string[] }> = [
  { language: "Python", commands: ["uv"] },
  { language: "TypeScript", commands: ["node", "npm"] },
  { language: "Go", commands: ["go"] },
  { language: "Rust", commands: ["cargo"] },
  { language: "Java", commands: ["java"] },
];

// system:available-languages - asynchronous JDK discovery
export async function jdkHereAsync(): Promise<boolean> {
  if (process.platform !== "darwin") {
    return true;
  }
  const res = await spawnAsync("/usr/libexec/java_home", []);
  return res.status === 0;
}

// system:available-languages - synchronous JDK discovery
export function jdkHere(): boolean {
  if (process.platform !== "darwin") {
    return true;
  }
  return runs("/usr/libexec/java_home", []);
}

// system:available-languages - combined command and JDK availability check
export function toolchainCheck(has: (command: string) => boolean, jdk: () => boolean = jdkHere): (command: string) => boolean {
  return (command: string) => has(command) && (command !== "java" || jdk());
}

// system:available-languages - partition STDLIB_LANGUAGES into ready and missing
export function languagesOnMachine(has: (command: string) => boolean = toolchainCheck(onMachinePath)): {
  ready: typeof STDLIB_LANGUAGES;
  missing: typeof STDLIB_LANGUAGES;
} {
  const ready: typeof STDLIB_LANGUAGES = [];
  const missing: typeof STDLIB_LANGUAGES = [];
  for (const entry of STDLIB_LANGUAGES) {
    if (entry.commands.every((cmd) => has(cmd))) {
      ready.push(entry);
    } else {
      missing.push(entry);
    }
  }
  return { ready, missing };
}

interface VersionProbeSpec {
  command: string;
  args: string[];
  outputPattern: RegExp;
}

const VERSION_PROBES: Record<string, VersionProbeSpec> = {
  Go: { command: "go", args: ["version"], outputPattern: /\bgo(\d+\.\d+(?:\.\d+)?)/ },
  Java: { command: "java", args: ["-version"], outputPattern: /version "(\d+(?:\.\d+)*)/ },
  Node: { command: "node", args: ["--version"], outputPattern: /\bv(\d+(?:\.\d+)*)/ },
  Rust: { command: "cargo", args: ["--version"], outputPattern: /\bcargo (\d+\.\d+(?:\.\d+)?)/ },
};

// system:probe-versions - extract numeric version from combined command output
export function versionIn(toolchain: string, output: string): string | undefined {
  const spec = VERSION_PROBES[toolchain];
  if (!spec) return undefined;
  const match = spec.outputPattern.exec(output);
  return match?.[1];
}

function probeEnv(): NodeJS.ProcessEnv {
  return { ...process.env, JAVA_TOOL_OPTIONS: "" };
}

function syncCombinedOutput(command: string, args: string[]): string | undefined {
  const res = spawnSync(command, args, {
    timeout: 10_000,
    encoding: "utf8",
    env: probeEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.error || typeof res.status !== "number") {
    return undefined;
  }
  const out = typeof res.stdout === "string" ? res.stdout : "";
  const errOut = typeof res.stderr === "string" ? res.stderr : "";
  return `${out}\n${errOut}`;
}

// system:probe-versions - synchronously probe installed toolchain version
export function versionHere(toolchain: string): string | undefined {
  const spec = VERSION_PROBES[toolchain];
  if (!spec) return undefined;
  const output = syncCombinedOutput(spec.command, spec.args);
  if (output === undefined) return undefined;
  return versionIn(toolchain, output);
}

// system:probe-versions - asynchronously probe installed toolchain version
export async function versionHereAsync(toolchain: string): Promise<string | undefined> {
  const spec = VERSION_PROBES[toolchain];
  if (!spec) return undefined;
  const res = await spawnAsync(spec.command, spec.args, { env: probeEnv() });
  if (res.error) return undefined;
  return versionIn(toolchain, `${res.stdout}\n${res.stderr}`);
}

const commandBannerCache = new Map<string, string | undefined>();

function bannerArgs(command: string): string[] {
  if (command === "java") return ["-version"];
  if (command === "go" || command === "zig" || command === "odin") return ["version"];
  if (command === "ruby" || command === "php" || command === "mvn") return ["-v"];
  return ["--version"];
}

// system:probe-versions - probe first-line command banner, memoized for process lifetime
export function probeCommandVersion(command: string): string | undefined {
  if (commandBannerCache.has(command)) {
    return commandBannerCache.get(command);
  }
  const output = syncCombinedOutput(command, bannerArgs(command));
  let result: string | undefined;
  if (output !== undefined) {
    for (const rawLine of output.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.length > 0 && !line.startsWith("Picked up")) {
        result = line;
        break;
      }
    }
  }
  commandBannerCache.set(command, result);
  return result;
}

const SYSTEM_PATH_PATTERN = /(?:^|[\s"'`$(=])(\/(?:usr|opt|Library|Applications|bin|sbin|lib|etc)\/[\w.+/-]+)/g;

const RECOGNISED_COMMANDS = new Set([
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

function extractCommandToken(segment: string): string | undefined {
  const tokens = segment.trim().split(/\s+/);
  for (const token of tokens) {
    if (!token) continue;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) continue;
    if (token === "exec" || token === "export" || token === "timeout") continue;
    if (/^\d+[smh]?$/.test(token)) continue;
    return token;
  }
  return undefined;
}

// system:inspect-script - inspect script text for missing system paths and commands
export function scriptAgainstMachine(text: string, machine?: { has?: (command: string) => boolean; exists?: (path: string) => boolean }): string[] {
  const has = machine?.has ?? onMachinePath;
  const exists = machine?.exists ?? existsSync;
  const findings: string[] = [];
  const seen = new Set<string>();

  const addFinding = (finding: string) => {
    if (!seen.has(finding)) {
      seen.add(finding);
      findings.push(finding);
    }
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/(^|\s)#.*$/, "");

    SYSTEM_PATH_PATTERN.lastIndex = 0;
    let pathMatch: RegExpExecArray | null;
    while ((pathMatch = SYSTEM_PATH_PATTERN.exec(line)) !== null) {
      const p = pathMatch[1];
      if (p && !exists(p)) {
        addFinding(`names \`${p}\`, which this machine does not have`);
      }
    }

    const segments = line.split(/&&|\|\||[;|`]|\$\(/);
    for (const segment of segments) {
      const cmd = extractCommandToken(segment);
      if (cmd && RECOGNISED_COMMANDS.has(cmd) && !has(cmd)) {
        addFinding(`runs \`${cmd}\`, which is not on this machine's PATH`);
      }
    }
  }

  return findings;
}

// system:inspect-script - read UTF-8 script file or return undefined on failure
export function readScript(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}
