import { existsSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { listFiles } from "../codebase/index.ts";
import { MODULES_DIR, projectImplementationReqs, projectRootOf, RECORD_FILE, recordDirOf } from "../project/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import { probeCommandVersion, stackOf } from "../system/index.ts";

/**
 * What an agent is told up front about its folder and this machine, beside its walls - what agents otherwise go looking
 * for, a command at a time: whether there is anything above their folder, its git history, the toolchains' versions,
 * where the build's dependencies come from. On the hycu runs a wandering model spent a third of its calls on these.
 */

/** The commands that say a toolchain's version, by the toolchain's name as `stackOf` gives it. */
const VERSION_COMMANDS: Record<string, string[]> = {
  Python: ["python3"],
  Node: ["node", "npm"],
  Java: ["java", "mvn", "gradle"],
  Go: ["go"],
  Rust: ["cargo"],
  "C/C++": ["cc"],
  Zig: ["zig"],
  Odin: ["odin"],
  Ruby: ["ruby"],
  PHP: ["php"],
  Elixir: ["elixir"],
};

export interface WorkspaceInput {
  /** The agent's folder. */
  dir: string;
  /** Whether the agent has my_diff, which shows its work. */
  hasMyDiff: boolean;
  /** The module's implementation reqs, which name its stack; read from its memento when not given. */
  implementationReqs?: string[];
  /** For tests: a command's version, in place of asking this machine. */
  probe?: (command: string) => string | undefined;
}

/** The implementation reqs of the module a folder is part of - `plain_modules/<module>/...` - from its memento, imports in. */
function reqsOfModule(dir: string): string[] {
  const parts = resolve(dir).split(sep);
  const index = parts.lastIndexOf(MODULES_DIR);
  if (index < 0 || parts.length <= index + 1) return [];
  const module = parts[index + 1]!;
  return projectImplementationReqs(projectRootOf(dir)).find((entry) => entry.module === module)?.reqs ?? [];
}

/** The block, for the agent's system prompt beside its walls. */
export function workspaceBlock(input: WorkspaceInput): string {
  const probe = input.probe ?? probeCommandVersion;
  const files = listFiles(input.dir);
  const needs = stackOf((input.implementationReqs ?? reqsOfModule(input.dir)).join("\n"));
  const toolchains = needs.map((need) => {
    const commands = VERSION_COMMANDS[need.toolchain] ?? need.commands;
    // A bare number says nothing on its own: `npm 11.19.1`, not `11.19.1`.
    const versions = commands
      .map((command) => {
        const version = probe(command);
        return version === undefined ? undefined : /^v?\d/.test(version) ? `${command} ${version}` : version;
      })
      .filter((version): version is string => version !== undefined);
    // What the build tools of a toolchain fetch from, and where it is kept, by the toolchain's name as `stackOf` gives it.
    return formatPrompt("regenerate/workspace-toolchain", {
      toolchain: need.toolchain,
      found: versions.length > 0,
      versions: versions.join("; "),
      java: need.toolchain === "Java",
      node: need.toolchain === "Node",
      python: need.toolchain === "Python",
      go: need.toolchain === "Go",
      rust: need.toolchain === "Rust",
    });
  });
  return formatPrompt("regenerate/workspace", {
    dir: input.dir,
    empty: files.length === 0,
    // A record where it is kept: a `build-into:` folder's in turri's own (place.ts).
    built: existsSync(join(recordDirOf(input.dir), RECORD_FILE)),
    files: `${files.length} file${files.length === 1 ? "" : "s"}`,
    hasMyDiff: input.hasMyDiff,
    hasToolchains: toolchains.length > 0,
    toolchains: toolchains.join("\n"),
  });
}
