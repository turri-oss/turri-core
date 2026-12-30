import { resolve } from "node:path";
import {
  getAgentDir,
  type ExtensionFactory,
  type ExtensionAPI,
  DefaultResourceLoader,
  SessionManager,
  createAgentSession,
  type AgentSession,
} from "@earendil-works/pi-coding-agent";
import type { AskUserIO } from "../agent/index.ts";
import {
  type SessionEvent,
  type TurriHost,
  type TurriCore,
  createTurriCore,
  type ChatState,
  isChatEntry,
  interruptChat,
  sessionLoop,
  plannedLoop,
  haltLaunched,
  sessionLaunchesOf,
  ruleNames,
  givenValue,
  changeSetting,
  parallelJobs,
  settingCandidates,
  turnOnConformance,
  reachable,
} from "../chat/index.ts";
import { inChat } from "../context/index.ts";
import { runningLaunched, followLaunchedLogs, stopLaunched } from "../launch/index.ts";
import { onLedgerEvent } from "../ledger/index.ts";
import { LOADING_PROVIDERS } from "../models/index.ts";
import {
  TurriError,
  setConfigOverrides,
  readProjectConfig,
  isTurriError,
  lastRun,
  readSetting,
  settingOf,
  type ConfigOverrides,
  parseModelChoice,
} from "../project/index.ts";
import {
  type WorkRequest,
  type WorkRunOptions,
  type Job,
  runWork,
  projectStanding,
  earlierPulses,
  ledgerProjects,
  lookAhead,
  type PlannedPulse,
  nextPulses,
  stopJob,
} from "../pulses/index.ts";
import { prepareCheck } from "../sentinel/index.ts";
import { discoverSkills } from "../skills/index.ts";
import { PACKAGE_ROOT } from "../system/index.ts";
import type { Frontend, ManagedSessions, ExternalSessions, Turri, TurriOptions, TurriEvent, TurriEventMap, Chat, SessionOverrides } from "./contracts.ts";
import { listenerThrew, snapshot, placeOf, eventStream } from "./session-events.ts";
import { frontendDialogs, askYesNo } from "./dialogs.ts";
import { stepsOf, runSkillOutsideChats } from "./session-skills.ts";
import { watchProject } from "./session-watch.ts";

/**
 * turri's session: one project's chats, work, launches and sentinel, for any front end - a terminal, a desktop app, an
 * editor's extension - or none at all, for unattended work. What a front end does differently it says in `Frontend`;
 * what happens it hears as typed events; what it asks it asks of the session's methods. One session a process, in the
 * process's working folder: the project.
 */

/** The session open in this process, if one is. */
let current: Turri | undefined;

type Emit = (event: TurriEvent) => void;
type Sessions = ManagedSessions | ExternalSessions | undefined;
type Handles = ReturnType<typeof chatHandles>;

