import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { SessionManager, type ExtensionUIContext, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { inChat, currentChat, type ChatScope } from "../context/index.ts";
import { sentinelWork } from "./sentinel-work.ts";
import { record } from "../ledger/index.ts";
import { type RunRecord, type SentinelSetting, type ChatRecord, recordRun, debugMode, forgetChat, adoptRun, forgetSessionFile } from "../project/index.ts";
import { type Job, pulseModule } from "../pulses/index.ts";
import {
  type SentinelCheck,
  type Conclusion,
  type Notice,
  SENTINEL,
  type ChatRole,
  wentWrong,
  newNotice,
  noticeTask,
  type NoticeInput,
  type NoticeAnswer,
  sentinelStartChoice,
} from "../sentinel/index.ts";
import { emitSessionEvent } from "./events.ts";
import { createSessionSpending } from "./spending.ts";
import { type CoreOptions, type TurriCore, type ChatState, type ChatDriver, NEW_CHAT_TITLE, type ChatStatus, MAX_CHATS } from "./chat-contracts.ts";
import { chatOpenings, titleOf, watchedQuestions } from "./chat-lifecycle.ts";

/** The conversations pi has saved for the project, including ones not open in a chat. */
export async function savedChatFiles(cwd: string, sessionDir?: string): Promise<string[]> {
  return (await SessionManager.list(cwd, sessionDir)).map((session) => session.path);
}

/** What waits while the person is asked whether to start the sentinel: a failed pulse already told to its chat carries `announced`. */
type HeldWork = { pulse: Job; announced?: true } | { check: SentinelCheck };

type Roster = ReturnType<typeof chatRoster>;
type Core = () => TurriCore;
type Driver = () => ChatDriver | undefined;

export function createChats(options: CoreOptions): TurriCore {
  const { cwd, host, jobs } = options;
  const roster = chatRoster(options);
  const spending = options.spending ?? createSessionSpending();
  let driver: ChatDriver | undefined;
  const getDriver = () => driver;
  // A driver can call back into the assembled core while it opens a chat.
  const current = (): TurriCore => core;
  const opening = chatOpenings();
  const follow = followSessions(roster, spending, (chat) => work.settled(chat));
  const sessions = { opening, getDriver, follow, spending };
  const freshConversation = conversationReplacement(options, roster, current, sessions);
  const work = sentinelWork(options, roster, current, freshConversation);
  const delivery = pulseDelivery(roster, current, work);
  const notices = chatNotices(options, roster, current, work, (notice, answer) => start.answerStart(notice, answer));
  const start = sentinelConsent(options, roster, current, delivery, notices.over);
  const lifecycle = chatSessions(options, roster, current, sessions, {
    wantsSentinel: start.wantsSentinel,
    closed(chat) {
      if (chat.role === SENTINEL) work.closed();
      start.chatClosed(chat.id);
    },
  });
  const core: TurriCore = {
    spending: () => spending.snapshot(jobs.list()),
    cwd,
    host,
    jobs,
    ...(options.subagents !== undefined ? { subagents: options.subagents } : {}),
    extension: (pi) => options.extension(pi, core.attach(pi)),
    get canOpen() {
      return driver !== undefined;
    },

    ...chatDirectory(roster, current),
    ...lifecycle,
    ...chatNotifications(host, roster, current),
    sentinelOn: () => driver !== undefined && start.wantsSentinel(),
    ...sentinelRequests(options, work, current, start, delivery),
    ...launchUpdates(options, roster, current, work.pauseFor),
    ...notices.api,
    concluded: conclusionDelivery(options, roster, work),
    setDriver(given) {
      driver = given;
    },
  };
  return core;
}

function chatDirectory(
  roster: Roster,
  core: Core,
): Pick<
  TurriCore,
  "chats" | "session" | "decline" | "onHarnessModel" | "outOfReach" | "shown" | "shownChat" | "chatOfSession" | "onChats" | "changed" | "instanceInScope"
> {
  const { chats, shown, titleFor, listeners, changed } = roster;
  // A question turri asks in it waits for the person - whatever front end shows it.
  const statusOf = (chat: ChatState): ChatStatus => (chat.scope.asking.size > 0 ? "question" : chat.working ? "working" : chat.unread ? "unread" : "idle");
  return {
    chats: () =>
      chats.map((chat) => ({
        id: chat.id,
        title: titleFor(chat),
        status: statusOf(chat),
        shown: chat.id === shown(),
        ...(chat.role !== undefined ? { role: chat.role } : {}),
      })),
    session: (id) => chats.find((chat) => chat.id === id)?.session,
    decline(id) {
      const chat = chats.find((candidate) => candidate.id === id);
      if (chat === undefined) return "missing";
      const asking = [...chat.scope.asking];
      for (const decline of asking) decline();
      return asking.length > 0 ? "declined" : "none";
    },
    async onHarnessModel() {
      for (const chat of [...chats]) {
        try {
          await chat.instance?.onHarnessModel?.();
        } catch {
          /* a chat let go as it was put on it */
        }
      }
    },
    outOfReach: (id) => chats.find((chat) => chat.id === id)?.instance?.outOfReach?.(),
    shown,
    shownChat: () => chats.find((chat) => chat.id === shown()),
    chatOfSession: (session) => chats.find((chat) => chat.session === session),
    onChats(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    changed,
    instanceInScope() {
      const scoped = currentChat();
      return (chats.find((chat) => chat.id === scoped?.id) ?? core().shownChat() ?? chats[0])?.instance;
    },
  };
}

function chatNotifications(host: CoreOptions["host"], roster: Roster, core: Core): Pick<TurriCore, "notify" | "showing"> {
  const { changed, setShown } = roster;
  let notices: Array<[string, "info" | "warning" | "error"]> = [];
  /** Said in the chat shown, as pi says what an extension says - kept for the next chat shown while none can say it. */
  const say = (message: string, level: "info" | "warning" | "error"): void => {
    const ui: ExtensionUIContext | undefined = core().shownChat()?.session?.extensionRunner.getUIContext();
    if (ui === undefined) {
      notices = [...notices, [message, level] as [string, typeof level]].slice(-10);
      return;
    }
    try {
      ui.notify(message, level);
    } catch {
      /* a chat let go says nothing */
    }
  };
  return {
    showing(chat) {
      setShown(chat.id);
      chat.unread = false;
      // What was said while no chat could show it: shown now - every front end heard it as it was said.
      for (const [message, level] of notices.splice(0)) say(message, level);
      changed();
    },
    notify(message, level, options = {}) {
      const chat = core().shownChat();
      // Heard by every front end as it is said, and said in the chat shown as pi says what an extension says.
      if (options.notification !== false)
        emitSessionEvent(host, { type: "notification", ...(chat !== undefined ? { chat: chat.id } : {}), text: message, level });
      say(message, level);
    },
  };
}

function followSessions(roster: Roster, spending: ReturnType<typeof createSessionSpending>, settled: (chat: ChatState) => void) {
  const { changed, persist, shown } = roster;
  /** What the chat's session does, as the session follows it: its turns, its name. */
  const follow = (chat: ChatState) => {
    chat.unsubscribe?.();
    const session = chat.session;
    if (session === undefined) return;
    spending.opened(session, chat.role);
    chat.unsubscribe = session.subscribe((event) => {
      if (event.type === "agent_start") {
        chat.working = true;
        changed();
      } else if (event.type === "agent_end") {
        chat.working = false;
        if (shown() !== chat.id) chat.unread = true;
        persist();
        changed();
      } else if (event.type === "agent_settled") {
        // Done with its pulse - or with what the person said to it: the next pulse waiting, in a conversation of its own.
        // Settled, not at agent_end: pi's session still streams while agent_end's listeners run, and a retry comes after
        // it. Paused for a launch, it is not done: it carries on once the launch is settled.
        if (chat.role === SENTINEL) settled(chat);
      } else if (event.type === "session_info_changed") {
        persist();
        changed();
      }
    });
  };
  return follow;
}

interface Sessions {
  opening: ReturnType<typeof chatOpenings>;
  getDriver: Driver;
  follow: (chat: ChatState) => void;
  spending: ReturnType<typeof createSessionSpending>;
}

function chatSessions(
  options: CoreOptions,
  roster: Roster,
  core: Core,
  sessions: Sessions,
  sentinel: { wantsSentinel: () => boolean; closed: (chat: ChatState) => void },
): Pick<TurriCore, "open" | "close" | "show" | "dispose" | "attach" | "adopt" | "restore"> {
  const { cwd } = options;
  const { opening, getDriver: driver, spending } = sessions;
  const { chats, shown, setShown, changed, persist, run, nextAfter } = roster;
  return {
    async open(asked = {}) {
      if (driver() === undefined) throw new Error("This turri has one chat: there is nowhere to open another.");
      const chat = await opening.next(() => openChat(cwd, roster, sessions, sentinel.wantsSentinel, asked));
      if (asked.hidden !== true) await core().show(chat.id);
      return core()
        .chats()
        .find((info) => info.id === chat.id)!;
    },

    async close(id) {
      const index = chats.findIndex((chat) => chat.id === id);
      if (index === -1) return;
      const chat = chats[index]!;
      if (shown() === id) {
        const next = nextAfter(index);
        if (next !== undefined) await core().show(next.id);
        else setShown(undefined);
      }
      const recorded = run.chats.find((kept) => kept.id === id);
      chats.splice(chats.indexOf(chat), 1);
      sentinel.closed(chat);
      chat.unsubscribe?.();
      inChat(chat.scope, () => record({ kind: "chat.closed" }, { project: cwd }));
      try {
        await driver()?.dispose(chat);
      } finally {
        if (chat.session) spending.closed(chat.session);
        if (options.persist === true) {
          forgetChat(cwd, run.run, recorded, { keep: debugMode(cwd) });
          run.chats = run.chats.filter((kept) => kept.id !== id);
        }
        changed();
      }
    },

    async show(id) {
      const chat = chats.find((candidate) => candidate.id === id);
      if (chat === undefined || shown() === id) return;
      const from = core().shownChat();
      const active = driver();
      if (active?.show !== undefined) await active.show(chat, from);
      else core().showing(chat);
    },
    async dispose(asked = {}) {
      options.onDispose?.();
      for (const chat of chats.splice(0)) {
        chat.unsubscribe?.();
        try {
          if (chat.session !== asked.except) await driver()?.dispose(chat);
        } catch {
          /* let go already */
        } finally {
          if (chat.session) spending.closed(chat.session);
        }
      }
      changed();
    },
    ...chatBindings(cwd, roster, core, sessions),
    async restore(saved) {
      adoptRun(cwd, saved.run);
      for (const kept of saved.chats) {
        // Open already - reopened by the front end itself, say pi from its own --session: it keeps its recorded title.
        const already = chats.find((chat) => chat.session?.sessionFile === kept.sessionFile);
        if (already !== undefined) {
          already.recordedTitle ??= kept.title;
          continue;
        }
        try {
          await core().open({ sessionFile: kept.sessionFile, hidden: true, title: kept.title, ...(kept.role !== undefined ? { role: kept.role } : {}) });
        } catch (error) {
          core().notify(`The chat "${kept.title}" could not be reopened: ${error instanceof Error ? error.message : String(error)}`, "warning");
        }
      }
      persist();
    },
  };
}

async function openChat(cwd: string, roster: Roster, sessions: Sessions, wantsSentinel: () => boolean, asked: NonNullable<Parameters<TurriCore["open"]>[0]>) {
  const { chats, people, sentinelChat, newChat, persist, changed } = roster;
  const { opening, getDriver: driver, follow } = sessions;
  const already =
    asked.sessionFile !== undefined
      ? chats.find((chat) => chat.session?.sessionFile === asked.sessionFile)
      : asked.role === SENTINEL
        ? sentinelChat()
        : undefined;
  if (already !== undefined) return already;
  // The sentinel has a slot of its own: with it on, the person's chats are one fewer.
  const room = asked.role === SENTINEL ? MAX_CHATS - people().length : (wantsSentinel() ? MAX_CHATS - 1 : MAX_CHATS) - people().length;
  if (room <= 0) {
    const most = wantsSentinel() ? MAX_CHATS - 1 : MAX_CHATS;
    throw new Error(`${most} chats are open, the most there can be${wantsSentinel() ? " beside the sentinel" : ""}: close one first.`);
  }
  const chat = newChat(asked.title, asked.role);
  try {
    await opening.attach(driver()!, chat, asked.sessionFile);
  } catch (error) {
    chats.splice(chats.indexOf(chat), 1);
    throw error;
  }
  follow(chat);
  inChat(chat.scope, () =>
    record({ kind: "chat.opened", reopened: asked.sessionFile !== undefined, ...(chat.role !== undefined ? { role: chat.role } : {}) }, { project: cwd }),
  );
  persist();
  changed();
  return chat;
}

function chatBindings(cwd: string, roster: Roster, core: Core, sessions: Sessions): Pick<TurriCore, "attach" | "adopt"> {
  const { chats, newChat, shown } = roster;
  const { opening, follow, spending } = sessions;
  return {
    attach() {
      // The chat pi builds this extension for: the one being opened; else, the session's first - pi makes it itself -
      // or, once there is one, the chat shown, rebuilt by pi (a /reload, a /fork).
      const chat = opening.attaching() ?? core().shownChat() ?? (chats.length === 0 ? newChat() : chats[chats.length - 1]!);
      return {
        id: chat.id,
        scope: chat.scope,
        dialogs: chat.dialogs,
        role: chat.role,
        session: () => chat.session,
        live: (instance) => {
          chat.instance = instance;
        },
      };
    },

    adopt(session) {
      const chat = core().chatOfSession(session) ?? core().shownChat() ?? chats.find((candidate) => candidate.session === undefined) ?? newChat();
      if (chat.session !== session) {
        if (chat.session) spending.closed(chat.session);
        chat.session = session;
        follow(chat);
        if (shown() === undefined) inChat(chat.scope, () => record({ kind: "chat.opened", reopened: session.messages.length > 0 }, { project: cwd }));
      }
      return chat;
    },
  };
}

function conversationReplacement(options: CoreOptions, roster: Roster, core: Core, sessions: Sessions) {
  const { cwd, host } = options;
  const { persist, changed, shown } = roster;
  const { opening, getDriver: driver, follow, spending } = sessions;
  /**
   * The sentinel's chat given a new session, under the same id: what it does now stopped, and what it said let go - its
   * saved conversation deleted outside debug mode. The model and thinking it had carry over: what the person picked in
   * it stands. Shown in the terminal, the screen is drawn from the new one. A new session that cannot be made leaves it
   * the one it had.
   */
  async function freshConversation(chat: ChatState): Promise<void> {
    const old = { session: chat.session!, instance: chat.instance };
    chat.unsubscribe?.();
    chat.unsubscribe = undefined;
    try {
      await old.session.abort();
    } catch {
      /* stopped already */
    }
    chat.working = false;
    const model = old.session.model;
    const thinking = old.session.thinkingLevel;
    try {
      await opening.next(() => opening.attach(driver()!, chat, undefined));
    } catch (error) {
      Object.assign(chat, old);
      follow(chat);
      core().notify(
        `The sentinel goes on in the conversation it had - a new one could not be started: ${error instanceof Error ? error.message : String(error)}`,
        "warning",
      );
      return;
    }
    const fresh = chat.session!;
    spending.closed(old.session);
    try {
      if (model !== undefined && fresh.model !== model) await fresh.setModel(model);
      if (thinking !== undefined) fresh.setThinkingLevel(thinking);
    } catch {
      /* the model its session started on, then */
    }
    follow(chat);
    if (shown() === chat.id) await driver()?.show?.(chat, undefined);
    try {
      old.session.dispose();
    } catch {
      /* let go already */
    }
    if (old.session.sessionFile !== undefined && old.session.sessionFile !== fresh.sessionFile)
      forgetSessionFile(old.session.sessionFile, { keep: debugMode(cwd) });
    try {
      host.onChatSession?.(chat.id, fresh);
    } catch {
      /* a host that throws still has the chat's new session in session(id) */
    }
    persist();
    changed();
  }
  return freshConversation;
}

type Work = ReturnType<typeof sentinelWork>;
type Delivery = ReturnType<typeof pulseDelivery>;
type Consent = ReturnType<typeof sentinelConsent>;
type EndNotice = (notice: Notice, state: Exclude<Notice["state"], "open">) => void;

function sentinelConsent(options: CoreOptions, roster: Roster, core: Core, delivery: Delivery, over: EndNotice) {
  const { changed, sentinelChat } = roster;
  const { sentinelChecks, unchecked, sentinelFinished, toAsker } = delivery;
  /**
   * Under `sentinel: ask`, whether the person said to start the sentinel this session: asked - the notice `asking` open,
   * the pulses that ended meanwhile `held` - started, or not this session.
   */
  let consent: "unasked" | "asking" | "given" | "declined" = "unasked";
  let asking: Notice | undefined;
  const held: HeldWork[] = [];
  const setting = (): SentinelSetting => {
    try {
      return options.sentinel?.() ?? false;
    } catch {
      return false;
    }
  };
  /** On, or asked for - and not declined this session. */
  const wantsSentinel = () => {
    const now = setting();
    return now === true || (now === "ask" && consent !== "declined");
  };
  /**
   * Under `sentinel: ask`, the first pulse that would open the sentinel this session: the person asked whether to start it,
   * in the chat they look at. False when there is nothing to ask with, or no chat to ask in: the sentinel opens as asked.
   */
  function askToStart(about: Job | SentinelCheck): boolean {
    let input: NoticeInput | undefined;
    try {
      input = options.sentinelStart?.(about);
    } catch {
      input = undefined;
    }
    if (input === undefined) return false;
    consent = "asking";
    asking = core().notice({ ...input, kind: "sentinel-start" });
    if (asking === undefined) consent = "unasked";
    return asking !== undefined;
  }

  /** The chat the question was put in is gone: it is put in the chat the person looks at - none left, the pulses go as without one. */
  function askAgain(): void {
    const question = asking!;
    over(question, "superseded");
    asking = undefined;
    consent = "unasked";
    const first = held[0]!;
    if (!askToStart("pulse" in first ? first.pulse : first.check)) settleStart("declined", "superseded");
  }
  return {
    wantsSentinel,
    setting,
    chatClosed(id: string) {
      // The question whether to start the sentinel was in it: put again in the chat the person looks at now.
      if (asking?.chat === id) askAgain();
    },
    reconcile() {
      // The question was settled in config.turri.yaml while it was open: what it held goes as the file now says.
      if (consent === "asking" && setting() !== "ask") settleStart(setting() === true ? "given" : "declined", "superseded");
    },
    waiting: () => consent === "asking",
    ask: (about: Job | SentinelCheck) => consent === "unasked" && sentinelChat() === undefined && askToStart(about),
    hold(work: HeldWork) {
      held.push(work);
      changed();
    },
    answerStart: sentinelAnswer(options, roster, core, settleStart),
  };
  /** Whether to start the sentinel is settled: its question closed, and the pulses held go to it - or, declined, to their chats. */
  function settleStart(now: "given" | "declined", state: Exclude<Notice["state"], "open">): void {
    consent = now;
    const question = asking;
    asking = undefined;
    if (question !== undefined && question.state === "open") over(question, state);
    for (const work of held.splice(0)) {
      if ("check" in work) {
        if (core().sentinelOn()) sentinelChecks(work.check);
        else unchecked(work.check, "the person did not start the sentinel");
      } else if (core().sentinelOn()) sentinelFinished(work.pulse, { announced: work.announced });
      else if (work.announced !== true) toAsker(work.pulse);
    }
    changed();
  }
}

function sentinelAnswer(
  options: CoreOptions,
  roster: Roster,
  core: Core,
  settleStart: (now: "given" | "declined", state: Exclude<Notice["state"], "open">) => void,
) {
  const { chats, personFacing } = roster;
  /** The person answered whether to start the sentinel: written to the project, when they chose for it, and what was held let go. */
  function answerStart(notice: Notice, answer: NoticeAnswer): "done" | "dismissed" {
    const choice = sentinelStartChoice(notice, answer);
    try {
      if (choice === "always" || choice === "never") options.setSentinel?.(choice === "always");
    } catch (error) {
      core().notify(`config.turri.yaml could not be written: ${error instanceof Error ? error.message : String(error)}`, "warning");
    }
    settleStart(
      choice === "start" || choice === "always" ? "given" : "declined",
      "dismiss" in answer ? "dismissed" : "steer" in answer ? "steered" : "accepted",
    );
    // Their own words are the chat's to act on: the sentinel is not started.
    if ("steer" in answer) {
      const task = noticeTask(notice, answer);
      const chat = chats.find((candidate) => candidate.id === notice.chat) ?? personFacing();
      if (task !== undefined) chat?.instance?.act(task);
    }
    return "dismiss" in answer ? "dismissed" : "done";
  }
  return answerStart;
}

function sentinelRequests(options: CoreOptions, work: Work, core: Core, start: Consent, delivery: Delivery): Pick<TurriCore, "jobFinished" | "check"> {
  const { cwd } = options;
  const { checks } = work;
  const { setting, wantsSentinel } = start;
  const { toAsker, sentinelFinished, sentinelChecks } = delivery;
  return {
    jobFinished(job) {
      start.reconcile();
      if (core().sentinelOn()) {
        if (start.waiting() || (setting() === "ask" && start.ask(job))) {
          if (wentWrong(job)) {
            toAsker(job);
            start.hold({ pulse: job, announced: true });
          } else {
            start.hold({ pulse: job });
          }
          return;
        }
        sentinelFinished(job);
        return;
      }
      toAsker(job);
    },
    check(prepare) {
      if (!core().canOpen) return { refused: "There is nowhere to open the sentinel in this session." };
      start.reconcile();
      const now = setting();
      if (now === false)
        return {
          refused:
            "The sentinel is off for this project (sentinel: false): nothing checks the functional specs. Turn it on with sentinel: true in config.turri.yaml.",
        };
      if (!wantsSentinel())
        return {
          refused:
            "The sentinel was not started this session - the person said not now when asked: nothing checks the functional specs until turri starts again, or sentinel: true is set.",
        };
      const check = prepare();
      if ("refused" in check) return check;
      checks.set(check.id, check);
      record({ kind: "sentinel.asked", check: check.id, module: check.module, funcIds: check.funcIds }, { project: cwd });
      if (start.waiting() || (now === "ask" && start.ask(check))) {
        start.hold({ check });
        return { check: check.id };
      }
      sentinelChecks(check);
      return { check: check.id };
    },
  };
}

function launchUpdates(options: CoreOptions, roster: Roster, core: Core, pauseFor: Work["pauseFor"]): Pick<TurriCore, "jobCheckpoint" | "launchChanged"> {
  const { jobs } = options;
  const { chats, personFacing, shown, changed } = roster;
  return {
    jobCheckpoint(job, finding) {
      const asked = chats.find((chat) => chat.id === job.chat && chat.role !== SENTINEL && chat.instance !== undefined);
      const where = asked ?? personFacing();
      if (where === undefined) return;
      if (where.id !== shown()) where.unread = true;
      try {
        where.instance?.pulseCheckpoint?.(job, finding);
      } catch {
        /* a chat let go before the checkpoint reached it */
      }
      changed();
    },

    launchChanged(launch) {
      if (launch.status === "running") {
        pauseFor(launch, options.launches?.replacing?.(launch) ?? [launch.codebase]);
        return;
      }
      // Replaced - what it started stopped by a newer launch, of its codebase or another module's that needed what it held:
      // a check in it waits for the launches to settle, then carries on where its code runs - or is told nothing of it runs.
      if (launch.replacedBy !== undefined && launch.status === "launched") pauseFor(launch, [launch.codebase]);
      // One after a pulse, ended, with the sentinel off: its chat is told - the sentinel, on, tests it with the pulse. One a
      // newer launch replaced as it ended is not: what it started is stopped the next moment, and the newer one is told.
      if (!("pulse" in launch.cause) || (launch.status !== "launched" && launch.status !== "failed") || launch.replacedBy !== undefined || core().sentinelOn())
        return;
      const job = jobs.get(launch.cause.pulse);
      const asked = chats.find((chat) => chat.id === job?.chat && chat.role !== SENTINEL && chat.instance !== undefined);
      const where = asked ?? personFacing();
      if (where === undefined) return;
      if (where.id !== shown()) where.unread = true;
      try {
        where.instance?.launched(launch);
      } catch {
        /* a chat let go as it ended: the host still hears of it */
      }
      changed();
    },
  };
}

function pulseDelivery(roster: Roster, core: Core, work: Work) {
  const { chats, personFacing, changed, shown, sentinelChat } = roster;
  const { toSentinel, takeWork, unchecked } = work;
  /** A pulse ended, told to the chat that asked for it - as without a sentinel - or the chat shown, when that one is closed. */
  function toAsker(job: Job): void {
    const asked = chats.find((chat) => chat.id === job.chat && chat.role !== SENTINEL);
    const chat = asked?.instance !== undefined ? asked : (personFacing() ?? core().shownChat() ?? chats[0]);
    if (chat === undefined) return;
    if (chat.id !== shown()) chat.unread = true;
    try {
      chat.instance?.announce(job);
    } catch {
      // A chat let go as the pulse ended: the one shown is told instead.
      const shown = personFacing() ?? core().shownChat();
      if (shown !== undefined && shown !== chat) shown.instance?.announce(job);
    }
    changed();
  }
  /**
   * A pulse ended, with the sentinel on: one that landed is shown in the chat the person looks at, its agent told to say
   * it landed and what the sentinel does with it; one that failed or did not pass always notifies its chat so the agent
   * tells the person and reacts at once - and the sentinel is given every finished pulse in the background.
   */
  function sentinelFinished(job: Job, options: { announced?: boolean } = {}): void {
    const asked = chats.find((chat) => chat.id === job.chat && chat.role !== SENTINEL);
    const where = personFacing(asked);
    const wrong = wentWrong(job);
    if (options.announced !== true) {
      if (wrong) {
        toAsker(job);
      } else if (where !== undefined) {
        if (where.id !== shown()) where.unread = true;
        try {
          where.instance?.landed(job, { tell: true });
        } catch {
          /* a chat let go as the pulse ended: the sentinel still hears of it */
        }
      }
    }
    changed();
    toSentinel(async () => {
      // No room for it, or nowhere to open it: the pulse is told as it is without one.
      const sentinel = await openSentinel(() => {
        if (!wrong && options.announced !== true) (asked ?? where)?.instance?.announce(job);
      });
      if (sentinel !== undefined) await takeWork(sentinel, { pulse: job });
    });
  }

  /** A check a host asked for, for the sentinel - opened in the background when it is not open - in its turn. */
  function sentinelChecks(check: SentinelCheck): void {
    toSentinel(async () => {
      const sentinel = await openSentinel((why) => unchecked(check, `the sentinel could not be opened: ${why}`));
      if (sentinel !== undefined) await takeWork(sentinel, { check });
    });
  }

  /** The sentinel's chat, opened hidden when it is not open - none, and `failed` told why, when it cannot be. */
  async function openSentinel(failed: (why: string) => void): Promise<ChatState | undefined> {
    let sentinel = sentinelChat();
    if (sentinel === undefined) {
      try {
        await core().open({ hidden: true, role: SENTINEL });
        sentinel = sentinelChat();
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        core().notify(`The sentinel could be opened: ${why}`, "warning");
        failed(why);
        return undefined;
      }
    }
    return sentinel?.instance !== undefined ? sentinel : undefined;
  }

  return { toAsker, sentinelFinished, sentinelChecks, unchecked };
}

function chatNotices(options: CoreOptions, roster: Roster, core: Core, work: Work, answerStart: Consent["answerStart"]) {
  const { cwd, host, jobs } = options;
  const { chats, personFacing, changed, shown, sentinelChat } = roster;
  /** What the sentinel put to the person, and turri itself, this session: open until answered or superseded. */
  const open: Notice[] = [];
  const api: Pick<TurriCore, "notice" | "notices" | "answer"> = {
    notice(input) {
      // A check's notice is about its module.
      const about = input.check !== undefined ? work.checks.get(input.check) : undefined;
      if (about !== undefined && input.module === undefined) input = { ...input, module: about.module };
      const asked = chats.find((chat) => chat.id === (input.job !== undefined ? jobs.get(input.job)?.chat : undefined));
      const target = personFacing(asked);
      if (target === undefined) return undefined;
      // One notice open a module: a newer one makes the older one's call to action stale. A note of a fix asks nothing.
      if (input.module !== undefined && input.kind !== "fixed") {
        for (const older of open.filter((notice) => notice.state === "open" && notice.module === input.module)) over(older, "superseded");
      }
      const notice = newNotice(noticeSubject(input, work.current(), sentinelChat), target.id);
      open.push(notice);
      if (target.id !== shown()) target.unread = true;
      inChat(target.scope, () =>
        record(
          { kind: "notice.put", notice: notice.id, severity: notice.severity, ...(notice.module !== undefined ? { module: notice.module } : {}) },
          { project: cwd },
        ),
      );
      try {
        target.instance?.notice(notice);
      } catch {
        /* a chat let go as it was put: the host still hears it */
      }
      try {
        host.onNotice?.(notice);
      } catch {
        /* a host that throws must not lose the notice */
      }
      changed();
      return notice;
    },

    notices: () => open.filter((notice) => notice.state === "open"),
    answer(id, answer) {
      const notice = open.find((candidate) => candidate.id === id);
      if (notice === undefined) return "missing";
      if (notice.state !== "open") return "over";
      // Left as the build has it, for good: nothing done in the chat, and the sentinel told not to raise it again.
      if ("ignore" in answer) {
        if (notice.ignorable !== true) return "refused";
        try {
          options.ignored?.(notice);
        } catch (error) {
          core().notify(`The sentinel's guidance could not be written: ${error instanceof Error ? error.message : String(error)}`, "warning");
        }
        over(notice, "ignored");
        return "ignored";
      }
      if (notice.kind === "sentinel-start") return answerStart(notice, answer);
      const task = noticeTask(notice, answer);
      over(notice, "dismiss" in answer ? "dismissed" : "steer" in answer ? "steered" : "accepted");
      if (task === undefined) return "dismissed";
      const chat = chats.find((candidate) => candidate.id === notice.chat) ?? personFacing();
      chat?.instance?.act(task);
      return "done";
    },
  };
  /** A notice ended - answered, dismissed, superseded: its dialog closed, and the host told. */
  function over(notice: Notice, state: Exclude<Notice["state"], "open">): void {
    notice.state = state;
    const chat = chats.find((candidate) => candidate.id === notice.chat);
    try {
      chat?.instance?.noticeOver(notice);
    } catch {
      /* a chat let go has no dialog to close */
    }
    try {
      host.onNoticeOver?.(notice);
    } catch {
      /* a host that throws must not keep the notice open */
    }
    if (chat !== undefined) inChat(chat.scope, () => record({ kind: "notice.over", notice: notice.id, state }, { project: cwd }));
    changed();
  }
  return { api, over };
}

function noticeSubject(input: NoticeInput, work: ReturnType<Work["current"]>, sentinelChat: Roster["sentinelChat"]): NoticeInput {
  // Only the sentinel's own may be ignored: never the question whether to start it.
  const { ignorable, ...rest } = input;
  // notify_person may leave out what it is about: the sentinel checks one pulse, or one check, at a time - the notice says which.
  const checkingNow =
    input.job === undefined && input.check === undefined && work !== undefined && currentChat()?.id === sentinelChat()?.id
      ? "pulse" in work
        ? { job: work.pulse.id }
        : { check: work.check.id }
      : {};
  return { ...(ignorable === true && input.kind === undefined ? input : rest), ...checkingNow };
}

function conclusionDelivery(options: CoreOptions, roster: Roster, work: Work): TurriCore["concluded"] {
  const { cwd, host, jobs } = options;
  const { chats, changed, shown, personFacing } = roster;
  return function concluded(conclusion) {
    work.conclude(conclusion);
    const job = conclusion.job !== undefined ? jobs.get(conclusion.job) : undefined;
    const check = conclusion.check !== undefined ? work.checks.get(conclusion.check) : undefined;
    const target = personFacing(chats.find((chat) => chat.id === job?.chat));
    if (target === undefined) return undefined;
    const module = conclusion.module ?? (job !== undefined ? pulseModule(job) : undefined) ?? check?.module;
    const told = conclusionDetails(options, conclusion, module, job, check);
    if (target.id !== shown()) target.unread = true;
    inChat(target.scope, () =>
      record(
        {
          kind: "sentinel.concluded",
          verdict: told.verdict,
          ...(module !== undefined ? { module } : {}),
          ...(told.check !== undefined ? { check: told.check } : {}),
        },
        { project: cwd, ...(told.job !== undefined ? { job: told.job } : {}) },
      ),
    );
    try {
      target.instance?.concluded(told);
    } catch {
      /* a chat let go as it was told: the host still hears it */
    }
    try {
      host.onConcluded?.({ ...told, chat: target.id });
    } catch {
      /* a host that throws must not lose it */
    }
    changed();
    return target.id;
  };
}

function conclusionDetails(
  options: CoreOptions,
  conclusion: Conclusion,
  module: string | undefined,
  job: Job | undefined,
  check: SentinelCheck | undefined,
): Conclusion {
  const pulse = conclusion.pulse ?? job?.pulse;
  // How the person tries it themselves, as the launch the sentinel tested in said it: they hear it whoever tested it.
  let tryIt: string | undefined;
  if (conclusion.verdict !== "unchecked" && conclusion.tryIt === undefined) {
    try {
      tryIt = job !== undefined ? options.launches?.tryIt?.({ job }) : check !== undefined ? options.launches?.tryIt?.({ check }) : undefined;
    } catch {
      /* what runs no longer holds it: nothing to say of it */
    }
  }
  return {
    ...conclusion,
    ...(module !== undefined ? { module } : {}),
    ...(pulse !== undefined ? { pulse } : {}),
    ...(tryIt !== undefined ? { tryIt } : {}),
  };
}

/**
 * pi's extension API for a chat: every tool, command, shortcut and handler the extension registers runs inside the
 * chat's scope - its id on what it starts.
 */
export function scopedToChat(pi: ExtensionAPI, scope: ChatScope): ExtensionAPI {
  const within = <A extends unknown[], R>(work: ((...args: A) => R) | undefined) =>
    work === undefined ? undefined : (...args: A): R => inChat(scope, () => work(...args));
  return new Proxy(pi, {
    get(target, key, receiver) {
      if (key === "registerTool")
        return (tool: { execute: (...args: unknown[]) => unknown }) => target.registerTool({ ...tool, execute: within(tool.execute)! } as never);
      if (key === "registerCommand")
        return (name: string, command: { handler: (...args: unknown[]) => unknown }) =>
          target.registerCommand(name, { ...command, handler: within(command.handler)! } as never);
      if (key === "registerShortcut")
        return (shortcut: string, options: { handler: (...args: unknown[]) => unknown }) =>
          target.registerShortcut(shortcut as never, { ...options, handler: within(options.handler)! } as never);
      if (key === "on")
        return (event: string, handler: (...args: unknown[]) => unknown) => (target.on as (event: string, handler: unknown) => void)(event, within(handler));
      const value = Reflect.get(target, key, receiver) as unknown;
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

function chatRoster(options: CoreOptions) {
  const { cwd } = options;
  const chats: ChatState[] = [];
  const listeners = new Set<() => void>();

  const run: RunRecord = { run: randomUUID().slice(0, 8), pid: process.pid, started: new Date().toISOString(), chats: [] };

  const changed = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* a listener that fails is left out of this change */
      }
    }
  };

  /** A chat nothing was said in yet is a new chat: its number is beside it already, in the strip and the picker. */
  const titleFor = (chat: ChatState) => (chat.role === SENTINEL ? SENTINEL : (titleOf(chat.session) ?? chat.recordedTitle ?? NEW_CHAT_TITLE));
  const sentinelChat = () => chats.find((chat) => chat.role === SENTINEL);
  /** The person's chats: all but the sentinel. */
  const people = () => chats.filter((chat) => chat.role !== SENTINEL);

  /** What the session keeps of its chats on disk: those with something said in them, in order. */
  const persist = () => {
    if (options.persist !== true) return;
    // The sentinel last: `--continue` opens the first as pi's own chat, and that is the person's.
    run.chats = [...people(), ...chats.filter((chat) => chat.role === SENTINEL)].flatMap((chat): ChatRecord[] => {
      const file = chat.session?.sessionFile;
      return file !== undefined && existsSync(file)
        ? [{ id: chat.id, title: titleFor(chat), sessionFile: file, ...(chat.role !== undefined ? { role: chat.role } : {}) }]
        : [];
    });
    recordRun(cwd, run, { keep: debugMode(cwd) });
  };

  const newChat = (title?: string, role?: ChatRole): ChatState => {
    const id = randomUUID().slice(0, 8);
    const chat: ChatState = {
      id,
      scope: { id, asking: watchedQuestions(() => changed()) },
      ...(title !== undefined ? { recordedTitle: title } : {}),
      ...(role !== undefined ? { role } : {}),
      working: false,
      unread: false,
    };
    chat.dialogs = options.dialogs?.(id);
    chats.push(chat);
    return chat;
  };

  function nextAfter(index: number) {
    const others = chats.filter((_, at) => at !== index);
    return others.find((other, at) => other.role !== SENTINEL && at >= index) ?? [...others].reverse().find((other) => other.role !== SENTINEL) ?? others[0];
  }
  let shownId: string | undefined;
  /** The chat the person looks at, for what is put to them - never the sentinel: when it is shown, `fallback`, else their first. */
  const personFacing = (fallback?: ChatState) => {
    const shown = chats.find((chat) => chat.id === shownId);
    if (shown !== undefined && shown.role !== SENTINEL && shown.instance !== undefined) return shown;
    return fallback?.instance !== undefined && fallback.role !== SENTINEL ? fallback : people().find((chat) => chat.instance !== undefined);
  };
  return {
    shown: () => shownId,
    setShown: (id: string | undefined) => {
      shownId = id;
    },
    personFacing,
    chats,
    listeners,
    run,
    changed,
    titleFor,
    sentinelChat,
    people,
    persist,
    newChat,
    nextAfter,
  };
}
