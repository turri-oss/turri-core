import { resolve, join } from "node:path";
import type { BeforeAgentStartEvent, ExtensionAPI, ExtensionContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { applyBedrockRegion } from "../models/index.ts";
import { createSubagentRegistry, subagentTool } from "../capture/index.ts";
import { askUserVia, chatAskUserTool, NO_USER_ANSWER, type Exchange } from "./chat-ask.ts";
import { registerCapture } from "./chat-commands-capture.ts";
import { tellLaunch, registerLaunch, registerSideQuestions } from "./chat-commands-side.ts";
import {
  asksOneByOne,
  COMMAND_OUTCOME,
  COMMAND_STARTED_REACTION,
  CONFORM_REFUSED_REACTION,
  CONFORM_STEPS_REACTION,
  echoCommand,
  fromWorkingDir,
  funcIdsNamedFirst,
  moduleNamedFirst,
  nextFrame,
  shownAfterCommand,
  toldAfterCommand,
  registerCheckPlain,
  registerRegenerate,
  registerDrift,
  registerBind,
} from "./chat-commands-work.ts";
import {
  chatRulesBlock,
  machineBlock,
  machineNeeds,
  parallelJobs,
  projectConfigBlock,
  turnOnConformance,
  withGlobalAgents,
  conversationIdentity,
  conversationSystemPrompt,
  NEW_PROJECT,
  CAPTURE_HINT,
  registerBranding,
} from "./chat-context.ts";
import {
  sendChatMessage,
  CAPTURE_MESSAGE,
  SPEC_CONFLICT_MESSAGE,
  SENTINEL_PULSE_MESSAGE,
  SENTINEL_CHECK_MESSAGE,
  SENTINEL_RESUME_MESSAGE,
  JOB_LANDED_MESSAGE,
  NOTICE_ANSWER_MESSAGE,
} from "./chat-entries.ts";
import { JOB_FINISHED_REACTION, pulseEndNote, announceJob, specConflictTask, registerJobTools } from "./chat-job-tools.ts";
import { type HarnessFollower, type NothingSent, nothingSent, followHarnessModel, outOfReachText } from "./chat-model.ts";
import { registerChatImages } from "./chat-images.ts";
import { supersededByTurri } from "./chat-skills.ts";
import {
  plannedLoop,
  captureOf,
  sessionLaunchesOf,
  sessionLoop,
  shownJobs,
  workLoops,
  launchModel,
  sessionLaunches,
  projectHooks,
  hosts,
  chatModelOf,
} from "./chat-state.ts";
import { createChats, scopedToChat } from "./chats.ts";
import type { TurriHost, TurriCore, ChatLink } from "./chat-contracts.ts";
import { type ClientInfo, setClient, onModelEvent, describeTurnIncident } from "../context/index.ts";
import { diagnoseFailure, describeDiagnosis, type ScriptFault, repairTestingScript } from "../healing/index.ts";
import { createSessionLaunches, runningLaunched, launchText, launchedDir, type Launch } from "../launch/index.ts";
import { ledgerWanted, startLedger } from "../ledger/index.ts";
import {
  formatModelChoice,
  modelOnly,
  projectModels,
  readProjectConfig,
  writeSetting,
  chatHarnessModel,
  conformanceBlock,
  conformanceTestsOnIn,
  configWriteRefusal,
  configEditGuard,
  isTestingScriptName,
} from "../project/index.ts";
import { formatPrompt, loadRules } from "../prompts/index.ts";
import { minimalChatBrief } from "../profiles/index.ts";
import { type Job, type JobRegistry, createJobRegistry, failureEvidence, describeModules, didNotPass, testingScriptChanged } from "../pulses/index.ts";
import {
  sweepOrphanedGroups,
  machineChange,
  machineChangeReason,
  writesPlain,
  runsBuiltCode,
  conversationWriting,
  conversationCommand,
  conversationSettled,
} from "../sandbox/index.ts";
import {
  sentinelSetting,
  sentinelStartNotice,
  keepGuidance,
  ignoredGuidance,
  SENTINEL,
  SENTINEL_TOOLS,
  sentinelBrief,
  type SentinelCheck,
  sentinelCheckBrief,
  checkedSpecs,
  specConflictNotice,
  landedNote,
  sentinelPrompt,
  pulseEndsBlock,
} from "../sentinel/index.ts";
import { type SkillCatalogue, discoverSkills, createCommandGate, chosenCommand, startPicked } from "../skills/index.ts";
import { PACKAGE_ROOT } from "../system/index.ts";
import {
  type AskUserIO,
  inheritThinkingLevel,
  inheritProviders,
  withCacheLifetimes,
  TOOLS_NOT_CLI,
  selfInvocation,
  askedForCommandLine,
  refusal,
  beginCapture,
} from "../agent/index.ts";
import { toldByWaitingCall } from "./loop-tools.ts";
import { type PulseCheckpoints, createPulseCheckpoints, checkpointDelivery } from "./pulse-checkpoint.ts";
import { registerSentinel, noticeDialogs } from "./sentinel-chat.ts";
import { emitSessionEvent } from "./events.ts";
import { createSessionSpending } from "./spending.ts";
import { setSurface } from "./surface.ts";
import { registerCultivate } from "./cultivate.ts";

export {
  asksOneByOne,
  askUserVia,
  chatAskUserTool,
  chatRulesBlock,
  COMMAND_OUTCOME,
  COMMAND_STARTED_REACTION,
  CONFORM_REFUSED_REACTION,
  CONFORM_STEPS_REACTION,
  echoCommand,
  fromWorkingDir,
  funcIdsNamedFirst,
  JOB_FINISHED_REACTION,
  machineBlock,
  machineNeeds,
  moduleNamedFirst,
  nextFrame,
  NO_USER_ANSWER,
  parallelJobs,
  plannedLoop,
  projectConfigBlock,
  pulseEndNote,
  sessionLaunchesOf,
  sessionLoop,
  shownAfterCommand,
  shownJobs,
  toldAfterCommand,
  turnOnConformance,
  withGlobalAgents,
  type Exchange,
  type TurriHost,
};

/** Whether the person has been told which of pi's skills turri left out: once a session, not once a chat. */
let leftOutSaid = false;

/**
 * A turri session: its job registry and work loop, the ledger, and its chats, each with turri's extension in it
 * (chats.ts). Every front end makes one through `createTurri` (session.ts); `persist`
 * records the open chats for `turri --continue`; `view` is what a front-end draws of it (view.ts) - none for a host.
 */
export function createTurriCore(
  host: TurriHost = {},
  options: {
    persist?: boolean;
    dialogs?: (chat: string) => AskUserIO | undefined;
    /** How the ledger records the run (`run.started`'s `mode`): the front end's word for it. Default: `unattended`. */
    mode?: string;
    /** Who runs turri: the front end's name and version, for the banner, the ledger and run reports. Default: the core. */
    client?: ClientInfo;
    /** This session is opened in the project a capture wrote: its summary, told in the first chat. */
    captured?: { summary: string };
    /**
     * A testing script a pulse stops on is repaired, and the pulse run again (regenerate/script-repair.ts): for a session
     * with no front end, where no sentinel and no chat would fix it.
     */
    repairsScripts?: boolean;
  } = {},
): TurriCore {
  setClient(options.client);
  const cwd = process.cwd();
  const mode = options.mode ?? "unattended";
  // The AWS region the project's Bedrock models need, before any model is called - a host has no shell to export it in.
  applyBedrockRegion(cwd);
  let core: TurriCore | undefined;
  let checkpoints: PulseCheckpoints | undefined;
  const { jobs, subagents } = sessionJobs(
    cwd,
    host,
    options.repairsScripts,
    () => core,
    () => checkpoints,
  );
  const launches = sessionLaunchTrack(cwd, jobs, host, () => core);
  sessionLaunches.set(jobs, launches);
  if (options.captured !== undefined) projectHooks.set(jobs, { captured: options.captured });
  let closeLedger: (() => void) | undefined;
  const spending = createSessionSpending();
  core = createChats({
    spending,
    onDispose: () => {
      checkpoints?.dispose();
      stopModelEvents();
      closeLedger?.();
      setClient(undefined);
    },
    cwd,
    launches,
    host,
    jobs,
    subagents,
    extension: (pi, link) => turriExtension(pi, core!, link),
    // A finished pulse goes to the sentinel when the project wants one - read as each pulse finishes - the person asked
    // first under `sentinel: ask`, and what they choose for the project written.
    sentinel: () => sentinelSetting(cwd),
    sentinelStart: (job) => sentinelStartNotice(job, cwd),
    setSentinel: (on) => void writeSetting(cwd, "sentinel", on),
    ignored: (notice) => keepGuidance(cwd, ignoredGuidance(notice)),
    ...(options.persist !== undefined ? { persist: options.persist } : {}),
    ...(options.dialogs !== undefined ? { dialogs: options.dialogs } : {}),
  });
  const session = core;
  checkpoints = sessionCheckpoints(session);
  hosts.set(jobs, host);
  // What the model is told of where the person watches the work, deep in the tools too: the host's surface, or the terminal.
  setSurface(jobs, host.surface);
  // What this session does, as facts, in the project's .turri/ledger - a pulse's own in its project. Said once, in the
  // chat shown, when it cannot be written.
  if (ledgerWanted()) {
    closeLedger = startLedger({
      mode,
      project: cwd,
      warn: (message) => session.notify(message, "warning"),
    });
  }
  // What a turri that was killed left running - its commands' process groups - stopped as this one starts.
  const orphans = sweepOrphanedGroups();
  if (orphans > 0) {
    emitSessionEvent(host, { type: "orphansStopped", count: orphans });
    // Said in the chat shown; a front end hears it as orphansStopped, not again as a notification.
    session.notify(`Stopped ${orphans} process group${orphans === 1 ? "" : "s"} a turri that was killed left running.`, "info", { notification: false });
  }
  const stopModelEvents = followModelEvents(session, spending);
  // Sub-agents think as hard as the chat that started them, not pi's default - and reach the providers its extensions
  // registered - a company's own gateway - which they load none of.
  inheritThinkingLevel(() => session.instanceInScope()?.thinkingLevel() as never);
  inheritProviders(() => session.instanceInScope()?.context()?.modelRegistry);
  return core;
}

function sessionJobs(
  cwd: string,
  host: TurriHost,
  repairsScripts: boolean | undefined,
  core: () => TurriCore | undefined,
  checkpoints: () => PulseCheckpoints | undefined,
) {
  // One activity light for every chat. Only plan changes need to read the plan; streaming job updates do not.
  let planning = false;
  const running = new Set<string>();
  const subagents = createSubagentRegistry({
    onChange: (subagent, final) => {
      updateActivity();
      host.onSubagentChange?.(subagent, final);
    },
  });
  const busy = () => planning || running.size > 0 || subagents.busy();
  const updateActivity = (job?: Job) => {
    const before = busy();
    if (!job)
      planning =
        workLoops
          .get(jobs)
          ?.loop.planned()
          .some((row) => row.planning !== undefined) ?? false;
    else if (job.status === "running" && (job.kind === "regenerate" || job.kind === "conformance")) running.add(job.id);
    else running.delete(job.id);
    if (busy() !== before) core()?.changed();
  };
  // Finished work is announced twice, to two audiences, because pi treats them differently - see ChatInstance.announce:
  // in the chat that asked for it, or the one shown when that is closed.
  const jobs: JobRegistry = createJobRegistry({
    // The planner can be at work before the registry has its first pulse.
    onNotify: () => {
      updateActivity();
      host.onPlanChange?.();
    },
    // A job that fails is run once more; failing again, it and every job behind it fail, and the
    // harness - which can read the skills, the rules, the code, the tests and turri itself -
    // works out why, and what has to be done.
    retries: 1,
    // Modules that share nothing build side by side - as many at once as the machine has room for.
    maxRunning: parallelJobs(cwd),
    diagnose: async (job, failures, jobLog) => {
      const diagnosis = await diagnoseFailure({
        job,
        failures,
        projectDir: cwd,
        harnessDir: PACKAGE_ROOT,
        jobLog,
        // The coding model the job ran on - its model alone: the diagnosis thinks as its role has it.
        model: formatModelChoice(modelOnly(job.model ?? formatModelChoice(projectModels(readProjectConfig(cwd)).coding))),
      });
      return diagnosis !== undefined ? describeDiagnosis(diagnosis) : undefined;
    },
    // With nobody to fix a testing script a pulse failed on - no front end, so no sentinel and no chat - an agent on the
    // main model looks at how it failed, fixes the script as the sentinel would where it is at fault, and the pulse runs
    // again. It is shown the failure with what the pulse's transcript holds of it: the failing run, the stages.
    ...(repairsScripts === true
      ? {
          repair: (job: Job, fault: ScriptFault, moduleDir?: string) =>
            repairTestingScript({
              job,
              fault: { ...fault, why: [fault.why.trim(), failureEvidence(job)].filter((part) => part !== "").join("\n\n") },
              projectDir: cwd,
              ...(moduleDir !== undefined ? { moduleDir } : {}),
              harnessDir: PACKAGE_ROOT,
              model: formatModelChoice(projectModels(readProjectConfig(cwd)).harness),
            }),
        }
      : {}),
    onChange: (job) => {
      updateActivity(job);
      checkpoints()?.watch(job);
      host.onJobChange?.(job);
    },
    onFinish: (job) => {
      updateActivity(job);
      checkpoints()?.stop(job.id);
      host.onJobChange?.(job);
      // Queued again as another job: that one says how it went.
      if (job.replacedBy !== undefined) return;
      core()?.jobFinished(job);
    },
  });
  return { jobs, subagents };
}

function sessionLaunchTrack(cwd: string, jobs: JobRegistry, host: TurriHost, core: () => TurriCore | undefined) {
  // The session's launches (docs/launch.md): a codebase's one at a time, the newest commit winning, on the coding model
  // of the codebase - and what the sentinel waits on of them.
  return createSessionLaunches({
    cwd,
    jobs,
    model: (plainFile) => launchModel(workLoops.get(jobs)?.from.ctx, plainFile),
    onChange: (launch) => {
      try {
        host.onLaunch?.(launch);
      } catch {
        /* a host that throws still has the launch in the track */
      }
      core()?.launchChanged(launch);
    },
    onOutput: (launch, text) => {
      try {
        host.onLaunchOutput?.(launch, text);
      } catch {
        /* a host that throws still has the launch run on */
      }
    },
  });
}

function sessionCheckpoints(session: TurriCore) {
  const { cwd } = session;
  return createPulseCheckpoints({
    cwd,
    active: () => session.canOpen && session.chats().some((chat) => chat.role !== SENTINEL),
    model: (job) => {
      const target = session.shownChat();
      const live = target?.instance?.context()?.model;
      if (live !== undefined) return `${live.provider}/${live.id}`;
      try {
        return formatModelChoice(projectModels(readProjectConfig(cwd, job.configModule)).harness);
      } catch {
        return undefined;
      }
    },
    deliver: (job, finding) => session.jobCheckpoint(job, finding),
  });
}

function followModelEvents(session: TurriCore, spending: ReturnType<typeof createSessionSpending>) {
  const { host } = session;
  // A pulse's provider failing and waited out, or a turn turri ended itself: said in the chat shown as it happens - the
  // job panel's activity holds it too, but scrolls by.
  return onModelEvent((event) => {
    const line = describeTurnIncident(event);
    if (line !== undefined) {
      emitSessionEvent(host, { type: "incident", event, text: line });
      // Said in the chat shown; a front end hears it as the incident, not again as a notification.
      session.notify(event.job !== undefined ? `${event.job}: ${line}` : line, "warning", { notification: false });
    }
    const cost = event.usage?.cost ?? 0;
    if (event.kind === "call" && event.job === undefined && cost > 0) {
      const total = spending.agent(event.role, cost);
      emitSessionEvent(host, { type: "agentCost", role: event.role, cost, total });
    }
  });
}

/** turri's stand-in for a model, one a session: its chats may share pi's registry, where it stays while any is on it. */
const standIns = new WeakMap<TurriCore, NothingSent>();

function standInOf(session: TurriCore): NothingSent {
  let standIn = standIns.get(session);
  if (standIn === undefined) standIns.set(session, (standIn = nothingSent()));
  return standIn;
}

function turriExtension(api: ExtensionAPI, session: TurriCore, link: ChatLink) {
  const pi = scopedToChat(api, link.scope);
  const { cwd, host, jobs } = session;
  // The session's sentinel: its own prompt and tools - the project to read, notices, its guidance - and nothing that
  // changes the project or starts work.
  const isSentinel = link.role === SENTINEL;
  const hostSentinelTools = isSentinel ? (host.sentinel?.tools ?? []) : [];
  const sentinelAllowed = new Set([...SENTINEL_TOOLS, ...hostSentinelTools.map((tool) => tool.name)]);
  // Its resume: the module brought up again on the session's work loop, as regenerate brings it up.
  const resumeModule = async (plainFile: string) => describeModules(await sessionLoop(session).bringUp(resolve(cwd, plainFile)));
  if (isSentinel) registerSentinel(pi, session, cwd, hostSentinelTools, sentinelAllowed, resumeModule);
  const dialogs = link.dialogs ?? host.dialogs;
  // turri's own skills, and the project's - .turri/skills, .agents/skills (skills.ts).
  const discoveredSkills = discoverSkills(PACKAGE_ROOT, cwd);

  // A person's chat runs on harness-model, and sends nothing to a model while that cannot be reached (chat-model.ts).
  const harness = isSentinel
    ? undefined
    : followHarnessModel({
        wanted: () => chatHarnessModel(cwd),
        pi,
        standIn: standInOf(session),
        setModel: (model) => pi.setModel(withCacheLifetimes(model)),
        setThinking: (level) => pi.setThinkingLevel(level as Parameters<typeof pi.setThinkingLevel>[0]),
        changed: (outOfReach) => emitSessionEvent(host, { type: "outOfReach", chat: link.id, outOfReach: outOfReach ?? null }),
      });

  const contextNow = connectChat(pi, session, link, harness);
  registerChatPrompt(pi, session, link.id, discoveredSkills, isSentinel ? hostSentinelTools : undefined);
  if (harness !== undefined) registerModelGuards(pi, harness, host, link.id);

  // The conversation's agent does not run turri again through its shell, unless the person
  // asked for the command line in the message it is answering.
  let lastUserMessage = "";
  /** While a skill runs in this chat: what passes the person's message to its agent. */
  let skillMessage: ((text: string) => void) | undefined;
  pi.on("input", (event) => {
    if (event.source !== "extension") lastUserMessage = event.text;
    // A skill running in this chat holds its agent for the whole run: what the person types meanwhile is for the
    // skill's agent. It stays queued here too, shown waiting, until that agent reads it - or, the run over first, this one.
    if (event.source === "interactive" && skillMessage !== undefined && !event.text.startsWith("/")) skillMessage(event.text);
    return { action: "continue" as const };
  });
  observeChatTools(pi, cwd, isSentinel, sentinelAllowed, () => lastUserMessage);
  registerTurnCapture(pi);

  registerBranding(pi, discoveredSkills);
  registerJobTools(pi, session);
  // The skills the person starts themselves - a project's, marked command-only: each has its command, and cultivate starts it only
  // once its command is typed, or picked among the options the conversation offers with ask_user.
  const gate = createCommandGate();
  // A skill picked is started at once, with what the person asked for: they never type its command after picking it.
  registerCheckPlain(pi, cwd, dialogs, (answer) => {
    const chosen = chosenCommand(answer, discoveredSkills.skills);
    if (chosen === undefined) return undefined;
    gate.typed(chosen);
    return startPicked(chosen, lastUserMessage);
  });
  registerRegenerate(pi, cwd, jobs);
  registerDrift(pi, cwd, jobs);
  registerBind(pi, cwd, jobs, (plainFile) => turnOnConformance(session, plainFile));
  registerLaunch(pi, cwd, jobs);
  registerSideQuestions(pi, cwd, jobs);
  // An existing codebase captured into ***plain by this chat's agent: the person starts it, never the agent.
  registerCapture(pi, session, link);
  // Sub-agents - on the chat's own model, with every ***plain rule - that read, run or write ***plain for a part of a
  // codebase, as the chat tasks them: a capture's writers, and any chat's.
  pi.registerTool(subagentTool({ cwd, model: chatModelOf, ...(session.subagents !== undefined ? { registry: session.subagents } : {}) }));

  registerCultivate(pi, session, link, {
    discoveredSkills,
    gate,
    contextNow,
    onMessage(tell) {
      skillMessage = tell;
    },
  });
}

function connectChat(pi: ExtensionAPI, session: TurriCore, link: ChatLink, harness: HarnessFollower | undefined) {
  const { jobs } = session;
  // The chat's context, as its tools and handlers were last given it: for its model and its providers.
  let lastContext: ExtensionContext | undefined;
  const contextNow = (): ExtensionContext | undefined => {
    try {
      void lastContext?.model;
      return lastContext;
    } catch {
      // Rebuilt by pi since - a /reload, a /fork: its new extension has the context now.
      return undefined;
    }
  };
  const { announce, landed } = pulseMessages(pi, session);
  const { brief, briefCheck, resume } = sentinelMessages(pi, session);
  // A launch this chat is to hear of ended: its agent told how it went, to tell the person.
  const launched = (launch: Launch) => tellLaunch(pi, jobs, launch);
  const notices = noticeDialogs(pi, session, link, contextNow);
  const pulseCheckpoints = checkpointDelivery(pi, link, contextNow, (id) => jobs.get(id));
  link.live({
    announce,
    landed,
    brief,
    briefCheck,
    resume,
    launched,
    notice: notices.put,
    noticeOver: notices.over,
    concluded: notices.concluded,
    pulseCheckpoint: pulseCheckpoints.put,
    act: (task) => {
      sendChatMessage(pi, { customType: NOTICE_ANSWER_MESSAGE, content: task, display: false }, { triggerTurn: true, deliverAs: "followUp" });
    },
    thinkingLevel: () => pi.getThinkingLevel(),
    context: contextNow,
    ...(harness !== undefined
      ? {
          onHarnessModel: async () => {
            const ctx = contextNow();
            if (ctx !== undefined) await harness.check(ctx);
          },
          outOfReach: harness.outOfReach,
        }
      : {}),
  });
  pi.on("session_start", async (_event, ctx) => {
    lastContext = ctx;
    await harness?.check(ctx);
  });
  pi.on("before_agent_start", (_event, ctx) => {
    lastContext = ctx;
  });
  registerChatImages(pi, (text) => session.notify(text, "warning"));
  return contextNow;
}

function registerChatPrompt(pi: ExtensionAPI, session: TurriCore, chat: string, discoveredSkills: SkillCatalogue, sentinelTools: ToolDefinition[] | undefined) {
  const { cwd, host } = session;
  // Only assemble the full reference for chats that use it. Reuse it until rules-off changes.
  let rulesKept: { off: string; block: string } | undefined;
  const rulesBlock = (off: string[] = []): string => {
    if (off.join(",") !== rulesKept?.off) rulesKept = { off: off.join(","), block: chatRulesBlock(loadRules(join(PACKAGE_ROOT, "genome", "rules"), off)) };
    return rulesKept.block;
  };
  // What the project's config.turri.yaml says, read afresh every turn: the agent answers from it, and
  // the tools default to it.
  // pi's skills that turri has already - its own and the project's, run with cultivate, and any about ***plain from
  // another tool - are left out of the list the conversation is offered (chat-skills.ts); the person is told once.
  const turriRuns = new Set(discoveredSkills.skills.map((skill) => skill.name));
  // What the modules need of this machine: worked out when a turn first asks, and after a turn when a memento changed - never
  // as the session starts, which a host would wait on, and never while a message waits to be sent once it is known.
  const machine = machineNeeds(cwd);
  pi.on("agent_settled", () => machine.refreshSoon());
  pi.on("before_agent_start", (event, ctx) => {
    withGlobalAgents(event.systemPromptOptions);
    const offered = event.systemPromptOptions.skills;
    const leftOut = offered.filter((skill) => supersededByTurri(skill, turriRuns));
    if (leftOut.length > 0) {
      event.systemPromptOptions.skills = offered.filter((skill) => !leftOut.includes(skill));
      if (!leftOutSaid && ctx.hasUI) {
        leftOutSaid = true;
        const names = leftOut.map((skill) => skill.name);
        ctx.ui.notify(
          `turri left out ${names.length} of pi's skills it has already - ${names.slice(0, 6).join(", ")}${names.length > 6 ? ", ..." : ""}: ` +
            "turri supplies the ***plain reference and runs its own skills with cultivate.",
          "info",
        );
      }
    }
    const config = readProjectConfig(cwd);
    if (sentinelTools !== undefined) {
      const prompt = [
        event.systemPrompt,
        sentinelPrompt(cwd, {
          extraTools: sentinelTools.map((tool) => tool.name),
          ...(host.sentinel?.surface !== undefined ? { surface: host.sentinel.surface } : {}),
        }),
        projectConfigBlock(cwd),
        rulesBlock(config.rulesOff),
      ].join("\n\n");
      return { systemPrompt: host.systemPrompt !== undefined ? host.systemPrompt(prompt, chat) : prompt };
    }
    const ends = pulseEndsBlock(session.sentinelOn(), host.pulseEndsShown === true);
    const conformance = conformanceTestsOnIn(cwd);
    if (config.experimental?.minimal && useRuleIndex(event, ctx)) {
      return { systemPrompt: conversationSystemPrompt(event.systemPrompt, host, [minimalChatBrief(config, conformance, host.surface), ends], chat) };
    }
    return {
      systemPrompt: conversationSystemPrompt(
        event.systemPrompt,
        host,
        [
          conversationIdentity(host.surface),
          TOOLS_NOT_CLI,
          config.experimental?.agentTesting ? formatPrompt("chat/new-project", { agentTesting: true }) : NEW_PROJECT,
          CAPTURE_HINT,
          ends,
          // Conformance tests - what they are, whether they are on here, and how they are turned on: every turn, read afresh.
          conformanceBlock(conformance, config.experimental?.agentTesting),
          projectConfigBlock(cwd),
          machineBlock(cwd, machine.now()),
          rulesBlock(config.rulesOff),
        ],
        chat,
      ),
    };
  });
}

/** Capture promises the full rules, including on the first turn before its brief enters the transcript. */
function useRuleIndex(event: BeforeAgentStartEvent, ctx: ExtensionContext): boolean {
  if (event.messageType === "custom" && event.message.customType === CAPTURE_MESSAGE) return false;
  const tools = event.systemPromptOptions.selectedTools;
  return tools.some((name) => name === "read" || name === "bash" || name === "powershell") && !captureOf(ctx, true);
}

function registerModelGuards(pi: ExtensionAPI, harness: HarnessFollower, host: TurriHost, chat: string) {
  // Nothing reaches a model from a chat that cannot be on harness-model: what is typed, a skill, a prompt template, what a
  // command sends - pi hears each as input after its commands run, which still do, and before anything is sent.
  pi.on("input", async (_event, ctx) => {
    await harness.check(ctx);
    const outOfReach = harness.outOfReach();
    if (outOfReach === undefined) return { action: "continue" as const };
    const text = outOfReachText(outOfReach);
    if (ctx.hasUI) ctx.ui.notify(text, "error");
    emitSessionEvent(host, { type: "notification", chat, text, level: "error" });
    return { action: "handled" as const };
  });
  // Nor a turn pi starts without input - a message a front end, a command or turri itself sends to start one: pi asks
  // nothing that could refuse it, so the chat is put on turri's stand-in before the turn's first request, which then
  // ends it saying why. Checked again here, as the config may have changed since the last turn.
  pi.on("before_agent_start", async (_event, ctx) => {
    await harness.check(ctx);
    const outOfReach = harness.outOfReach();
    if (outOfReach !== undefined) emitSessionEvent(host, { type: "notification", chat, text: outOfReachText(outOfReach), level: "error" });
    return undefined;
  });
  // turri's stand-in is among pi's models while a chat is on it: one the person puts on it is put back - it sends nothing.
  pi.on("model_select", async (event, ctx) => {
    if (!(await harness.selected(ctx, event.previousModel))) return;
    const on = ctx.model !== undefined ? `${ctx.model.provider}/${ctx.model.id}` : "the model it was on";
    const text = `turri/nothing-sent sends nothing - turri puts a chat on it only while harness-model cannot be reached - so this chat is back on ${on}.`;
    if (ctx.hasUI) ctx.ui.notify(text, "info");
    emitSessionEvent(host, { type: "notification", chat, text, level: "info" });
  });
  pi.on("session_shutdown", () => harness.closed());
}

function registerTurnCapture(pi: ExtensionAPI) {
  // A turn's own model calls happen inside pi's agent loop, outside any tool, so the
  // capture is bracketed around the turn itself. Without this, every model call writes
  // through the terminal the TUI is drawing on and strands a frame in the scrollback.
  let turnCapture: { end: () => string[] } | undefined;
  pi.on("agent_start", () => {
    turnCapture?.end();
    turnCapture = beginCapture();
  });
  const endTurnCapture = () => {
    turnCapture?.end();
    turnCapture = undefined;
  };
  pi.on("agent_end", endTurnCapture);
  pi.on("agent_settled", endTurnCapture);
}

function pulseMessages(pi: ExtensionAPI, session: TurriCore) {
  const { cwd, jobs, host } = session;
  // Finished work is announced twice, to two audiences, because pi treats them differently.
  // An entry is drawn the moment it is appended: the person sees the job end, now. The agent
  // gets the full report as a hidden message that starts a turn of its own - at once when it is
  // idle, else as soon as the turn it is in ends (a follow-up, never cutting into a reply or an
  // interview) - so it reacts to every job that ends without waiting for the person to speak:
  // does what the project's guidance says to do then (launch what was built, say), or says
  // what finished. In the chat that asked for the pulse, shown or not.
  const announce = (job: Job) => {
    announceJob(pi, job);
    // A pulse a call of this chat waits for is told in that call's reply: a turn of its own would say it again.
    if (toldByWaitingCall(jobs, job) && job.specConflict === undefined) return;
    // A memento that contradicts itself is the person's to settle, now: the agent is started on it.
    if (job.specConflict !== undefined) {
      sendChatMessage(
        pi,
        { customType: SPEC_CONFLICT_MESSAGE, content: specConflictTask(job.specConflict), display: false, details: { jobId: job.id } },
        { triggerTurn: true },
      );
      return;
    }
    let launching = false;
    try {
      launching = readProjectConfig(cwd, job.configModule).launchAfterPulse === true;
    } catch {
      /* a config that cannot be read launches nothing */
    }
    // A front end that shows the person the pulse's end itself: one that landed is told to the agent with no turn of its own.
    const quiet = host.pulseEndsShown === true && job.status === "succeeded" && !didNotPass(job);
    sendChatMessage(
      pi,
      {
        customType: "turri_job",
        content: pulseEndNote(job, { launching, quiet }),
        display: false,
        details: { jobId: job.id, status: job.status },
      },
      quiet ? { triggerTurn: false } : { triggerTurn: true, deliverAs: "followUp" },
    );
  };
  // A pulse ended, with the sentinel on: said in the chat. One that landed is told to its agent too, to tell the person
  // it landed and what the sentinel does with it - and nothing more: the pulse is the sentinel's. ***plain that
  // contradicts itself is put to the person at once, by turri itself, as the chat would have been started on it.
  const landed = (job: Job, options: { tell?: boolean } = {}) => {
    announceJob(pi, job);
    if (job.specConflict !== undefined) session.notice(specConflictNotice(job, specConflictTask(job.specConflict)));
    if (options.tell !== true || toldByWaitingCall(jobs, job)) return;
    // A front end that shows the person the pulse's end itself: the chat knows of it - in order, with no turn of its own.
    const shown = host.pulseEndsShown === true;
    let launching = false;
    try {
      launching = readProjectConfig(cwd, job.configModule).launchAfterPulse === true;
    } catch {
      /* a config that cannot be read launches nothing */
    }
    sendChatMessage(
      pi,
      { customType: JOB_LANDED_MESSAGE, content: landedNote(job, { shown, launching }), display: false, details: { jobId: job.id, status: job.status } },
      shown ? { triggerTurn: false } : { triggerTurn: true, deliverAs: "followUp" },
    );
  };
  return { announce, landed };
}

function sentinelMessages(pi: ExtensionAPI, session: TurriCore) {
  const { cwd, jobs } = session;
  // The sentinel's: what a pulse that ended is, told to its agent in a conversation of its own for the pulse. The hidden
  // message is the conversation's first entry - a host splits the sentinel's work by pulse on it - so the pulse's end is
  // not drawn above it here: the person's chat shows it. Told once what runs holds its commit (chats.ts readyFor).
  const brief = async (job: Job, context: { asked?: string; focused?: string }) => {
    const launch = sessionLaunches.get(jobs)?.forPulse(job) ?? { later: [], laterSpecs: [], running: [] };
    const content = sentinelBrief(job, {
      project: cwd,
      ...(context.asked !== undefined ? { asked: context.asked } : {}),
      ...(context.focused !== undefined ? { focused: context.focused } : {}),
      launch,
      reaction: JOB_FINISHED_REACTION,
    });
    sendChatMessage(pi, { customType: SENTINEL_PULSE_MESSAGE, content, display: false, details: { jobId: job.id, status: job.status } }, { triggerTurn: true });
  };
  // The sentinel's: functional specs a host asked it to check, in what is launched of the module - told, in a
  // conversation of its own for the check, its hidden first message `turri_sentinel_check`. It launches nothing.
  const briefCheck = async (check: SentinelCheck, context: { focused?: string }): Promise<void> => {
    const current = sessionLaunches.get(jobs)?.track.current(check.module);
    const commit = current?.short;
    const content = sentinelCheckBrief(check, {
      specs: checkedSpecs(check),
      running: runningLaunched(check.module),
      ...(commit !== undefined ? { commit } : {}),
      ...(current?.status === "failed" ? { failed: { id: current.id, ...(launchText(current) !== "" ? { summary: launchText(current) } : {}) } } : {}),
      ...(current !== undefined ? { dir: launchedDir(current) } : {}),
      ...(context.focused !== undefined ? { focused: context.focused } : {}),
    });
    sendChatMessage(
      pi,
      { customType: SENTINEL_CHECK_MESSAGE, content, display: false, details: { checkId: check.id, module: check.module, funcIds: check.funcIds } },
      { triggerTurn: true },
    );
  };
  // The sentinel's: its check carried on in the conversation it was in, once its codebase was launched again.
  const resume = async (work: { job: Job } | { check: SentinelCheck }): Promise<void> => {
    const launches = sessionLaunches.get(jobs);
    if (launches === undefined) return;
    const content = launches.resumeText(work);
    sendChatMessage(pi, { customType: SENTINEL_RESUME_MESSAGE, content, display: false }, { triggerTurn: true });
  };

  return { brief, briefCheck, resume };
}

function commandRefusal(command: string, toolName: string, isSentinel: boolean, lastUserMessage: string) {
  // turri changes nothing of the machine's - no install, no system setting - asked or not, through any tool that runs a
  // command: its own bash, and a host's - a terminal in its window. The person does that.

  const changes = machineChange(command);
  if (changes !== undefined) return { block: true, reason: machineChangeReason(changes) };
  // The sentinel's write and edit reach its tooling alone: a host's command does not write ***plain for it.
  const plain = isSentinel ? writesPlain(command) : undefined;
  if (plain !== undefined)
    return { block: true, reason: `${plain} is ***plain: the sentinel never changes it - put what it needs to the person with notify_person.` };
  // Nor does a host's terminal start the code in plain_modules for it: what it tests is what is launched.
  const built = isSentinel && toolName !== "bash" ? runsBuiltCode(command) : undefined;
  if (built !== undefined) {
    return {
      block: true,
      reason: `${built} is in plain_modules - the code a pulse may be writing, which nobody launched: the sentinel never runs it, nor starts a server of its own. Test what is launched, from where its brief says; a server that should run and does not is your finding.`,
    };
  }

  if (toolName === "bash") {
    const what = selfInvocation(command);
    if (what !== undefined && !askedForCommandLine(lastUserMessage)) return { block: true, reason: refusal(what) };
  }

  return undefined;
}

function observeChatTools(pi: ExtensionAPI, cwd: string, isSentinel: boolean, sentinelAllowed: ReadonlySet<string>, lastMessage: () => string) {
  pi.on("tool_call", (event) => {
    // The sentinel reads, and puts what it finds to the person: whatever else it calls is refused.
    if (isSentinel && !sentinelAllowed.has(event.toolName)) {
      return {
        block: true,
        reason: `${event.toolName} is not one of the sentinel's tools: it fixes the project's testing scripts and their config, and nothing else. Put what needs doing to the person with notify_person.`,
      };
    }
    const command = (event.input as { command?: unknown }).command;

    if (typeof command === "string") {
      const blocked = commandRefusal(command, event.toolName, isSentinel, lastMessage());
      if (blocked) return blocked;
    }
    // A config.turri*.yaml that parses is never written so it does not: read as empty, none of it would apply.
    const path = (event.input as { path?: unknown }).path;
    if (typeof path === "string" && path.trim() !== "") {
      const file = resolve(cwd, path.trim().replace(/^@/, ""));
      const content = (event.input as { content?: unknown }).content;
      if (event.toolName === "write" && typeof content === "string") {
        const broken = configWriteRefusal(file, content);
        if (broken !== undefined) return { block: true, reason: broken };
      }
      if (event.toolName === "edit") configEdits.set(event.toolCallId, configEditGuard(file));
    }
    markConversationWrite(event.toolCallId, event.toolName, event.input);
    return undefined;
  });
  // An edit's own result is known once it has run: one that left a config not parsing is put back, and said.
  const configEdits = new Map<string, () => string | undefined>();
  // What the conversation writes in the project while a pulse's agent runs a command is its own: the audit after that
  // command leaves it, rather than putting it back as the agent's (conversation-writes.ts).
  const conversationWrites = new Map<string, () => void>();
  const markConversationWrite = (id: string, tool: string, input: Record<string, unknown>) => {
    const path = typeof input.path === "string" ? input.path : undefined;
    if ((tool === "edit" || tool === "write") && path !== undefined) conversationWrites.set(id, conversationWriting([resolve(cwd, path)]));
    else if (tool === "bash" || tool === "powershell") conversationWrites.set(id, conversationCommand());
  };
  pi.on("tool_result", (event) => {
    // A testing script written or fixed here - by the person's chat or the sentinel's: what halted on it is looked at again.
    const written = event.input.path;
    if ((event.toolName === "write" || event.toolName === "edit") && !event.isError && typeof written === "string" && isTestingScriptName(written))
      testingScriptChanged();
    conversationWrites.get(event.toolCallId)?.();
    conversationWrites.delete(event.toolCallId);
    const broken = configEdits.get(event.toolCallId)?.();
    configEdits.delete(event.toolCallId);
    if (broken !== undefined) return { isError: true, content: [{ type: "text" as const, text: broken }] };
    return undefined;
  });
  const settleConversation = () => {
    for (const done of conversationWrites.values()) done();
    conversationWrites.clear();
    conversationSettled();
  };
  pi.on("agent_end", settleConversation);
}