/** Open turri's session on the project in the process's working folder. One a process: a second throws `session-open`. */
export async function createTurri(options: TurriOptions = {}): Promise<Turri> {
  if (current !== undefined) throw new TurriError("session-open", "A turri session is open in this process already: dispose it first.");
  const { frontend, client, overrides, agentDir = getAgentDir(), captured } = options;

  const cwd = process.cwd();
  setConfigOverrides(cwd, sessionConfigOverrides(overrides));

  const { listeners, emit } = sessionListeners(options);
  let disposed = false;
  const closed = new AbortController();
  const { map, mapMoved } = watchProject(cwd, frontend, () => core, emit, closed.signal);

  // Where chats live: none without a front end, or with one that has none; else turri's own sessions, or the front end's.
  const given = frontend === undefined ? undefined : (frontend.sessions ?? { kind: "managed" as const });
  const sessions = given?.kind === "none" ? undefined : given;
  const ask = frontend?.ask;
  const dialogsFor = ask !== undefined ? (chat: string): AskUserIO => frontendDialogs(ask, chat) : undefined;
  const host = sessionHost(frontend, emit, mapMoved, () => core.spending());
  const core: TurriCore = createTurriCore(host, {
    // How the run is recorded in the ledger: in the front end's own word - the core cannot tell a terminal from an app.
    mode: client?.mode ?? (frontend !== undefined ? "frontend" : "unattended"),
    persist: options.persist ?? sessions !== undefined,
    ...(dialogsFor !== undefined ? { dialogs: dialogsFor } : {}),
    ...(client !== undefined ? { client } : {}),
    ...(captured !== undefined ? { captured } : {}),
    // Unattended: a testing script a pulse stops on has nobody else to fix it.
    repairsScripts: frontend === undefined,
  });
  const stopLedger = forwardLedger(cwd, emit);
  core.onChats(() => emit({ type: "chats", chats: core.chats() }));

  const extension = installChatDriver(core, options, sessions, agentDir, emit);
  const handles = chatHandles(core);
  const work = workStarter(cwd, core, handles.chatOrThrow, listeners, ask);

  const turri: Turri = {
    cwd,
    extension,
    ...subscriptions(listeners, closed),
    chats: sessionChats(cwd, core, handles.handle, sessions, frontend),
    work: sessionWork(cwd, core, map, work),
    subagents: {
      list: () => snapshot(core.subagents?.list() ?? []),
      get: (id) => {
        const found = core.subagents?.get(id);
        return found !== undefined ? snapshot(found) : undefined;
      },
      busy: () => core.subagents?.busy() === true,
    },
    launches: sessionLaunches(cwd, core, (listener) => turri.on("launchOutput", listener)),
    notices: {
      list: () => snapshot(core.notices()),
      answer: async (id, answer) => core.answer(id, answer),
    },
    sentinel: {
      check: (request) => core.check(() => prepareCheck(cwd, request)),
    },
    settings: sessionSettings(cwd, core, handles.stateOf),
    skills: {
      list: () => discoverSkills(PACKAGE_ROOT, cwd).skills.map((skill) => ({ name: skill.name, description: skill.description, steps: stepsOf(skill) })),
      run: (which, asked = {}) => runSkillOutsideChats(core, which, asked, ask, (progress) => emit({ type: "skillProgress", progress })),
    },
    spending: () => core.spending(),
    async dispose() {
      if (disposed) return;
      disposed = true;
      closed.abort();

      stopLedger();
      await core.dispose();
      await stopLaunched();
      setConfigOverrides(cwd, undefined);
      listeners.clear();
      if (current === turri) current = undefined;
    },
    [Symbol.asyncDispose]: () => turri.dispose(),
  };

  current = turri;
  return turri;
}

function sessionHost(frontend: TurriOptions["frontend"], emit: Emit, mapMoved: () => void, spending: TurriCore["spending"]): TurriHost {
  const fromCore = (event: SessionEvent) => {
    switch (event.type) {
      case "agentCost":
        return emit({ type: "spending", spending: spending() });
      default:
        return emit(event);
    }
  };
  return {
    onEvent: fromCore,
    onJobChange: (job) => {
      emit({
        type: "job",
        job: snapshot(job),
        final: job.replacedBy === undefined && (job.status === "succeeded" || job.status === "failed" || job.status === "stopped"),
      });
      mapMoved();
    },
    onSubagentChange: (subagent, final) => {
      emit({ type: "subagent", subagent: snapshot(subagent), final });
    },
    onPlanChange: () => {
      emit({ type: "plan" });
      mapMoved();
    },
    onLaunch: (launch) => emit({ type: "launch", launch: snapshot(launch) }),
    onLaunchOutput: (launch, text) => emit({ type: "launchOutput", launch: launch.id, codebase: launch.codebase, text }),
    onNotice: (notice) => emit({ type: "notice", notice: snapshot(notice) }),
    onNoticeOver: (notice) => emit({ type: "noticeOver", notice: snapshot(notice) }),
    onConcluded: ({ chat, ...conclusion }) => emit({ type: "concluded", chat, conclusion }),
    onChatSession: (chat) => emit({ type: "chatSession", chat }),
    ...(frontend?.surface !== undefined ? { surface: frontend.surface } : {}),
    ...(frontend?.systemPrompt !== undefined ? { systemPrompt: (prompt: string, chat: string) => frontend.systemPrompt!(prompt, { chat }) } : {}),
    ...(frontend?.sentinel !== undefined ? { sentinel: frontend.sentinel } : {}),
    pulseEndsShown: frontend?.shows?.pulseEnds === true,
    noticesShown: frontend?.shows?.notices === true,
    ...(frontend?.reveal !== undefined ? { reveal: frontend.reveal } : {}),
    ...(frontend?.openPiSettings !== undefined ? { openPiSettings: frontend.openPiSettings } : {}),
    ...(frontend?.signIn !== undefined ? { signIn: frontend.signIn } : {}),
  };
}

