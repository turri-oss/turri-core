import { existsSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { credentialRefusal, isCredentialFile } from "../sandbox/index.ts";
import {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  defineTool,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { renderPrompt } from "../project/index.ts";
import { NOTES_FILE } from "../project/index.ts";
import { ENVIRONMENT_ERROR_TOOL } from "../project/index.ts";
import { keptShellOutput, outputsDir, readOutputTool } from "./outputs.ts";
import { CODE_MAP_FILE, projectDirOf, RECORD_FILE, TAKE_OUT_FILE } from "../project/index.ts";
import { walledOff } from "../project/index.ts";
import { commandTimeoutMs } from "../project/index.ts";
import { reportLogNote } from "../ledger/index.ts";
import { agentShell, type AgentShell } from "../sandbox/index.ts";
import { anotherPulseIn, COMMAND_TIMEOUT_MS, MAX_COMMAND_TIMEOUT_MS } from "../sandbox/index.ts";
import type { BashOperations } from "@earendil-works/pi-coding-agent";

/**
 * Keeping a rendering agent inside its own directory.
 *
 * pi's `cwd` is where relative paths start from, not a fence: an absolute path resolves to
 * itself and `bash` can `cd` anywhere. That is fine for an agent working on the repo it was
 * launched in, and wrong for these - a render agent is building one module and has no
 * business reading the rest of the project, let alone writing to it.
 *
 * So the tools are rebuilt from pi's own factories with a check in front of every path, and
 * `bash` runs on this machine behind every wall at once (see `agent-shell.ts`): the command check,
 * the module's own environment, the OS sandbox where one is up, the audit. Both reach the agent's
 * own folder - its module's `code/`, unless the role is given others - and nothing else: not another
 * module, not turri's scratch area or the module's lineage, not the specs, not the rest of the project.
 */

export interface Confinement {
  /** Where the agent starts and where relative paths resolve - and, unless `read` and `write` say otherwise, all its file tools reach. */
  workdir: string;
  /** The only folders its file tools may read: its workdir when not given. */
  read?: string[];
  /** The only folders they may write - its workdir when not given; none, and it has no write or edit tool at all. */
  write?: string[];
  /** No shell either - for an agent that only reads. */
  noBash?: boolean;
  /**
   * It may report that the machine lacks what the work needs (report_environment_error) - only the agents that write
   * and run code: the coding agents and the conformance agent. Observers, reviewers and debuggers never do.
   */
  reportsEnvironment?: boolean;
  /** Whose home and temporary folder its shell has, by the module folder they are kept for - its workdir's module when not given. */
  shellHome?: string;
  /**
   * The project's testing scripts are its to fix, where `write` reaches them - the sentinel's. Every other agent's file
   * tools refuse them: the harness runs them, and an agent's copy of one is its own version of what the harness runs.
   */
  fixesScripts?: boolean;
  /**
   * It drafts ***plain where `write` reaches - a capture's sub-agent: .plain files there are its own. Every other agent's
   * file tools refuse them: a spec is the person's and the chat's, never what a pulse's agent writes.
   */
  writesPlain?: boolean;
}

/** What a role's file tools may write that others' refuse: the testing scripts (the sentinel's), ***plain (a drafting sub-agent's). */
interface Allowed {
  scripts?: boolean;
  plain?: boolean;
}

export class ConfinementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfinementError";
  }
}

