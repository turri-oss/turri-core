import { existsSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { applyBedrockRegion } from "../models/index.ts";
import { BACKGROUND_NOTE, doneLine, failedTask, ownChanges, runDetails, skillRunDelivery, startedText } from "./background-skills.ts";
import { skillRunStarted } from "./btw.ts";
import { createSubagentRegistry, subagentTool } from "../capture/index.ts";
import { asking, askUserVia, chatAskUserTool, conversationContext, hostDialogs, NO_USER_ANSWER, recordExchange, type Exchange } from "./chat-ask.ts";
import { registerCapture } from "./chat-commands-capture.ts";
import { askOnTheSide, registerLaunch, registerSideQuestions, tellLaunch } from "./chat-commands-side.ts";
import {
  asksOneByOne,
  COMMAND_OUTCOME,
  COMMAND_STARTED_REACTION,
  CONFORM_REFUSED_REACTION,
  CONFORM_STEPS_REACTION,
  conformTool,
  echoCommand,
  fromWorkingDir,
  funcIdsNamedFirst,
  moduleNamedFirst,
  nextFrame,
  registerBind,
  registerCheckPlain,
  registerDrift,
  registerRegenerate,
  shownAfterCommand,
  toldAfterCommand,
} from "./chat-commands-work.ts";
import {
  CAPTURE_HINT,
  chatRulesBlock,
  conversationSystemPrompt,
  machineBlock,
  machineNeeds,
  NEW_PROJECT,
  parallelJobs,
  projectConfigBlock,
  registerBranding,
  turnOnConformance,
  withGlobalAgents,
} from "./chat-context.ts";
import {
  appendChatEntry,
  framedForModel,
  JOB_LANDED_MESSAGE,
  NOTICE_ANSWER_MESSAGE,
  sendChatMessage,
  SENTINEL_CHECK_MESSAGE,
  SENTINEL_PULSE_MESSAGE,
  SENTINEL_RESUME_MESSAGE,
  SKILL_MESSAGE_ENTRY,
  SPEC_CONFLICT_MESSAGE,
} from "./chat-entries.ts";
import { announceJob, JOB_FINISHED_REACTION, pulseEndNote, registerJobTools, specConflictTask } from "./chat-job-tools.ts";
import { followHarnessModel, nothingSent, outOfReachText, type NothingSent } from "./chat-model.ts";
import { unqueue } from "./chat-queue.ts";
import { supersededByTurri } from "./chat-skills.ts";
import {
  backgroundSkillFor,
  backgroundSkillQueue,
  backgroundSkillRuns,
  chatModelOf,
  conversationModel,
  hosts,
  jobModel,
  launchModel,
  plannedLoop,
  projectHooks,
  sessionLaunches,
  sessionLaunchesOf,
  sessionLoop,
  shownJobs,
  skillCwd,
  workLoopFor,
  workLoops,
} from "./chat-state.ts";
import { createChats, scopedToChat, type ChatLink, type TurriCore, type TurriHost } from "./chats.ts";
import { describeTurnIncident, JobStoppedError, onModelEvent, setClient, type ClientInfo } from "../context/index.ts";
import { describeDiagnosis, diagnoseFailure, repairTestingScript, type ScriptFault } from "../healing/index.ts";
import { createSessionLaunches, launchedDir, launchText, runningLaunched, type Launch } from "../launch/index.ts";
import { ledgerWanted, startLedger } from "../ledger/index.ts";
import {
  chatHarnessModel,
  CONFIG_FILE,
  configEditGuard,
  configModuleFor,
  configWriteRefusal,
  CONFORMANCE_OFF_REFUSAL,
  conformanceBlock,
  conformanceTestsOnIn,
  isTestingScriptName,
  modelOnly,
  modelSpec,
  moduleConfigFile,
  moduleOfTestPlainFile,
  projectDirOf,
  projectModels,
  readProjectConfig,
  scriptKindOfSkill,
  skillRunDir,
  slashed,
  withConfigModule,
  writeSetting,
} from "../project/index.ts";
import { loadRules } from "../prompts/index.ts";
import {
  createJobRegistry,
  describeModules,
  didNotPass,
  failureEvidence,
  shouldWait,
  testingScriptChanged,
  writingScript,
  type Job,
  type JobRegistry,
} from "../pulses/index.ts";
import {
  conversationCommand,
  conversationSettled,
  conversationWriting,
  machineChange,
  machineChangeReason,
  runsBuiltCode,
  sweepOrphanedGroups,
  writesPlain,
} from "../sandbox/index.ts";
import {
  checkedSpecs,
  ignoredGuidance,
  keepGuidance,
  landedNote,
  pulseEndsBlock,
  SENTINEL,
  SENTINEL_TOOLS,
  sentinelBrief,
  sentinelCheckBrief,
  sentinelPrompt,
  sentinelSetting,
  sentinelStartNotice,
  specConflictNotice,
  type SentinelCheck,
} from "../sentinel/index.ts";
import {
  catalogueLine,
  chosenCommand,
  createCommandGate,
  describeGates,
  discoverSkills,
  interruptedRun,
  leftOutNote,
  runSkill,
  skillStatus,
  startedByCommandOnly,
  startPicked,
  type Reporter,
  type SkillMessages,
} from "../skills/index.ts";
import { PACKAGE_ROOT } from "../system/index.ts";
import {
  askedForCommandLine,
  beginCapture,
  captureConsole,
  changedFiles,
  createWebTools,
  describeCaptured,
  inheritProviders,
  inheritThinkingLevel,
  plainEditableFiles,
  refusal,
  selfInvocation,
  TOOLS_NOT_CLI,
  withCacheLifetimes,
  type AskUserIO,
} from "../agent/index.ts";
import { driftTool, haltTool, regenerateTool, toldByWaitingCall } from "./loop-tools.ts";
import { checkPlainTool } from "./parse-tool.ts";
import { checkpointDelivery, createPulseCheckpoints, type PulseCheckpoints } from "./pulse-checkpoint.ts";
import { noticeDialogs, registerSentinel } from "./sentinel-chat.ts";
import { emitSessionEvent, type SkillProgress } from "./events.ts";
import { createSessionSpending } from "./spending.ts";
import { setSurface } from "./surface.ts";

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
    if (busy() !== before) core?.changed();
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
        model: modelSpec(modelOnly(job.model ?? modelSpec(projectModels(readProjectConfig(cwd)).coding))),
      });
      return diagnosis !== undefined ? describeDiagnosis(diagnosis) : undefined;
    },
    // With nobody to fix a testing script a pulse failed on - no front end, so no sentinel and no chat - an agent on the
    // main model looks at how it failed, fixes the script as the sentinel would where it is at fault, and the pulse runs
    // again. It is shown the failure with what the pulse's transcript holds of it: the failing run, the stages.
    ...(options.repairsScripts === true
      ? {
          repair: (job: Job, fault: ScriptFault, moduleDir?: string) =>
            repairTestingScript({
              job,
              fault: { ...fault, why: [fault.why.trim(), failureEvidence(job)].filter((part) => part !== "").join("\n\n") },
              projectDir: cwd,
              ...(moduleDir !== undefined ? { moduleDir } : {}),
              harnessDir: PACKAGE_ROOT,
              model: modelSpec(projectModels(readProjectConfig(cwd)).harness),
            }),
        }
      : {}),
    onChange: (job) => {
      updateActivity(job);
      checkpoints?.watch(job);
      host.onJobChange?.(job);
    },
    onFinish: (job) => {
      updateActivity(job);
      checkpoints?.stop(job.id);
      host.onJobChange?.(job);
      // Queued again as another job: that one says how it went.
      if (job.replacedBy !== undefined) return;
      core?.jobFinished(job);
    },
  });
  let checkpoints: PulseCheckpoints | undefined;
  // The session's launches (docs/launch.md): a codebase's one at a time, the newest commit winning, on the coding model
  // of the codebase - and what the sentinel waits on of them.
  const launches = createSessionLaunches({
    cwd,
    jobs,
    model: (plainFile) => launchModel(workLoops.get(jobs)?.from.ctx, plainFile),
    onChange: (launch) => {
      try {
        host.onLaunch?.(launch);
      } catch {
        /* a host that throws still has the launch in the track */
      }
      core?.launchChanged(launch);
    },
    onOutput: (launch, text) => {
      try {
        host.onLaunchOutput?.(launch, text);
      } catch {
        /* a host that throws still has the launch run on */
      }
    },
  });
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
  checkpoints = createPulseCheckpoints({
    cwd,
    active: () => session.canOpen && session.chats().some((chat) => chat.role !== SENTINEL),
    model: (job) => {
      const target = session.shownChat();
      const live = target?.instance?.context()?.model;
      if (live !== undefined) return `${live.provider}/${live.id}`;
      try {
        return modelSpec(projectModels(readProjectConfig(cwd, job.configModule)).harness);
      } catch {
        return undefined;
      }
    },
    deliver: (job, finding) => session.jobCheckpoint(job, finding),
  });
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
  // A pulse's provider failing and waited out, or a turn turri ended itself: said in the chat shown as it happens - the
  // job panel's activity holds it too, but scrolls by.
  const stopModelEvents = onModelEvent((event) => {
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
  // Sub-agents think as hard as the chat that started them, not pi's default - and reach the providers its extensions
  // registered - a company's own gateway - which they load none of.
  inheritThinkingLevel(() => session.instanceInScope()?.thinkingLevel() as never);
  inheritProviders(() => session.instanceInScope()?.context()?.modelRegistry);
  return core;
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
    // A spec that contradicts itself is the person's to settle, now: the agent is started on it.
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
  // A launch this chat is to hear of ended: its agent told how it went, to tell the person.
  const launched = (launch: Launch) => tellLaunch(pi, jobs, launch);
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
  // turri's own messages framed as its notes, as the model reads them - never mistaken for the person's next message.
  pi.on("context", (event) => ({ messages: framedForModel(event.messages) }));

  // The ***plain rules go into the system prompt in full, every turn. The block is
  // identical each time, so it sits inside the cached prefix rather than invalidating it.
  // With them, the instruction to do turri's work with its tools rather than its command
  // line - enforced below, not only asked for.
  const rules = loadRules(join(PACKAGE_ROOT, "genome", "rules"), readProjectConfig(cwd).rulesOff ?? []);
  // Laid out again once rules-off changes - /settings changes it as turri runs - and the same block in between.
  let rulesKept = { off: (readProjectConfig(cwd).rulesOff ?? []).join(","), block: chatRulesBlock(rules) };
  const rulesBlock = (): string => {
    const off = readProjectConfig(cwd).rulesOff ?? [];
    if (off.join(",") !== rulesKept.off) rulesKept = { off: off.join(","), block: chatRulesBlock(loadRules(join(PACKAGE_ROOT, "genome", "rules"), off)) };
    return rulesKept.block;
  };
  // What the project's config.turri.yaml says, read afresh every turn: the agent answers from it, and
  // the tools default to it.
  // pi's skills that turri has already - its own and the project's, run with cultivate, and any about ***plain from
  // another tool - are left out of the list the conversation is offered (chat-skills.ts); the person is told once.
  const turriRuns = new Set(discoveredSkills.skills.map((skill) => skill.name));
  // What the modules need of this machine: worked out when a turn first asks, and after a turn when a spec changed - never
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
            "the ***plain reference is in its prompt, and it runs its own skills with cultivate.",
          "info",
        );
      }
    }
    if (isSentinel) {
      const prompt = [
        event.systemPrompt,
        sentinelPrompt(cwd, {
          extraTools: hostSentinelTools.map((tool) => tool.name),
          ...(host.sentinel?.surface !== undefined ? { surface: host.sentinel.surface } : {}),
        }),
        projectConfigBlock(cwd),
        rulesBlock(),
      ].join("\n\n");
      return { systemPrompt: host.systemPrompt !== undefined ? host.systemPrompt(prompt, link.id) : prompt };
    }
    return {
      systemPrompt: conversationSystemPrompt(
        event.systemPrompt,
        host,
        [
          TOOLS_NOT_CLI,
          NEW_PROJECT,
          CAPTURE_HINT,
          pulseEndsBlock(session.sentinelOn(), host.pulseEndsShown === true),
          // Conformance tests - what they are, whether they are on here, and how they are turned on: every turn, read afresh.
          conformanceBlock(conformanceTestsOnIn(cwd)),
          projectConfigBlock(cwd),
          machineBlock(cwd, machine.now()),
          rulesBlock(),
        ],
        link.id,
      ),
    };
  });

  // The conversation's agent does not run turri again through its shell, unless the person
  // asked for the command line in the message it is answering.
  let lastUserMessage = "";
  /** While a skill runs in this chat: what passes the person's message to its agent. */
  let skillMessage: ((text: string) => void) | undefined;
  // Nothing reaches a model from a chat that cannot be on harness-model: what is typed, a skill, a prompt template, what a
  // command sends - pi hears each as input after its commands run, which still do, and before anything is sent.
  if (harness !== undefined) {
    pi.on("input", async (_event, ctx) => {
      await harness.check(ctx);
      const outOfReach = harness.outOfReach();
      if (outOfReach === undefined) return { action: "continue" as const };
      const text = outOfReachText(outOfReach);
      if (ctx.hasUI) ctx.ui.notify(text, "error");
      emitSessionEvent(host, { type: "notification", chat: link.id, text, level: "error" });
      return { action: "handled" as const };
    });
    // Nor a turn pi starts without input - a message a front end, a command or turri itself sends to start one: pi asks
    // nothing that could refuse it, so the chat is put on turri's stand-in before the turn's first request, which then
    // ends it saying why. Checked again here, as the config may have changed since the last turn.
    pi.on("before_agent_start", async (_event, ctx) => {
      await harness.check(ctx);
      const outOfReach = harness.outOfReach();
      if (outOfReach !== undefined) emitSessionEvent(host, { type: "notification", chat: link.id, text: outOfReachText(outOfReach), level: "error" });
      return undefined;
    });
    // turri's stand-in is among pi's models while a chat is on it: one the person puts on it is put back - it sends nothing.
    pi.on("model_select", async (event, ctx) => {
      if (!(await harness.selected(ctx, event.previousModel))) return;
      const on = ctx.model !== undefined ? `${ctx.model.provider}/${ctx.model.id}` : "the model it was on";
      const text = `turri/nothing-sent sends nothing - turri puts a chat on it only while harness-model cannot be reached - so this chat is back on ${on}.`;
      if (ctx.hasUI) ctx.ui.notify(text, "info");
      emitSessionEvent(host, { type: "notification", chat: link.id, text, level: "info" });
    });
    pi.on("session_shutdown", () => harness.closed());
  }
  pi.on("input", (event) => {
    if (event.source !== "extension") lastUserMessage = event.text;
    // A skill running in this chat holds its agent for the whole run: what the person types meanwhile is for the
    // skill's agent. It stays queued here too, shown waiting, until that agent reads it - or, the run over first, this one.
    if (event.source === "interactive" && skillMessage !== undefined && !event.text.startsWith("/")) skillMessage(event.text);
    return { action: "continue" as const };
  });
  pi.on("tool_call", (event) => {
    // The sentinel reads, and puts what it finds to the person: whatever else it calls is refused.
    if (isSentinel && !sentinelAllowed.has(event.toolName)) {
      return {
        block: true,
        reason: `${event.toolName} is not one of the sentinel's tools: it fixes the project's testing scripts and their config, and nothing else. Put what needs doing to the person with notify_person.`,
      };
    }
    const command = (event.input as { command?: unknown }).command;
    // turri changes nothing of the machine's - no install, no system setting - asked or not, through any tool that runs a
    // command: its own bash, and a host's - a terminal in its window. The person does that.
    if (typeof command === "string") {
      const changes = machineChange(command);
      if (changes !== undefined) return { block: true, reason: machineChangeReason(changes) };
      // The sentinel's write and edit reach its tooling alone: a host's command does not write ***plain for it.
      const plain = isSentinel ? writesPlain(command) : undefined;
      if (plain !== undefined)
        return { block: true, reason: `${plain} is ***plain: the sentinel never changes it - put what it needs to the person with notify_person.` };
      // Nor does a host's terminal start the code in plain_modules for it: what it tests is what is launched.
      const built = isSentinel && event.toolName !== "bash" ? runsBuiltCode(command) : undefined;
      if (built !== undefined) {
        return {
          block: true,
          reason: `${built} is in plain_modules - the code a pulse may be writing, which nobody launched: the sentinel never runs it, nor starts a server of its own. Test what is launched, from where its brief says; a server that should run and does not is your finding.`,
        };
      }
    }
    if (event.toolName === "bash" && typeof command === "string") {
      const what = selfInvocation(command);
      if (what !== undefined && !askedForCommandLine(lastUserMessage)) return { block: true, reason: refusal(what) };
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

  const { skills } = discoveredSkills;
  if (skills.length === 0) return;

  const catalogue = skills.map(catalogueLine).join("\n");
  const pendingNote = leftOutNote(discoveredSkills);

  // The command puts what was typed in the chat, as the person's message, for the model to run it with what follows as
  // its context.
  for (const skill of skills.filter((s) => s.commandOnly)) {
    pi.registerCommand(skill.name, {
      description: `Start ${skill.name}${skill.steps.length > 1 ? ` - ${skill.steps.map((step) => step.name).join(" → ")}` : ""}: /${skill.name} [what you want]`,
      handler: async (args) => {
        gate.typed(skill.name);
        pi.sendUserMessage(`/${skill.name}${args.trim() !== "" ? ` ${args.trim()}` : ""}`, { deliverAs: "followUp" });
      },
    });
  }

  // A skill that runs in the background: started, and the turn goes on; its end comes back to this chat once it is idle.
  const skillRunEnds = skillRunDelivery(pi, link, contextNow);
  pi.on("session_shutdown", (event) => {
    if (event.reason !== "quit") return;
    for (const waiting of backgroundSkillQueue.values()) for (const run of waiting.splice(0)) run.drop();
    for (const controller of backgroundSkillRuns.values()) controller.abort();
  });
  const startInBackground = (
    skill: (typeof skills)[number],
    params: { context?: string },
    plainFile: string | undefined,
    ctx: ExtensionContext,
  ): { text: string; details: { background: true; started?: false } & ReturnType<typeof runDetails> } => {
    // A module of another project - a capture's - has its skill run there: what it writes is that project's.
    const where = skillCwd(cwd, plainFile);
    const key = `${where}\0${skill.name}`;
    const kind = scriptKindOfSkill(skill.name);
    const shown = plainFile !== undefined ? slashed(relative(cwd, plainFile)) || basename(plainFile) : undefined;
    if (backgroundSkillRuns.has(key)) {
      const waiting = backgroundSkillQueue.get(key) ?? [];
      const runningFor = backgroundSkillFor.get(key);
      // Another module's run waits its turn - its testing script counted as being written from now, so the modules that
      // need it wait for it rather than start with another's. The same module's, or one for none, is the run under way.
      if (plainFile === undefined || runningFor === undefined || runningFor === plainFile || waiting.some((run) => run.plainFile === plainFile)) {
        return {
          text: `${skill.name} is running in the background already; what it does comes back to this chat when it ends. Nothing new was started.`,
          details: { background: true, started: false },
        };
      }
      const configModule = configModuleFor(plainFile);
      const held =
        kind !== undefined ? writingScript({ project: projectDirOf(plainFile), kind, ...(configModule !== undefined ? { configModule } : {}) }) : () => {};
      waiting.push({
        plainFile,
        // Started before the hold is let go: the module is never seen with no script being written in between.
        start: () => {
          try {
            startInBackground(skill, params, plainFile, ctx);
          } catch (error) {
            const why = `did not start: ${error instanceof Error ? error.message : String(error)}`;
            skillRunEnds.put({
              skill: skill.name,
              ok: false,
              line: `${skill.name} ${why}.`,
              task: failedTask(skill.name, why, undefined, kind),
              ...runDetails(kind, shown),
            });
          } finally {
            held();
          }
        },
        drop: held,
      });
      backgroundSkillQueue.set(key, waiting);
      return {
        text: `${skill.name} is running in the background for ${slashed(relative(cwd, runningFor)) || basename(runningFor)}; the run for ${shown} starts once it ends, and what it does comes back to this chat then.${kind !== undefined ? ` Until it has written its ${kind === "unit" ? "unit testing script" : "conformance testing script"}, the modules that need it wait for it.` : ""} Do not start it again.`,
        details: { background: true, ...runDetails(kind, shown) },
      };
    }
    const model = skill.model === "coding" ? jobModel(ctx, undefined, plainFile) : conversationModel(ctx);
    const configModule = plainFile !== undefined ? configModuleFor(plainFile) : undefined;
    // While it writes a testing script, the modules that need it wait for it rather than fail for want of it.
    const written =
      kind !== undefined
        ? writingScript({ project: plainFile !== undefined ? projectDirOf(plainFile) : cwd, kind, ...(configModule !== undefined ? { configModule } : {}) })
        : () => {};
    const controller = new AbortController();
    backgroundSkillRuns.set(key, controller);
    backgroundSkillFor.set(key, plainFile);
    const context = [
      conversationContext(ctx, params.context),
      shown !== undefined
        ? `It is for ${shown}${configModule !== undefined ? `, built with ${moduleConfigFile(configModule)} over ${CONFIG_FILE}` : ""}.`
        : undefined,
      BACKGROUND_NOTE,
    ]
      .filter((part) => part !== undefined && part.trim() !== "")
      .join("\n\n");
    const filesBefore = plainEditableFiles(where);
    const writes = ["write", "edit", "bash"].some((tool) => skill.allowedTools.includes(tool));
    const quiet: Reporter = { step: () => {}, artifact: () => {}, gate: () => {}, judge: () => {}, outcome: () => {} };
    const about = runDetails(kind, shown);
    const end = (ended: { ok: true; changed: string[] } | { ok: false; why: string; output?: string }) =>
      skillRunEnds.put(
        ended.ok
          ? { skill: skill.name, ok: true, line: doneLine(skill.name, ended.changed, kind), ...about }
          : { skill: skill.name, ok: false, line: `${skill.name} ${ended.why}.`, task: failedTask(skill.name, ended.why, ended.output, kind), ...about },
      );
    void captureConsole(() =>
      withConfigModule(configModule, () =>
        runSkill({
          skillDir: skill.dir,
          signal: controller.signal,
          cwd: where,
          runDir: skillRunDir(where, skill.name),
          report: quiet,
          context,
          ...(model !== undefined ? { model } : {}),
          // Nobody is asked: a gate that cannot be satisfied stands.
          escalate: async () => false,
        }),
      ),
    )
      .then(({ result }) => {
        // Its own: the chat went on meanwhile, and what it wrote is not the run's.
        const changed = ownChanges(changedFiles(filesBefore, plainEditableFiles(where, filesBefore.keys())), kind);
        if (!result.ok) end({ ok: false, why: "stopped at a review gate, with no approved artifact", output: result.output });
        else if (writes && changed.length === 0) end({ ok: false, why: "ended having changed no file in the project", output: result.output });
        else end({ ok: true, changed });
      })
      .catch((error: unknown) => {
        // Stopped as turri quits: nobody is left to tell.
        if (error instanceof JobStoppedError) return;
        end({ ok: false, why: `failed: ${error instanceof Error ? error.message : String(error)}` });
      })
      .finally(() => {
        backgroundSkillRuns.delete(key);
        backgroundSkillFor.delete(key);
        // The next module's run, waiting its turn, starts before this one's hold is let go.
        backgroundSkillQueue.get(key)?.shift()?.start();
        written();
      });
    return {
      text: startedText(skill.name, {
        ...(model !== undefined ? { model } : {}),
        ...(shown !== undefined ? { plainFile: shown } : {}),
        ...(kind !== undefined ? { kind } : {}),
      }),
      details: { background: true, ...about },
    };
  };

  pi.registerTool({
    name: "cultivate",
    label: "Cultivate",
    description:
      "Execute one of this project's gated skills end to end. The skill's steps, review gates and " +
      "judges are enforced by the harness, so a gated skill's result has already passed review when it comes back; a skill " +
      "without gates is not reviewed. Every result says which files the run changed in the project.\n\n" +
      `Available skills:\n${catalogue}${pendingNote}`,
    promptSnippet: "cultivate: run a gated skill - its steps and review gates enforced by turri",
    promptGuidelines: [
      "When a request matches a skill listed in cultivate's description, call cultivate instead of doing the work yourself. Doing it by hand skips the review gates.",
      "A skill marked as started only by the person runs only from its command: a message that is its command - /<name> what they want - is the person starting it, and so is an option starting with it that they picked in your ask_user. Call cultivate for it at once, with what they said as context. Never call cultivate for one otherwise.",
      // pi lists .agents/skills among its own skills too: read and followed by hand, a skill's gates would be skipped.
      "A skill cultivate lists may also be among your own skills, from the project's .agents/skills: run it with cultivate all the same, never by reading its SKILL.md and following it.",
      "cultivate returns the reviewed artifact and a trace of every gate decision. Report the artifact to the user; do not rewrite it.",
      "A skill that runs in the background returns at once: go on with the turn, without waiting or telling the person to wait. Its end comes back to this chat by itself - a line when it did its work, a message to act on when it did not.",
      "If cultivate fails, say so and stop. Never carry out the skill's work yourself in the conversation - the gates and the judges are the point of running it, and an unreviewed hand-run silently drops them.",
      "Always pass `context` to cultivate, summarising what the user has already told you.",
    ],
    executionMode: "sequential",
    parameters: Type.Object({
      skill: Type.String({
        description: `Skill name. One of: ${skills.map((s) => s.name).join(", ")}`,
      }),
      context: Type.Optional(
        Type.String({
          description:
            "Everything the user has already told you that this skill would otherwise ask for - what " +
            "they are building, for whom, any decisions already made, names they have used. The skill " +
            "runs in its own session and cannot see this conversation, so whatever you leave out it " +
            "will ask again.",
        }),
      ),
      resume: Type.Optional(
        Type.Boolean({
          description:
            "Continue the run of this skill that was interrupted here - by a restart, a crash - from the step " +
            "it was in, with its session as it was. Use when the user wants to carry on where they left off.",
        }),
      ),
      fresh: Type.Optional(
        Type.Boolean({
          description: "Start a new run even though an interrupted one exists here, discarding it.",
        }),
      ),
      plainFile: Type.Optional(
        Type.String({
          description:
            "The module the skill's work is for - its .plain file, e.g. backend.plain: a testing script is written for that module, named in its config, " +
            "on its coding model. Omitted: the project's.",
        }),
      ),
    }),
    async execute(_id, params, signal, onUpdate, ctx) {
      const skill = skills.find((s) => s.name === params.skill);
      if (!skill) {
        return {
          content: [{ type: "text" as const, text: `Unknown skill '${params.skill}'. Available: ${skills.map((s) => s.name).join(", ")}` }],
          details: {},
        };
      }
      if (!gate.mayStart(skill)) return { content: [{ type: "text" as const, text: startedByCommandOnly(skill.name) }], details: { notStarted: true } };
      // The conformance testing script is for conformance tests: none is written while they are off.
      const plainFile = params.plainFile !== undefined && params.plainFile.trim() !== "" ? resolve(cwd, params.plainFile.trim()) : undefined;
      // A module of another project - a capture's - has its skill run there: what it writes is that project's.
      const where = skillCwd(cwd, plainFile);
      if (scriptKindOfSkill(skill.name) === "conformance" && !conformanceTestsOnIn(where)) {
        return {
          content: [{ type: "text" as const, text: `${skill.name} writes the conformance testing script, for conformance tests. ${CONFORMANCE_OFF_REFUSAL}` }],
          details: { notStarted: true },
        };
      }
      if (plainFile !== undefined && !existsSync(plainFile)) {
        return { content: [{ type: "text" as const, text: `There is no ${params.plainFile} here. Nothing was started.` }], details: { notStarted: true } };
      }

      // A skill that runs in the background, in a chat - where its end can come back to: started, and the turn goes on.
      if (skill.background && !shouldWait(ctx.mode, undefined)) {
        gate.started(skill.name);
        const started = startInBackground(skill, params, plainFile, ctx);
        return { content: [{ type: "text" as const, text: started.text }], details: started.details };
      }

      // A new run clears the run folder. An interrupted one is not thrown away by accident:
      // whether to pick it up or start over is the user's call.
      const runDir = skillRunDir(where, skill.name);
      const interrupted = interruptedRun(runDir, skill.name);
      if (interrupted !== undefined && params.resume !== true && params.fresh !== true) {
        return {
          content: [
            {
              type: "text" as const,
              text:
                `There is an interrupted run of ${skill.name} here${interrupted.step ? `, stopped in its ${interrupted.step} step` : ""} ` +
                `(last active ${interrupted.updatedAt}). Ask the user whether to continue it or start over, then call ` +
                "cultivate again with resume: true or fresh: true. Nothing has been started.",
            },
          ],
          details: { interrupted },
        };
      }

      // Its command is used up: started again later, it is typed again.
      gate.started(skill.name);
      // What the person said to it while it ran, its agent having read it: told to this chat's agent with the result.
      const heard: string[] = [];
      const messages: SkillMessages = {
        open: (tell) => {
          skillMessage = tell;
        },
        read: (text) => {
          heard.push(text);
          const session = link.session();
          // Read by the skill's agent, not this one: out of this chat's queue, and into its chat where it was read.
          void (session !== undefined ? unqueue(session, text) : Promise.resolve(false)).then((taken) => {
            if (taken) appendChatEntry(pi, SKILL_MESSAGE_ENTRY, { text, skill: skill.name });
          });
        },
      };
      const trace: string[] = [`skill: ${skill.name}`, ...describeGates(skill).map((l) => `  ${l}`)];
      // While it runs, what its agent is doing leads: pi shows a running tool's first lines, and the trace's first
      // lines are the gates, which say nothing about now. The result keeps the trace alone.
      const live = { started: Date.now(), step: "", stepStarted: Date.now(), recent: [] as string[], saying: "" };
      const show = () => {
        const elapsed = (since: number) => {
          const s = Math.round((Date.now() - since) / 1000);
          return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
        };
        const words = live.saying.replace(/\s+/g, " ").trim();
        const view = [
          `${skill.name}${live.step !== "" ? ` · ${live.step}, ${elapsed(live.stepStarted)}` : ""} · ${elapsed(live.started)} in all`,
          ...live.recent.map((line) => `  ${line}`),
          ...(words !== "" ? [`  says: ${words.length > 160 ? `…${words.slice(-159)}` : words}`] : []),
          "",
        ];
        onUpdate?.({ content: [{ type: "text" as const, text: [...view, ...trace].join("\n") }], details: {} });
      };
      const push = (line: string) => {
        trace.push(line);
        show();
      };
      const ticker = setInterval(show, 5000);
      ticker.unref?.();

      // Above the input, while it runs: every phase by name, the one it is in, and how far through - and under it, what that phase does.
      const phases = skill.steps.map((step) => step.name);
      const progressChanged = (progress: SkillProgress | null) => {
        emitSessionEvent(host, { type: "skillProgress", chat: link.id, progress });
      };

      const report: Reporter = {
        step: (name, attempt) => {
          const current = phases.indexOf(name);
          progressChanged({ skill: skill.name, phases, current, attempt, about: skill.steps[current]?.about });
          live.step = skillStatus(skill, name, attempt).slice(skill.name.length + 2);
          live.stepStarted = Date.now();
          push(`step ${name} (attempt ${attempt})`);
        },
        activity: (line) => {
          live.recent = [...live.recent, line].slice(-6);
          show();
        },
        said: (delta, fresh) => {
          live.saying = fresh ? "" : live.saying + delta;
          show();
        },
        artifact: (path, body) => push(`  ${path}: ${body.split("\n")[0]}${body.includes("\n") ? " ..." : ""}`),
        gate: (name, judges) => push(judges === 0 ? `gate ${name}: no artifact` : `gate ${name}: ${judges} judges`),
        livePass: (step, scope, findings) => push(`  review ${step}: ${scope} - ${findings === 0 ? "clean" : `${findings} to fix`}`),
        liveReview: (name, passes, findings) =>
          push(
            findings === 0
              ? `gate ${name}: reviewer read along in ${passes} passes, nothing outstanding`
              : `gate ${name}: ${findings} unresolved from the reviewer`,
          ),
        judge: (index, model, verdict, violations) => push(`  judge ${index + 1} (${model}): ${verdict}${violations ? ` (${violations} violations)` : ""}`),
        outcome: (name, decision, critique) => {
          push(`  ${decision} <- gate ${name}`);
          if (critique) for (const line of critique.split("\n")) push(`    ${line}`);
        },
      };

      // What the run changes in the project's ***plain - its specs, resources, scripts - is said with its result: a skill
      // that writes nothing is not taken for one that did its work. Only those: a launch or a running app changes other
      // files while it runs, and they are not its doing.
      const filesBefore = plainEditableFiles(where);
      // A side question asked while it runs is told what it has done so far.
      const ran_ = skillRunStarted({ skill: skill.name, dir: skill.dir, step: () => live.step, trace: () => [...trace], runDir });
      // A testing script being written - here to its end, in print mode - holds the modules it is for, as in the background:
      // a pulse started meanwhile, by a regenerate called beside it, would run against the script as it was.
      const kind = scriptKindOfSkill(skill.name);
      const configModule = plainFile !== undefined ? configModuleFor(plainFile) : undefined;
      const written =
        kind !== undefined
          ? writingScript({ project: plainFile !== undefined ? projectDirOf(plainFile) : cwd, kind, ...(configModule !== undefined ? { configModule } : {}) })
          : () => {};
      const ended = () => {
        written();
        ran_();
      };
      progressChanged({ skill: skill.name, phases, current: -1, attempt: 1 });
      const ran = await captureConsole(() =>
        runSkill({
          skillDir: skill.dir,
          // The chat's turn stopped - ctrl+c, esc - stops the run with it.
          signal,
          cwd: where,
          runDir,
          resume: params.resume === true && interrupted !== undefined,
          report,
          context: conversationContext(ctx, params.context),
          messages,
          askUser: askUserVia(
            ctx,
            (question, answer, said) => {
              // What the skill's agent said before asking stays in the run's record, not only in the dialog.
              for (const line of (said ?? "")
                .trim()
                .split("\n")
                .filter((line) => line.trim() !== ""))
                push(`  ${line}`);
              push(`  Q: ${question}`);
              push(`  A: ${answer}`);
              recordExchange(pi, { skill: skill.name, question, answer, ...(said !== undefined && said.trim() !== "" ? { said: said.trim() } : {}) });
            },
            (question) => askOnTheSide(pi, ctx, cwd, jobs, question),
            dialogs,
          ),
          model: skill.model === "coding" ? jobModel(ctx, undefined, plainFile) : conversationModel(ctx),
          // Renders queued by a step land in the same registry as everything else, so
          // pulses sees them without knowing a skill started them.
          // Asked per job as it is queued, so a model chosen mid-interview applies from then on.
          renderQueue: workLoopFor(jobs, cwd, ctx),
          // The person answers the skill's agent while it runs, so it can take "render these with ..." too.
          // parse too: a skill parses what it wrote with the same check the conversation has.
          sharedTools: [checkPlainTool(cwd), ...createWebTools()],
          // The conversation's own regenerate, drift, halt and conform, on its loop: a skill waits for nothing, and regenerates on the model chosen.
          loopTools: [
            regenerateTool({
              cwd,
              jobs,
              loop: () => workLoopFor(jobs, cwd, ctx),
              model: (_skill, plainFile, named) => jobModel(ctx, named, plainFile),
              wait: () => false,
            }),
            driftTool({ cwd, jobs, loop: () => workLoopFor(jobs, cwd, ctx) }),
            haltTool({
              jobs,
              workLoop: () => workLoops.get(jobs)?.loop,
              ...(sessionLaunches.get(jobs) !== undefined ? { launches: sessionLaunches.get(jobs)!.track } : {}),
            }),
            conformTool({
              cwd,
              jobs,
              loop: () => workLoopFor(jobs, cwd, ctx),
              model: (_skill, plainFile, named) => jobModel(ctx, named, plainFile),
              wait: () => false,
            }),
          ],
          // The escalation becomes a real dialog - the host's own, when it has them. Without one there is nobody to ask,
          // so the gate stands.
          escalate: async ({ question, critique }) => {
            if (dialogs !== undefined) {
              const through = "Let it through";
              // Declined, as any question in the host's dialogs can be: the gate stands.
              const asked = asking(signal);
              try {
                const answer = await hostDialogs(dialogs, asked.declining).select(
                  `Review gate: ${skill.name} - ${question}`,
                  [through, "Keep the gate"],
                  critique,
                );
                return !asked.declining.declined && answer === through;
              } finally {
                asked.done();
              }
            }
            if (!ctx.hasUI) {
              push("  no UI available for human review - gate stands");
              return false;
            }
            return ctx.ui.confirm(`Review gate: ${skill.name}`, `${critique}\n\n${question}`);
          },
        }),
      )
        .catch((error: unknown) => {
          if (!(error instanceof JobStoppedError)) throw error;
          return undefined;
        })
        .finally(() => {
          ended();
          clearInterval(ticker);
          progressChanged(null);
        });
      if (ran === undefined) {
        const text = [
          `${skill.name}: stopped by the person, in its ${live.step || "first"} step. It can be continued with resume: true.`,
          "",
          "<trace>",
          ...trace,
          "</trace>",
        ].join("\n");
        return { content: [{ type: "text" as const, text }], details: { stopped: true } };
      }
      const { result, output: captured } = ran;
      const noise = describeCaptured(captured);
      if (noise !== null) push(noise);

      const changes = changedFiles(filesBefore, plainEditableFiles(where, filesBefore.keys())).map((path) =>
        where === cwd ? path : slashed(relative(cwd, join(where, path))),
      );
      // A skill that only reads and reports - an analysis - changes nothing, and its result is its verdict.
      const writes = ["write", "edit", "bash"].some((tool) => skill.allowedTools.includes(tool));
      const changed =
        changes.length > 0
          ? `It changed ${changes.length} file${changes.length === 1 ? "" : "s"} in the project: ${changes.join(", ")}.`
          : writes
            ? "It changed no file in the project - whatever it said it wrote is not there. Say so to the user; do not report the work as done."
            : "It only reads: what it found is the artifact below.";
      // A skill that edits the specs with the file tools builds nothing: the change is the conversation's to render.
      // A test plain file is its module's: the module is what regenerate is called for, its scenarios' tests brought up with it.
      const specsChanged = changes.filter((path) => path.endsWith(".plain"));
      const named = specsChanged.map((path) => {
        const owner = moduleOfTestPlainFile(resolve(cwd, path));
        return owner === undefined
          ? path
          : `${path} (a test plain file of ${owner.plainFile !== undefined ? slashed(relative(cwd, owner.plainFile)) : owner.module})`;
      });
      const unrendered =
        specsChanged.length > 0
          ? `${named.join(", ")} changed, and nothing is regenerated from that yet: call regenerate for ${named.length === 1 ? "its module" : "their modules"}, and the code and its conformance tests are brought up to the spec.`
          : "";
      const gated = skill.steps.some((step) => step.gate !== undefined);
      const said =
        heard.length > 0
          ? ["", `While it ran, the person said to it - its agent read and acted on each:`, ...heard.map((text) => `- ${text.replace(/\s+/g, " ").trim()}`)]
          : [];
      const text = result.ok
        ? [
            gated
              ? `${skill.name}: passed all gates.`
              : `${skill.name}: finished. It has no review gates, so nothing checked its work: read what it changed before you report it.`,
            changed,
            ...(unrendered !== "" ? [unrendered] : []),
            ...said,
            "",
            "<artifact>",
            result.output,
            "</artifact>",
            "",
            "<trace>",
            ...trace,
            "</trace>",
          ].join("\n")
        : [`${skill.name}: stopped at a gate. No approved artifact.`, changed, ...said, "", "<trace>", ...trace, "</trace>"].join("\n");

      return { content: [{ type: "text" as const, text }], details: { ok: result.ok, artifacts: result.artifacts } };
    },
  });
}
