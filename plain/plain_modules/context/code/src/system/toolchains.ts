// Toolchain stack inference, version comparison, language availability, version probing and script inspection.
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

const STACK_CATALOGUE: ReadonlyArray<{ toolchain: string; commands: readonly string[]; pattern: RegExp }> = [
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

interface VersionSpec {
  pin: RegExp;
  command: string;
  args: string[];
  extract: RegExp;
}

const VERSION_SPECS: Readonly<Record<string, VersionSpec>> = {
  Go: { pin: /\bgo (\d+\.\d+(?:\.\d+)?)\b/gi, command: "go", args: ["version"], extract: /\bgo(\d+\.\d+(?:\.\d+)?)/ },
  Java: { pin: /\bjava (\d+)\b/gi, command: "java", args: ["-version"], extract: /version "(\d+(?:\.\d+)*)/ },
  Node: { pin: /\bnode(?:\.js)? (\d+(?:\.\d+)*)\b/gi, command: "node", args: ["--version"], extract: /\bv(\d+(?:\.\d+)*)/ },
  Rust: { pin: /\brust (\d+\.\d+(?:\.\d+)?)\b/gi, command: "cargo", args: ["--version"], extract: /\bcargo (\d+\.\d+(?:\.\d+)?)/ },
};

const SYNC_PROBE_TIMEOUT_MS = 10_000;

export function olderThan(a: string, b: string): boolean {
  const actual = a.split(".").map(Number);
  const required = b.split(".").map(Number);
  for (let i = 0; i < required.length; i += 1) {
    const ai = actual[i] ?? 0;
    const bi = required[i] ?? 0;
    if (ai !== bi) return ai < bi;
  }
  return false;
}

function highestPin(text: string, toolchain: string): string | undefined {
  const spec = VERSION_SPECS[toolchain];
  if (!spec) return undefined;
  let best: string | undefined;
  for (const match of text.matchAll(spec.pin)) {
    const candidate = match[1];
    if (candidate !== undefined && (best === undefined || olderThan(best, candidate))) {
      best = candidate;
    }
  }
  return best;
}

function distinctWords(text: string, pattern: RegExp): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const match of text.matchAll(pattern)) {
    const word = match[0].toLowerCase();
    if (!seen.has(word)) {
      seen.add(word);
      words.push(word);
    }
  }
  return words;
}

