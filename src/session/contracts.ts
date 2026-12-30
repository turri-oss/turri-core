import { type ExtensionUIContext, type AgentSession, type ExtensionFactory, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { SubagentRun, CaptureProgress } from "../capture/index.ts";
import type { ChatInfo, ChatEntry, SkillProgress, SessionSpending, ModelOutOfReach } from "../chat/index.ts";
import type { ClientInfo, ModelEvent } from "../context/index.ts";
import type { Launch, LaunchedProcess } from "../launch/index.ts";
import type { PulseMode, ProjectFiles, RunRecord, SettingKey, SettingValues } from "../project/index.ts";
import type { Job, MarkedPage, ModuleStatus, ModuleStanding, RunView, PlannedPulse, WorkRequest, WorkRunOptions, WorkResult } from "../pulses/index.ts";
import type { Notice, Conclusion, NoticeAnswer, CheckRequest } from "../sentinel/index.ts";

/** A question turri puts to the person: options to pick from, or words to type. */
export type Question =
  | { kind: "select"; title: string; options: string[]; /** What to read to answer it. */ context?: string; /** The option to start on. */ at?: number }
  | { kind: "input"; title: string; context?: string };

/** Where a front end shows what turri asks it to: every pulse, one pulse, the memento map, or the sub-agents. */
export type RevealTarget = { kind: "pulses" | "map" | "subagents" } | { kind: "pulse" | "subagent"; id: string };

/** turri makes each chat's pi session itself, and lets it go. */
export interface ManagedSessions {
  kind: "managed";
  /** What a chat's UI calls - an extension's notify, its working line, a dialog of its own - reach, by the chat's id. */
  ui?(chat: string): ExtensionUIContext | undefined;
}

/**
 * The front end makes each chat's pi session on its own pi runtime - pi's interactive mode, say - with `Turri.extension`
 * built into it before `create` resolves, and lets it go itself.
 */
export interface ExternalSessions {
  kind: "external";
  create(request: SessionRequest): Promise<AgentSession>;
  /** Put the chat in front, when turri asks: a notice in it, a chat opened to be shown. */
  show?(chat: string): Promise<void>;
  /** The chat is closed, or the session ends: its pi session let go. */
  release?(chat: string, session: AgentSession): Promise<void>;
}

/**
 * The front end has no chats: it answers turri's questions (`ask`) and shows what it does from the events - a command
 * run at a terminal. No chat opens (`chats.open` is refused with `no-chat`), so neither does the sentinel.
 */
export interface NoSessions {
  kind: "none";
}

export interface SessionRequest {
  chat: string;
  /** A saved conversation to reopen; none, a fresh one. */
  sessionFile?: string;
  /** Kept on disk for the person to reopen, as turri keeps its own chats. */
  persisted: boolean;
}

/**
 * What a front end does with turri, every member optional: given none, the session works unattended - no chats, no
 * sentinel, nobody asked.
 */
export interface Frontend {
  /** Where the person watches turri's work, in the front end's own words: told the model, which names no other view. */
  surface?: string;
  /** The front end's own pi extensions, built into every chat after turri's: its renderers, tools, commands and keys. */
  extensions?: ExtensionFactory[];
  /**
   * Put a question to the person - ask_user's, a skill's interview, a review gate's - and resolve with what they chose
   * or typed; undefined when they gave no answer. `chat` is the chat that asks, none for a question outside any chat - a
   * skill's run or a start over asked of `skills.run` or `work`. `signal` is aborted when the question is over without
   * an answer - declined, or its turn stopped: the front end closes it.
   */
  ask?(question: Question, context: { chat?: string; signal: AbortSignal }): Promise<string | undefined>;
  /** Where the chats' pi sessions are made - none, for a front end with no chats. Default: `{ kind: "managed" }`. */
  sessions?: ManagedSessions | ExternalSessions | NoSessions;
  /** The person asked to see something the front end shows - `/pulses`: true when it shows it, else the chat lists it. */
  reveal?(target: RevealTarget, context: { chat: string }): boolean;
  /** pi's own settings, the last entry of /settings: opened where the front end has them. */
  openPiSettings?(): boolean;
  /**
   * Sign in to a provider, where the front end has a sign-in of its own - pi's dialog in the terminal: true once it is
   * opened. /login asks it after the models are chosen, and `/login <provider>` alone. Unset or false: /login says what to set.
   */
  signIn?(provider: string): boolean | Promise<boolean>;
  /** The last word on a chat's whole system prompt, as turri built it for the turn. */
  systemPrompt?(prompt: string, context: { chat: string }): string;
  /**
   * What the front end shows the person itself, from the events: pulse ends and the sentinel's conclusions - the chat's
   * agent is told them with no turn of its own - notices, which a chat then never puts as a question, the memento map,
   * which the session then watches, sending `map` as it changes, and the files that make the project, sending `files`.
   */
  shows?: { pulseEnds?: boolean; notices?: boolean; map?: boolean; files?: boolean };
  /** The sentinel's own tools beside turri's - a front end's browser - and where the person watches it use them. */
  sentinel?: { tools?: ToolDefinition[]; surface?: string };
}

/** A session's own values for config keys, read in its project as config.turri.yaml's: models as provider/model-id[:thinking]. */
export interface SessionOverrides {
  harnessModel?: string;
  codingModel?: string;
  judgeModel?: string;
  review?: boolean;
  mutationTesting?: boolean;
  /** Use the experimental minimal chat and pulse profile for this session. */
  minimal?: boolean;
  /** Delegate testing to the coding and conformance agents for this session. */
  agentTesting?: boolean;
  /** Give pulse agents a focused task and a searchable read-only memento snapshot. */
  mementoSearch?: boolean;
  /** Keep what turri writes for a person debugging it (logs, sessions, outputs). */
  debug?: boolean;
  /** Whether `/capture` writes test reqs, testing scenarios and a conformance testing script (`--skip-capture-conformance` sets false). */
  captureConformance?: boolean;
  /** How work is cut into pulses: `auto` or `module` (`--pulse-per-module` sets `module`). */
  pulseMode?: PulseMode;
}

export interface TurriOptions {
  /** The front end. None: unattended. */
  frontend?: Frontend;
  /** Who runs turri - the banner shows it, the ledger and run reports record it. Default: the core. */
  client?: ClientInfo;
  /** This session's own config values, over config.turri.yaml's while it is open. */
  overrides?: SessionOverrides;
  /** Keep the open chats in .turri/chats.json, for `chats.restore("last")`. Default: with a front end. */
  persist?: boolean;
  /** pi's folder - settings, models, credentials. Default: pi's own. */
  agentDir?: string;
  /** Where managed chats' conversations are saved. Default: pi's own folder for the project. */
  sessionDir?: string;
  /** This session is opened in the project a capture wrote (as its front end heard `captureDone`): its summary, told in the first chat. */
  captured?: { summary: string };
  /** A listener from the moment the session opens: it hears what happens as it opens - `orphansStopped` - too. */
  onEvent?(event: TurriEvent): void;
}

/** Every event, by its type: plain data, safe to send across a process (structuredClone). */
export interface TurriEventMap {
  /** A chat opened, closed, renamed, or started or stopped working or asking. */
  chats: { chats: ChatInfo[] };
  /** A chat's pi session replaced under the same id - the sentinel's fresh conversation: read `chats.get(chat).session`. */
  chatSession: { chat: string };
  /** turri appended an entry to a chat, or sent it a message. */
  entry: { chat: string; entry: ChatEntry };
  /** What turri said to the person outside any transcript. */
  notification: { chat?: string; text: string; level: "info" | "warning" | "error" };
  /** A pulse started, moved on, or ended; `final` once it ended and is not run again as another. */
  job: { job: Job; final: boolean };
  /** A sub-agent was queued, started, updated its trace/usage, or ended (`final`). */
  subagent: { subagent: SubagentRun; final: boolean };
  /** What is planned changed, with no pulse changing. */
  plan: Record<never, never>;
  /** A launch asked for, started, or ended. */
  launch: { launch: Launch };
  /** A launch's agent said more, as it streams: `text` follows what it said before. */
  launchOutput: { launch: string; codebase: string; text: string };
  /**
   * The files that make the project changed - which they are, or one of them was written - sent while the front end
   * lists them (`shows.files`): all of them as turri reads them now, and whether the config was among what changed.
   */
  files: { files: ProjectFiles; config: boolean };
  /** The memento map changed - sent while the front end shows it (`shows.map`). */
  map: { pages: MarkedPage[] };
  /** Put to the person by the sentinel or turri - answer with `notices.answer`. */
  notice: { notice: Notice };
  /** Answered, dismissed or superseded. */
  noticeOver: { notice: Notice };
  /** The sentinel done with a pulse or a check, told in `chat`. */
  concluded: { chat: string; conclusion: Conclusion };
  /** A foreground skill's place in its phases; null when it ends. */
  skillProgress: { chat?: string; progress: SkillProgress | null };
  /** How far the capture `chat` is doing has got, as its agent says it with capture_progress; null once it is done. */
  captureProgress: { chat: string; progress: CaptureProgress | null };
  /**
   * The capture `chat` was doing is done - its agent ended it with submit_capture, which checked the project it wrote -
   * and the turn that ended it is over: `root` captured into `plainDir`, the agent's `summary` of it and this run's
   * `report`, a Markdown file - and, for a piece of the codebase the person named, `what`, in their words; none when the
   * whole codebase, or the rest of it, was captured. Sent once a run of a capture; never for a turn that ended part-way,
   * or was stopped.
   */
  captureDone: { chat: string; root: string; plainDir: string; summary: string; report: string; what?: string };
  /** A provider failing and waited out, or a turn turri ended itself. */
  incident: { text: string; event: ModelEvent };
  /** What the session has spent changed. */
  spending: { spending: SessionSpending };
  /** A person's chat cannot be on harness-model now - and sends nothing to a model - or, null, it can again. */
  outOfReach: { chat: string; outOfReach: ModelOutOfReach | null };
  /** Something of turri's own failed - a healer, a provider, the history, the planner - said in a line, with where. */
  failure: TurriFailure;
  /** A func-id or scenario-id renamed in a module's records. */
  renamed: { what: "func-id" | "scenario-id"; from: string; to: string; spec: string };
  /** A killed turri's process groups, stopped as this session opened. */
  orphansStopped: { count: number };
}

/**
 * Something of turri's own that failed, as the ledger records it: said in a line, with the run it is of and - when it
 * happened in one - the pulse (`job`), its module and the chat that asked for it. A provider's error says whether it was
 * waited out (`transient`) - said already as an `incident` - or is for good.
 */
export type TurriFailure = FailurePlace & ({ what: "provider"; text: string; transient: boolean } | { what: "healer" | "history" | "planner"; text: string });

/** Where a failure happened: the ledger's run, and the pulse, module and chat when it was in one. */
export interface FailurePlace {
  /** The ledger's run - this session's - as readLedger reads it back. */
  run: string;
  /** The pulse it happened in; none when it was in no pulse. */
  job?: string;
  /** The module of the pulse. */
  module?: string;
  /** The chat the pulse - or the work - was asked for in. */
  chat?: string;
}

export type TurriEventType = keyof TurriEventMap;

export type TurriEvent = { [K in TurriEventType]: { type: K } & TurriEventMap[K] }[TurriEventType];

/** One chat: a pi session with turri in it. A handle to a chat that has been closed throws `chat-closed`. */
export interface Chat {
  readonly id: string;
  info(): ChatInfo;
  /** Its pi session: prompt it, subscribe to it, abort it, set its model. */
  readonly session: AgentSession;
  /** turri's entries and messages in its current branch, in order. */
  entries(): ChatEntry[];
  /** Stop what it does now - its turn, a command, a compaction, a retry; `idle` when it does nothing. Never ends the session. */
  stop(): Promise<"stopped" | "idle">;
  /** Decline every question it asks now: the asker told the person declined, its turn going on. */
  decline(): Promise<"declined" | "none">;
  /**
   * harness-model as this chat cannot be on it now - no such model here, or its provider not signed in: while it cannot,
   * the chat sends nothing to a model. None while it is on it, or for the sentinel's chat.
   */
  outOfReach(): ModelOutOfReach | undefined;
}

/** What the pulses view shows: each codebase, the pulses this session ran, and those planned. */
export interface WorkStatus {
  modules: Array<ModuleStatus & { lookedAhead?: boolean }>;
  jobs: Job[];
  planned: Job[];
  /** Planning or regenerating now. */
  busy: boolean;
}

/** What to halt: a pulse, a module's planned pulses (by a planned row or the module's name), or what a launch started. */
export type HaltTarget = { pulse: string; reason?: string } | { launched: string };

/** How a launch is asked for, and what it tells as it runs. */
export interface LaunchOptions {
  /** The chat told when it ends. */
  chat?: string;
  /** How this project launches it, as the person said it - kept for the codebase's launches after it. */
  guidance?: string;
  /** The codebase to take, when modules built on this one branch. */
  inModule?: string;
  /** Launch it even when its code is out already. */
  again?: boolean;
  /** The launch agent's words as they stream - this launch's, and the one that took its place. */
  onOutput?(text: string): void;
  /** Stops the launch - and what it started - while it is under way. */
  signal?: AbortSignal;
}

export interface SkillRunOptions {
  /** The module it is about, when it is about one. */
  plainFile?: string;
  /** What it is asked to do, in words. */
  context?: string;
  /** The model it runs on. Default: the project's harness model - or its coding model, for a skill that says so. */
  model?: string;
  signal?: AbortSignal;
  /** What the run says as it goes - each step tried, what it left, each gate's review and decision - as it says it. */
  onReport?(report: SkillReport): void;
}

/** A skill: its name, what it is for, and its steps - each with the review gate after it, if it has one. */
export interface SkillInfo {
  name: string;
  description: string;
  steps: SkillStep[];
}

export interface SkillStep {
  name: string;
  /** What the step does, in a short line for the person. */
  about?: string;
  gate?: SkillGate;
}

/** The review a step's work passes before the skill goes on. */
export interface SkillGate {
  /** The rubric the judges hold the work to: its file, in the skill's folder. */
  rubric: string;
  /** Independent judges, each in a session of its own. */
  judges: number;
  /** How many of them must pass the work. */
  quorum: "all" | "majority" | "any";
  /** What a review the work fails does: the step tried again, the person asked, or the run ended. */
  onFail: "retry" | "escalate" | "abort";
  /** How many times the step is tried again before `onFail` gives up on it. */
  maxRetries: number;
  /** A reviewer reading along as the step works, its findings settled before the judges are asked. */
  continuous?: { rubric: string; judges: number };
}

/** What a skill's run says as it goes, in order. */
export type SkillReport =
  /** It starts: the skill, and its steps and gates. */
  | { kind: "start"; skill: string; steps: SkillStep[] }
  /** A step tried - again, after its gate sent it back, from attempt 2. */
  | { kind: "step"; step: string; attempt: number }
  /** What the step left, by its file in the run's folder. */
  | { kind: "artifact"; step: string; path: string; body: string }
  /** One pass of the reviewer reading along: what it read, and how many findings it left to fix. */
  | { kind: "livePass"; step: string; scope: string; findings: number }
  /** The reviewer reading along, at the gate: its passes, and the findings still open - any fail the gate at once. */
  | { kind: "liveReview"; step: string; passes: number; findings: number }
  /** The gate reviews the step's work with this many judges - none when there is no work to review: it fails. */
  | { kind: "gate"; step: string; judges: number }
  /** One judge's verdict - `none` when it gave none, which counts as a fail - and how many violations it found. */
  | { kind: "judge"; step: string; judge: number; model: string; verdict: "pass" | "fail" | "none"; violations: number }
  /** The gate's decision, and the critique it sends the step back with. */
  | { kind: "outcome"; step: string; decision: "advance" | "retry" | "escalate" | "abort"; critique: string };

export interface SkillResult {
  ok: boolean;
  /** Each step's artifact, by its file. */
  artifacts: Record<string, string>;
  /** The last step's artifact. */
  output: string;
  /** The run's folder: each step's artifact, and what an interrupted run resumes from. */
  runDir: string;
}

export interface Turri {
  /** The project's folder. */
  readonly cwd: string;
  /** turri for a pi session the front end makes itself (`sessions: external`, or pi's own first session): it joins as a chat. */
  readonly extension: ExtensionFactory;

  /** Hear one type of event, or all of them; returns what stops hearing - as does `signal`. */
  on<K extends TurriEventType>(type: K, listener: (event: Extract<TurriEvent, { type: K }>) => void, options?: { signal?: AbortSignal }): () => void;
  on(listener: (event: TurriEvent) => void, options?: { signal?: AbortSignal }): () => void;
  /** Every event from now on, until `signal` is aborted or the session is let go. */
  events(options?: { signal?: AbortSignal }): AsyncIterable<TurriEvent>;

  readonly chats: {
    list(): ChatInfo[];
    get(id: string): Chat | undefined;
    /** The chat the person looks at now. */
    focused(): string | undefined;
    /** The person looks at this chat now: a pulse a closed chat asked for is told there. */
    focus(id: string): Promise<void>;
    /** A fresh chat, or the saved one `sessionFile` is - focused unless `focus: false`. Needs a front end. */
    open(options?: { sessionFile?: string; title?: string; focus?: boolean }): Promise<Chat>;
    /** A pi session the front end made with `extension` in it - pi's first, one it rebuilt or forked - as a chat. */
    adopt(session: AgentSession): Chat;
    /** Reopen a run's chats - the last one that ended here, by default - except those open already. */
    restore(run?: RunRecord | "last"): Promise<Chat[]>;
    /** Closed: its turn stopped, its conversation let go - its pulses run on. */
    close(id: string): Promise<void>;
    /**
     * Each of the person's chats put on harness-model as the config has it now, where it can be: after the person signed
     * in to a provider, or changed harness-model outside turri. A chat checks it again as it is sent something, too.
     */
    onHarnessModel(): Promise<void>;
  };

  readonly work: {
    status(): WorkStatus;
    jobs(): Job[];
    job(id: string): Job | undefined;
    /** How far each module is built and conformed, and what drifted - never planning or starting anything. */
    standing(files?: string[]): ModuleStanding[];
    /** The memento map: each module's items, marked built, regenerating, planned or waiting - read at most every second. */
    map(options?: { refresh?: boolean }): MarkedPage[];
    /** Earlier sessions' pulses here, newest runs first. */
    history(options?: { runs?: number }): { jobs: Job[]; runs: RunView[]; more: number };
    /** Plan as regenerate would and hold the plan; the next pulses' prompts. Starts nothing. */
    lookAhead(plainFile: string): Promise<{ statuses: ModuleStatus[]; next: PlannedPulse[] }>;
    /** Regenerate a module's code from its memento as it is now. `chat`: the chat told when it ends. */
    regenerate(request: Partial<WorkRequest> & WorkRunOptions & { chat?: string }): Promise<{ planned: ModuleStatus[]; done: Promise<WorkResult> }>;
    /** Write and run a module's conformance tests. Refused while they are off. */
    conform(request: Partial<WorkRequest> & WorkRunOptions & { chat?: string }): Promise<{ planned: ModuleStatus[]; done: Promise<WorkResult> }>;
    /** Halt a pulse, a module's planned pulses, or what a launch started: what was halted, said. */
    halt(target: HaltTarget): Promise<string>;
  };

  readonly subagents: {
    /** Every sub-agent queued, running or finished this session, oldest first. */
    list(): SubagentRun[];
    get(id: string): SubagentRun | undefined;
    /** Whether any sub-agent is running or queued now. */
    busy(): boolean;
  };

  readonly launches: {
    /** This session's launches, oldest first. */
    list(): Launch[];
    /** What launches started and is running now, on this machine. */
    running(): LaunchedProcess[];
    /**
     * Launch a module's code - the config's module, none named - and resolve when the launch ends: or, superseded by a
     * newer one as it waited, when that one ends. Already out, it resolves with the launch that put it out.
     */
    launch(plainFile?: string, options?: LaunchOptions): Promise<Launch>;
    /** Follow what launches started as it logs, a line at a time, until nothing runs or `signal` is aborted. */
    followLogs(onLine: (name: string, line: string) => void, options?: { signal?: AbortSignal }): Promise<void>;
  };

  readonly notices: {
    list(): Notice[];
    answer(id: string, answer: NoticeAnswer): Promise<"done" | "dismissed" | "ignored" | "refused" | "missing" | "over">;
  };

  readonly sentinel: {
    /** Ask the sentinel to check functional specs in what is launched of a module: the check's id, or why it was refused. */
    check(request: CheckRequest): { check: string } | { refused: string };
  };

  readonly settings: {
    /**
     * A setting's value as config.turri.yaml - `module`'s own file, or `global` for the person's ~/.turri/config.turri.yaml -
     * has it; undefined when unset there. One the file has that its kind cannot take throws `config-invalid`.
     */
    get<K extends SettingKey>(key: K, options?: { module?: string; global?: boolean }): SettingValues[K] | undefined;
    /**
     * Set a setting - undefined unsets it - as /settings does (`global` as `/settings --global`, into ~/.turri/config.turri.yaml):
     * checked (`refused`, with why), written, and what turri fixed at its start changed now. `said` is what changed and
     * when it takes effect, in a line or more.
     */
    set<K extends SettingKey>(
      key: K,
      value: SettingValues[K] | undefined,
      options?: { module?: string; global?: boolean },
    ): Promise<{ file: string; said: string }>;
    /** The values /settings offers for a setting after `typed`. */
    choices(key: SettingKey, typed?: string): string[];
    /**
     * Conformance tests turned on, as /conform does - the person's decision: `conformance-tests: true` written where the
     * module's value comes from (its own file, a required module's, else config.turri.yaml). Returns the file written.
     */
    turnOnConformanceTests(plainFile?: string): string;
  };

  readonly skills: {
    /** turri's own skills and the project's, each with its steps and gates. */
    list(): SkillInfo[];
    /**
     * Run a skill outside any chat: one by name - turri's own or the project's, as `list` has them - or the skill in a
     * folder with a SKILL.md (`{ dir }`, from the project's folder). One there is none of is `not-found`; a SKILL.md that
     * does not parse, `refused` with why.
     */
    run(skill: string | { dir: string }, options?: SkillRunOptions): Promise<SkillResult>;
  };

  /** Dollars spent since the session opened. */
  spending(): SessionSpending;
  /** Every chat let go, what launches started stopped, the session's overrides cleared. Safe to call again. */
  dispose(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}