function forwardLedger(cwd: string, emit: Emit) {
  return onLedgerEvent((entry, project) => {
    if (resolve(project) !== cwd) return;
    if (entry.kind === "loop.renamed") emit({ type: "renamed", what: entry.what, from: entry.from, to: entry.to, spec: entry.spec });
    else if (entry.kind === "healer.failed") emit({ type: "failure", what: "healer", text: `${entry.healer}: ${entry.error}`, ...placeOf(entry) });
    else if (entry.kind === "provider.error") emit({ type: "failure", what: "provider", text: entry.error, transient: entry.transient, ...placeOf(entry) });
    else if (entry.kind === "history.failed") emit({ type: "failure", what: "history", text: `${entry.subject}: ${entry.said}`, ...placeOf(entry) });
    else if (entry.kind === "planner.failed") emit({ type: "failure", what: "planner", text: `${entry.step}: ${entry.error}`, ...placeOf(entry) });
  });
}

function subscriptions(listeners: Set<Emit>, closed: AbortController): Pick<Turri, "on" | "events"> {
  return {
    on(...args: unknown[]): () => void {
      const [first, second, third] = args;
      const listener =
        typeof first === "function"
          ? (first as (event: TurriEvent) => void)
          : (event: TurriEvent) => {
              if (event.type === first) (second as (event: TurriEvent) => void)(event);
            };
      const { signal } = ((typeof first === "function" ? second : third) ?? {}) as { signal?: AbortSignal };
      if (signal?.aborted === true) return () => {};
      listeners.add(listener);
      const off = () => listeners.delete(listener);
      signal?.addEventListener("abort", off, { once: true });
      return off;
    },
    events(options = {}) {
      return eventStream(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        options.signal,
        closed,
      );
    },
  };
}

function sessionChats(cwd: string, core: TurriCore, handle: Handles["handle"], sessions: Sessions, frontend: TurriOptions["frontend"]): Turri["chats"] {
  return {
    list: () => core.chats(),
    get: (id) => (core.session(id) !== undefined ? handle(id) : undefined),
    focused: () => core.shown(),
    focus: (id) => core.show(id),
    async open(asked = {}) {
      if (sessions === undefined)
        throw new TurriError(
          "no-chat",
          frontend === undefined ? "A session with no front end has no chats: open it with a frontend." : "This front end has no chats (sessions: none).",
        );
      try {
        const info = await core.open({
          ...(asked.sessionFile !== undefined ? { sessionFile: asked.sessionFile } : {}),
          ...(asked.title !== undefined ? { title: asked.title } : {}),
          ...(asked.focus === false ? { hidden: true } : {}),
        });
        return handle(info.id);
      } catch (error) {
        throw isTurriError(error)
          ? error
          : new TurriError(/the most there can be/.test(String(error)) ? "chat-limit" : "refused", error instanceof Error ? error.message : String(error), {
              cause: error,
            });
      }
    },
    adopt: (session) => handle(core.adopt(session).id),
    async restore(run = "last") {
      const saved = run === "last" ? lastRun(cwd) : run;
      if (saved === undefined) return [];
      const before = new Set(core.chats().map((chat) => chat.id));
      await core.restore(saved);
      return core
        .chats()
        .filter((chat) => !before.has(chat.id))
        .map((chat) => handle(chat.id));
    },
    close: (id) => core.close(id),
    onHarnessModel: () => core.onHarnessModel(),
  };
}

function workStarter(cwd: string, core: TurriCore, chatOrThrow: Handles["chatOrThrow"], listeners: Set<Emit>, ask: Frontend["ask"]) {
  return (kind: "regenerate" | "conform") => async (request: Partial<WorkRequest> & WorkRunOptions & { chat?: string }) => {
    const { chat, ...asked } = request;
    const plainFile = resolve(cwd, asked.plainFile ?? readProjectConfig(cwd).module ?? "");
    if (asked.plainFile === undefined && readProjectConfig(cwd).module === undefined)
      throw new TurriError("refused", "Name the module's .plain file: config.turri.yaml names no module.");
    // Each pulse's end, as the session's events tell it - for the run's report.
    const finished = new Set<(job: Job) => void>();
    const hear = (event: TurriEvent) => {
      if (event.type === "job" && event.final) for (const each of finished) each(event.job);
    };
    listeners.add(hear);
    const stop = () => void listeners.delete(hear);
    const start = () =>
      runWork(
        {
          loop: sessionLoop(core),
          jobs: core.jobs,
          onFinish: (listener) => (finished.add(listener), () => void finished.delete(listener)),
          ...(ask !== undefined ? { ask: (title: string, body: string) => askYesNo(ask, chat ?? core.shown(), title, body) } : {}),
        },
        kind,
        { ...asked, plainFile },
      );
    try {
      const run = chat !== undefined ? await inChat(chatOrThrow(chat).scope, start) : await start();
      return { planned: run.planned, done: run.done.finally(stop) };
    } catch (error) {
      stop();
      throw error;
    }
  };
}

