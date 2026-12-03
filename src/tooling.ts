import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { load as loadYaml } from "js-yaml";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { readConfigFile } from "./config.ts";
import { confinedTools } from "./regenerate/confine.ts";
import { MODULES_DIR } from "./regenerate/paths.ts";

/**
 * A project's tooling - its testing scripts, and where its config says they are - and the file tools of the agents that
 * fix it and nothing else: the sentinel, as it checks a pulse (sentinel.ts), and, in a session with no front end, the
 * repair of a testing script a pulse stopped on (regenerate/script-repair.ts).
 */

/** A testing script by its name - `run_unittests_python.sh`, `prepare_environment_node.sh` - and a config file of turri's. */
const SCRIPT_FILE = /^(run_|prepare_environment).*\.(sh|ps1|bat|cmd)$/;
const CONFIG_FILE_NAME = /^config\.turri(\..+)?\.yaml$/;

/** The keys of config.turri.yaml the tooling's fixers may change: where the testing scripts are, and the toolchains' folders. */
export const TOOLING_CONFIG_KEYS = ["unittests-script", "conformance-tests-script", "prepare-environment-script", "toolchains"];

/**
 * The project's tooling: its testing scripts - `test_scripts/`, a `run_*.sh` or `prepare_environment*.sh` at its root,
 * and each script its config names - and its `config.turri*.yaml` files. In the project, and in a project one folder
 * down (***plain kept in plain/). Never a .plain file: the ***plain is the person's.
 */
export function projectTooling(cwd: string): string[] {
  const root = resolve(cwd);
  const projects = [root, ...listDirs(root).filter((dir) => listFiles(dir).some((name) => CONFIG_FILE_NAME.test(name)))];
  return [
    ...new Set(
      projects.flatMap((project) => {
        const configs = listFiles(project).filter((name) => CONFIG_FILE_NAME.test(name));
        const named = configs.flatMap((name) => {
          const config = readConfigFile(join(project, name));
          return [config.unittestsScript, config.conformanceTestsScript, config.prepareEnvironmentScript].filter((path): path is string => typeof path === "string").map((path) => resolve(project, path));
        });
        return [
          join(project, "test_scripts"),
          ...listFiles(project).filter((name) => SCRIPT_FILE.test(name)).map((name) => join(project, name)),
          ...configs.map((name) => join(project, name)),
          ...named,
        ];
      }),
    ),
  ].filter((path) => !path.endsWith(".plain"));
}

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== MODULES_DIR && entry.name !== "node_modules").map((entry) => join(dir, entry.name));
  } catch {
    return [];
  }
}

/** Whose file tools they are, and what else they may read. */
export interface ToolingFence {
  /** The shell's home and temporary folder: the agent's own, in the modules' scratch. */
  shellHome: string;
  /** Folders it reads beside the project - turri's own skills, say. */
  read?: string[];
  /** Who changes the tooling, as an edit put back names it: "the sentinel". */
  who: string;
  /** What a config edit put back says next: where a setting of another kind goes. */
  otherwise: string;
}

/**
 * The file tools and shell of an agent that fixes the tooling: the whole project to read, and to write only its tooling
 * (`projectTooling`) - in a config file, only the keys of TOOLING_CONFIG_KEYS. Its shell runs behind the command check,
 * the OS sandbox where one is up, and the audit, with the project read only and the network open - and changes nothing
 * of the machine's.
 */
export function toolingFileTools(cwd: string, fence: ToolingFence): ToolDefinition[] {
  const tooling = projectTooling(cwd);
  const read = [cwd, ...(fence.read ?? [])];
  const { tools } = confinedTools({ workdir: cwd, read, write: tooling, shellHome: fence.shellHome, fixesScripts: true });
  const shell = confinedTools({ workdir: cwd, read, write: [], shellHome: fence.shellHome }).tools;
  return tools.map((tool) => {
    // Its shell writes nothing in the project: only write and edit reach the tooling.
    if (tool.name === "bash") return shell.find((each) => each.name === "bash")!;
    if (tool.name !== "write" && tool.name !== "edit") return tool;
    return {
      ...tool,
      async execute(toolCallId: string, params: unknown, signal: unknown, onUpdate: unknown, ctx: unknown) {
        const path = resolve(cwd, String((params as { path?: unknown }).path ?? ""));
        if (!CONFIG_FILE_NAME.test(basename(path))) return (tool.execute as (...args: unknown[]) => unknown)(toolCallId, params, signal, onUpdate, ctx);
        // A config file: only where the testing scripts are, and the toolchains, may change - anything else is put back.
        const before = existsSync(path) ? readFileSync(path, "utf8") : undefined;
        const result = await (tool.execute as (...args: unknown[]) => Promise<unknown>)(toolCallId, params, signal, onUpdate, ctx);
        const changed = changedKeys(before ?? "", existsSync(path) ? readFileSync(path, "utf8") : "").filter((key) => !TOOLING_CONFIG_KEYS.includes(key.replace(/_/g, "-")));
        if (changed.length > 0) {
          if (before === undefined) rmSync(path, { force: true });
          else writeFileSync(path, before);
          throw new Error(`Put back: in ${basename(path)} ${fence.who} changes only ${TOOLING_CONFIG_KEYS.join(", ")} - not ${changed.join(", ")}. ${fence.otherwise}`);
        }
        return result;
      },
    };
  }) as unknown as ToolDefinition[];
}

/** The top-level keys whose values differ between two config texts - one that does not parse differing in every key. */
function changedKeys(before: string, after: string): string[] {
  const parse = (text: string): Record<string, unknown> | undefined => {
    try {
      const value = loadYaml(text);
      return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : value === undefined || value === null ? {} : undefined;
    } catch {
      return undefined;
    }
  };
  const [was, now] = [parse(before), parse(after)];
  if (was === undefined || now === undefined) return ["the file as a whole - it no longer reads as YAML"];
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((key) => JSON.stringify(was[key]) !== JSON.stringify(now[key]));
}
