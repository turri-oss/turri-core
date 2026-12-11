import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { confinedTools } from "./confine.ts";
import { changedKeys, CONFIG_FILE_NAME, projectTooling, TOOLING_CONFIG_KEYS } from "../sandbox/index.ts";

export { projectTooling, TOOLING_CONFIG_KEYS };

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
    if (tool.name === "bash") return shell.find((each) => each.name === "bash")!;
    if (tool.name !== "write" && tool.name !== "edit") return tool;
    return {
      ...tool,
      async execute(toolCallId: string, params: unknown, signal: unknown, onUpdate: unknown, ctx: unknown) {
        const path = resolve(cwd, String((params as { path?: unknown }).path ?? ""));
        if (!CONFIG_FILE_NAME.test(basename(path))) return (tool.execute as (...args: unknown[]) => unknown)(toolCallId, params, signal, onUpdate, ctx);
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