function sessionWork(cwd: string, core: TurriCore, map: ReturnType<typeof watchProject>["map"], work: ReturnType<typeof workStarter>): Turri["work"] {
  return {
    status() {
      const loop = plannedLoop(core.jobs);
      const planned = loop?.planned() ?? [];
      const held = new Set(planned.filter((row) => row.lookedAhead).map((row) => row.module));
      const jobs = core.jobs.list().filter((each) => each.replacedBy === undefined);
      const busy =
        planned.some((row) => row.planning !== undefined) ||
        jobs.some((each) => each.status === "running" && (each.kind === "regenerate" || each.kind === "conformance"));
      return snapshot({ modules: (loop?.status() ?? []).map((row) => (held.has(row.module) ? { ...row, lookedAhead: true } : row)), jobs, planned, busy });
    },
    jobs: () => snapshot(core.jobs.list()),
    job: (id) => {
      const found = core.jobs.get(id);
      return found !== undefined ? snapshot(found) : undefined;
    },
    standing: (files) => projectStanding(cwd, { ...(files !== undefined ? { files } : {}), loop: plannedLoop(core.jobs) }),
    map(asked = {}) {
      if (asked.refresh === true) map.refresh();
      return map.read();
    },
    history(asked = {}) {
      return earlierPulses(ledgerProjects(cwd), new Set(core.jobs.list().map((each) => each.id)), asked.runs);
    },
    async lookAhead(plainFile) {
      const loop = sessionLoop(core);
      const statuses = await lookAhead(loop, resolve(cwd, plainFile));
      const next: PlannedPulse[] = [];
      for await (const pulse of nextPulses(loop, statuses)) next.push(pulse);
      return { statuses, next };
    },
    regenerate: work("regenerate"),
    conform: work("conform"),
    async halt(target) {
      if ("pulse" in target) return stopJob(core.jobs, target.pulse, target.reason, plannedLoop(core.jobs));
      return haltLaunched(target.launched, sessionLaunchesOf(core.jobs)?.track);
    },
  };
}

function sessionLaunches(cwd: string, core: TurriCore, subscribe: (listener: (event: TurriEventMap["launchOutput"]) => void) => () => void): Turri["launches"] {
  return {
    list: () => snapshot(sessionLaunchesOf(core.jobs)?.track.list() ?? []),
    running: () => runningLaunched(),
    async launch(plainFile, asked = {}) {
      const track = sessionLaunchesOf(core.jobs)?.track;
      const file = plainFile ?? readProjectConfig(cwd).module;
      if (file === undefined) throw new TurriError("refused", "Name the module's .plain file: config.turri.yaml names no module.");
      if (track === undefined) throw new TurriError("refused", "This session has no launch track.");
      if (asked.signal?.aborted === true) throw new TurriError("aborted", "The launch was stopped before it was asked for.");
      let request: ReturnType<typeof track.request>;
      try {
        request = track.request({
          plainFile: resolve(cwd, file),
          cause: asked.chat !== undefined ? { chat: asked.chat } : {},
          ...(asked.guidance !== undefined ? { guidance: asked.guidance } : {}),
          ...(asked.inModule !== undefined ? { inModule: asked.inModule } : {}),
          ...(asked.again === true ? { again: true } : {}),
        });
      } catch (error) {
        throw new TurriError("refused", error instanceof Error ? error.message : String(error), { cause: error });
      }
      const { launch, already } = request;
      if (already) return snapshot(launch);
      // Its output, and the output of each launch that takes its place, to `onOutput` - until it ends.
      const ours = new Set([launch.id]);
      const follow = (id: string): void => void track.replaced(id).then((next) => (ours.add(next.id), follow(next.id)));
      follow(launch.id);
      const onOutput = asked.onOutput;
      const off =
        onOutput !== undefined
          ? subscribe((event) => {
              if (ours.has(event.launch)) onOutput(event.text);
            })
          : () => {};
      const stop = () => void track.stop(launch.codebase);
      asked.signal?.addEventListener("abort", stop, { once: true });
      try {
        return snapshot(await track.done(launch.id));
      } finally {
        off();
        asked.signal?.removeEventListener("abort", stop);
      }
    },
    followLogs: (onLine, asked = {}) => followLaunchedLogs(onLine, asked.signal !== undefined ? { signal: asked.signal } : {}),
  };
}

