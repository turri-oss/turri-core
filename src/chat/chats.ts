import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { SessionManager, type ExtensionUIContext, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { inChat, currentChat, type ChatScope } from "../context/index.ts";
import type { Launch } from "../launch/index.ts";
import { record, firstLine } from "../ledger/index.ts";
import { type RunRecord, type SentinelSetting, type ChatRecord, recordRun, debugMode, forgetChat, adoptRun, forgetSessionFile } from "../project/index.ts";
import { type Job, pulseModule } from "../pulses/index.ts";
import {
  type SentinelCheck,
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

/** What the sentinel is given: a pulse that finished, or functional specs a host asked it to check. */
type SentinelWork = { pulse: Job } | { check: SentinelCheck };

/** What waits while the person is asked whether to start the sentinel: a failed pulse already told to its chat carries `announced`. */
type HeldWork = { pulse: Job; announced?: true } | { check: SentinelCheck };

export function createChats(options: CoreOptions): TurriCore {
  const { cwd, host, jobs } = options;
  const spending = options.spending ?? createSessionSpending();
  const { chats, listeners, run, changed, titleFor, sentinelChat, people, persist, newChat, nextAfter } = chatRoster(options);
  let driver: ChatDriver | undefined;
  let shownId: string | undefined;
  const opening = chatOpenings();
  let notices: Array<[string, "info" | "warning" | "error"]> = [];
  /** Said in the chat shown, as pi says what an extension says - kept for the next chat shown while none can say it. */
  const say = (message: string, level: "info" | "warning" | "error"): void => {
    const ui: ExtensionUIContext | undefined = core.shownChat()?.session?.extensionRunner.getUIContext();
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
  /** What the sentinel put to the person, and turri itself, this session: open until answered or superseded. */
  const open: Notice[] = [];
  /** The work the sentinel's conversation is on, from its brief until its agent is done - `concluded` once it said so. */
  let checking: { work: SentinelWork; concluded?: true } | undefined;
  /** Its check paused while its codebase is launched again: carried on once the codebase's launches are settled. */
  let paused: { work: SentinelWork } | undefined;
  const { toSentinel, takeWork, nextWork, drain } = sentinelQueue(chats, () => paused !== undefined, begin, sentinelMessage);
  /** The checks hosts asked for this session, by id: what a notice or a conclusion about one is about. */
  const checks = new Map<string, SentinelCheck>();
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
  /** The chat the person looks at, for what is put to them - never the sentinel: when it is shown, `fallback`, else their first. */
  const personFacing = (fallback?: ChatState) => {
    const shown = chats.find((chat) => chat.id === shownId);
    if (shown !== undefined && shown.role !== SENTINEL && shown.instance !== undefined) return shown;
    return fallback?.instance !== undefined && fallback.role !== SENTINEL ? fallback : people().find((chat) => chat.instance !== undefined);
  };

  // A question turri asks in it waits for the person - whatever front end shows it.
  const statusOf = (chat: ChatState): ChatStatus => (chat.scope.asking.size > 0 ? "question" : chat.working ? "working" : chat.unread ? "unread" : "idle");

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
        if (shownId !== chat.id) chat.unread = true;
        persist();
        changed();
      } else if (event.type === "agent_settled") {
        // Done with its pulse - or with what the person said to it: the next pulse waiting, in a conversation of its own.
        // Settled, not at agent_end: pi's session still streams while agent_end's listeners run, and a retry comes after
        // it. Paused for a launch, it is not done: it carries on once the launch is settled.
        if (chat.role === SENTINEL && paused === undefined) {
          checking = undefined;
          toSentinel(() => nextWork(chat));
        }
      } else if (event.type === "session_info_changed") {
        persist();
        changed();
      }
    });
  };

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
    chats: () =>
      chats.map((chat) => ({
        id: chat.id,
        title: titleFor(chat),
        status: statusOf(chat),
        shown: chat.id === shownId,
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
    shown: () => shownId,
    shownChat: () => chats.find((chat) => chat.id === shownId),
    chatOfSession: (session) => chats.find((chat) => chat.session === session),

    async open(asked = {}) {
      if (driver === undefined) throw new Error("This turri has one chat: there is nowhere to open another.");
      const chat = await opening.next(async () => {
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
          await opening.attach(driver!, chat, asked.sessionFile);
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
      });
      if (asked.hidden !== true) await core.show(chat.id);
      return core.chats().find((info) => info.id === chat.id)!;
    },

    async close(id) {
      const index = chats.findIndex((chat) => chat.id === id);
      if (index === -1) return;
      const chat = chats[index]!;
      if (shownId === id) {
        const next = nextAfter(index);
        if (next !== undefined) await core.show(next.id);
        else shownId = undefined;
      }
      const recorded = run.chats.find((kept) => kept.id === id);
      chats.splice(chats.indexOf(chat), 1);
      // Closed, the sentinel is let go with what it had to check: the next pulse that finishes opens it again.
      if (chat.role === SENTINEL) {
        checking = undefined;
        paused = undefined;
        // A check a host asked for ends all the same: it is told it was not done.
        for (const work of drain()) if ("check" in work) unchecked(work.check, "the sentinel was closed before it got to it");
      }
      // The question whether to start the sentinel was in it: put again in the chat the person looks at now.
      if (asking?.chat === id) askAgain();
      chat.unsubscribe?.();
      inChat(chat.scope, () => record({ kind: "chat.closed" }, { project: cwd }));
      try {
        await driver?.dispose(chat);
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
      if (chat === undefined || shownId === id) return;
      const from = core.shownChat();
      if (driver?.show !== undefined) await driver.show(chat, from);
      else core.showing(chat);
    },

    showing(chat) {
      shownId = chat.id;
      chat.unread = false;
      // What was said while no chat could show it: shown now - every front end heard it as it was said.
      for (const [message, level] of notices.splice(0)) say(message, level);
      changed();
    },

    onChats(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    changed,

    notify(message, level, options = {}) {
      const chat = core.shownChat();
      // Heard by every front end as it is said, and said in the chat shown as pi says what an extension says.
      if (options.notification !== false)
        emitSessionEvent(host, { type: "notification", ...(chat !== undefined ? { chat: chat.id } : {}), text: message, level });
      say(message, level);
    },

    async dispose(asked = {}) {
      options.onDispose?.();
      for (const chat of chats.splice(0)) {
        chat.unsubscribe?.();
        try {
          if (chat.session !== asked.except) await driver?.dispose(chat);
        } catch {
          /* let go already */
        } finally {
          if (chat.session) spending.closed(chat.session);
        }
      }
      changed();
    },

    attach() {
      // The chat pi builds this extension for: the one being opened; else, the session's first - pi makes it itself -
      // or, once there is one, the chat shown, rebuilt by pi (a /reload, a /fork).
      const chat = opening.attaching() ?? core.shownChat() ?? (chats.length === 0 ? newChat() : chats[chats.length - 1]!);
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
      const chat = core.chatOfSession(session) ?? core.shownChat() ?? chats.find((candidate) => candidate.session === undefined) ?? newChat();
      if (chat.session !== session) {
        if (chat.session) spending.closed(chat.session);
        chat.session = session;
        follow(chat);
        if (shownId === undefined) inChat(chat.scope, () => record({ kind: "chat.opened", reopened: session.messages.length > 0 }, { project: cwd }));
      }
      return chat;
    },

    sentinelOn: () => driver !== undefined && wantsSentinel(),

    jobFinished(job) {
      // The question was settled in config.turri.yaml while it was open: what it held goes as the file now says.
      if (consent === "asking" && setting() !== "ask") settleStart(setting() === true ? "given" : "declined", "superseded");
      if (core.sentinelOn()) {
        if (consent === "asking" || (setting() === "ask" && consent === "unasked" && sentinelChat() === undefined && askToStart(job))) {
          if (wentWrong(job)) {
            toAsker(job);
            held.push({ pulse: job, announced: true });
          } else {
            held.push({ pulse: job });
          }
          changed();
          return;
        }
        sentinelFinished(job);
        return;
      }
      toAsker(job);
    },

    jobCheckpoint(job, finding) {
      const asked = chats.find((chat) => chat.id === job.chat && chat.role !== SENTINEL && chat.instance !== undefined);
      const where = asked ?? personFacing();
      if (where === undefined) return;
      if (where.id !== shownId) where.unread = true;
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
      if (!("pulse" in launch.cause) || (launch.status !== "launched" && launch.status !== "failed") || launch.replacedBy !== undefined || core.sentinelOn())
        return;
      const job = jobs.get(launch.cause.pulse);
      const asked = chats.find((chat) => chat.id === job?.chat && chat.role !== SENTINEL && chat.instance !== undefined);
      const where = asked ?? personFacing();
      if (where === undefined) return;
      if (where.id !== shownId) where.unread = true;
      try {
        where.instance?.launched(launch);
      } catch {
        /* a chat let go as it ended: the host still hears of it */
      }
      changed();
    },

    check(prepare) {
      if (driver === undefined) return { refused: "There is nowhere to open the sentinel in this session." };
      // The question was settled in config.turri.yaml while it was open: what it held goes as the file now says.
      if (consent === "asking" && setting() !== "ask") settleStart(setting() === true ? "given" : "declined", "superseded");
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
      if (consent === "asking" || (now === "ask" && consent === "unasked" && sentinelChat() === undefined && askToStart(check))) {
        held.push({ check });
        changed();
        return { check: check.id };
      }
      sentinelChecks(check);
      return { check: check.id };
    },

    notice(input) {
      // A check's notice is about its module.
      const about = input.check !== undefined ? checks.get(input.check) : undefined;
      if (about !== undefined && input.module === undefined) input = { ...input, module: about.module };
      const asked = chats.find((chat) => chat.id === (input.job !== undefined ? jobs.get(input.job)?.chat : undefined));
      const target = personFacing(asked);
      if (target === undefined) return undefined;
      // One notice open a module: a newer one makes the older one's call to action stale. A note of a fix asks nothing.
      if (input.module !== undefined && input.kind !== "fixed") {
        for (const older of open.filter((notice) => notice.state === "open" && notice.module === input.module)) over(older, "superseded");
      }
      // Only the sentinel's own may be ignored: never the question whether to start it.
      const { ignorable, ...rest } = input;
      // notify_person may leave out what it is about: the sentinel checks one pulse, or one check, at a time - the notice says which.
      const work = checking?.work;
      const checkingNow =
        input.job === undefined && input.check === undefined && work !== undefined && currentChat()?.id === sentinelChat()?.id
          ? "pulse" in work
            ? { job: work.pulse.id }
            : { check: work.check.id }
          : {};
      const notice = newNotice({ ...(ignorable === true && input.kind === undefined ? input : rest), ...checkingNow }, target.id);
      open.push(notice);
      if (target.id !== shownId) target.unread = true;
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

    concluded(conclusion) {
      // The sentinel's work concluded: a launch from now on does not pause it - it is only saying so.
      const work = checking?.work;
      if (work !== undefined && ("pulse" in work ? conclusion.job === work.pulse.id : conclusion.check === work.check.id))
        checking = { ...checking!, concluded: true };
      const job = conclusion.job !== undefined ? jobs.get(conclusion.job) : undefined;
      const check = conclusion.check !== undefined ? checks.get(conclusion.check) : undefined;
      const target = personFacing(chats.find((chat) => chat.id === job?.chat));
      if (target === undefined) return undefined;
      const module = conclusion.module ?? (job !== undefined ? pulseModule(job) : undefined) ?? check?.module;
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
      const told = {
        ...conclusion,
        ...(module !== undefined ? { module } : {}),
        ...(pulse !== undefined ? { pulse } : {}),
        ...(tryIt !== undefined ? { tryIt } : {}),
      };
      if (target.id !== shownId) target.unread = true;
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
    },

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
          sentinelMessage(`The sentinel's guidance could not be written: ${error instanceof Error ? error.message : String(error)}`, "warning");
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

    instanceInScope() {
      const scoped = currentChat();
      return (chats.find((chat) => chat.id === scoped?.id) ?? core.shownChat() ?? chats[0])?.instance;
    },

    setDriver(given) {
      driver = given;
    },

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
          await core.open({ sessionFile: kept.sessionFile, hidden: true, title: kept.title, ...(kept.role !== undefined ? { role: kept.role } : {}) });
        } catch (error) {
          core.notify(`The chat "${kept.title}" could not be reopened: ${error instanceof Error ? error.message : String(error)}`, "warning");
        }
      }
      persist();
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

  /** A pulse ended, told to the chat that asked for it - as without a sentinel - or the chat shown, when that one is closed. */
  function toAsker(job: Job): void {
    const asked = chats.find((chat) => chat.id === job.chat && chat.role !== SENTINEL);
    const chat = asked?.instance !== undefined ? asked : (personFacing() ?? core.shownChat() ?? chats[0]);
    if (chat === undefined) return;
    if (chat.id !== shownId) chat.unread = true;
    try {
      chat.instance?.announce(job);
    } catch {
      // A chat let go as the pulse ended: the one shown is told instead.
      const shown = personFacing() ?? core.shownChat();
      if (shown !== undefined && shown !== chat) shown.instance?.announce(job);
    }
    changed();
  }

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
    asking = core.notice({ ...input, kind: "sentinel-start" });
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

  /** The person answered whether to start the sentinel: written to the project, when they chose for it, and what was held let go. */
  function answerStart(notice: Notice, answer: NoticeAnswer): "done" | "dismissed" {
    const choice = sentinelStartChoice(notice, answer);
    try {
      if (choice === "always" || choice === "never") options.setSentinel?.(choice === "always");
    } catch (error) {
      core.notify(`config.turri.yaml could not be written: ${error instanceof Error ? error.message : String(error)}`, "warning");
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

  /** Whether to start the sentinel is settled: its question closed, and the pulses held go to it - or, declined, to their chats. */
  function settleStart(now: "given" | "declined", state: Exclude<Notice["state"], "open">): void {
    consent = now;
    const question = asking;
    asking = undefined;
    if (question !== undefined && question.state === "open") over(question, state);
    for (const work of held.splice(0)) {
      if ("check" in work) {
        if (core.sentinelOn()) sentinelChecks(work.check);
        else unchecked(work.check, "the person did not start the sentinel");
      } else if (core.sentinelOn()) sentinelFinished(work.pulse, { announced: work.announced });
      else if (work.announced !== true) toAsker(work.pulse);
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
        if (where.id !== shownId) where.unread = true;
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
        await core.open({ hidden: true, role: SENTINEL });
        sentinel = sentinelChat();
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        sentinelMessage(`The sentinel could not be opened: ${why}`, "warning");
        failed(why);
        return undefined;
      }
    }
    return sentinel?.instance !== undefined ? sentinel : undefined;
  }

  /** A check that will not be done, told as a conclusion of turri's own - the host waits for one. */
  function unchecked(check: SentinelCheck, why: string): void {
    core.concluded({ check: check.id, module: check.module, verdict: "unchecked", summary: `Not checked: ${why}.` });
  }

  function sentinelMessage(message: string, level: "warning" | "error"): void {
    core.notify(message, level);
  }

  function begin(sentinel: ChatState, work: SentinelWork): Promise<void> {
    return "pulse" in work ? check(sentinel, work.pulse) : checkSpecs(sentinel, work.check);
  }

  /** The codebase a piece of the sentinel's work is tested in: the pulse's, or the check's module's. */
  const codebaseOf = (work: SentinelWork): string | undefined => ("pulse" in work ? work.pulse.module : work.check.module);

  /**
   * What runs cannot be tested for a pulse or a check: recorded, and concluded as unchecked; the next waiting taken. For a
   * pulse turri got it wrong - what runs cannot hold its commit - and that is said as an error where the person is too. A
   * host's check with nothing launched to test it in is an answer, not an error: its conclusion says it alone.
   */
  async function refuse(sentinel: ChatState, work: SentinelWork, why: string): Promise<void> {
    const module = codebaseOf(work);
    inChat(sentinel.scope, () =>
      record(
        {
          kind: "sentinel.refused",
          ...(module !== undefined ? { module } : {}),
          ...("check" in work ? { check: work.check.id } : {}),
          why: firstLine(why, 300),
        },
        { project: cwd, ...("pulse" in work ? { job: work.pulse.id } : {}) },
      ),
    );
    if ("pulse" in work) core.notify(`The sentinel cannot check pulse ${work.pulse.id}: ${why}`, "error");
    core.concluded({
      ...("pulse" in work ? { job: work.pulse.id } : { check: work.check.id }),
      ...(module !== undefined ? { module } : {}),
      verdict: "unchecked",
      summary: `Not checked: ${why}`,
    });
    checking = undefined;
    changed();
    await nextWork(sentinel);
  }

  /**
   * The sentinel on a host's check, from scratch, as on a pulse: a conversation of its own, once what runs of the module
   * is settled - nothing launched for it, and the check ends unchecked.
   */
  async function checkSpecs(sentinel: ChatState, check: SentinelCheck): Promise<void> {
    try {
      await options.launches?.readyForCheck(check);
    } catch (error) {
      return refuse(sentinel, { check }, error instanceof Error ? error.message : String(error));
    }
    checking = { work: { check } };
    inChat(sentinel.scope, () => record({ kind: "sentinel.checking", module: check.module, check: check.id }, { project: cwd }));
    const session = sentinel.session;
    if (session !== undefined && (session.messages.length > 0 || session.isStreaming)) await freshConversation(sentinel);
    if (sentinel.id !== shownId) sentinel.unread = true;
    const where = personFacing();
    try {
      await sentinel.instance!.briefCheck(check, where !== undefined ? { focused: titleFor(where) } : {});
    } catch (error) {
      sentinelMessage(`The sentinel could not be told of check ${check.id}: ${error instanceof Error ? error.message : String(error)}`, "warning");
      checking = undefined;
    }
    changed();
  }

  /**
   * The sentinel on a pulse, from scratch: a conversation of its own - its prompt, the project's guidance and this
   * pulse's brief, nothing of the pulses before it - once what runs holds the pulse's commit (`readyFor`).
   */
  async function check(sentinel: ChatState, job: Job): Promise<void> {
    try {
      await options.launches?.readyFor(job);
    } catch (error) {
      return refuse(sentinel, { pulse: job }, error instanceof Error ? error.message : String(error));
    }
    checking = { work: { pulse: job } };
    const module = job.module;
    inChat(sentinel.scope, () => record({ kind: "sentinel.checking", ...(module !== undefined ? { module } : {}) }, { project: cwd, job: job.id }));
    const session = sentinel.session;
    if (session !== undefined && (session.messages.length > 0 || session.isStreaming)) await freshConversation(sentinel);
    if (sentinel.id !== shownId) sentinel.unread = true;
    const asked = chats.find((chat) => chat.id === job.chat && chat.role !== SENTINEL && chat.instance !== undefined);
    const where = personFacing(asked);
    try {
      await sentinel.instance!.brief(job, {
        ...(asked !== undefined ? { asked: titleFor(asked) } : {}),
        ...(where !== undefined ? { focused: titleFor(where) } : {}),
      });
    } catch (error) {
      sentinelMessage(`The sentinel could not be told of ${job.id}: ${error instanceof Error ? error.message : String(error)}`, "warning");
      checking = undefined;
    }
    changed();
  }

  /**
   * A launch started that replaces what runs of a codebase the sentinel checks a pulse or a check of - its own, or one
   * below it in its chain - or what a launch started was stopped for another's: its turn stopped - its conversation kept
   * - until the codebase's launches are settled, then carried on in the launch that holds it.
   */
  function pauseFor(launch: Launch, codebases: string[]): void {
    const sentinel = sentinelChat();
    const now = checking;
    const codebase = now !== undefined ? codebaseOf(now.work) : undefined;
    // Concluded, it is only saying so: nothing to carry on.
    if (
      sentinel === undefined ||
      now === undefined ||
      now.concluded === true ||
      paused !== undefined ||
      codebase === undefined ||
      !codebases.includes(codebase)
    )
      return;
    paused = now;
    inChat(sentinel.scope, () =>
      record(
        { kind: "sentinel.paused", module: launch.codebase, launch: launch.id },
        { project: cwd, ...("pulse" in now.work ? { job: now.work.pulse.id } : {}) },
      ),
    );
    void sentinel.session?.abort().catch(() => undefined);
    changed();
    void (async () => {
      await options.launches?.settled(codebase);
      // Let go meanwhile - closed, or given another conversation: nothing to carry on.
      if (paused !== now || !chats.includes(sentinel) || sentinel.instance === undefined) {
        if (paused === now) paused = undefined;
        return;
      }
      paused = undefined;
      const resumed = "pulse" in now.work ? { job: now.work.pulse } : { check: now.work.check };
      try {
        await sentinel.instance.resume(resumed);
        inChat(sentinel.scope, () =>
          record(
            { kind: "sentinel.resumed", module: launch.codebase, launch: launch.id },
            { project: cwd, ...("pulse" in now.work ? { job: now.work.pulse.id } : {}) },
          ),
        );
      } catch (error) {
        toSentinel(() => refuse(sentinel, now.work, error instanceof Error ? error.message : String(error)));
      }
      changed();
    })();
  }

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
      await opening.next(() => opening.attach(driver!, chat, undefined));
    } catch (error) {
      Object.assign(chat, old);
      follow(chat);
      sentinelMessage(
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
    if (shownId === chat.id) await driver?.show?.(chat, undefined);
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

  return core;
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
  return { chats, listeners, run, changed, titleFor, sentinelChat, people, persist, newChat, nextAfter };
}

function sentinelQueue(
  chats: ChatState[],
  paused: () => boolean,
  begin: (sentinel: ChatState, work: SentinelWork) => Promise<void>,
  sentinelMessage: (message: string, level: "warning") => void,
) {
  /** Pulses that finished, and checks asked for, while the sentinel was at work: each taken in turn, in a conversation of its own. */
  const waiting: SentinelWork[] = [];

  /** What the sentinel is given is given one at a time: its conversations made, and its pulses and checks put to them, in order. */
  let sentinelWork: Promise<unknown> = Promise.resolve();

  /** The sentinel's work, after what it was given before. */
  function toSentinel(work: () => Promise<void> | void): void {
    sentinelWork = sentinelWork.then(work).catch((error: unknown) => {
      sentinelMessage(`The sentinel: ${error instanceof Error ? error.message : String(error)}`, "warning");
    });
  }

  /**
   * Whether the sentinel is at work: on a pulse - its turn starts as it is told of one - or on what the person said to it;
   * or its check is paused while its codebase is launched again.
   */
  const sentinelBusy = (sentinel: ChatState) => sentinel.session?.isStreaming === true || paused();

  /** A finished pulse or a host's check, for the sentinel: taken now when it is free, else after what waits - every one, in order. */
  function takeWork(sentinel: ChatState, work: SentinelWork): Promise<void> | void {
    if (!sentinelBusy(sentinel)) return begin(sentinel, work);
    waiting.push(work);
  }

  /** The sentinel free again: the next pulse or check that waits, taken. */
  function nextWork(sentinel: ChatState): Promise<void> | void {
    if (!chats.includes(sentinel) || sentinelBusy(sentinel)) return;
    const work = waiting.shift();
    if (work !== undefined) return begin(sentinel, work);
  }

  return { toSentinel, takeWork, nextWork, drain: () => waiting.splice(0) };
}
