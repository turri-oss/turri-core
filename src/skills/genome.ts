import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Command, MemorySaver } from "@langchain/langgraph";
import { compileSkill, type Reporter } from "./graph.ts";
import type { AgentSession, AgentSessionEvent, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { createExecutor, plainWriteTools, skillShell, type AskUser } from "../agent/index.ts";
import { clearOfStop, describeToolCall, describeToolResult, withStopSignal } from "../context/index.ts";
import { projectAgentsBlock, projectAgentsFiles } from "../project/index.ts";
import { toolchainsBlock } from "../prompts/index.ts";
import { createLiveReviewer, type LiveReviewer } from "./live-review.ts";
import { loadSkill, readRubric, type Skill } from "./skill.ts";
import { createAskUserTool, createEndQuestionsTool, createReviewTools, createWriteArtifactTool, withReviewNote } from "./tools.ts";
import { createQuestioning, levelOf, questioningQuestion, type Questioning, type QuestioningState } from "./questioning.ts";

/** The conversation's tools a skill acts on the work loop with - never pi built-ins. */
const LOOP_TOOLS = ["regenerate", "drift", "halt", "conform"];
/** How much of what the agent said before a question is shown with it: its end, where the brief is. */
const SAID_MAX = 6000;

export interface EscalationRequest {
  step: string;
  artifact: string;
  critique: string;
  question: string;
}

export interface RunSkillResult {
  skill: Skill;
  ok: boolean;
  artifacts: Record<string, string>;
  /** The last step's artifact - what the caller usually wants. */
  output: string;
}

/**
 * The person's messages to a run while it works - typed in the chat the skill was started from, whose own agent is busy
 * running it: each is given to the run's agent, and `read` is told when that agent reads it.
 */
export interface SkillMessages {
  /** Given what passes a message to the run's agent as the run starts, and undefined as it ends. */
  open(tell: ((text: string) => void) | undefined): void;
  /** The run's agent read a message passed to it. */
  read(text: string): void;
}

export interface RunSkillOptions {
  skillDir: string;
  cwd: string;
  runDir: string;
  report: Reporter;
  /** Called when a gate cannot be satisfied. Return true to accept the artifact anyway. */
  escalate: (request: EscalationRequest) => Promise<boolean>;
  /** Lets a step interview the user. Omitted: the skill runs with nobody to ask. */
  askUser?: AskUser;
  /** What the person says in the chat while it runs, for its agent. */
  messages?: SkillMessages;
  /** "provider/model-id" for the executor and the judges. Omitted: pi's default. */
  model?: string;
  /** Lets steps build functionalities in the background while the interview continues. */
  regenerationQueue?: object;
  /** What the user has already said, so the skill does not re-ask it. */
  context?: string;
  /** Pick up the run of this skill that was interrupted here, rather than start a new one. */
  resume?: boolean;
  /**
   * Tools the conversation's agent has that the skill's agent needs as well, because the person
   * talks to the skill's agent while it runs - choosing the coding model, for one.
   */
  sharedTools?: ToolDefinition[];
  /**
   * The conversation's tools that act on the work loop (loop-tools.ts): drift, for every skill with the loop - how its
   * builds stand - and regenerate and halt for a skill that names them in its allowed-tools.
   */
  loopTools?: ToolDefinition[];
  /**
   * Stops the run: its agents end their turns and it throws JobStoppedError, its manifest left as it was - an
   * interrupted run, for `resume` to pick up. What it started on the work loop goes on.
   */
  signal?: AbortSignal;
}

/**
 * Run one skill to completion. The only entry point: the CLI and the Pi extension
 * both go through here, so a skill behaves identically whether a human launched it
 * or a conversational agent decided to.
 */
export async function runSkill(opts: RunSkillOptions): Promise<RunSkillResult> {
  if (opts.signal === undefined) return runStoppable(opts);
  return withStopSignal(opts.signal, () =>
    runStoppable({
      ...opts,
      ...(opts.regenerationQueue !== undefined ? { regenerationQueue: clearOfStop(opts.regenerationQueue) } : {}),
      ...(opts.loopTools !== undefined ? { loopTools: opts.loopTools.map(clearOfStop) } : {}),
    }),
  );
}

async function runStoppable(opts: RunSkillOptions): Promise<RunSkillResult> {
  const skill = loadSkill(opts.skillDir);
  const runDir = resolve(opts.runDir);
  const resumed = prepareRun(runDir, skill.name, opts.resume);
  const review = skillReview(skill, opts);
  const conversation = skillConversation(opts);
  const interview = skillInterview(skill, opts.askUser, conversation, resumed?.questioning, (state) => {
    manifest.questioning = state;
    writeManifest(runDir, manifest);
  });
  const executor = await createExecutor({
    cwd: opts.cwd,
    ...skillTools(skill, opts, runDir, interview.tools, review.proxy),
    model: opts.model,
    // A skill writes mementos; the rules it is held to are in its system prompt - and what this machine can build, so the
    // stack it offers or chooses is one that can be regenerated here.
    rules: true,
    system: [toolchainsBlock(), projectAgentsBlock(projectAgentsFiles(opts.cwd), { code: false })].filter((part) => part !== "").join("\n\n"),
    resumeFrom: resumed?.sessionFile,
    // Its run picks it back up (resume) and the side questions read it (btw): saved whatever the mode.
    saveSession: true,
  });

  const manifest: RunManifest = resumed ?? {
    skill: skill.name,
    status: "running",
    artifacts: {},
    attempts: {},
    updatedAt: "",
  };
  executor.subscribe(conversation.receive);
  manifest.sessionFile = executor.sessionFile;
  writeManifest(runDir, manifest);
  const liveReviewers = review.start(executor);

  try {
    opts.messages?.open((text) => conversation.send(executor, text));
    const app = compileSkill({
      skill,
      cwd: opts.cwd,
      runDir,
      executor,
      report: opts.report,
      model: opts.model,
      context: opts.context,
      liveReviewers,
      startAt: resumed?.step,
      // Where the run is, written as each step starts: what a resume picks up from.
      onStepStart: (step, state) => {
        manifest.step = step;
        manifest.artifacts = state.artifacts;
        manifest.attempts = state.attempts;
        writeManifest(runDir, manifest);
      },
      beforeStep: interview.beforeStep,
      stepNote: interview.stepNote,
    }).compile({
      checkpointer: new MemorySaver(),
    });
    const config = { configurable: { thread_id: `genome-${Date.now()}` }, recursionLimit: 50 };

    let result = await app.invoke(resumed !== undefined ? { artifacts: resumed.artifacts, attempts: resumed.attempts } : {}, config);

    // Escalation surfaces as a LangGraph interrupt: the graph is paused, not
    // finished, and nothing advances until the handler answers.
    while (result.__interrupt__?.length) {
      const approved = await opts.escalate(result.__interrupt__[0].value as EscalationRequest);
      result = await app.invoke(new Command({ resume: { approved } }), config);
    }

    const artifacts: Record<string, string> = result.artifacts ?? {};
    const lastStep = skill.steps[skill.steps.length - 1]!.name;
    manifest.status = result.decision === "abort" ? "stopped" : "finished";
    writeManifest(runDir, manifest);
    return {
      skill,
      ok: result.decision !== "abort",
      artifacts,
      output: artifacts[lastStep] ?? "",
    };
  } finally {
    opts.messages?.open(undefined);
    executor.dispose();
  }
}

function prepareRun(runDir: string, name: string, resume?: boolean): RunManifest | undefined {
  // Only an interrupted run keeps its folder - the artifacts are in it.
  if (resume !== true) {
    rmSync(runDir, { recursive: true, force: true });
    mkdirSync(runDir, { recursive: true });
    return undefined;
  }
  const resumed = readManifest(runDir);
  if (resumed === undefined || resumed.skill !== name) throw new Error(`There is no interrupted run of ${name} to resume here.`);
  if (resumed.status !== "running") {
    const ended = resumed.status === "finished" ? "finished" : "was stopped";
    throw new Error(`The last run of ${name} here ${ended}; there is nothing to resume.`);
  }
  mkdirSync(runDir, { recursive: true });
  return resumed;
}

// The tools need a reviewer before the executor exists, but the reviewer borrows the executor's auth.
function skillReview(skill: Skill, opts: RunSkillOptions) {
  const liveStep = skill.steps.find((step) => step.gate?.continuous !== undefined);
  let reviewer: LiveReviewer | undefined;
  const liveProxy: LiveReviewer | undefined =
    liveStep === undefined
      ? undefined
      : {
          notice: (scope) => reviewer?.notice(scope),
          take: () => reviewer?.take() ?? [],
          takeQuestions: () => reviewer?.takeQuestions() ?? [],
          reply: (id, answer) => reviewer?.reply(id, answer) ?? false,
          settle: async () => reviewer?.settle() ?? { clean: true, findings: [] },
          history: () => reviewer?.history() ?? [],
          passes: () => reviewer?.passes() ?? 0,
        };
  function start(executor: AgentSession) {
    const liveReviewers = new Map<string, LiveReviewer>();
    if (liveStep !== undefined && liveProxy !== undefined) {
      const continuous = liveStep.gate!.continuous!;
      reviewer = createLiveReviewer({
        cwd: opts.cwd,
        policy: continuous,
        rubric: readRubric(skill, continuous),
        executor,
        defaultModel: opts.model,
        onPass: (pass) => opts.report.livePass?.(liveStep.name, pass.scope, pass.findings),
      });
      liveReviewers.set(liveStep.name, liveProxy);
    }
    return liveReviewers;
  }
  return { proxy: liveProxy, start };
}

function skillTools(skill: Skill, opts: RunSkillOptions, runDir: string, interviewTools: ToolDefinition[], liveProxy?: LiveReviewer) {
  const customTools = [createWriteArtifactTool(runDir), ...interviewTools];
  if (opts.regenerationQueue !== undefined) {
    customTools.push(...createReviewTools(liveProxy));
    for (const tool of opts.loopTools ?? []) {
      if (tool.name === "drift") customTools.push(withReviewNote(tool, liveProxy));
      else if (skill.allowedTools.includes(tool.name)) customTools.push(tool);
    }
  }
  customTools.push(...(opts.sharedTools ?? []));
  // Its write and edit reach the project's ***plain only - not the code, a launch, or what an app it started writes.
  customTools.push(...plainWriteTools(opts.cwd).filter((tool) => skill.allowedTools.includes(tool.name)));
  // Its shell runs neither turri nor another pi again: that would build outside the session's work loop.
  if (skill.allowedTools.includes("bash")) customTools.push(skillShell(opts.cwd));

  const names = customTools.map((tool) => tool.name);
  // Tools this harness provides are never pi built-ins, even when it did not provide them.
  const builtins = skill.allowedTools.filter((t) => !names.includes(t) && !LOOP_TOOLS.includes(t));
  return { customTools, tools: [...builtins, ...names] };
}

function skillInterview(
  skill: Skill,
  askUser: AskUser | undefined,
  conversation: ReturnType<typeof skillConversation>,
  previous: QuestioningState | undefined,
  onChange: (state: QuestioningState) => void,
) {
  // The questioning level, asked first in a skill whose phases it caps - when there is someone to ask. A resumed run
  // keeps the one it was given, and how far each phase's questions went.
  const capsQuestions = skill.questioning.length > 0 && askUser !== undefined;
  let questioning: Questioning | undefined;
  const startQuestioning = (level: string, from?: QuestioningState) => createQuestioning({ level: levelOf(level), phases: skill.questioning, from, onChange });
  if (capsQuestions && previous !== undefined) questioning = startQuestioning(previous.level, previous);
  const questions = {
    refusal: (confirmsPhase: boolean) => questioning?.refusal(confirmsPhase),
    answered: (confirmsPhase: boolean) => questioning?.answered(confirmsPhase),
    end: () => questioning?.end() ?? "No questioning level was chosen: ask what the phase needs.",
  };
  const tools: ToolDefinition[] = [];
  if (askUser !== undefined) {
    tools.push(createAskUserTool(askUser, conversation.clear, conversation.said, capsQuestions ? questions : undefined));
    if (capsQuestions) tools.push(createEndQuestionsTool(questions));
  }
  return {
    tools,
    beforeStep: async (step: string) => {
      if (!capsQuestions) return;
      if (questioning === undefined) {
        const asked = questioningQuestion(skill.questioning);
        questioning = startQuestioning(await askUser({ ...asked, said: "" }));
        onChange(questioning.state());
      }
      questioning.enter(step);
    },
    stepNote: (step: string) => questioning?.note(step, step === skill.steps[0]!.name),
  };
}

function userText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part?.type === "text")
    .map((part) => part.text)
    .join("");
}