function sessionSettings(cwd: string, core: TurriCore, stateOf: Handles["stateOf"]): Turri["settings"] {
  /** The models of every provider signed in to, from a chat's own registry - the one shown, else any open. */
  function reachableModels(): string[] {
    for (const id of [core.shown(), ...core.chats().map((chat) => chat.id)]) {
      try {
        const context = id !== undefined ? stateOf(id)?.instance?.context() : undefined;
        if (context !== undefined) return reachable(context);
      } catch {
        /* a context let go: the next one */
      }
    }
    return [];
  }

  return {
    get: (key, asked = {}) => readSetting(cwd, key, asked),
    async set(key, value, asked = {}) {
      const setting = settingOf(key, ruleNames());
      if (setting === undefined) throw new TurriError("not-found", `There is no setting ${String(key)}.`);
      if (asked.global === true && asked.module !== undefined)
        throw new TurriError("refused", "module and global cannot be given together: a module's config file is a project's.");
      if (asked.module !== undefined && setting.projectOnly === true)
        throw new TurriError("refused", `${setting.key} is the whole project's: it is set in config.turri.yaml alone, never in a module's file.`);
      const known = reachableModels();
      const written = givenValue(cwd, setting, value, known.length > 0 ? (model) => known.includes(model) : undefined);
      return changeSetting(
        cwd,
        setting,
        written,
        asked.module,
        {
          harnessChanged: () => core.onHarnessModel(),
          parallelJobs: (count) => {
            const limit = count ?? parallelJobs(cwd);
            core.jobs.setMaxRunning(limit);
            return `Up to ${limit} pulse${limit === 1 ? "" : "s"} run at once now.`;
          },
        },
        { ...(asked.global === true ? { global: true } : {}) },
      );
    },
    choices(key, typed = "") {
      const setting = settingOf(key, ruleNames());
      if (setting === undefined) return [];
      return settingCandidates(setting, typed, { cwd, models: reachableModels });
    },
    turnOnConformanceTests: (plainFile) => turnOnConformance(core, plainFile),
  };
}

/** The session's overrides as the config's keys. */
function sessionConfigOverrides(overrides: SessionOverrides | undefined): ConfigOverrides | undefined {
  if (overrides === undefined) return undefined;
  const model = (modelId: string | undefined) => (modelId !== undefined ? parseModelChoice(modelId) : undefined);
  return {
    ...(overrides.harnessModel !== undefined ? { harnessModel: model(overrides.harnessModel) } : {}),
    ...(overrides.codingModel !== undefined ? { codingModel: model(overrides.codingModel) } : {}),
    ...(overrides.judgeModel !== undefined ? { judgeModel: model(overrides.judgeModel) } : {}),
    ...(overrides.review !== undefined ? { review: overrides.review } : {}),
    ...(overrides.mutationTesting !== undefined ? { mutationTesting: overrides.mutationTesting } : {}),
    ...(overrides.minimal !== undefined || overrides.agentTesting !== undefined || overrides.mementoSearch !== undefined
      ? {
          experimental: {
            ...(overrides.minimal !== undefined && { minimal: overrides.minimal }),
            ...(overrides.mementoSearch !== undefined && { mementoSearch: overrides.mementoSearch }),
            ...(overrides.agentTesting !== undefined && { agentTesting: overrides.agentTesting }),
          },
        }
      : {}),
    ...(overrides.debug !== undefined ? { debug: overrides.debug } : {}),
    ...(overrides.captureConformance !== undefined ? { captureConformance: overrides.captureConformance } : {}),
    ...(overrides.pulseMode !== undefined ? { pulseMode: overrides.pulseMode } : {}),
  };
}