/** Resolve symlinks as far as the path exists, so a link cannot walk out of a root. */
function canonical(path: string): string {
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

function within(path: string, root: string): boolean {
  const target = canonical(path);
  const base = canonical(root);
  return target === base || target.startsWith(base + sep);
}

export function insideAny(path: string, roots: string[]): boolean {
  return roots.some((root) => within(path, root));
}

/** What the tool was given, turned into the absolute path it will actually open. */
function absolutize(raw: string, cwd: string): string {
  let path = raw.trim();
  if (path.startsWith("@")) path = path.slice(1);
  if (path === "~" || path.startsWith(`~${sep}`)) path = join(homedir(), path.slice(1));
  return isAbsolute(path) ? resolve(path) : resolve(cwd, path);
}

function refuse(path: string, roots: string[], verb: string): never {
  throw new ConfinementError(
    `${path} is outside this agent's ${verb} directory. It may only ${verb} ` +
      `${roots.join(" and ")}. Work inside those - nothing above them is yours to touch.`,
  );
}

/** The working notes are written through update_notes, a line at a time - never as a file. */
function refuseNotes(path: string): void {
  if (basename(path) !== NOTES_FILE) return;
  throw new ConfinementError(
    `${NOTES_FILE} is not written as a file. Call update_notes to add, change or remove its lines.`,
  );
}

/**
 * What is the harness's, not the agent's, to write: the project's testing scripts - the harness
 * runs them, through run_unit_tests and run_conformance_tests - and the specs. A copy of either in
 * the codebase is an agent running its own version of what the harness runs, or building from a
 * spec it was never meant to hold.
 */
function refuseHarnessFiles(path: string, allowed: Allowed = {}): void {
  const name = basename(path);
  if (isCredentialFile(path)) throw new ConfinementError(credentialRefusal(path));
  if (allowed.scripts !== true && (path.split(sep).includes("test_scripts") || /^(run_unittests|run_unit_tests|run_conformance_tests|prepare_environment)[^/]*\.sh$/.test(name))) {
    throw new ConfinementError(
      `${name} is a copy of the project's testing scripts, and those are not written here. They are not in your ` +
        "workspace, and are never copied, recreated or run by you: call run_unit_tests and run_conformance_tests, " +
        "which run them exactly as the harness does.",
    );
  }
  if (name.endsWith(".plain") && allowed.plain !== true) {
    throw new ConfinementError(
      `${name} is a ***plain spec, and specs are not written here. What you build from is in your prompt; the code is ` +
        "what you write.",
    );
  }
}

/** The record of what the code is built from is the harness's: no agent reads it either - nothing in it is theirs to go by. */
function refuseRecord(path: string): void {
  if (basename(path) === CODE_MAP_FILE || basename(path) === TAKE_OUT_FILE) {
    throw new ConfinementError(`${basename(path)} is turri's own record of where each functional spec's code is: no agent reads or writes it - hand your changes over with submit_work.`);
  }
  if (basename(path) !== RECORD_FILE) return;
  throw new ConfinementError(`${RECORD_FILE} is the harness's record of what the code is built from: no agent reads or writes it.`);
}

/** An output turri kept, named as the cut named it: not a file in the agent's folder, but read_output's to read. */
function refuseKeptOutput(raw: string, path: string, cwd: string): void {
  const id = basename(raw);
  if (id !== raw.trim() || existsSync(path) || !existsSync(join(outputsDir(cwd), id))) return;
  throw new ConfinementError(`${id} is an output turri kept, not a file in your folder: call read_output with that id.`);
}

/**
 * A `build-into:` folder holds what is not the code: its ***plain project - the specs, the config - and turri's own
 * `.turri`, which no agent of a pulse reads or writes, and the person's own repository, `.git`, which it never writes.
 */
function refuseWalledOff(path: string, verb: "read" | "write", roots: string[]): void {
  // The walls of the agent's folders, not of the path: the project's own agents are not walled off from it.
  const { closed, readOnly, sealed } = walledOff(roots);
  if (insideAny(path, sealed)) throw new ConfinementError(sealedRefusal(path));
  if (insideAny(path, closed)) {
    throw new ConfinementError(`${path} is in the ***plain project the code is built from, or turri's own records of it - turri's and the person's, not part of the code: no agent reads or writes them. What you build from is in your prompt.`);
  }
  if (verb === "write" && insideAny(path, readOnly)) {
    throw new ConfinementError(`${path} is the person's own git repository: it is read, never written. turri keeps the history of your work itself.`);
  }
}

/** Why the old code of a folder built again from scratch is out of reach - said by the file tools and the command check. */
export function sealedRefusal(path: string): string {
  return (
    `${path} holds the code this pulse replaces - the person's git history, or a build output the folder's .gitignore ` +
    "keeps out - and this pulse builds the functional specs again from scratch: none of it is read. Write the code from " +
    "the spec in your prompt."
  );
}

function check(raw: string | undefined, cwd: string, roots: string[], verb: "read" | "write", allowed: Allowed = {}): void {
  if (raw === undefined) return;
  const path = absolutize(raw, cwd);
  if (verb === "read") refuseKeptOutput(raw, path, cwd);
  if (!insideAny(path, roots)) refuse(path, roots, verb);
  refuseWalledOff(path, verb, roots);
  refuseRecord(path);
  if (verb === "write") {
    refuseNotes(path);
    refuseHarnessFiles(path, allowed);
  }
}

/** A glob is a path too: `../../*` escapes just as well as `..`. */
function checkPattern(pattern: string | undefined): void {
  if (pattern === undefined) return;
  const parts = pattern.split("/");
  if (isAbsolute(pattern) || pattern.startsWith("~") || parts.includes("..")) {
    throw new ConfinementError(
      `'${pattern}' reaches outside this agent's directory. Patterns must stay relative to it.`,
    );
  }
}

type AnyTool = ToolDefinition<any, any, any>;

/** Same tool, its listing without the record of what the code is built from: ls, grep and find do not show it. */
function withoutRecord(def: AnyTool): AnyTool {
  return {
    ...def,
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const result = await def.execute(toolCallId, params, signal, onUpdate, ctx);
      const content = result.content.map((part) =>
        part.type === "text" ? { ...part, text: part.text.split("\n").filter((line) => !line.includes(RECORD_FILE)).join("\n") } : part,
      );
      return { ...result, content };
    },
  };
}

