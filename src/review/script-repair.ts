import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ask, BEGIN, createExecutor } from "../agent/index.ts";
import { projectAgentsBlock, projectAgentsFiles } from "../project/index.ts";
import { renderPrompt } from "../project/index.ts";
import { projectTooling, TOOLING_CONFIG_KEYS } from "../sandbox/index.ts";
import { toolingFileTools } from "../agent/index.ts";
import { MODULES_DIR, slashed } from "../project/index.ts";
import { findTestScripts, testingScriptSkill, type ScriptKind } from "../project/index.ts";

/**
 * A pulse that failed, its testing scripts repaired where they are why - in a session with no front end, where no
 * sentinel checks the pulse and nobody reads how it ended until the run is over. A testing script at fault fails every
 * try alike, so a pulse that fails has its scripts looked at before it is tried again, and once its diagnosis is in; at
 * once when the debugger found the script at fault. An agent of its own on the main chat model - not the coding agent -
 * is given how the pulse failed and the skill that writes each script as its rules, works out whether the scripts are
 * at fault, and fixes them with the sentinel's tools: the whole project to read, the skills' reference scripts beside
 * it, and only the tooling to write. Then the pulse runs again from its start. What it changed is checked against the
 * files, not taken from its word, and put back when it says the scripts were not at fault after all.
 */

/** How a pulse failed, for its testing scripts to be looked at. */
export interface ScriptFault {
  /** The failure, the debugger's finding or the diagnosis, with what the pulse's transcript holds of it: what the agent is told. */
  why: string;
  /** Which script, when the debugger named it. */
  kind?: ScriptKind;
  /** Its path, when the debugger named it. */
  script?: string;
}

/** A testing script repaired: the pulse it stopped is run again. */
export interface ScriptRepair {
  /** The files changed, from the project's folder, with `/`. */
  files: string[];
  /** What was wrong with the script, in the repairer's words. */
  wrong: string;
  /** What it changed, and how it checked it. */
  change: string;
}

/** How many tool calls the repair may make before it is told to decide. */
export const REPAIR_CALLS = 40;

/** The tooling's files and what each holds, a folder's files walked into: what the repair is checked against. */
function snapshot(paths: string[]): Map<string, string | undefined> {
  const files = new Map<string, string | undefined>();
  const walk = (path: string) => {
    let stat;
    try {
      stat = statSync(path);
    } catch {
      files.set(path, undefined);
      return;
    }
    if (stat.isDirectory()) for (const name of readdirSync(path)) walk(join(path, name));
    else if (stat.isFile()) files.set(path, readFileSync(path, "utf8"));
  };
  for (const path of paths) walk(path);
  return files;
}

/** The files whose contents differ between two snapshots - added, changed, or gone. */
function changedFiles(before: Map<string, string | undefined>, after: Map<string, string | undefined>): string[] {
  return [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path)).sort();
}

/** Each file put back as it was: written again, or taken out when it was not there. */
function putBack(files: string[], before: Map<string, string | undefined>): void {
  for (const path of files) {
    const was = before.get(path);
    if (was === undefined) rmSync(path, { force: true });
    else writeFileSync(path, was);
  }
}

