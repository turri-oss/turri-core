import { inChat } from "../context/index.ts";
import type { Launch } from "../launch/index.ts";
import { record, firstLine } from "../ledger/index.ts";
import type { Job } from "../pulses/index.ts";
import { SENTINEL, type Conclusion, type SentinelCheck } from "../sentinel/index.ts";
import type { ChatState, CoreOptions, TurriCore } from "./chat-contracts.ts";

interface Roster {
  chats: ChatState[];
  changed(): void;
  shown(): string | undefined;
  titleFor(chat: ChatState): string;
  sentinelChat(): ChatState | undefined;
  personFacing(fallback?: ChatState): ChatState | undefined;
}

type Core = () => Pick<TurriCore, "notify" | "concluded">;
/** What the sentinel is given: a pulse that finished, or functional specs a host asked it to check. */
type SentinelWork = { pulse: Job } | { check: SentinelCheck };

/** One conversation at a time, from launch readiness to settlement or closure. */
export function sentinelWork(options: CoreOptions, roster: Roster, core: Core, freshConversation: (chat: ChatState) => Promise<void>) {
  const { cwd } = options;
  const { chats, changed } = roster;
  /** The checks hosts asked for this session, by id: what a notice or a conclusion about one is about. */
  const checks = new Map<string, SentinelCheck>();
  /** The work the sentinel's conversation is on, from its brief until its agent is done - `concluded` once it said so. */
  let checking: Checking | undefined;
  const { toSentinel, takeWork, nextWork, drain } = sentinelQueue(chats, () => pause.active(), begin, sentinelMessage);
  const briefs = sentinelBriefs(options, roster, freshConversation, {
    refuse,
    sentinelMessage,
    setChecking(work) {
      checking = work === undefined ? undefined : { work };
    },
  });
  const pause = launchPause(options, roster, {
    checking: () => checking,
    toSentinel,
    refuse,
  });
  return {
    toSentinel,
    takeWork,
    checks,
    unchecked,
    pauseFor: pause.pauseFor,
    current: () => checking?.work,
    conclude(conclusion: Conclusion) {
      // The sentinel's work concluded: a launch from now on does not pause it - it is only saying so.
      const work = checking?.work;
      if (work !== undefined && ("pulse" in work ? conclusion.job === work.pulse.id : conclusion.check === work.check.id))
        checking = { ...checking!, concluded: true };
    },
    settled(chat: ChatState) {
      if (!pause.active()) {
        checking = undefined;
        toSentinel(() => nextWork(chat));
      }
    },
    closed() {
      checking = undefined;
      pause.clear();
      // A check a host asked for ends all the same: it is told it was not done.
      for (const work of drain()) if ("check" in work) unchecked(work.check, "the sentinel was closed before it got to it");
    },
  };
  /** A check that will not be done, told as a conclusion of turri's own - the host waits for one. */
  function unchecked(check: SentinelCheck, why: string): void {
    core().concluded({ check: check.id, module: check.module, verdict: "unchecked", summary: `Not checked: ${why}.` });
  }

  function sentinelMessage(message: string, level: "warning" | "error"): void {
    core().notify(message, level);
  }

  function begin(sentinel: ChatState, work: SentinelWork): Promise<void> {
    const { check, checkSpecs } = briefs;
    return "pulse" in work ? check(sentinel, work.pulse) : checkSpecs(sentinel, work.check);
  }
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
    if ("pulse" in work) core().notify(`The sentinel cannot check pulse ${work.pulse.id}: ${why}`, "error");
    core().concluded({
      ...("pulse" in work ? { job: work.pulse.id } : { check: work.check.id }),
      ...(module !== undefined ? { module } : {}),
      verdict: "unchecked",
      summary: `Not checked: ${why}`,
    });
    checking = undefined;
    changed();
    await nextWork(sentinel);
  }
}
/** The codebase a piece of the sentinel's work is tested in: the pulse's, or the check's module's. */
const codebaseOf = (work: SentinelWork): string | undefined => ("pulse" in work ? work.pulse.module : work.check.module);

type Refuse = (sentinel: ChatState, work: SentinelWork, why: string) => Promise<void>;
function sentinelBriefs(
  options: CoreOptions,
  roster: Roster,
  freshConversation: (chat: ChatState) => Promise<void>,
  actions: { refuse: Refuse; sentinelMessage: (message: string, level: "warning") => void; setChecking: (work?: SentinelWork) => void },
) {
  const { cwd } = options;
  const { shown, chats, personFacing, titleFor, changed } = roster;
  const { refuse, sentinelMessage, setChecking } = actions;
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
    setChecking({ check });
    inChat(sentinel.scope, () => record({ kind: "sentinel.checking", module: check.module, check: check.id }, { project: cwd }));
    const session = sentinel.session;
    if (session !== undefined && (session.messages.length > 0 || session.isStreaming)) await freshConversation(sentinel);
    if (sentinel.id !== shown()) sentinel.unread = true;
    const where = personFacing();
    try {
      await sentinel.instance!.briefCheck(check, where !== undefined ? { focused: titleFor(where) } : {});
    } catch (error) {
      sentinelMessage(`The sentinel could not be told of check ${check.id}: ${error instanceof Error ? error.message : String(error)}`, "warning");
      setChecking();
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
    setChecking({ pulse: job });
    const module = job.module;
    inChat(sentinel.scope, () => record({ kind: "sentinel.checking", ...(module !== undefined ? { module } : {}) }, { project: cwd, job: job.id }));
    const session = sentinel.session;
    if (session !== undefined && (session.messages.length > 0 || session.isStreaming)) await freshConversation(sentinel);
    if (sentinel.id !== shown()) sentinel.unread = true;
    const asked = chats.find((chat) => chat.id === job.chat && chat.role !== SENTINEL && chat.instance !== undefined);
    const where = personFacing(asked);
    try {
      await sentinel.instance!.brief(job, {
        ...(asked !== undefined ? { asked: titleFor(asked) } : {}),
        ...(where !== undefined ? { focused: titleFor(where) } : {}),
      });
    } catch (error) {
      sentinelMessage(`The sentinel could not be told of ${job.id}: ${error instanceof Error ? error.message : String(error)}`, "warning");
      setChecking();
    }
    changed();
  }
  return { check, checkSpecs };
}

type Checking = { work: SentinelWork; concluded?: true };
function launchPause(
  options: CoreOptions,
  roster: Roster,
  actions: {
    checking: () => Checking | undefined;
    toSentinel: ReturnType<typeof sentinelQueue>["toSentinel"];
    refuse: Refuse;
  },
) {
  const { cwd } = options;
  const { sentinelChat, changed, chats } = roster;
  const { checking, toSentinel, refuse } = actions;
  /** Its check paused while its codebase is launched again: carried on once the codebase's launches are settled. */
  let paused: Checking | undefined;

  /**
   * A launch started that replaces what runs of a codebase the sentinel checks a pulse or a check of - its own, or one
   * below it in its chain - or what a launch started was stopped for another's: its turn stopped - its conversation kept
   * - until the codebase's launches are settled, then carried on in the launch that holds it.
   */
  function pauseFor(launch: Launch, codebases: string[]): void {
    const sentinel = sentinelChat();
    const now = checking();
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
  return {
    pauseFor,
    active: () => paused !== undefined,
    clear() {
      paused = undefined;
    },
  };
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