export function stackOf(text: string): StackNeed[] {
  const needs: StackNeed[] = [];
  for (const entry of STACK_CATALOGUE) {
    const words = distinctWords(text, entry.pattern);
    if (words.length === 0) continue;
    const version = highestPin(text, entry.toolchain);
    const need: StackNeed = { toolchain: entry.toolchain, commands: [...entry.commands], words };
    if (version !== undefined) need.version = version;
    needs.push(need);
  }
  return needs;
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
      if (!need.commands.some((command) => here(command))) {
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
  return result.status === 0;
}

export function jdkHere(): boolean {
  if (process.platform !== "darwin") return true;
  return runs("/usr/libexec/java_home", []);
}

export function toolchainCheck(has: (command: string) => boolean, jdk: () => boolean = jdkHere): (command: string) => boolean {
  return (command: string): boolean => (command === "java" ? has(command) && jdk() : has(command));
}

export function languagesOnMachine(has: (command: string) => boolean = toolchainCheck(onMachinePath)): {
  ready: typeof STDLIB_LANGUAGES;
  missing: typeof STDLIB_LANGUAGES;
} {
  const ready: typeof STDLIB_LANGUAGES = [];
  const missing: typeof STDLIB_LANGUAGES = [];
  for (const entry of STDLIB_LANGUAGES) {
    if (entry.commands.every((command) => has(command))) ready.push(entry);
    else missing.push(entry);
  }
  return { ready, missing };
}

function probeEnv(): NodeJS.ProcessEnv {
  return { ...process.env, JAVA_TOOL_OPTIONS: "" };
}

export function versionIn(toolchain: string, output: string): string | undefined {
  const spec = VERSION_SPECS[toolchain];
  if (!spec) return undefined;
  return output.match(spec.extract)?.[1];
}

export function versionHere(toolchain: string): string | undefined {
  const spec = VERSION_SPECS[toolchain];
  if (!spec) return undefined;
  try {
    const result = spawnSync(spec.command, spec.args, {
      encoding: "utf8",
      env: probeEnv(),
      stdio: ["ignore", "pipe", "pipe"],
      timeout: SYNC_PROBE_TIMEOUT_MS,
      windowsHide: true,
    });
    if (result.error) return undefined;
    return versionIn(toolchain, `${result.stdout ?? ""}\n${result.stderr ?? ""}`);
  } catch {
    return undefined;
  }
}

export async function versionHereAsync(toolchain: string): Promise<string | undefined> {
  const spec = VERSION_SPECS[toolchain];
  if (!spec) return undefined;
  const result = await spawnAsync(spec.command, spec.args, { env: probeEnv() });
  if (result.error) return undefined;
  return versionIn(toolchain, `${result.stdout}\n${result.stderr}`);
}

const probeCache = new Map<string, string | undefined>();

function bannerArgsFor(command: string): string[] {
  if (command === "java") return ["-version"];
  if (command === "go" || command === "zig" || command === "odin") return ["version"];
  if (command === "ruby" || command === "php" || command === "mvn") return ["-v"];
  return ["--version"];
}

function firstBannerLine(output: string): string | undefined {
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.length > 0 && !line.startsWith("Picked up")) return line;
  }
  return undefined;
}

export function probeCommandVersion(command: string): string | undefined {
  if (probeCache.has(command)) return probeCache.get(command);
  let banner: string | undefined;
  try {
    const result = spawnSync(command, bannerArgsFor(command), {
      encoding: "utf8",
      env: probeEnv(),
      stdio: ["ignore", "pipe", "pipe"],
      timeout: SYNC_PROBE_TIMEOUT_MS,
      windowsHide: true,
    });
    if (!result.error && result.status !== null) {
      banner = firstBannerLine(`${result.stdout ?? ""}\n${result.stderr ?? ""}`);
    }
  } catch {
    banner = undefined;
  }
  probeCache.set(command, banner);
  return banner;
}

const SYSTEM_PATH_RE = /(?:^|[\s"'`$(=])(\/(?:usr|opt|Library|Applications|bin|sbin|lib|etc)\/[\w.+/-]+)/g;
const COMMAND_SPLIT_RE = /&&|\|\||[;|`]|\$\(/;
const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const DURATION_RE = /^\d+[smh]?$/;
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

function commandOfSegment(segment: string): string | undefined {
  const tokens = segment
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  for (const token of tokens) {
    if (ENV_ASSIGN_RE.test(token) || SKIP_WRAPPERS.has(token) || DURATION_RE.test(token)) continue;
    return token;
  }
  return undefined;
}

export function scriptAgainstMachine(text: string, machine?: { has?: (command: string) => boolean; exists?: (path: string) => boolean }): string[] {
  const has = machine?.has ?? onMachinePath;
  const exists = machine?.exists ?? existsSync;
  const findings: string[] = [];
  const seen = new Set<string>();
  const record = (finding: string): void => {
    if (seen.has(finding)) return;
    seen.add(finding);
    findings.push(finding);
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const code = rawLine.replace(/(^|\s)#.*$/, "");
    for (const match of code.matchAll(SYSTEM_PATH_RE)) {
      const target = match[1]!;
      if (!exists(target)) record(`names \`${target}\`, which this machine does not have`);
    }
    for (const segment of code.split(COMMAND_SPLIT_RE)) {
      const command = commandOfSegment(segment);
      if (command !== undefined && RECOGNISED_COMMANDS.has(command) && !has(command)) {
        record(`runs \`${command}\`, which is not on this machine's PATH`);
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
