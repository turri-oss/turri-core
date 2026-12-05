import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { defineTool, type ExtensionContext, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readProjectConfig, roleTurnLimitMs } from "../config.ts";
import { ask, BEGIN, createExecutor, DEFAULT_TURN_LIMIT_MS, timeTurns } from "../pi.ts";
import { renderPrompt } from "../prompts.ts";
import { withActivity } from "../regenerate/activity.ts";
import { confinedTools } from "../regenerate/confine.ts";
import { projectRootOf, slashed } from "../regenerate/paths.ts";
import { copyCodebase } from "./inventory.ts";

/**
 * subagent: the chat's helpers. Each sub-agent runs on the chat's own model and thinking, with every ***plain rule, given a
 * task the chat writes for its part of a codebase, and returns what the task asks for: facts about the code, or - a
 * capture's writer - ***plain written into a folder the chat names. It reads the folders it is given, and writes only in
 * that folder - unless it is given a shell: then it works in a copy of the first, made for it in the temporary folder,
 * outside every project, and removed once it ends, where it installs and runs the code and its tests. The original is
 * never written. Its result comes back through submit_subagent_result, saved where the chat says. pi runs the calls of one
 * turn side by side, so several work at once - up to MAX_AT_ONCE, the rest waiting.
 */

/** How many sub-agents work at once, whichever chat started them: past it they wait for one to end. */
export const MAX_AT_ONCE = 8;

/** The least a turn of a sub-agent has, whatever the config's limit: reading or writing a large part takes a while. */
const SUBAGENT_TURN_MS = 10 * 60 * 1000;

/** How many times one that ended a turn without its result is told to go on. */
const NUDGES = 6;

export const SUBMIT_SUBAGENT_RESULT = "submit_subagent_result";

let running = 0;
const waiting: Array<() => void> = [];

async function slot(signal: AbortSignal | undefined): Promise<() => void> {
  if (running >= MAX_AT_ONCE) {
    await new Promise<void>((started, stopped) => {
      const go = () => {
        signal?.removeEventListener("abort", gone);
        started();
      };
      const gone = () => {
        const at = waiting.indexOf(go);
        if (at >= 0) waiting.splice(at, 1);
        stopped(new Error("stopped before it started"));
      };
      signal?.addEventListener("abort", gone, { once: true });
      waiting.push(go);
    });
  }
  running += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    running -= 1;
    waiting.shift()?.();
  };
}

export interface SubagentDeps {
  /** The chat's folder: folders and files given relative resolve from it. */
  cwd: string;
  /** The model a sub-agent runs on, now: the chat's. Its thinking is the chat's too. */
  model: (ctx: ExtensionContext) => string | undefined;
}

const failed = (text: string) => ({ content: [{ type: "text" as const, text }], details: { failed: true } });