function skillConversation(opts: RunSkillOptions) {
  // The person's messages, given to the agent at its next step - or with its next prompt, between steps.
  const passed: string[] = [];
  // What the agent says between its questions - a brief to confirm, a plan - reaches the person only with
  // the next question: the session it talks in is its own, and nobody reads it.
  let said = "";
  /** A new message of the agent's has started, and has said nothing yet. */
  let saidFresh = false;

  function send(executor: AgentSession, text: string) {
    passed.push(text);
    void Promise.resolve(executor.steer(text, undefined, { source: "extension" })).catch(() => undefined);
  }

  function acknowledge(content: unknown) {
    const text = userText(content);
    const at = passed.indexOf(text);
    if (at !== -1) {
      passed.splice(at, 1);
      opts.messages?.read(text);
    }
  }

  function receive(event: AgentSessionEvent) {
    if (event.type === "message_start") {
      const message = event.message as { role?: string; content?: unknown };
      if (message.role === "user") acknowledge(message.content);
      else if (message.role === "assistant") saidFresh = true;
      return;
    }
    if (event.type === "tool_execution_start") {
      opts.report.activity?.(describeToolCall(event.toolName, event.args as Record<string, unknown> | undefined));
      return;
    }
    if (event.type === "tool_execution_end") {
      const line = describeToolResult(event.toolName, event.result, event.isError);
      if (line !== undefined) opts.report.activity?.(line);
      return;
    }
    // Shown with the next question is the last thing it said, not all it said since the last answer: a message of
    // its own replaces what came before - its account of a probe, a regeneration - once it has words in it, so a brief
    // said just before a bare ask_user call is still shown with it.
    if (event.type !== "message_update") return;
    const update = event.assistantMessageEvent;
    if (update.type === "text_start") {
      if (saidFresh) said = "";
      saidFresh = false;
      if (said.trim() !== "") said += "\n\n";
      opts.report.said?.("", true);
    } else if (update.type === "text_delta") {
      said = (said + update.delta).slice(-SAID_MAX);
      opts.report.said?.(update.delta, false);
    }
  }
  return {
    send,
    receive,
    said: () => said,
    clear: () => {
      said = "";
    },
  };
}

