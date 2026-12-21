import type { AgentSession, ToolDefinition, ExtensionContext, ExtensionFactory, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { AskUserIO } from "../agent/index.ts";
import type { SubagentRun, SubagentRegistry } from "../capture/index.ts";
import type { ChatScope } from "../context/index.ts";
import type { Launch, SentinelLaunches } from "../launch/index.ts";
import type { RunRecord, SentinelSetting } from "../project/index.ts";
import type { Job, JobRegistry } from "../pulses/index.ts";
import type { ChatRole, Conclusion, Notice, SentinelCheck, NoticeInput, NoticeAnswer } from "../sentinel/index.ts";
import type { ModelOutOfReach } from "./chat-model.ts";
import type { SessionEvent } from "./events.ts";
import type { PulseCheckpointFinding } from "./pulse-checkpoint.ts";
import type { SessionSpending, createSessionSpending } from "./spending.ts";

/**
 * The chats of a turri session.
 *
 * One turri process is one session on one project, and holds up to MAX_CHATS chats: conversations, each with its own
 * history, model, thinking level and questions, each working while another is shown. What they share is the
 * session's: the one job registry and work loop the project's pulses run in - a pulse any chat starts is in every
 * chat's side panel - the coding model, launches and the ledger.
 *
 * A chat is a pi session with turri's extension in it. The extension, built once for each, links itself to its chat
 * here (`attach`); its tools, commands and handlers then run inside the chat's scope (chat-scope.ts), so a pulse knows
 * which chat asked for it, and is reported back there when it ends - to the chat shown, when that one is closed.
 *
 * Where the chats live is a driver's: the terminal's (chat-terminal.ts) swaps which one pi's screen shows; a host's
 * makes a session for each through `createTurri` (session.ts) and shows them in its own way.
 *
 * With the project's sentinel on (sentinel.ts), every finished pulse goes to the sentinel - a chat of the session's own,
 * opened in the background with the first, and again after it is closed - and the chat the person looks at shows only
 * that it landed. The sentinel checks each pulse in a conversation of its own: its chat keeps its id, and is given a new
 * session for each pulse, one at a time. What the sentinel finds wrong it puts to the person as a notice, in the chat
 * they look at. Under `sentinel: ask`, the person is asked first - a notice of turri's own, before it first opens in the
 * session - the pulses that end meanwhile held until they answer.
 */

/** The most chats a session has open at once. */
export const MAX_CHATS = 9;

/** What a chat is called until something is said in it. */
export const NEW_CHAT_TITLE = "new chat";

export type ChatStatus = "idle" | "working" | "question" | "unread";

export interface ChatInfo {
  id: string;
  title: string;
  /** What it is doing: a turn running, a question waiting for it to be shown, something said since it was last shown. */
  status: ChatStatus;
  /** On the screen now - the terminal's, or the window the host said it shows (`focus`). */
  shown: boolean;
  /** `sentinel` for the session's sentinel; none for a chat of the person's. */
  role?: ChatRole;
}

/** What turri tells and asks a host that runs its conversation itself. */
export interface TurriHost {
  /** Facts as they happen, including startup before the first chat is opened. */
  onEvent?(event: SessionEvent): void;
  /** A job started, moved to another stage, did something, or ended. */
  onJobChange?(job: Job): void;
  /** A sub-agent was queued, started, reported trace/usage, or ended (`final`). */
  onSubagentChange?(subagent: SubagentRun, final: boolean): void;
  /** What is planned changed with no job - a module being planned, or planned. */
  onPlanChange?(): void;
  /** The dialogs ask_user puts its questions in - the conversation's and a skill's interview - instead of the terminal's. */
  dialogs?: AskUserIO;
  /**
   * The host's own UI, in its own words: the views it has in place of the terminal's, what its marks and buttons mean,
   * where questions appear. Given, turri tells the model none of the terminal's - its keys, the side panel, regen,
   * /pulses - and gives it this instead, as a `<surface>` block in turri's identity. Absent, the terminal is the surface.
   */
  surface?: string;
  /**
   * The last word on the whole system prompt, as turri has built it for this turn - after its own before_agent_start
   * work: what it returns is what is sent. For a host that needs to change anything else.
   */
  systemPrompt?(prompt: string, chat: string): string;
  /**
   * A chat's session replaced by a new one, under the same id: the sentinel's, a fresh conversation for each pulse it
   * checks - told before the pulse is put to it. The host follows this session in place of the one it had.
   */
  onChatSession?(chat: string, session: AgentSession): void;
  /** The sentinel is done with a pulse - told to the chat it names, whose agent says so. */
  onConcluded?(conclusion: Conclusion & { chat: string }): void;
  /**
   * The host shows the person each pulse that lands and each of the sentinel's conclusions itself - its own
   * notifications, from onJobChange and onConcluded. With the sentinel on, the chat the person is in is then told of both
   * without a turn of its own: its agent knows what landed and what the sentinel found when the person asks, and does
   * not say it again in the conversation. Unset in a host, it says both.
   */
  pulseEndsShown?: boolean;
  /**
   * A launch was asked for, started, or ended (docs/launch.md): what the host shows of what runs is drawn again. One that
   * ended with a newer launch waiting has `replacedBy` - stopped the next moment - and one whose servers were halted on
   * request comes again, `stopped`.
   */
  onLaunch?(launch: Launch): void;
  /** A launch's agent said more, as it streams. */
  onLaunchOutput?(launch: Launch, text: string): void;
  /** What the sentinel puts to the person - and, `kind: "sentinel-start"`, whether to start it: the host draws it in the chat it names, and answers it with `answer`. */
  onNotice?(notice: Notice): void;
  /**
   * The front end puts notices to the person itself - its cards and buttons, answered with `answer` - so a chat does not
   * put one as a question once it is idle. Unset, a chat with a screen does.
   */
  noticesShown?: boolean;
  /**
   * The person asked to see something the front end shows - `/pulses`, `/subagents` - in the chat named: true when it shows it. Unset
   * or false, the chat lists it in text.
   */
  reveal?(target: { kind: "pulses" | "pulse" | "map" | "subagents" | "subagent"; id?: string }, context: { chat: string }): boolean;
  /** pi's own settings, the last entry of /settings: opened where the front end has them. False or unset: said to open only there. */
  openPiSettings?(): boolean;
  /** Sign in to a provider - pi's own dialog - where the front end has it: true once opened. Unset or false: /login says what to set. */
  signIn?(provider: string): boolean | Promise<boolean>;
  /** A notice is over - answered, dismissed, or superseded by a newer one about its module: the host takes its card down. */
  onNoticeOver?(notice: Notice): void;
  /**
   * The sentinel's own tools beside turri's - a host's browser, say - and its surface: where the person watches it use
   * them, in the host's words. Given, the sentinel tries what is launched with those tools, keeping its shell for what they
   * cannot show; absent, the person does not watch it, and the tools are only to test with as well.
   */
  sentinel?: { tools?: ToolDefinition[]; surface?: string };
}

/** What a chat's extension does for its chat when the session asks. */
export interface ChatInstance {
  /** A pulse it asked for ended: said in the chat, and its agent told, to react to it. */
  announce(job: Job): void;
  /**
   * A pulse ended, with the sentinel on: said in the chat - and, with `tell`, its agent told it landed and what the
   * sentinel does with it, to tell the person and do nothing more.
   */
  landed(job: Job, options?: { tell?: boolean }): void;
  /** The sentinel's: a pulse ended - its agent, in a conversation of its own for this pulse, told of it. */
  brief(job: Job, context: { asked?: string; focused?: string }): Promise<void>;
  /** The sentinel's: functional specs a host asked it to check - its agent told, in a conversation of its own for the check, in what is launched of the module. */
  briefCheck(check: SentinelCheck, context: { focused?: string }): Promise<void>;
  /**
   * The sentinel's: its check of a pulse - or a host's check - paused while the codebase was launched again, carried on in
   * the launch that holds it: its agent told so, in the conversation it was in. Throws when what runs no longer holds it.
   */
  resume(work: { job: Job } | { check: SentinelCheck }): Promise<void>;
  /** A launch this chat is to hear of ended - one it asked for, or one after a pulse of its with the sentinel off: its agent told how it went. */
  launched(launch: Launch): void;
  /** A notice put in the chat: drawn, and - in the terminal - put to the person once the chat is idle. */
  notice(notice: Notice): void;
  /** A notice is over: its dialog closed, if it is open. */
  noticeOver(notice: Notice): void;
  /** The sentinel is done with a pulse: said in the chat, and its agent told, to tell the person and do nothing more. */
  concluded(conclusion: Conclusion): void;
  /** The person answered a notice with something to do: the chat's agent started on it. */
  act(task: string): void;
  /** A silent background 5-minute pulse checkpoint spotted a problem: delivered to the chat once idle. */
  pulseCheckpoint?(job: Job, finding: PulseCheckpointFinding): void;
  /** How hard the chat's model thinks now: sub-agents started from it think as hard. */
  thinkingLevel(): string | undefined;
  /** The chat's context, as its tools get it - for its model and its providers. */
  context(): ExtensionContext | undefined;
  /** A person's chat: put on harness-model if it is not on it as the config has it now - or why it cannot be kept. */
  onHarnessModel?(): Promise<void>;
  /** A person's chat: harness-model as it cannot be reached now - none while the chat is on it. */
  outOfReach?(): ModelOutOfReach | undefined;
}

/** A chat's extension, linked to its chat. */
export interface ChatLink {
  readonly id: string;
  readonly scope: ChatScope;
  /** The host's dialogs, for this chat's questions - undefined in the terminal. */
  readonly dialogs: AskUserIO | undefined;
  /** `sentinel` for the session's sentinel. */
  readonly role: ChatRole | undefined;
  /** Its pi session, once it has one. */
  session(): AgentSession | undefined;
  /** The extension built for the chat - again, when pi rebuilds it - and what it does for it. */
  live(instance: ChatInstance): void;
}

/** Where chats live: a session's own pi sessions, or a front end's. */
export interface ChatDriver {
  /** A session for the chat - its saved one, when `sessionFile` - with the session's extension built for it. */
  create(chat: ChatState, sessionFile: string | undefined): Promise<void>;
  /** Put the chat on the screen. */
  show?(chat: ChatState, from: ChatState | undefined): Promise<void>;
  /** The chat is closed or the session ends: its session let go. */
  dispose(chat: ChatState): Promise<void>;
}

/** A chat, as the session keeps it. */
export interface ChatState {
  id: string;
  scope: ChatScope;
  role?: ChatRole;
  /** Its title as recorded, until it says one of its own. */
  recordedTitle?: string;
  session?: AgentSession;
  instance?: ChatInstance;
  dialogs?: AskUserIO;
  working: boolean;
  unread: boolean;
  unsubscribe?: () => void;
}

export interface TurriCore {
  /** What this run has spent, across every chat and pulse. */
  spending(): SessionSpending;
  readonly cwd: string;
  readonly host: TurriHost;
  readonly jobs: JobRegistry;
  readonly subagents?: SubagentRegistry;
  /** turri's extension, for pi to build into each chat's session. */
  readonly extension: ExtensionFactory;
  /** Whether chats can be opened beside the one there is - with a driver that has somewhere to put them. */
  readonly canOpen: boolean;
  chats(): ChatInfo[];
  /** The chat's pi session. */
  session(id: string): AgentSession | undefined;
  /** The questions the chat asks now declined, as ctrl+c at one declines it - `none` when it asks nothing. */
  decline(id: string): "declined" | "none" | "missing";
  /** Each of the person's chats put on harness-model as the config has it now - after a sign-in, or a change to it. */
  onHarnessModel(): Promise<void>;
  /** harness-model as the chat cannot be on it now - none while it is, or for the sentinel's. */
  outOfReach(id: string): ModelOutOfReach | undefined;
  /** The chat shown now. */
  shown(): string | undefined;
  /** Open a chat - fresh, or the saved one `sessionFile` is - shown at once unless `hidden`; the sentinel with `role`. */
  open(options?: { sessionFile?: string; hidden?: boolean; title?: string; role?: ChatRole }): Promise<ChatInfo>;
  close(id: string): Promise<void>;
  /** Show the chat - in the terminal, put it on the screen; for a host, the one its person looks at now. */
  show(id: string): Promise<void>;
  onChats(listener: () => void): () => void;
  /** For a driver: something about the chats changed - a question waiting, one shown - and those listening are told. */
  changed(): void;
  /**
   * Said in the chat shown - or the first one shown, when none is yet - and to every front end as a `notification`,
   * unless `notification: false`: an event of its own tells them, and the same said twice is one too many.
   */
  notify(message: string, level: "info" | "warning" | "error", options?: { notification?: boolean }): void;
  /** Every chat let go, but the one pi is letting go itself. */
  dispose(options?: { except?: AgentSession }): Promise<void>;
  /** For the extension: the chat a pi API is built for (see ChatLink). */
  attach(pi: ExtensionAPI): ChatLink;
  /** For a driver: the chat whose session this is, or none. */
  chatOfSession(session: AgentSession): ChatState | undefined;
  /** For a driver: the chat shown now, as the session keeps it. */
  shownChat(): ChatState | undefined;
  /** A pi session the front end made with turri's extension in it - pi's first, one it rebuilt or forked - as a chat. */
  adopt(session: AgentSession): ChatState;
  /** For a driver: `chat` is on the screen now. */
  showing(chat: ChatState): void;
  /** For the extension: a pulse ended - told to the chat that asked for it, or, with the sentinel on, to the sentinel (failed pulses always notify the chat). */
  jobFinished(job: Job): void;
  /** For the extension: a background 5-minute pulse checkpoint spotted a problem in a running pulse - told to the chat once idle. */
  jobCheckpoint(job: Job, finding: PulseCheckpointFinding): void;
  /**
   * For the extension: a launch started, or ended. Started, the sentinel's check of a pulse or a check of its codebase is
   * paused, to carry on once the codebase's launches are settled. Ended, one after a pulse, with the sentinel off: told to
   * the chat that asked for the pulse, or the one shown.
   */
  launchChanged(launch: Launch): void;
  /** Whether finished pulses go to the sentinel now: it is on, and there is somewhere to open it. */
  sentinelOn(): boolean;
  /** A notice put to the person, in the chat they look at - the sentinel's, or turri's own. Undefined: no chat to put it in. */
  notice(input: NoticeInput): Notice | undefined;
  /** The sentinel done with a pulse or a check: told to the chat the person looks at. Undefined: no chat to tell. */
  concluded(conclusion: Conclusion): string | undefined;
  /**
   * A host's check for the sentinel: refused with the sentinel off; else `prepare` finds its module and functional specs
   * good (sentinel-check.ts), and it is queued with the pulses - under `sentinel: ask`, held while the person is asked
   * whether to start it.
   */
  check(prepare: () => SentinelCheck | { refused: string }): { check: string } | { refused: string };
  /** The notices put to the person and not yet answered. */
  notices(): Notice[];
  /**
   * A notice answered: what it asked done in the chat it is in, dismissed, or - an ignorable one - ignored for good.
   * `refused`: `ignore` on one that is not ignorable.
   */
  answer(id: string, answer: NoticeAnswer): "done" | "dismissed" | "ignored" | "refused" | "missing" | "over";
  /** The chat whose work this is, else the one shown: its instance. */
  instanceInScope(): ChatInstance | undefined;
  setDriver(driver: ChatDriver): void;
  /** Reopen a run's chats - `--continue` - those not open already, each hidden, in their order. */
  restore(run: RunRecord): Promise<void>;
}

export interface CoreOptions {
  spending?: ReturnType<typeof createSessionSpending>;
  onDispose?: () => void;
  cwd: string;
  host: TurriHost;
  jobs: JobRegistry;
  subagents?: SubagentRegistry;
  /** The extension, as it builds itself into a chat. */
  extension: (pi: ExtensionAPI, link: ChatLink) => void;
  /** Record the open chats in .turri/chats.json - not for pi's print, json and rpc modes. */
  persist?: boolean;
  /** The host's dialogs, a chat's own. */
  dialogs?: (chat: string) => AskUserIO | undefined;
  /** Whether the project wants a sentinel - read as each pulse finishes: on, off, or ask the person first. Unset: none. */
  sentinel?: () => SentinelSetting;
  /** Under `sentinel: ask`: what the person is asked before the sentinel first opens, about the pulse - or the check - that would open it. */
  sentinelStart?: (about: Job | SentinelCheck) => NoticeInput;
  /** The person chose for the project, asked whether to start the sentinel: `sentinel:` written. */
  setSentinel?: (on: boolean) => void;
  /** The person ignored a notice for good: kept in the sentinel's guidance, for every conversation after. */
  ignored?: (notice: Notice) => void;
  /** The launch track, as the sentinel waits on it (docs/sentinel.md). Not given: the sentinel waits for nothing. */
  launches?: SentinelLaunches;
}
