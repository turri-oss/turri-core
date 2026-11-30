import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { load as loadYaml } from "js-yaml";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readConfigFile, readProjectConfig, type SentinelSetting } from "./config.ts";
import { confinedTools } from "./regenerate/confine.ts";
import { describeSpecConflict } from "./regenerate/stop-report.ts";
import { didNotPass } from "./regenerate/job-panel.ts";
import { formatDuration, pulseName, type Job } from "./regenerate/jobs.ts";
import { readLedger } from "./regenerate/ledger.ts";
import { describePulseView, pulseView } from "./regenerate/ledger-view.ts";
import { MODULES_DIR, ensureInScratch } from "./regenerate/paths.ts";
import { describeHolder, howToFree, launchLogDir, listenersOf, whoHolds, type LaunchedProcess } from "./regenerate/launch.ts";
import { projectDirOf } from "./regenerate/paths.ts";
import { launchedDir, whatRuns, type PulseLaunch } from "./launch-session.ts";
import { launchText } from "./launch-track.ts";
import { SENTINEL, SENTINEL_START, wentWrong, type Conclusion, type Notice, type NoticeInput, type SentinelCheck } from "./notice.ts";
import type { CheckedSpec } from "./sentinel-check.ts";
import { renderPrompt } from "./prompts.ts";

export * from "./notice.ts";

/**
 * The sentinel: a chat of the session's own that every finished pulse goes to (docs/sentinel.md). It checks how each
 * pulse went - and, with `launch-after-pulse` on, tests what was launched - finds out why when something is wrong, and
 * puts it to the person as a notice in the chat they look at, with what they can do about it. It changes nothing: its
 * file tools only read, its shell runs with the project read only, and it has none of the tools that change ***plain or
 * start work. The chat the person talks to is never interrupted for a pulse that went well.
 */

/** Whether the project wants a sentinel: `sentinel:` in config.turri.yaml - true, false, or ask, as it is unset. */
export function sentinelSetting(cwd: string): SentinelSetting {
  try {
    return readProjectConfig(cwd).sentinel ?? "ask";
  } catch {
    return "ask";
  }
}

/**
 * What the person is asked before the sentinel first opens in a session, under `sentinel: ask`, in one sentence: the pulse
 * - or the host's check - that would open it and what it does - so a tab that starts working on its own is not a surprise
 * - and whether to start it.
 */
export function sentinelStartNotice(about: Job | SentinelCheck, cwd: string): NoticeInput {
  let launched = false;
  try {
    launched = readProjectConfig(cwd).launchAfterPulse === true;
  } catch {
    /* a config that cannot be read launches nothing */
  }
  const what = `a background tab that reviews each finished pulse${launched ? " and tries to use what was launched" : ""}`;
  if (!("kind" in about)) {
    return {
      kind: "sentinel-start",
      severity: "info",
      summary: `Checking ${about.funcIds.join(", ")} of ${about.module} needs the sentinel, ${what} - start it?`,
      evidence: [],
      actions: [
        { label: SENTINEL_START.start, task: "The sentinel is started for this session: this check, and each pulse after it, go to it." },
        { label: SENTINEL_START.always, task: "The sentinel is started, and sentinel: true written to config.turri.yaml: it opens without asking from now on." },
        { label: SENTINEL_START.notNow, task: "No sentinel this session: the check is not done. turri asks again next time." },
        { label: SENTINEL_START.never, task: "sentinel: false written to config.turri.yaml: no sentinel, and no asking." },
      ],
      module: about.module,
      check: about.id,
    };
  }
  const job = about;
  return {
    kind: "sentinel-start",
    severity: "info",
    summary: `${pulseName(job)} finished - start the sentinel, ${what}?`,
    evidence: [],
    actions: [
      { label: SENTINEL_START.start, task: "The sentinel is started for this session: this pulse and each after it go to it." },
      { label: SENTINEL_START.always, task: "The sentinel is started, and sentinel: true written to config.turri.yaml: it opens without asking from now on." },
      { label: SENTINEL_START.notNow, task: "No sentinel this session: each pulse is told to the chat that asked for it. turri asks again next time." },
      { label: SENTINEL_START.never, task: "sentinel: false written to config.turri.yaml: no sentinel, and no asking." },
    ],
    job: job.id,
    ...(job.pulse !== undefined ? { pulse: job.pulse } : {}),
  };
}