/**
 * Where a skill run is, kept in its run folder: enough to pick it up after the process that
 * ran it is gone - the agent's saved session, the step it was in, and the state that step
 * started from. Written as each step starts; `status` stays "running" until the run ends.
 */
interface RunManifest {
  skill: string;
  status: "running" | "finished" | "stopped";
  sessionFile?: string;
  step?: string;
  artifacts: Record<string, string>;
  attempts: Record<string, number>;
  /** The questioning level chosen, and how far each phase's questions went. */
  questioning?: QuestioningState;
  updatedAt: string;
}

const MANIFEST = "run.json";

function readManifest(runDir: string): RunManifest | undefined {
  try {
    return JSON.parse(readFileSync(join(runDir, MANIFEST), "utf8")) as RunManifest;
  } catch {
    return undefined;
  }
}

function writeManifest(runDir: string, manifest: RunManifest): void {
  manifest.updatedAt = new Date().toISOString();
  writeFileSync(join(runDir, MANIFEST), JSON.stringify(manifest, null, 2));
}

/** Whether there is a run of this skill here that was interrupted, and could be resumed. */
export function interruptedRun(runDir: string, skillName: string): { step?: string; updatedAt: string } | undefined {
  const manifest = readManifest(resolve(runDir));
  return manifest?.skill === skillName && manifest.status === "running" ? { step: manifest.step, updatedAt: manifest.updatedAt } : undefined;
}

/** Human-readable one-liner per step, for logs and tool output. */
export function describeGates(skill: Skill): string[] {
  return skill.steps.map((s) => {
    if (!s.gate) return `${s.name} -> no gate`;
    const live = s.gate.continuous ? ` + continuous(${s.gate.continuous.rubric}, judges=${s.gate.continuous.judges})` : "";
    const r = s.gate.review;
    return `${s.name} -> gate(${r.rubric}, judges=${r.judges}, quorum=${r.quorum}, on_fail=${r.onFail}, max_retries=${r.maxRetries})${live}`;
  });
}

export type { Reporter };