function chatHandles(core: TurriCore) {
  const stateOf = (id: string): ChatState | undefined => {
    const session = core.session(id);
    return session !== undefined ? core.chatOfSession(session) : undefined;
  };
  const handle = (id: string): Chat => ({
    id,
    info() {
      const info = core.chats().find((chat) => chat.id === id);
      if (info === undefined) throw new TurriError("chat-closed", `The chat ${id} is closed.`);
      return info;
    },
    get session() {
      const session = core.session(id);
      if (session === undefined) throw new TurriError("chat-closed", `The chat ${id} is closed.`);
      return session;
    },
    entries: () => core.session(id)?.sessionManager.getBranch().filter(isChatEntry) ?? [],
    async stop() {
      const session = core.session(id);
      if (session === undefined) throw new TurriError("chat-closed", `The chat ${id} is closed.`);
      return interruptChat(session, { lastStop: 0, idle: () => "idle" as const }) === "stopped" ? "stopped" : "idle";
    },
    async decline() {
      const said = core.decline(id);
      if (said === "missing") throw new TurriError("chat-closed", `The chat ${id} is closed.`);
      return said;
    },
    outOfReach() {
      if (core.session(id) === undefined) throw new TurriError("chat-closed", `The chat ${id} is closed.`);
      const outOfReach = core.outOfReach(id);
      return outOfReach !== undefined ? snapshot(outOfReach) : undefined;
    },
  });
  const chatOrThrow = (id: string): ChatState => {
    const state = stateOf(id);
    if (state === undefined) throw new TurriError("not-found", `There is no chat ${id}.`);
    return state;
  };

  return { stateOf, handle, chatOrThrow };
}

function sessionListeners(options: TurriOptions) {
  // The events, to every listener in the order they came, each listener's throw kept from turri.
  const listeners = new Set<Emit>();
  if (options.onEvent !== undefined) listeners.add((event) => options.onEvent!(event));
  const emit = (event: TurriEvent) => {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch (error) {
        listenerThrew(error);
      }
    }
  };

  return { listeners, emit };
}

function installChatDriver(core: TurriCore, options: TurriOptions, sessions: Sessions, agentDir: string, emit: Emit) {
  const { frontend, sessionDir } = options;
  const { cwd } = core;
  // turri, and the front end's own extensions after it, for every chat - the same factory pi builds into its own sessions.
  const extensions = frontend?.extensions ?? [];
  const extension: ExtensionFactory = async (pi: ExtensionAPI) => {
    // Loaded only for a person's providers (installed-providers.ts): nothing of turri starts.
    if (process.env[LOADING_PROVIDERS] === "1") return;
    await core.extension(pi);
    for (const own of extensions) await own(pi);
  };

  if (sessions?.kind === "managed") {
    core.setDriver({
      async create(chat, sessionFile) {
        const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, extensionFactories: [core.extension, ...extensions] });
        await resourceLoader.reload();
        const sessionManager = sessionFile !== undefined ? SessionManager.open(sessionFile, sessionDir) : SessionManager.create(cwd, sessionDir);
        const { session } = await createAgentSession({ cwd, agentDir, resourceLoader, sessionManager });
        chat.session = session;
        follow(chat.id, session);
        try {
          await session.bindExtensions({ uiContext: sessions.ui?.(chat.id), mode: "tui" });
        } catch (error) {
          session.dispose();
          throw error;
        }
      },
      async dispose(chat) {
        const session = chat.session;
        if (session === undefined) return;
        try {
          await session.abort();
        } finally {
          session.dispose();
        }
      },
    });
  } else if (sessions?.kind === "external") {
    core.setDriver({
      async create(chat, sessionFile) {
        const session = await sessions.create({ chat: chat.id, ...(sessionFile !== undefined ? { sessionFile } : {}), persisted: options.persist ?? true });
        if (chat.instance === undefined)
          throw new TurriError(
            "extension-not-built",
            "The front end's session was made without turri's extension: build Turri.extension into it before create resolves.",
          );
        chat.session = session;
        follow(chat.id, session);
      },
      ...(sessions.show !== undefined
        ? {
            show: async (chat: ChatState) => {
              await sessions.show!(chat.id);
              core.showing(chat);
            },
          }
        : {}),
      async dispose(chat) {
        if (chat.session !== undefined) await sessions.release?.(chat.id, chat.session);
      },
    });
  }

  /** A chat's entries and messages, as each is appended or delivered. */
  function follow(chat: string, session: AgentSession): void {
    session.subscribe((event) => {
      // pi announces a custom entry as entry_appended but a delivered custom message as message_end.
      const entry =
        event.type === "entry_appended"
          ? event.entry
          : event.type === "message_end" && event.message.role === "custom"
            ? {
                type: "custom_message" as const,
                customType: event.message.customType,
                content: event.message.content,
                details: event.message.details,
                display: event.message.display,
              }
            : undefined;
      if (entry !== undefined && isChatEntry(entry)) emit({ type: "entry", chat, entry: snapshot(entry) });
    });
  }

  return extension;
}