/** The skill that writes each testing script, whole and without its frontmatter: the rules the repair is held to. */
function skillRules(harnessDir: string, kinds: ScriptKind[]): string {
  return kinds
    .map((kind) => {
      const { skill } = testingScriptSkill(kind);
      const text = readFileSync(join(harnessDir, "genome", "skills", skill, "SKILL.md"), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").trim();
      return `<skill name="${skill}" folder="${join(harnessDir, "genome", "skills", skill)}">\n${text}\n</skill>`;
    })
    .join("\n\n");
}

export async function repairTestingScript(options: {
  /** The pulse that stopped, as it is listed. */
  job: { id: string; summary: string };
  fault: ScriptFault;
  /** The project: its specs, config, testing scripts and plain_modules. */
  projectDir: string;
  /** The module the pulse works in: `plain_modules/<module>`. */
  moduleDir?: string;
  /** turri's own folder: its testing-script skills. */
  harnessDir: string;
  model?: string;
}): Promise<ScriptRepair | undefined> {
  const { projectDir } = options;
  const kinds: ScriptKind[] = options.fault.kind !== undefined ? [options.fault.kind] : ["unit", "conformance"];
  const skills = kinds.map((kind) => join(options.harnessDir, "genome", "skills", testingScriptSkill(kind).skill));
  const tooling = projectTooling(projectDir);
  const before = snapshot(tooling);

  let submitted: { fixed: boolean; wrong: string; change: string } | undefined;
  const submit = defineTool({
    name: "submit_script_repair",
    label: "Submit the script repair",
    description:
      "Hand over the repair once you are done: whether the testing scripts were at fault and are fixed now, what was wrong, and what you " +
      "changed and how you checked it. fixed false puts back whatever you changed, and the pulse goes on as it would have. Call this once.",
    executionMode: "sequential",
    parameters: Type.Object({
      fixed: Type.Boolean({ description: "true: a script was at fault, and your change fixes it; false: it was not the scripts', or you could not fix it" }),
      what_was_wrong: Type.String({ description: "What was wrong with the script - quote the line and what shows it - or why it was not the scripts'" }),
      what_changed: Type.String({ description: "What you changed, file by file, and how you checked it; empty with fixed false" }),
    }),
    async execute(_id, params) {
      const given = params as { fixed: boolean; what_was_wrong: string; what_changed: string };
      submitted = { fixed: given.fixed, wrong: given.what_was_wrong, change: given.what_changed };
      return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;
  const fence = toolingFileTools(projectDir, {
    shellHome: join(projectDir, MODULES_DIR, ".script-repair"),
    read: skills,
    who: "the script repair",
    otherwise: "A setting of any other kind is the person's: leave it, and say so in submit_script_repair.",
  });
  const tools = [...fence, submit];
  const session = await createExecutor({
    cwd: projectDir,
    customTools: tools,
    tools: tools.map((tool) => tool.name),
    model: options.model,
    label: `${options.job.summary} script repair`,
    // An agent of its own on the main chat model - models: chat, else harness-model - not the coding agent's.
    role: "chat",
    // What a testing script must do: the skill that writes it, as its rules.
    system: [skillRules(options.harnessDir, kinds), projectAgentsBlock(projectAgentsFiles(projectDir), { code: true })].filter((part) => part !== "").join("\n\n"),
    task: repairPrompt({ ...options, kinds, skills, tooling }),
    budget: { calls: REPAIR_CALLS, finish: ["submit_script_repair"] },
  });
  try {
    await ask(session, BEGIN);
    if (submitted === undefined) await ask(session, renderPrompt("regenerate/script-repair-no-result"));
  } finally {
    session.dispose();
  }
  // What changed is the files', whatever the agent says: tooling a changed config names now is looked at too.
  const after = snapshot([...new Set([...tooling, ...projectTooling(projectDir)])]);
  const changed = changedFiles(before, after);
  if (submitted?.fixed !== true) {
    putBack(changed, before);
    return undefined;
  }
  if (changed.length === 0) return undefined;
  return { files: changed.map((path) => slashed(relative(projectDir, path))), wrong: submitted.wrong.trim(), change: submitted.change.trim() };
}

export function repairPrompt(options: {
  job: { id: string; summary: string };
  fault: ScriptFault;
  projectDir: string;
  moduleDir?: string;
  kinds: ScriptKind[];
  skills: string[];
  tooling: string[];
}): string {
  const scripts = findTestScripts(options.projectDir, undefined, options.moduleDir !== undefined ? join(options.moduleDir, "code") : undefined);
  const named = options.kinds.flatMap((kind) => {
    const path = options.fault.kind === kind && options.fault.script !== undefined ? options.fault.script : scripts[kind];
    return path !== undefined ? [`- the ${testingScriptSkill(kind).what}: ${path}`] : [];
  });
  return renderPrompt("regenerate/script-repair", {
    summary: options.job.summary,
    id: options.job.id,
    projectDir: options.projectDir,
    scripts: named.join("\n"),
    hasScripts: named.length > 0,
    references: options.skills.map((dir) => `- ${join(dir, "assets")}`).join("\n"),
    tooling: options.tooling.map((path) => `- ${path}`).join("\n"),
    configKeys: TOOLING_CONFIG_KEYS.join(", "),
    why: options.fault.why.trim().slice(-20_000),
  });
}

