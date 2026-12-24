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

export type OlderNeed = StackNeed & { version: string; found: string };

export type MachineNeeds = Array<{ module: string; needs: StackNeed[]; missing: StackNeed[]; older: OlderNeed[] }>;

interface ToolchainSpec {
  toolchain: string;
  commands: string[];
  pattern: RegExp;
}

interface PinSpec {
  pattern: RegExp;
  command: string;
  args: string[];
  output: RegExp;
}

const TOOLCHAIN_CATALOGUE: readonly ToolchainSpec[] = [
  { toolchain: "Python", commands: ["python3", "python"], pattern: /\b(python|fastapi|django|flask|pytest|pydantic|sqlalchemy|uvicorn)\b/gi },
  {
    toolchain: "Node",
    commands: ["node"],
    pattern: /\b(node(\.js)?|typescript|javascript|react|vite|next\.js|express|vue|svelte|npm|vitest|jest|playwright)\b/gi,
  },
  { toolchain: "Java", commands: ["java"], pattern: /\b(java|spring( boot)?|maven|gradle|junit|kotlin)\b/gi },
  { toolchain: "Go", commands: ["go"], pattern: /\b(golang|go \d+\.\d+|go modules?|written in go)\b/gi },
  { toolchain: "Rust", commands: ["cargo"], pattern: /\b(rust|cargo|tokio|axum)\b/gi },
  { toolchain: "C/C++", commands: ["cc", "gcc", "clang"], pattern: /(\bc\+\+|\bcmake\b|\bgcc\b|\bclang\b|\bwritten in c\b)/gi },
  { toolchain: "Zig", commands: ["zig"], pattern: /\bzig\b/gi },
  { toolchain: "Odin", commands: ["odin"], pattern: /\bodin\b/gi },
  { toolchain: "Ruby", commands: ["ruby"], pattern: /\b(ruby|rails)\b/gi },
  { toolchain: "PHP", commands: ["php"], pattern: /\b(php|laravel|symfony)\b/gi },
  { toolchain: "Elixir", commands: ["elixir"], pattern: /\b(elixir|phoenix)\b/gi },
];

const PIN_SPECS: Readonly<Record<string, PinSpec>> = {
  Go: { pattern: /\bgo (\d+\.\d+(?:\.\d+)?)\b/gi, command: "go", args: ["version"], output: /\bgo(\d+\.\d+(?:\.\d+)?)/ },
  Java: { pattern: /\bjava (\d+)\b/gi, command: "java", args: ["-version"], output: /version "(\d+(?:\.\d+)*)/ },
  Node: { pattern: /\bnode(?:\.js)? (\d+(?:\.\d+)*)\b/gi, command: "node", args: ["--version"], output: /\bv(\d+(?:\.\d+)*)/ },
  Rust: { pattern: /\brust (\d+\.\d+(?:\.\d+)?)\b/gi, command: "cargo", args: ["--version"], output: /\bcargo (\d+\.\d+(?:\.\d+)?)/ },
};

export function olderThan(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < pb.length; i++) {
    const av = pa[i] ?? 0;
    const bv = pb[i] ?? 0;
    if (av !== bv) return av < bv;
  }
  return false;
}

function highestPin(toolchain: string, text: string): string | undefined {
  const spec = PIN_SPECS[toolchain];
  if (!spec) return undefined;
  let best: string | undefined;
  for (const match of text.matchAll(spec.pattern)) {
    const candidate = match[1];
    if (!candidate) continue;
    if (!best || olderThan(best, candidate)) {
      best = candidate;
    }
  }
  return best;
}

export function stackOf(text: string): StackNeed[] {
  const result: StackNeed[] = [];
  for (const entry of TOOLCHAIN_CATALOGUE) {
    const words: string[] = [];
    const seen = new Set<string>();
    for (const match of text.matchAll(entry.pattern)) {
      const word = match[0].toLowerCase();
      if (!seen.has(word)) {
        seen.add(word);
        words.push(word);
      }
    }
    if (words.length === 0) continue;
    const version = highestPin(entry.toolchain, text);
    const need: StackNeed = { toolchain: entry.toolchain, commands: [...entry.commands], words };
    if (version !== undefined) need.version = version;
    result.push(need);
  }
  return result;
}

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
      if (!need.commands.some((cmd) => here(cmd))) {
        missing.push(need);
      } else if (need.version !== undefined) {
        const found = versions.get(need.toolchain);
        if (found !== undefined && olderThan(found, need.version)) {
          older.push({ ...need, version: need.version, found });
        }
      }
    }
    return { module, needs, missing, older };
  });
}

export const onMachinePath = (command: string): boolean => onThisMachine(command) !== undefined;

export const STDLIB_LANGUAGES: Array<{ language: string; commands: string[] }> = [
  { language: "Python", commands: ["uv"] },
  { language: "TypeScript", commands: ["node", "npm"] },
  { language: "Go", commands: ["go"] },
  { language: "Rust", commands: ["cargo"] },
  { language: "Java", commands: ["java"] },
];