export function subagentTool(deps: SubagentDeps): ToolDefinition {
  return defineTool({
    name: "subagent",
    label: "Sub-agent",
    description:
      "Start a sub-agent - on this chat's model, knowing every ***plain rule - on a part of a codebase. It sees " +
      "nothing of this conversation: `task` is all it knows. It reads the folders it is given, and writes only in `writes`: " +
      "***plain it writes, or other files the task asks for. With `shell` it works in a copy of the first folder, to install " +
      "and run the code and its tests - never the original. Returns its result - what the task asked it to return - saved " +
      `also to \`result_file\` when given. Calls made in one turn run side by side, ${MAX_AT_ONCE} at most at once, the rest ` +
      "waiting: several study or write a codebase's parts at once.",
    promptSnippet: "subagent: a sub-agent on a part of a codebase - reads it, runs a copy, or writes ***plain - returning what its task asks",
    promptGuidelines: [
      "A sub-agent knows only its task: say what its part is - folders and files - what to find out or write, and exactly what to return: its shape, how much detail, the files and lines that show each fact.",
      "Several subagent calls in one turn work at once: give each a part of about the same size.",
    ],
    parameters: Type.Object({
      task: Type.String({ description: "All the sub-agent is told: its part of the codebase, what to find out or write, and exactly what to return." }),
      folders: Type.Optional(
        Type.Array(Type.String(), { description: "The folders it may read, absolute or from this folder; it starts in the first. Default: this folder." }),
      ),
      writes: Type.Optional(
        Type.String({ description: "A folder it writes in - made if missing, absolute or from this folder: where it writes ***plain or other files its task asks for. Default: none, it writes nothing." }),
      ),
      shell: Type.Optional(
        Type.Boolean({ description: "Give it a shell in a copy of the first folder - made for it, removed when it ends - to install and run the code and its tests. Default: false." }),
      ),
      result_file: Type.Optional(Type.String({ description: "A file its result is saved to as well, absolute or from this folder - its folder is made." })),
      name: Type.Optional(Type.String({ description: "A short name for it, shown as it works and in its log: its part." })),
    }),
    async execute(_id, params, signal, onUpdate, ctx) {
      const { cwd } = deps;
      const folders = (params.folders !== undefined && params.folders.length > 0 ? params.folders : ["."]).map((folder) => resolve(cwd, folder));
      const missing = folders.find((folder) => !existsSync(folder) || !statSync(folder).isDirectory());
      if (missing !== undefined) return failed(`${missing} is not a folder: the sub-agent was not started. Give the folders it may read.`);
      if (params.task.trim() === "") return failed("A sub-agent needs a task: its part, what to do, and what to return. Nothing was started.");
      const writes = params.writes !== undefined && params.writes.trim() !== "" ? resolve(cwd, params.writes.trim()) : undefined;
      const resultFile = params.result_file !== undefined && params.result_file.trim() !== "" ? resolve(cwd, params.result_file.trim()) : undefined;
      // Named for its part: the folder it writes - a writer's chapter - else its result file, a note named for its folder.
      const resultName = resultFile !== undefined ? basename(resultFile).replace(/\.[^.]+$/, "") : undefined;
      const name =
        params.name?.trim() ||
        (writes !== undefined ? basename(writes) : undefined) ||
        (resultName !== undefined && /^(note|result|report)$/.test(resultName) ? basename(dirname(resultFile!)) : resultName) ||
        basename(folders[0]!);
      const shown = (path: string) => slashed(relative(cwd, path)) || ".";

      let release: () => void;
      try {
        release = await slot(signal);
      } catch {
        return failed(`Sub-agent ${name} was stopped before it started.`);
      }
      const recent: string[] = [];
      const update = (line?: string) => {
        if (line !== undefined) recent.splice(0, recent.length, ...[...recent, line].slice(-5));
        onUpdate?.({ content: [{ type: "text", text: [`sub-agent ${name}`, ...recent.map((entry) => `  ${entry}`)].join("\n") }], details: {} });
      };
      update();
      // Outside every project, the original's above all: a tool that looks up the folders for its manifest - uv, npm - finds
      // the copy's own, never the original's, which its walls would refuse.
      const runDir = params.shell === true ? join(tmpdir(), "turri-subagent", `${name.replace(/[^\w.-]+/g, "-").slice(0, 40)}-${randomBytes(4).toString("hex")}`) : undefined;
      try {
        if (writes !== undefined) mkdirSync(writes, { recursive: true });
        let workdir = folders[0]!;
        // A copy laid out as a coding agent's module, `plain_modules/<name>/code`: what is in it - .plain files among them,
        // a parser's fixtures - is its own work, never a project's specs that the audit after each command protects.
        const moduleDir = runDir !== undefined ? join(runDir, "plain_modules", "subagent") : undefined;
        if (moduleDir !== undefined) {
          workdir = join(moduleDir, "code");
          mkdirSync(workdir, { recursive: true });
          const copied = copyCodebase(folders[0]!, workdir);
          update(`copied ${copied} files of ${shown(folders[0]!)} to run them`);
        }
        const drafts = writes !== undefined ? [writes] : [];
        const fence = confinedTools(
          moduleDir !== undefined
            ? { workdir, read: [workdir, ...folders.slice(1), ...drafts], write: [workdir, ...drafts], shellHome: moduleDir, writesPlain: true }
            : { workdir, read: [...folders, ...drafts], write: drafts, noBash: true, writesPlain: true },
        );
        let result: string | undefined;
        const submit = defineTool({
          name: SUBMIT_SUBAGENT_RESULT,
          label: "Submit result",
          description: "Hand over your result - the whole of what your task asked you to return, and the files you wrote. Call it once, when you are done.",
          parameters: Type.Object({ result: Type.String({ description: "Your result, in Markdown." }) }),
          async execute(_toolId, submitted) {
            result = submitted.result;
            return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
          },
        }) as ToolDefinition;
        const session = await createExecutor({
          cwd: workdir,
          customTools: [...fence.tools, submit],
          tools: [...fence.names, submit.name],
          // The chat's model and, with no role, the chat's thinking: it writes ***plain as the chat would.
          model: deps.model(ctx),
          // It may write ***plain, and every agent that writes ***plain is given every rule.
          rules: true,
          label: `subagent ${name}`,
          system: fence.note,
          task: renderPrompt("capture/subagent", {
            task: params.task.trim(),
            folders: folders.map((folder) => `- ${folder}`).join("\n"),
            shell: runDir !== undefined,
            copy: workdir,
            original: folders[0]!,
            drafts: writes !== undefined,
            writes: writes ?? "",
            submit: SUBMIT_SUBAGENT_RESULT,
          }),
          compaction: { instructions: renderPrompt("capture/subagent-compaction") },
        });
        const limit = roleTurnLimitMs(readConfigOf(cwd), undefined) ?? DEFAULT_TURN_LIMIT_MS;
        timeTurns(session, limit === 0 ? 0 : Math.max(limit, SUBAGENT_TURN_MS));
        const stop = () => void session.abort();
        signal?.addEventListener("abort", stop, { once: true });
        try {
          await withActivity(
            {
              stage: () => {},
              activity: (line) => update(line.trim()),
              now: () => {},
              usage: () => {},
              transcript: () => {},
              ...(signal !== undefined ? { signal } : {}),
            },
            async () => {
              await ask(session, BEGIN);
              for (let nudge = 0; result === undefined && nudge < NUDGES && signal?.aborted !== true; nudge += 1) {
                await ask(session, renderPrompt("capture/subagent-go-on", { submit: SUBMIT_SUBAGENT_RESULT }));
              }
            },
          );
        } finally {
          signal?.removeEventListener("abort", stop);
          session.dispose();
        }
        if (signal?.aborted === true) return failed(`Sub-agent ${name} was stopped.`);
        if (result === undefined) return failed(`Sub-agent ${name} ended without a result: it never called ${SUBMIT_SUBAGENT_RESULT}. Start it again with a narrower task.`);
        if (resultFile !== undefined) {
          mkdirSync(dirname(resultFile), { recursive: true });
          writeFileSync(resultFile, result.endsWith("\n") ? result : `${result}\n`);
        }
        return {
          content: [{ type: "text" as const, text: `${resultFile !== undefined ? `The result of sub-agent ${name}, saved to ${shown(resultFile)}:\n\n` : ""}${result}` }],
          details: { name, ...(resultFile !== undefined ? { resultFile } : {}), ...(writes !== undefined ? { writes } : {}) },
        };
      } catch (error) {
        return failed(`Sub-agent ${name} failed: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        if (runDir !== undefined) removeCopy(runDir);
        release();
      }
    },
  }) as ToolDefinition;
}

/** The copy a sub-agent ran, gone - what its toolchain left read only made writable first. */
function removeCopy(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    try {
      const chmod = (path: string): void => {
        chmodSync(path, 0o700);
        if (statSync(path).isDirectory()) for (const entry of readdirSync(path)) chmod(join(path, entry));
      };
      chmod(dir);
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* left behind in the temporary folder, where nothing reads it */
    }
  }
}

/** The config of the chat's project, or none: a folder that is no project, or a file that does not parse. */
function readConfigOf(cwd: string) {
  try {
    return readProjectConfig(projectRootOf(cwd));
  } catch {
    return {};
  }
}