/** A pulse that stopped on ***plain that contradicts itself: put to the person by turri itself, the way out the chat's to work out. */
export function specConflictNotice(job: Job, task: string): NoticeInput {
  return {
    severity: "warning",
    summary: `${pulseName(job)} stopped: two functional specs contradict each other`,
    evidence: describeSpecConflict(job.specConflict!).split("\n").filter((line) => line.trim() !== ""),
    actions: [{ label: "Work out the conflict with me", task }],
    ...(job.module !== undefined ? { module: job.module } : {}),
    job: job.id,
    ...(job.pulse !== undefined ? { pulse: job.pulse } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// The person's guidance: what they told the sentinel, kept apart from its conversation.

export function guidanceFile(cwd: string): string {
  const scratch = join(cwd, ".turri");
  ensureInScratch(scratch, scratch);
  return join(scratch, "sentinel.md");
}

export function readGuidance(cwd: string): string {
  try {
    const file = join(cwd, ".turri", "sentinel.md");
    return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  } catch {
    return "";
  }
}

export function keepGuidance(cwd: string, text: string): void {
  const line = text.replace(/\s+/g, " ").trim();
  if (line === "") return;
  appendFileSync(guidanceFile(cwd), `- ${line} (${new Date().toISOString().slice(0, 16).replace("T", " ")})\n`);
}

// ---------------------------------------------------------------------------------------------
// What the sentinel is told.

/**
 * What a chat of the person's is told of the pulses that end: told itself, of those asked for in it - or, with the
 * sentinel on, nothing, the sentinel telling the person what needs them.
 */
export function pulseEndsBlock(sentinel: boolean, shown = false): string {
  // A front end that shows pulse ends itself: what the sentinel finds is shown to the person there, not said here.
  return renderPrompt("sentinel/pulse-ends", { sentinel, shown });
}

/**
 * What the chat the person is in is told of a pulse that landed, with the sentinel on: that it landed, what the sentinel
 * does with it - and to tell the person so, and do nothing else about it. `launching`: launch-after-pulse is on - it is
 * launched in the background, and the sentinel tests it once it runs.
 */
export function landedNote(job: Job, options: { shown?: boolean; launching?: boolean } = {}): string {
  // The host showed the person the pulse's end itself: what happened, for when they ask - nobody is told anything now.
  return renderPrompt("sentinel/landed-note", {
    id: job.id,
    pulse: pulseName(job),
    duration: formatDuration(job),
    report: (job.report ?? "").trim(),
    shown: options.shown === true,
    launching: options.launching === true,
  });
}

/**
 * Its identity and its task, in its system prompt in place of the conversation's. A host's `surface` - where the person
 * watches it, in the host's words - stands in place of their not watching, and has it try what is launched with the host's tools.
 */
export function sentinelPrompt(cwd: string, options: { extraTools?: string[]; surface?: string } = {}): string {
  const guidance = readGuidance(cwd);
  const tools = options.extraTools ?? [];
  const surface = options.surface?.trim() ?? "";
  const theirs = tools.length > 0 ? tools.join(", ") : "the host's tools";
  return renderPrompt("sentinel/system", {
    hosted: surface !== "",
    surface,
    hostTools: tools.length > 0,
    theirs,
    hasGuidance: guidance !== "",
    guidance,
  });
}

/** What the sentinel is told of one finished pulse: the ledger's facts, the chats, and what runs of it. */
export function sentinelBrief(job: Job, context: { project: string; asked?: string; focused?: string; launch: PulseLaunch; reaction: string }): string {
  const view = (() => {
    try {
      const entries = readLedger(context.project, { job: job.id });
      const found = pulseView(job.id, entries);
      return found !== undefined ? describePulseView(found) : undefined;
    } catch {
      return undefined;
    }
  })();
  const landed = job.status === "succeeded" && !didNotPass(job);
  const diff = job.diff !== undefined && job.diff.trim() !== "" ? job.diff.trimEnd() : "";
  return renderPrompt("sentinel/brief", {
    id: job.id,
    pulse: pulseName(job),
    succeeded: job.status === "succeeded",
    notPassed: didNotPass(job),
    stopped: job.status === "stopped",
    duration: formatDuration(job),
    hasAsked: context.asked !== undefined,
    asked: context.asked ?? "",
    hasFocused: context.focused !== undefined,
    focused: context.focused ?? "",
    outcome: job.status === "succeeded" ? (job.report ?? "").trim() : (job.error ?? job.note ?? "").trim(),
    hasView: view !== undefined,
    view: view ?? "",
    hasDiff: diff !== "",
    diff,
    hasLog: job.logFile !== undefined,
    log: job.logFile ?? "",
    landed,
    launch: landed ? launchLines(job, context.launch) : "",
    specConflict: job.specConflict !== undefined,
    wentWrong: wentWrong(job),
    reaction: context.reaction,
  });
}

/** What runs for a pulse that landed, as the sentinel is told it: the launch that holds its commit, or why there is none to test. */
function launchLines(job: Job, launch: PulseLaunch): string {
  const spec = (each: { module: string; funcId: string }) => `${each.module}:${each.funcId}`;
  const off = launch.off === true;
  const noCommit = !off && launch.commit === undefined;
  const notAsked = !off && !noCommit && launch.notAsked !== undefined;
  const stopped = !off && !noCommit && !notAsked && (launch.stopped === true || launch.launch === undefined);
  const what = !off && !noCommit && !notAsked && !stopped ? launch.launch : undefined;
  const failed = what?.status === "failed";
  const why = notAsked ? launch.notAsked! : what !== undefined ? launchText(what) : "";
  return renderPrompt("sentinel/brief-launch", {
    off,
    hasCommit: launch.commit !== undefined,
    commit: launch.commit?.slice(0, 7) ?? "",
    noCommit,
    notAsked,
    stopped,
    launched: what !== undefined,
    codebase: what?.codebase ?? "",
    short: what?.short ?? "",
    launchId: what?.id ?? "",
    builtOn: what !== undefined && what.codebase !== job.module && job.module !== undefined,
    module: job.module ?? "",
    hasLater: launch.later.length > 0,
    later: launch.later.map((other) => `${other.id} (${pulseName(other)})`).join(", "),
    failed,
    saidWhy: why !== "",
    why,
    runs: what !== undefined && !failed ? whatRuns(launch.running, launchedDir(what)).join("\n") : "",
    testsChanges: what !== undefined && !failed,
    hasLaterSpecs: launch.laterSpecs.length > 0,
    laterSpecs: launch.laterSpecs.map(spec).join(", "),
    oneLater: launch.laterSpecs.length === 1,
  });
}

/**
 * What the sentinel is told of a host's check: what is launched of the module - what runs, and where - and the
 * functional specs to test, with what each says and its scenarios, as turri reads them now.
 */
export function sentinelCheckBrief(
  check: SentinelCheck,
  context: { specs: CheckedSpec[]; running: LaunchedProcess[]; commit?: string; failed?: { id: string; summary?: string }; focused?: string; dir?: string },
): string {
  const specs = context.specs.map((spec) => {
    const lines = [`# ${spec.funcId}`, spec.text];
    for (const [title, scenarios] of [["Conformance scenarios", spec.conformance], ["Acceptance scenarios", spec.acceptance]] as const) {
      if (scenarios.length === 0) continue;
      lines.push(`${title}:`, ...scenarios.map((scenario) => `- ${scenario.id}: ${scenario.text.replace(/\n+/g, " ")}`));
    }
    return lines.join("\n");
  });
  const failed = context.failed;
  return renderPrompt("sentinel/check-brief", {
    id: check.id,
    one: check.funcIds.length === 1,
    count: String(check.funcIds.length),
    module: check.module,
    hasFocused: context.focused !== undefined,
    focused: context.focused ?? "",
    hasCommit: context.commit !== undefined,
    commit: context.commit ?? "",
    failed: failed !== undefined,
    failedId: failed?.id ?? "",
    saidWhy: failed?.summary !== undefined,
    why: failed?.summary ?? "",
    runs: failed !== undefined ? "" : whatRuns(context.running, context.dir).join("\n"),
    hasSpecs: specs.length > 0,
    specs: specs.join("\n\n"),
  });
}

// ---------------------------------------------------------------------------------------------
// Its tools.

/**
 * The tools the sentinel's agent may call: what reads, write and edit for the project's tooling alone, resume, its
 * notices and its guidance - and what a host gives it.
 */
export const SENTINEL_TOOLS = ["read", "ls", "grep", "find", "write", "edit", "bash", "read_output", "pulses", "parse", "doctor", "web_search", "web_fetch", "resume", "notify_person", "conclude", "keep_guidance", "who_holds"];

/** A testing script by its name - `run_unittests_python.sh`, `prepare_environment_node.sh` - and a config file of turri's. */
const SCRIPT_FILE = /^(run_|prepare_environment).*\.(sh|ps1|bat|cmd)$/;
const CONFIG_FILE_NAME = /^config\.turri(\..+)?\.yaml$/;

/** The keys of config.turri.yaml the sentinel may change: where the testing scripts are, and the toolchains' folders. */
export const SENTINEL_CONFIG_KEYS = ["unittests-script", "conformance-tests-script", "prepare-environment-script", "toolchains"];

/**
 * The project's tooling, which the sentinel fixes itself: its testing scripts - `test_scripts/`, a `run_*.sh` or
 * `prepare_environment*.sh` at its root, and each script its config names - and its `config.turri*.yaml` files. In the
 * project, and in a project one folder down (***plain kept in plain/). Never a .plain file: the ***plain is the person's.
 */
export function sentinelTooling(cwd: string): string[] {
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

/**
 * Its file tools and shell: the whole project to read, and to write only its tooling (`sentinelTooling`) - in a config
 * file, only the keys of SENTINEL_CONFIG_KEYS. Its shell runs behind the command check, the OS sandbox where one is up,
 * and the audit, with the project read only and the network open - and changes nothing of the machine's. Its home and
 * temporary folder are its own, in the modules' scratch.
 */
export function sentinelFileTools(cwd: string): ToolDefinition[] {
  const tooling = sentinelTooling(cwd);
  const { tools } = confinedTools({ workdir: cwd, read: [cwd], write: tooling, shellHome: join(cwd, MODULES_DIR, `.${SENTINEL}`), fixesScripts: true });
  const shell = confinedTools({ workdir: cwd, read: [cwd], write: [], shellHome: join(cwd, MODULES_DIR, `.${SENTINEL}`) }).tools;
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
        const changed = changedKeys(before ?? "", existsSync(path) ? readFileSync(path, "utf8") : "").filter((key) => !SENTINEL_CONFIG_KEYS.includes(key.replace(/_/g, "-")));
        if (changed.length > 0) {
          if (before === undefined) rmSync(path, { force: true });
          else writeFileSync(path, before);
          throw new Error(`Put back: in ${basename(path)} the sentinel changes only ${SENTINEL_CONFIG_KEYS.join(", ")} - not ${changed.join(", ")}. A setting of any other kind is the person's: put it to them with notify_person.`);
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

export function notifyTool(notify: (input: NoticeInput) => Notice | undefined): ToolDefinition {
  return defineTool({
    name: "notify_person",
    label: "Notify",
    description:
      "Put what is wrong with a finished pulse to the person, in the chat they are in: what is wrong, what shows it, and what " +
      "they can do about it. Each action is a task the agent of their chat carries out once they accept it. Only when they " +
      "need to act - never for a pulse that went well - or, severity info and no actions, to say what you fixed yourself in " +
      "the testing scripts or their config, and why.",
    parameters: Type.Object({
      severity: Type.Union([Type.Literal("error"), Type.Literal("warning"), Type.Literal("info")], { description: "error: it is broken; warning: it works but not as its ***plain says, or something is missing; info: worth their knowing" }),
      summary: Type.String({ description: "What is wrong, in one line" }),
      evidence: Type.Array(Type.String(), { description: "What shows it, a line each: a step that failed, a log's lines, a request and its answer" }),
      actions: Type.Array(
        Type.Object({
          label: Type.String({ description: "What the person accepts, in a few words: \"Change the ***plain to …\", \"Regenerate fs 3 again\"" }),
          task: Type.String({ description: "Exactly what their chat's agent does once they accept it - all it is given" }),
        }),
        { description: "What can be done, the best first" },
      ),
      module: Type.Optional(Type.String({ description: "The module it is about" })),
      pulse: Type.Optional(Type.String({ description: "The pulse's id" })),
      check: Type.Optional(Type.String({ description: "The check's id, when it is about a check the person asked for" })),
      fixed: Type.Optional(Type.Boolean({ description: "true when this says what you fixed yourself in a testing script or its config - severity info, no actions: a note, nothing to answer" })),
      ignorable: Type.Optional(
        Type.Boolean({
          description:
            "true when the person may reasonably leave it as the build has it, for good: chiefly a gap in the ***plain the build settled with an " +
            "assumption - then say the gap in the summary and what the build does in the evidence (the ***plain does not say what happens to " +
            "passwords over 72 bytes; the build refuses them with 422). Never for something broken, a pulse that went wrong, or a launch that did not come up.",
        }),
      ),
    }),
    async execute(_id, params) {
      const notice = notify({
        severity: params.severity,
        summary: params.summary,
        evidence: params.evidence,
        actions: params.actions,
        ...(params.ignorable === true ? { ignorable: true } : {}),
        ...(params.fixed === true ? { kind: "fixed" as const } : {}),
        ...(params.module !== undefined ? { module: params.module } : {}),
        ...(params.pulse !== undefined ? { job: params.pulse } : {}),
        ...(params.check !== undefined ? { check: params.check } : {}),
      });
      return {
        content: [{ type: "text" as const, text: notice !== undefined ? `Put to the person, in the chat they are in (notice ${notice.id}).` : "There is no chat to put it in: say it here." }],
        details: { notice: notice?.id },
      };
    },
  });
}

export function concludeTool(conclude: (conclusion: Conclusion) => string | undefined): ToolDefinition {
  return defineTool({
    name: "conclude",
    label: "Conclude",
    description:
      "Say you are done with a pulse - or a check the person asked for - whether what you checked holds, and in a line or two what " +
      "you checked and found. The chat the person is in is told, whether all is well or not. Once a pulse or check, last - after " +
      "notify_person, when something is wrong. Name the pulse, or the check.",
    parameters: Type.Object({
      pulse: Type.Optional(Type.String({ description: "The pulse's id" })),
      check: Type.Optional(Type.String({ description: "The check's id, for a check the person asked for - in place of pulse" })),
      verdict: Type.Union([Type.Literal("holds"), Type.Literal("wrong")], { description: "holds: it does what its ***plain says; wrong: it does not, or it went wrong" }),
      summary: Type.String({ description: "What you checked and what you found, in a line or two: \"GET /api/ping answers pong; the new alias route redirects\"" }),
    }),
    async execute(_id, params) {
      if ((params.pulse === undefined) === (params.check === undefined)) throw new Error("Name the pulse, or the check - one of them.");
      const chat = conclude({ ...(params.pulse !== undefined ? { job: params.pulse } : { check: params.check! }), verdict: params.verdict, summary: params.summary });
      return {
        content: [{ type: "text" as const, text: chat !== undefined ? "The chat the person is in is told." : "There is no chat to tell: say it here." }],
        details: {},
      };
    },
  });
}

/** What the chat the person is in is told when the sentinel is done with a pulse: to say so, and do nothing more. */
export function concludedNote(conclusion: Conclusion, options: { shown?: boolean } = {}): string {
  // How the person tries it themselves, as the launch the sentinel tested in said it.
  const tryIt = conclusion.tryIt?.trim() ?? "";
  return renderPrompt("sentinel/concluded-note", {
    isCheck: conclusion.check !== undefined,
    hasModule: conclusion.module !== undefined,
    module: conclusion.module ?? "",
    hasPulse: conclusion.pulse !== undefined,
    pulse: String(conclusion.pulse ?? ""),
    job: conclusion.job ?? "",
    id: conclusion.check ?? conclusion.job ?? "",
    unchecked: conclusion.verdict === "unchecked",
    holds: conclusion.verdict === "holds",
    wrong: conclusion.verdict === "wrong",
    summary: conclusion.summary.trim(),
    hasTryIt: tryIt !== "",
    tryIt,
    // The host showed the person the conclusion itself: what the sentinel found, for when they ask.
    tell: options.shown !== true,
  });
}

/** Bring a module up again once the sentinel fixed what stopped its pulse: what is left there is regenerated, its scripts run. */
export function resumeTool(resume: (plainFile: string) => Promise<string>): ToolDefinition {
  return defineTool({
    name: "resume",
    label: "Resume",
    description:
      "Bring a module up again after you fixed what stopped its pulse - a testing script, a toolchains: entry: what is left to " +
      "regenerate there runs again, its testing scripts with it, as when the person asks for it. Only after a fix of yours, " +
      "never to try again what nothing was changed for. What it starts comes back to you as a pulse that finished.",
    parameters: Type.Object({ plain_file: Type.String({ description: "The module's .plain file, from the project's folder: app.plain" }) }),
    async execute(_id, params) {
      return { content: [{ type: "text" as const, text: await resume(params.plain_file) }], details: {} };
    },
  });
}

/**
 * who_holds: what holds a TCP port, and whose it is - one of turri's launches, another turri's, or a program turri did not
 * start - as turri's records say it. The sentinel's shell is sandboxed from every other process, so it cannot ask itself.
 */
export function whoHoldsTool(cwd: string): ToolDefinition {
  return defineTool({
    name: "who_holds",
    label: "Who holds",
    description:
      "What listens on a TCP port on this machine, and whose it is: a server one of turri's launches started (which launch, " +
      "which module, which commit), one another turri started, or a program turri did not start - with how the person " +
      "frees it. Use it when what answers at a launch's URL is not what you expect, or nothing does: your shell cannot " +
      "see other processes. It stops nothing.",
    parameters: Type.Object({ port: Type.Integer({ minimum: 1, maximum: 65535, description: "The port, e.g. 8000" }) }),
    async execute(_id, params) {
      const pids = listenersOf(params.port);
      const text =
        pids === undefined
          ? `turri cannot tell what holds port ${params.port} here: there is no lsof.`
          : pids.length === 0
            ? `Nothing listens on port ${params.port}.`
            : [`Port ${params.port} is held by:`, ...pids.map((pid) => whoHolds(pid, launchLogDir(projectDirOf(join(cwd, "turri.plain"))))).map((holder) => `- ${describeHolder(holder)}. ${howToFree(holder)}`)].join("\n");
      return { content: [{ type: "text" as const, text }], details: {} };
    },
  });
}

export function keepGuidanceTool(cwd: string): ToolDefinition {
  return defineTool({
    name: "keep_guidance",
    label: "Keep guidance",
    description: "Keep what the person told you about how to check their software, in their words: it is in your prompt from now on, after you are closed and opened again too.",
    parameters: Type.Object({ text: Type.String({ description: "What to keep in mind, as they said it" }) }),
    async execute(_id, params) {
      keepGuidance(cwd, params.text);
      return { content: [{ type: "text" as const, text: "Kept." }], details: {} };
    },
  });
}