/** Same tool, with the path arguments checked before it runs. */
function guard(def: AnyTool, inspect: (params: any) => void): AnyTool {
  return {
    ...def,
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      inspect(params);
      return def.execute(toolCallId, params, signal, onUpdate, ctx);
    },
  };
}

/**
 * The same check again, one layer down, on the absolute path the tool resolved.
 *
 * The argument check reads the request; this reads what the tool decided the request meant.
 * They agree in every ordinary case, and when they do not - a `~` spelt oddly, a filename
 * normalised to another form on disk - this is the one that is true.
 */
function guardedOps(roots: string[], verb: "read" | "write", allowed: Allowed = {}) {
  return (path: string) => {
    if (!insideAny(path, roots)) refuse(path, roots, verb);
    refuseWalledOff(path, verb, roots);
    refuseRecord(path);
    if (verb === "write") {
      refuseNotes(path);
      refuseHarnessFiles(path, allowed);
    }
  };
}

/**
 * A file deleted, fenced as `write` is - for an agent with no shell to delete one with (the take-out, take-out.ts).
 * A folder is not deleted: its files are, one by one.
 */
export function createDeleteTool(workdir: string, write: string[]): AnyTool {
  const root = resolve(workdir);
  const roots = write.map((dir) => resolve(dir));
  const ops = guardedOps(roots, "write");
  return defineTool({
    name: "delete",
    label: "Delete a file",
    description: "Delete a file in your folder, by its path. A folder is not deleted: delete its files.",
    promptSnippet: "delete a file",
    executionMode: "sequential",
    parameters: Type.Object({ path: Type.String({ description: "The file's path, from your folder or absolute" }) }),
    async execute(_id, params) {
      check(params.path, root, roots, "write");
      const path = absolutize(params.path, root);
      ops(path);
      if (!existsSync(path)) return { content: [{ type: "text" as const, text: `${params.path} is not there.` }], details: {} };
      if (statSync(path).isDirectory()) return { content: [{ type: "text" as const, text: `${params.path} is a folder: delete its files.` }], details: {} };
      rmSync(path);
      return { content: [{ type: "text" as const, text: `Deleted ${params.path}.` }], details: {} };
    },
  }) as AnyTool;
}