export async function jdkHereAsync(): Promise<boolean> {
  if (process.platform !== "darwin") return true;
  const result = await spawnAsync("/usr/libexec/java_home", []);
  return !result.error && result.status === 0;
}

export function jdkHere(): boolean {
  if (process.platform !== "darwin") return true;
  return runs("/usr/libexec/java_home", []);
}

export function toolchainCheck(has: (command: string) => boolean, jdk: () => boolean = jdkHere): (command: string) => boolean {
  return (command: string): boolean => has(command) && (command !== "java" || jdk());
}

export function languagesOnMachine(has: (command: string) => boolean = toolchainCheck(onMachinePath)): {
  ready: typeof STDLIB_LANGUAGES;
  missing: typeof STDLIB_LANGUAGES;
} {
  const ready: typeof STDLIB_LANGUAGES = [];
  const missing: typeof STDLIB_LANGUAGES = [];
  for (const entry of STDLIB_LANGUAGES) {
    if (entry.commands.every((cmd) => has(cmd))) ready.push(entry);
    else missing.push(entry);
  }
  return { ready, missing };
}

export function versionIn(toolchain: string, output: string): string | undefined {
  const spec = PIN_SPECS[toolchain];
  if (!spec) return undefined;
  return spec.output.exec(output)?.[1];
}

function probeEnv(): NodeJS.ProcessEnv {
  return { ...process.env, JAVA_TOOL_OPTIONS: "" };
}

export function versionHere(toolchain: string): string | undefined {
  const spec = PIN_SPECS[toolchain];
  if (!spec) return undefined;
  const result = spawnSync(spec.command, spec.args, {
    encoding: "utf8",
    timeout: 10_000,
    windowsHide: true,
    env: probeEnv(),
  });
  if (result.error) return undefined;
  return versionIn(toolchain, `${result.stdout ?? ""}\n${result.stderr ?? ""}`);
}

export async function versionHereAsync(toolchain: string): Promise<string | undefined> {
  const spec = PIN_SPECS[toolchain];
  if (!spec) return undefined;
  const result = await spawnAsync(spec.command, spec.args, { env: probeEnv() });
  if (result.error) return undefined;
  return versionIn(toolchain, `${result.stdout}\n${result.stderr}`);
}

const commandVersionCache = new Map<string, string | undefined>();

function bannerArgs(command: string): string[] {
  if (command === "java") return ["-version"];
  if (command === "go" || command === "zig" || command === "odin") return ["version"];
  if (command === "ruby" || command === "php" || command === "mvn") return ["-v"];
  return ["--version"];
}

export function probeCommandVersion(command: string): string | undefined {
  if (commandVersionCache.has(command)) {
    return commandVersionCache.get(command);
  }
  const result = spawnSync(command, bannerArgs(command), {
    encoding: "utf8",
    timeout: 10_000,
    windowsHide: true,
    env: probeEnv(),
  });
  if (result.error || result.status === null) {
    commandVersionCache.set(command, undefined);
    return undefined;
  }
  const combined = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  const banner = combined
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith("Picked up"));
  commandVersionCache.set(command, banner);
  return banner;
}

const SCRIPT_PATH_PATTERN = /(?:^|[\s"'`$(=])(\/(?:usr|opt|Library|Applications|bin|sbin|lib|etc)\/[\w.+/-]+)/g;
const ENV_ASSIGN_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*=/;
const DURATION_PATTERN = /^\d+[smh]?$/;
const SKIP_WRAPPERS = new Set(["exec", "export", "timeout"]);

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

function firstCommandToken(segment: string): string | undefined {
  const tokens = segment.trim().split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (ENV_ASSIGN_PATTERN.test(token) || SKIP_WRAPPERS.has(token) || DURATION_PATTERN.test(token)) {
      continue;
    }
    return token;
  }
  return undefined;
}

export function scriptAgainstMachine(text: string, machine?: { has?: (command: string) => boolean; exists?: (path: string) => boolean }): string[] {
  const has = machine?.has ?? onMachinePath;
  const exists = machine?.exists ?? existsSync;
  const seen = new Set<string>();
  const findings: string[] = [];
  const add = (finding: string): void => {
    if (!seen.has(finding)) {
      seen.add(finding);
      findings.push(finding);
    }
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/(^|\s)#.*$/, "");
    for (const match of line.matchAll(SCRIPT_PATH_PATTERN)) {
      const path = match[1]!;
      if (!exists(path)) {
        add(`names \`${path}\`, which this machine does not have`);
      }
    }
    for (const segment of line.split(/&&|\|\||[;|`]|\$\(/)) {
      const command = firstCommandToken(segment);
      if (command && RECOGNISED_COMMANDS.has(command) && !has(command)) {
        add(`runs \`${command}\`, which is not on this machine's PATH`);
      }
    }
  }
  return findings;
}

export function readScript(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}