export interface ConfinedTools {
  tools: AnyTool[];
  /** Tool names, for the session's `tools` list. */
  names: string[];
  /** One line for the log: what is enforced and how. */
  description: string;
  /** The agent's sandbox, as it is told it in its system prompt: what it can reach, and that nothing else exists. */
  note: string;
}

/**
 * An agent's walls, in words, for its system prompt - from its fence itself, so it says exactly what is enforced, the
 * same on every platform. An agent that does not know where its walls are spends its turns walking into them. Its own
 * folders by absolute path and no other; matter-of-fact about what happens on a reach outside - refused, or put back -
 * and no warning. `environmentTool`: the tool an agent reports a missing piece of the machine with, when it has one.
 */
export function sandboxNote(fence: { read: string[]; write: string[]; shell: boolean; environmentTool?: string }): string {
  const list = (dirs: string[]) => dirs.map((dir) => `\`${dir}\``).join(" and ");
  const readOnly = fence.read.filter((dir) => !fence.write.includes(dir));
  const home = fence.write[0] ?? fence.read[0];
  return renderPrompt("regenerate/confine-sandbox", {
    read: list(fence.read),
    write: list(fence.write),
    readOnly: list(readOnly),
    writesNothing: fence.write.length === 0,
    allWritten: readOnly.length === 0,
    oneWrite: fence.write.length === 1,
    oneReadOnly: readOnly.length === 1,
    shell: fence.shell,
    home: home !== undefined ? `\`${home}\`` : "your folder",
    readOnlyInShell: readOnly.length > 0 && fence.write.length > 0,
    hasEnvironmentTool: fence.environmentTool !== undefined,
    environmentTool: fence.environmentTool ?? "",
  });
}

/**
 * pi's bash tool over an agent's shell: each command checked, run behind its walls, audited. `limitMs`: how long a
 * command may run when the agent gives no timeout - its project's `command-timeout`.
 */
export function hostBashOperations(shell: AgentShell, limitMs: number = COMMAND_TIMEOUT_MS): BashOperations {
  return {
    exec: async (command, _cwd, { onData, signal, timeout }) => {
      const result = await shell.run(command, {
        onData,
        ...(signal !== undefined ? { signal } : {}),
        // The agent's own timeout, up to the longest allowed; the limit when it gave none.
        timeoutMs: timeout && timeout > 0 ? Math.min(timeout * 1000, Math.max(limitMs, MAX_COMMAND_TIMEOUT_MS)) : limitMs,
      });
      return { exitCode: result.exitCode };
    },
  };
}

export function confinedTools(c: Confinement): ConfinedTools {
  const workdir = resolve(c.workdir);
  // An agent's file tools reach its own folder and what its role is given beside it, and nothing else.
  const read = (c.read ?? [workdir]).map((dir) => resolve(dir));
  const write = (c.write ?? [workdir]).map((dir) => resolve(dir));

  const readOps = guardedOps(read, "read");
  const allowed: Allowed = { scripts: c.fixesScripts === true, plain: c.writesPlain === true };
  const writeOps = guardedOps(write, "write", allowed);

  const tools: AnyTool[] = [
    guard(
      createReadToolDefinition(workdir, {
        operations: {
          readFile: async (path) => (readOps(path), readFileSync(path)),
          access: async (path) => readOps(path),
        },
      }),
      (p) => check(p.path, workdir, read, "read"),
    ),
    guard(
      createWriteToolDefinition(workdir, {
        operations: {
          writeFile: async (path, content) => (writeOps(path), writeFileSync(path, content)),
          mkdir: async (dir) => {
            writeOps(dir);
            const { mkdirSync } = await import("node:fs");
            mkdirSync(dir, { recursive: true });
          },
        },
      }),
      (p) => check(p.path, workdir, write, "write", allowed),
    ),
    guard(
      createEditToolDefinition(workdir, {
        operations: {
          readFile: async (path) => (writeOps(path), readFileSync(path)),
          writeFile: async (path, content) => (writeOps(path), writeFileSync(path, content)),
          access: async (path) => writeOps(path),
        },
      }),
      (p) => check(p.path, workdir, write, "write", allowed),
    ),
    withoutRecord(guard(createLsToolDefinition(workdir), (p) => check(p.path, workdir, read, "read"))),
    withoutRecord(
      guard(createGrepToolDefinition(workdir), (p) => {
        check(p.path, workdir, read, "read");
        checkPattern(p.glob);
      }),
    ),
    withoutRecord(
      guard(createFindToolDefinition(workdir), (p) => {
        check(p.path, workdir, read, "read");
        checkPattern(p.pattern);
      }),
    ),
  ];

  // Nothing to write to: no tool that writes.
  if (write.length === 0) {
    for (const name of ["write", "edit"]) tools.splice(tools.findIndex((tool) => tool.name === name), 1);
  }

  let description = `file tools fenced to ${read.join(", ")}${write.length === 0 ? ", read only" : ""}`;

  // The shell runs on this machine behind every wall at once: the check, the module's environment, the OS sandbox
  // where one is up, the audit - its role's fence the same as its file tools'.
  if (c.noBash === true) {
    description += ", no bash";
  } else {
    const shell = agentShell({ workdir, read, write, ...(c.shellHome !== undefined ? { home: c.shellHome } : {}) }, { busy: anotherPulseIn });
    // How long a command may run: the project's `command-timeout`, its module's own file over it, the global config under it.
    const limitMs = commandTimeoutMs(projectDirOf(workdir));
    const bash = createBashToolDefinition(workdir, { operations: hostBashOperations(shell, limitMs), exposeSessionEnvironment: false });
    bash.description = `${bash.description}\n\n${hostEnvironmentNote()}\n\n${timeLimitNote(limitMs)}`;
    tools.push(withKeptOutput(bash, workdir));
    description += `, bash - ${shell.description}`;
    // Which walls are up, in the job's log.
    reportLogNote(`  ${shell.description}`);
    // A cut output - a command's, a test run's - is read whole through read_output, never by a path.
    tools.push(readOutputTool(workdir));
  }

  // An agent that writes and runs code is given report_environment_error (pi.ts), and its walls name it.
  return {
    tools,
    names: tools.map((t) => t.name),
    description,
    note: sandboxNote({ read, write, shell: c.noBash !== true, ...(c.noBash !== true && c.reportsEnvironment === true ? { environmentTool: ENVIRONMENT_ERROR_TOOL } : {}) }),
  };
}

/** What the agent is told, with its bash, about where its commands run. */
function hostEnvironmentNote(): string {
  return (
    "Commands run on this machine, from your folder, with this machine's toolchains, your own $HOME and $TMPDIR, and " +
    "the open network. A command that names a path outside your folders is refused before it runs; what one changes " +
    "outside them is put back, and you are told. You install nothing on the machine: the project's dependencies go " +
    "into the project, through its manifest."
  );
}

/** The shell, its cut output kept where read_output reads it rather than in a temporary file on the host. */
function withKeptOutput(bash: AnyTool, workdir: string): AnyTool {
  return {
    ...bash,
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const result = await bash.execute(toolCallId, params, signal, onUpdate, ctx);
      const content = result.content.map((part) => (part.type === "text" ? { ...part, text: keptShellOutput(workdir, part.text) } : part));
      return { ...result, content };
    },
  };
}

/** What the agent is told about how long its commands may run. */
function timeLimitNote(limitMs: number): string {
  return (
    `A command is stopped after ${Math.round(limitMs / 1000)} seconds unless you give it a timeout, and ` +
    `after ${Math.round(Math.max(limitMs, MAX_COMMAND_TIMEOUT_MS) / 1000)} at most. Never run one that does not end on its own in the ` +
    "foreground: start a server or a watcher in the background (`cmd > app.log 2>&1 &`), and give a command that " +
    "asks for input its input (`--yes`, `-B`, `CI=1`, `< /dev/null`)."
  );
}

