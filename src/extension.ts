import { moduleOfTestPlainFile, refuseTestPlainFile, testPlainFileRefusal } from "./test-plain-files.ts";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";
import { conversationCommand, conversationSettled, conversationWriting } from "./regenerate/conversation-writes.ts";
import { fileURLToPath } from "node:url";
import type { AgentSession, ExtensionAPI, ExtensionContext, ExtensionFactory, ModelRegistry } from "@earendil-works/pi-coding-agent";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { AGENT_ROLES, chatHarnessModel, CONFIG_FILE, configForSpec, globalAgentsFile, configOverrides, readConfigFile, configModuleFor, hasProjectConfig, LEGACY_CONFIG_FILE, projectConfigFile, moduleConfigFile, moduleConfigFileIn, configModuleOf, moduleConfigsOf, withConfigModule, modelOnly, modelSpec, projectModels, readProjectConfig, roleModel, splitModelSpec, configLines, configEditGuard, configWriteRefusal } from "./config.ts";
import { isWithin, modulesRoot, projectDirOf, skillRunDir, slashed } from "./regenerate/paths.ts";
import { buildIntoOf } from "./regenerate/place.ts";
import { sweepOrphanedGroups } from "./regenerate/shell.ts";
import { readScript, scriptAgainstMachine, stackOnMachine, toolchainsBlock } from "./stack.ts";
import { renderPrompt } from "./prompts.ts";
import { sandboxAvailable, sandboxSummary } from "./regenerate/os-sandbox.ts";
import { findTestScripts, isTestingScriptName, scriptKindOfSkill, testingScriptSkill } from "./regenerate/test-scripts.ts";
import { scriptsBeingWrittenIn, scriptsWritten, testingScriptChanged, writingScript } from "./regenerate/scripts-being-written.ts";
import { applyBedrockRegion } from "./bedrock-region.ts";
import { CONFORMANCE_OFF_REFUSAL, conformanceBlock, conformanceTestsOn, conformanceTestsOnIn, turnOnConformanceTests } from "./conformance-switch.ts";
import { BACKGROUND_NOTE, doneLine, failedTask, ownChanges, runDetails, skillRunDelivery, startedText, type SkillRunEnd } from "./background-skills.ts";
import { builtInto, captureBrief, captureCoverage, capturedText, captureRefusal, captureReportFile, captureStartedText, captureTarget, captureUnfinished, prepareCapture } from "./capture/capture.ts";
import { capturedCodebase, finishPiece } from "./capture/pieces.ts";
import { finishedProgress, keepProgress, progressText, reportProgress, startedProgress, type CaptureProgress } from "./capture/progress.ts";
import { createSubagentRegistry, listSubagents, subagentTool } from "./capture/subagent.ts";
import { createAskUserTool } from "./tools.ts";
import { planWork } from "./work.ts";
import { asksFromScratch, asksWholeChain, driftTool, endWait, fromWorkingDir, haltLaunched, haltTool, loopReply, startWait, toldByWaitingCall, MODEL_PARAM, regenerateTool, stopJob, WAIT_PARAM, whenBuildable, WORKING_DIR_PARAM } from "./loop-tools.ts";
import { createWebTools } from "./regenerate/web.ts";
import { describeGates, interruptedRun, runSkill, type SkillMessages } from "./genome.ts";
import { unqueue } from "./chat-queue.ts";
import type { Reporter } from "./graph.ts";
import { loadSkill, skillStatus, type Skill } from "./skill.ts";
import { runningLaunched, stopLaunched } from "./regenerate/launch.ts";
import { launchTool } from "./launch-tools.ts";
import { createSessionLaunches, launchedDir, launchedNote, replacedNote, type SessionLaunches } from "./launch-session.ts";
import { describeLaunchLine, launchText, type Launch } from "./launch-track.ts";
import { checkedSpecs } from "./sentinel-check.ts";
import { askedForCommandLine, refusal, selfInvocation, TOOLS_NOT_CLI } from "./self-invocation.ts";
import { CAPTURE_HINT, NEW_PROJECT } from "./new-project.ts";
import { describeResolution, resolveModel } from "./regenerate/model-names.ts";
import { checkModule } from "./module-check.ts";
import { formatCheckResults } from "./plain/check.ts";
import { checkPlainTool } from "./parse-tool.ts";
import { changedFiles, projectFiles } from "./plain-files.ts";
import { failureEvidence, whyFailed } from "./regenerate/diagnose-job.ts";
import { didNotLand } from "./regenerate/failure-reports.ts";
import { bringUpOrRegenerateAgain, conformanceRefusal, createWorkLoop, TestingStepsMissing, describeModules, isUpToDate, takeOutNote, type ModuleStatus, type PlannedPulse, type WorkLoop } from "./regenerate/loop.ts";
import { didNotPass, PANEL_KEY } from "./regenerate/job-panel.ts";
import { emitSessionEvent, type SkillProgress } from "./session-events.ts";
import { followHarnessModel, nothingSent, outOfReachText, type NothingSent } from "./chat-model.ts";
import { createSessionSpending } from "./session-spending.ts";
import { lookAhead } from "./preview.ts";
import { defaultMapFiles } from "./regenerate/spec-map.ts";
import {
  BANNER_ENTRY,
  appendChatEntry, framedForModel, sendChatMessage,
  COMMAND_OUTCOME,
  HISTORY_ENTRY,
  INTERVIEW_ENTRY,
  JOB_ENTRY,
  SIDE_ENTRY,
  SKILL_MESSAGE_ENTRY,
  SKILL_RUN_ENTRY,
  SPEC_CONFLICT_MESSAGE,
  SENTINEL_PULSE_MESSAGE,
  SENTINEL_CHECK_MESSAGE,
  SENTINEL_RESUME_MESSAGE,
  JOB_LANDED_MESSAGE,
  NOTICE_ANSWER_MESSAGE,
  LAUNCH_MESSAGE,
  CAPTURE_MESSAGE,
  CAPTURE_REPORT_MESSAGE,
  isChatEntryOf,
  type ChatMessageMap,
  type CommandOutcome,
  type Exchange,
  type JobAnnouncement,
} from "./chat-entries.ts";
import { describeDiagnosis, diagnoseFailure } from "./regenerate/diagnose.ts";
import { repairTestingScript, type ScriptFault } from "./regenerate/script-repair.ts";
import { HISTORY_DIR, historyLog } from "./regenerate/lineage.ts";
import { defaultBuildDir } from "./regenerate/paths.ts";
import { describeTurnIncident, describeUsage, JobStoppedError, onModelEvent, type SpecConflict } from "./regenerate/activity.ts";
import { ledgerWanted, recordChatInto, startLedger } from "./regenerate/ledger.ts";
import { describePastPulse, describeRuns, earlierPulses, ledgerProjects } from "./regenerate/ledger-view.ts";
import { doctorTool } from "./doctor-tool.ts";
import { describeSpecConflict } from "./regenerate/stop-report.ts";
import { inheritProviders, inheritThinkingLevel, withCacheLifetimes } from "./pi.ts";
import { LOADING_PROVIDERS } from "./installed-providers.ts";
import { machineChange, machineChangeReason, runsBuiltCode, writesPlain } from "./regenerate/command-check.ts";
import { beginCapture, captureConsole, describeCaptured } from "./quiet.ts";
import { loadRules, renderRulesBlock } from "./rules.ts";
import { givenWay, registerSettings, ruleNames, type LiveHooks } from "./settings.ts";
import { registerLogin } from "./login-command.ts";
import { writeSetting } from "./config-edit.ts";
import { describeStdlib } from "./stdlib.ts";
import { DECLINED, runAsk, type AskUser, type AskUserIO, type AskUserRequest, type DialogAsked } from "./ask.ts";
import { catalogueLine, chosenCommand, createCommandGate, startPicked, discoverSkills, leftOutNote, startedByCommandOnly, type SkillCatalogue } from "./skills.ts";
import { supersededByTurri } from "./chat-skills.ts";
import { conversationIdentity } from "./identity.ts";
import { setSurface, surfaceOf } from "./surface.ts";
import { createChats, scopedToChat, type ChatLink, type TurriCore, type TurriHost } from "./chats.ts";
import { ignoredGuidance, keepGuidance, landedNote, pulseEndsBlock, SENTINEL, SENTINEL_TOOLS, sentinelBrief, sentinelCheckBrief, sentinelPrompt, sentinelSetting, sentinelStartNotice, specConflictNotice, type SentinelCheck } from "./sentinel.ts";
import { noticeDialogs, registerSentinel } from "./sentinel-chat.ts";
import { checkpointDelivery, createPulseCheckpoints, type PulseCheckpoints } from "./pulse-checkpoint.ts";
import { currentChat } from "./chat-scope.ts";
import { clientIdentity, setClient, type ClientInfo } from "./client.ts";
import { answerSideQuestion, askWithAsides, BTW_HOW, runningSkill, skillRunStarted, skillSessionText, transcriptOf } from "./btw.ts";
import {
  createJobRegistry,
  defaultParallelJobs,
  describeJob,
  formatDuration,
  pulseName,
  shouldWait,
  STOPPED_ON_REQUEST,
  type Job,
  type JobOutcome,
  type JobRegistry,
} from "./regenerate/jobs.ts";

/**
 * Makes gated skills reachable from a conversation.
 *
 * The conversational agent keeps ordinary progressive disclosure - it reads the
 * skill descriptions and decides when one applies. What it does not get is the
 * choice of how to run it: `cultivate` hands the work to the graph, which owns
 * the steps, the gates and the judges. The agent asks for the skill; it does not
 * perform it.
 */
const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * Puts a skill step's question to the person, when there is one to ask.
 *
 * A skill runs inside one tool call, in its own session, so its dialogs are not
 * conversation turns and nothing it asks would otherwise reach the transcript. Every
 * exchange is therefore reported back, so the interview is visible while it happens and
 * survives in the tool's result afterwards.
 */
/**
 * What a question gets with nobody to answer it - print, json and rpc modes. What is the agent's to decide it decides; the
 * person's own files it leaves as they are, as it would have without their yes - a testing script it finds wrong is said,
 * not rewritten.
 */
export const NO_USER_ANSWER =
  "No user is available to answer. Decide yourself what is yours to decide - the ***plain you were asked to write, a choice the " +
  "***plain leaves open - and say in your report what you assumed. What you asked because it is the person's - their testing " +
  "scripts, their config, any file of theirs you would replace or delete - leave as it is: say what you would change and why, " +
  "and go on without it.";

export function askUserVia(
  ctx: ExtensionContext,
  onExchange: (question: string, answer: string, said?: string) => void,
  /** Given, "/btw ..." typed as an answer is a side question: answered with this, and the question asked again. */
  aside?: (question: string) => Promise<string>,
  /** The front end's own dialogs, the question put in them - else pi's own, in a chat with a screen. */
  dialogs?: AskUserIO,
): AskUser {
  return async (request) => {
    if (dialogs === undefined && !ctx.hasUI) {
      return NO_USER_ANSWER;
    }
    // Declined - ctrl+c at it, the host's decline, or the turn that asked it stopped: the dialog open is closed, no other is
    // opened, and it comes back as DECLINED.
    const { declining, decline, done } = asking(ctx.signal);
    if (dialogs === undefined) ctx.ui.setWorkingMessage("waiting for your answer");
    try {
      const io = dialogs !== undefined ? hostDialogs(dialogs, declining) : uiDialogs(ctx, declining);
      const asking: AskUser = (asked) => runAsk(asked, io);
      const bare: AskUserRequest = { ...request, said: undefined };
      const given = declining.declined ? DECLINED : aside !== undefined ? await askWithAsides(bare, asking, aside) : await asking(bare);
      const answer = declining.declined ? DECLINED : given;
      // Kept: what was shown with it, and what it said before it.
      onExchange(request.question, answer, [request.context, request.said].map((part) => part?.trim() ?? "").filter((part) => part !== "").join("\n\n") || undefined);
      return answer;
    } finally {
      done();
      if (dialogs === undefined) ctx.ui.setWorkingMessage();
    }
  };
}

/**
 * A question being asked, until `done`: declined by `decline` - ctrl+c at it - by the host (`Turri.decline`, through the
 * chat's `asking`) or by `turn` being stopped.
 */
/** A question being asked, as the dialog showing it is told it is declined. */
interface Declining {
  declined: boolean;
  /** Set by the dialog shown, so a stopped turn closes it. */
  close: (() => void) | undefined;
}

function asking(turn: AbortSignal | undefined): { declining: Declining; decline: () => void; done: () => void } {
  const declining: Declining = { declined: turn?.aborted === true, close: undefined };
  const decline = () => {
    declining.declined = true;
    declining.close?.();
  };
  turn?.addEventListener("abort", decline, { once: true });
  const open = currentChat()?.asking;
  open?.add(decline);
  return {
    declining,
    decline,
    done: () => {
      turn?.removeEventListener("abort", decline);
      open?.delete(decline);
    },
  };
}

/**
 * A host's dialogs, for a question that can be declined: the question over at once, its dialog told through its
 * `signal` - the host's to close.
 */
function hostDialogs(dialogs: AskUserIO, declining: Declining): AskUserIO {
  const until = (asked: (signal: AbortSignal) => Promise<string | undefined>) => {
    if (declining.declined) return Promise.resolve(undefined);
    const over = new AbortController();
    // Ready to close before the dialog opens: declined while it opens - the same tick - it closes all the same.
    const closed = new Promise<undefined>(
      (resolve) =>
        (declining.close = () => {
          over.abort();
          resolve(undefined);
        }),
    );
    return Promise.race([asked(over.signal), closed]);
  };
  return {
    select: (title, options, context, at) => until((signal) => dialogs.select(title, options, context, at, { signal })),
    input: (title, context) => until((signal) => dialogs.input(title, context, { signal })),
  };
}

/**
 * pi's own dialogs, for a chat with a screen that has neither a host's dialogs nor a view's: what to read put above the
 * question, as pi's select and input have no place of their own for it. Declined - or its asker's `signal` aborted - the
 * dialog open is closed and the question over at once; one declined already opens none.
 */
function uiDialogs(ctx: ExtensionContext, declining: Declining): AskUserIO {
  const until = (asked: DialogAsked | undefined, open: (signal: AbortSignal) => Promise<string | undefined>) => {
    if (declining.declined || asked?.signal.aborted === true) return Promise.resolve(undefined);
    const over = new AbortController();
    let close = () => {};
    return Promise.race([
      open(over.signal),
      new Promise<undefined>((resolve) => {
        close = () => {
          over.abort();
          resolve(undefined);
        };
        declining.close = close;
        asked?.signal.addEventListener("abort", close, { once: true });
      }),
    ]).finally(() => asked?.signal.removeEventListener("abort", close));
  };
  const titled = (title: string, context: string | undefined) => (context !== undefined && context.trim() !== "" ? `${context}\n\n${title}` : title);
  return {
    select: (title, options, context, _at, asked) => until(asked, (signal) => ctx.ui.select(titled(title, context), options, { signal })),
    input: (title, context, asked) => until(asked, (signal) => ctx.ui.input(titled(title, context), undefined, { signal })),
  };
}

/**
 * ask_user, for the conversation's agent too - the same dialog a skill's interview uses: options to
 * pick from, several at once, "Something else…" to type instead, "Chat about this" to talk it over in
 * the chat first - so a question with a handful of answers is picked, not typed.
 */
/**
 * ask_user, for the conversation. `afterAnswer` may add to what an answer tells the model - a skill the person picked,
 * to start at once.
 */
export function chatAskUserTool(dialogs?: AskUserIO, afterAnswer?: (answer: string) => string | undefined): ReturnType<typeof createAskUserTool> {
  let conversation: ExtensionContext | undefined;
  const tool = createAskUserTool(
    (request) => (conversation !== undefined ? askUserVia(conversation, () => {}, undefined, dialogs)(request) : Promise.resolve("No user is available to answer.")),
    undefined,
    undefined,
    undefined,
    "reply",
  );
  return {
    ...tool,
    promptGuidelines: [
      ...(tool.promptGuidelines ?? []),
      "When a question to the user has a handful of plausible answers - a choice, yes or no, which of these - ask it with ask_user rather than in your reply.",
    ],
    async execute(...args: Parameters<typeof tool.execute>) {
      conversation = args[4] as ExtensionContext;
      const result = await tool.execute(...args);
      const answer = result.details?.answer;
      const note = answer !== undefined && answer !== "" ? afterAnswer?.(answer) : undefined;
      return note !== undefined ? { ...result, content: [...result.content, { type: "text" as const, text: note }] } : result;
    },
  };
}

export type { TurriHost } from "./chats.ts";

/**
 * The conversation's system prompt for a turn of `chat`: pi's, turri's identity - with the front end's surface, when it
 * has one - and turri's blocks; then the front end's last word on it.
 */
function conversationSystemPrompt(base: string, host: TurriHost, blocks: string[], chat: string): string {
  const prompt = [base, conversationIdentity(host.surface), ...blocks].filter((part) => part !== "").join("\n\n");
  return host.systemPrompt !== undefined ? host.systemPrompt(prompt, chat) : prompt;
}

/**
 * The person's `~/.turri/AGENTS.md` put among a chat's context files - first, as pi's own global one is, read afresh
 * each turn so an edit reaches the next. pi renders them into the system prompt's project context.
 */
export function withGlobalAgents(options: { contextFiles?: Array<{ path: string; content: string }> }): void {
  const path = globalAgentsFile();
  let content: string;
  try {
    content = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return;
  }
  const files = options.contextFiles ?? [];
  if (files.some((file) => file.path === path)) return;
  options.contextFiles = [{ path, content }, ...files];
}

/** Whether the person has been told which of pi's skills turri left out: once a session, not once a chat. */
let leftOutSaid = false;

/** The host each session's jobs report to. */
const hosts = new WeakMap<JobRegistry, TurriHost>();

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
    if (!job) planning = workLoops.get(jobs)?.loop.planned().some((row) => row.planning !== undefined) ?? false;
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
    onDispose: () => { checkpoints?.dispose(); stopModelEvents(); closeLedger?.(); setClient(undefined); },
    cwd,
    launches,
    host,
    jobs,
    subagents,
    extension: (pi, link) => turriExtension(pi, core!, link, busy),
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


/**
 * The session's work loop, for a host to read: made with the first chat's context - the models it plans with - when no
 * chat has asked for work yet, or with the config's models when no chat is open.
 */
export function sessionLoop(session: TurriCore): WorkLoop {
  const known = workLoops.get(session.jobs)?.loop;
  if (known !== undefined) return known;
  const live: AgentSession | undefined = session.shownChat()?.session ?? session.chats().map((info) => session.session(info.id)).find((found) => found !== undefined);
  return workLoopFor(session.jobs, session.cwd, live?.extensionRunner.createContext());
}

/**
 * turri's extension, built into one chat of the session: its tools, commands and handlers run in the chat's scope -
 * its id on the pulses it asks for - on the session's job registry and work loop.
 */
/** turri's stand-in for a model, one a session: its chats may share pi's registry, where it stays while any is on it. */
const standIns = new WeakMap<TurriCore, NothingSent>();
function standInOf(session: TurriCore): NothingSent {
  let standIn = standIns.get(session);
  if (standIn === undefined) standIns.set(session, (standIn = nothingSent()));
  return standIn;
}

function turriExtension(api: ExtensionAPI, session: TurriCore, link: ChatLink, busy: () => boolean) {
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
      sendChatMessage(pi,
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
    sendChatMessage(pi,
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
    sendChatMessage(pi,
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
    sendChatMessage(pi,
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
      const prompt = [event.systemPrompt, sentinelPrompt(cwd, { extraTools: hostSentinelTools.map((tool) => tool.name), ...(host.sentinel?.surface !== undefined ? { surface: host.sentinel.surface } : {}) }), projectConfigBlock(cwd), rulesBlock()].join("\n\n");
      return { systemPrompt: host.systemPrompt !== undefined ? host.systemPrompt(prompt, link.id) : prompt };
    }
    return {
      systemPrompt: conversationSystemPrompt(event.systemPrompt, host, [
        TOOLS_NOT_CLI,
        NEW_PROJECT,
        CAPTURE_HINT,
        pulseEndsBlock(session.sentinelOn(), host.pulseEndsShown === true),
        // Conformance tests - what they are, whether they are on here, and how they are turned on: every turn, read afresh.
        conformanceBlock(conformanceTestsOnIn(cwd)),
        projectConfigBlock(cwd),
        machineBlock(cwd, machine.now()),
        rulesBlock(),
      ], link.id),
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
      return { block: true, reason: `${event.toolName} is not one of the sentinel's tools: it fixes the project's testing scripts and their config, and nothing else. Put what needs doing to the person with notify_person.` };
    }
    const command = (event.input as { command?: unknown }).command;
    // turri changes nothing of the machine's - no install, no system setting - asked or not, through any tool that runs a
    // command: its own bash, and a host's - a terminal in its window. The person does that.
    if (typeof command === "string") {
      const changes = machineChange(command);
      if (changes !== undefined) return { block: true, reason: machineChangeReason(changes) };
      // The sentinel's write and edit reach its tooling alone: a host's command does not write ***plain for it.
      const plain = isSentinel ? writesPlain(command) : undefined;
      if (plain !== undefined) return { block: true, reason: `${plain} is ***plain: the sentinel never changes it - put what it needs to the person with notify_person.` };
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
    markConversationWrite(event.toolCallId, event.toolName, event.input as Record<string, unknown>);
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
    if ((event.toolName === "write" || event.toolName === "edit") && !event.isError && typeof written === "string" && isTestingScriptName(written)) testingScriptChanged();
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
        return { text: `${skill.name} is running in the background already; what it does comes back to this chat when it ends. Nothing new was started.`, details: { background: true, started: false } };
      }
      const configModule = configModuleFor(plainFile);
      const held = kind !== undefined ? writingScript({ project: projectDirOf(plainFile), kind, ...(configModule !== undefined ? { configModule } : {}) }) : () => {};
      waiting.push({
        plainFile,
        // Started before the hold is let go: the module is never seen with no script being written in between.
        start: () => {
          try {
            startInBackground(skill, params, plainFile, ctx);
          } catch (error) {
            const why = `did not start: ${error instanceof Error ? error.message : String(error)}`;
            skillRunEnds.put({ skill: skill.name, ok: false, line: `${skill.name} ${why}.`, task: failedTask(skill.name, why, undefined, kind), ...runDetails(kind, shown) });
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
    const written = kind !== undefined ? writingScript({ project: plainFile !== undefined ? projectDirOf(plainFile) : cwd, kind, ...(configModule !== undefined ? { configModule } : {}) }) : () => {};
    const controller = new AbortController();
    backgroundSkillRuns.set(key, controller);
    backgroundSkillFor.set(key, plainFile);
    const context = [
      conversationContext(ctx, params.context),
      shown !== undefined ? `It is for ${shown}${configModule !== undefined ? `, built with ${moduleConfigFile(configModule)} over ${CONFIG_FILE}` : ""}.` : undefined,
      BACKGROUND_NOTE,
    ]
      .filter((part) => part !== undefined && part.trim() !== "")
      .join("\n\n");
    const filesBefore = projectFiles(where);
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
        const changed = ownChanges(changedFiles(filesBefore, projectFiles(where, filesBefore.keys())), kind);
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
      text: startedText(skill.name, { ...(model !== undefined ? { model } : {}), ...(shown !== undefined ? { plainFile: shown } : {}), ...(kind !== undefined ? { kind } : {}) }),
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
        livePass: (step, scope, findings) =>
          push(`  review ${step}: ${scope} - ${findings === 0 ? "clean" : `${findings} to fix`}`),
        liveReview: (name, passes, findings) =>
          push(
            findings === 0
              ? `gate ${name}: reviewer read along in ${passes} passes, nothing outstanding`
              : `gate ${name}: ${findings} unresolved from the reviewer`,
          ),
        judge: (index, model, verdict, violations) =>
          push(`  judge ${index + 1} (${model}): ${verdict}${violations ? ` (${violations} violations)` : ""}`),
        outcome: (name, decision, critique) => {
          push(`  ${decision} <- gate ${name}`);
          if (critique) for (const line of critique.split("\n")) push(`    ${line}`);
        },
      };

      // What the run changes in the project's ***plain - its specs, resources, scripts - is said with its result: a skill
      // that writes nothing is not taken for one that did its work. Only those: a launch or a running app changes other
      // files while it runs, and they are not its doing.
      const filesBefore = projectFiles(where);
      // A side question asked while it runs is told what it has done so far.
      const ran_ = skillRunStarted({ skill: skill.name, dir: skill.dir, step: () => live.step, trace: () => [...trace], runDir });
      // A testing script being written - here to its end, in print mode - holds the modules it is for, as in the background:
      // a pulse started meanwhile, by a regenerate called beside it, would run against the script as it was.
      const kind = scriptKindOfSkill(skill.name);
      const configModule = plainFile !== undefined ? configModuleFor(plainFile) : undefined;
      const written = kind !== undefined ? writingScript({ project: plainFile !== undefined ? projectDirOf(plainFile) : cwd, kind, ...(configModule !== undefined ? { configModule } : {}) }) : () => {};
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
        askUser: askUserVia(ctx, (question, answer, said) => {
          // What the skill's agent said before asking stays in the run's record, not only in the dialog.
          for (const line of (said ?? "").trim().split("\n").filter((line) => line.trim() !== "")) push(`  ${line}`);
          push(`  Q: ${question}`);
          push(`  A: ${answer}`);
          recordExchange(pi, { skill: skill.name, question, answer, ...(said !== undefined && said.trim() !== "" ? { said: said.trim() } : {}) });
        }, (question) => askOnTheSide(pi, ctx, cwd, jobs, question), dialogs),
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
          regenerateTool({ cwd, jobs, loop: () => workLoopFor(jobs, cwd, ctx), model: (_skill, plainFile, named) => jobModel(ctx, named, plainFile), wait: () => false }),
          driftTool({ cwd, jobs, loop: () => workLoopFor(jobs, cwd, ctx) }),
          haltTool({ jobs, workLoop: () => workLoops.get(jobs)?.loop, ...(sessionLaunches.get(jobs) !== undefined ? { launches: sessionLaunches.get(jobs)!.track } : {}) }),
          conformTool({ cwd, jobs, loop: () => workLoopFor(jobs, cwd, ctx), model: (_skill, plainFile, named) => jobModel(ctx, named, plainFile), wait: () => false }),
        ],
        // The escalation becomes a real dialog - the host's own, when it has them. Without one there is nobody to ask,
        // so the gate stands.
        escalate: async ({ question, critique }) => {
          if (dialogs !== undefined) {
            const through = "Let it through";
            // Declined, as any question in the host's dialogs can be: the gate stands.
            const asked = asking(signal);
            try {
              const answer = await hostDialogs(dialogs, asked.declining).select(`Review gate: ${skill.name} - ${question}`, [through, "Keep the gate"], critique);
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
        const text = [`${skill.name}: stopped by the person, in its ${live.step || "first"} step. It can be continued with resume: true.`, "", "<trace>", ...trace, "</trace>"].join("\n");
        return { content: [{ type: "text" as const, text }], details: { stopped: true } };
      }
      const { result, output: captured } = ran;
      const noise = describeCaptured(captured);
      if (noise !== null) push(noise);

      const changes = changedFiles(filesBefore, projectFiles(where, filesBefore.keys())).map((path) => (where === cwd ? path : slashed(relative(cwd, join(where, path)))));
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
        return owner === undefined ? path : `${path} (a test plain file of ${owner.plainFile !== undefined ? slashed(relative(cwd, owner.plainFile)) : owner.module})`;
      });
      const unrendered =
        specsChanged.length > 0
          ? `${named.join(", ")} changed, and nothing is regenerated from that yet: call regenerate for ${named.length === 1 ? "its module" : "their modules"}, and the code and its conformance tests are brought up to the spec.`
          : "";
      const gated = skill.steps.some((step) => step.gate !== undefined);
      const said =
        heard.length > 0 ? ["", `While it ran, the person said to it - its agent read and acted on each:`, ...heard.map((text) => `- ${text.replace(/\s+/g, " ").trim()}`)] : [];
      const text = result.ok
        ? [
            gated ? `${skill.name}: passed all gates.` : `${skill.name}: finished. It has no review gates, so nothing checked its work: read what it changed before you report it.`,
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

function registerRegenerate(pi: ExtensionAPI, cwd: string, jobs: JobRegistry) {
  pi.registerTool(
    regenerateTool({
      cwd,
      jobs,
      loop: (ctx) => workLoopFor(jobs, cwd, ctx),
      model: (ctx, plainFile, named) => jobModel(ctx, named, plainFile),
      wait: (ctx, asked) => shouldWait(ctx.mode, asked),
    }),
  );

  // /regenerate: the same as the tool, from the person - a module brought up to its spec as it is now, cut into pulses
  // by the planner: one functional spec at a time, a few together or the whole module in one, as it judges.
  pi.registerCommand("regenerate", {
    description: "Regenerate a module from its ***plain as it is now, in pulses the planner cuts - all its functional specs again when it is up to date, named functional specs though they did not change, or all of it from scratch, its whole chain too when asked: /regenerate [module | file.plain] [module:func-id ...] [from scratch [whole chain]]",
    handler: async (args, ctx) => {
      const command = `/regenerate ${args.trim()}`.trim();
      await echoCommand(pi, command);
      const say = (text: string, level: "info" | "warning" | "error") => shownAfterCommand(pi, ctx, command, text, level, true);
      const picked = await commandModule(cwd, ctx, args, say, { verb: "regenerate", outcome: "regenerated" });
      if (picked === undefined) return;
      const { plainFile } = picked;
      // Functional specs named first, each as module:func-id, as on the command line.
      const { funcIds: again, rest } = funcIdsNamedFirst(picked.rest);
      const words = rest.join(" ").trim();
      // From scratch - started over, its code deleted - asked in the person's words: started at once, as asked.
      const scratch = asksFromScratch(words);
      // The whole chain with it - "from scratch, the whole chain" - every module it requires built again from the bottom.
      const chain = scratch && asksWholeChain(words);
      const module = basename(plainFile).replace(/\.plain$/, "");
      // Nothing but the functional specs and from scratch: the planner cuts the work as it judges, so other words are not dropped unsaid.
      if (words !== "" && !scratch) {
        say(`/regenerate takes functional specs, each as module:func-id, and "from scratch" with "whole chain" - not "${words}". Nothing was started.`, "warning");
        return;
      }
      if (scratch && again.length > 0) {
        say("Name functional specs or ask for it from scratch, not both: from scratch regenerates every one of them.", "warning");
        return;
      }
      const loop = workLoopFor(jobs, cwd, ctx);
      const model = jobModel(ctx, undefined, plainFile);
      const request = { ...(model !== undefined ? { model } : {}) };
      // Said at once, and kept in the chat: what follows takes a while - the planner is an agent - and the person sees it
      // began, not a chat that stays empty until the first pulse starts. The plan is said under it once it is made.
      say(
        scratch
          ? buildIntoOf(projectDirOf(plainFile)) !== undefined
            ? `Taking ${module}'s functional specs${chain ? " and its whole chain's" : ""} out of the folder it builds into, to build them again…`
            : `Deleting ${module}'s code${chain ? " and its whole chain's" : ""} and then starting regeneration…`
          : again.length > 0
            ? `Planning ${again.join(", ")} again…`
            : `Planning ${module}'s pulses…`,
        "info",
      );
      await nextFrame();
      // Planned in the background: pi reads what is typed next only once a command returns, and planning takes the
      // planner's time - the chat, and switching to another, stay free meanwhile. The plan is said once it is made.
      const target = plainFile;
      void (async () => {
        try {
          // Refused when its config cannot be told, or would build it with no testing script.
          const statuses = await whenBuildable(target, () =>
            scratch
              ? loop.fromScratch(target, { ...request, chain })
              : again.length > 0
                ? loop.regenerateAgain(target, again, request)
                : // Up to date already: all its functional specs regenerated again, its code kept and redone.
                  bringUpOrRegenerateAgain(loop, cwd, target, request),
          );
          // From scratch in a folder built into: what is taken out and built again, said first.
          const takingOut = scratch ? takeOutNote(loop.drift(target)) : "";
          // Nothing to do even so - a module with no functional specs, or one that is all built and nothing else was asked.
          const upToDate = statuses.length > 0 && statuses.every(isUpToDate);
          // Pulses started: the agent says so, and that the person need not wait - a plan alone leaves the chat silent.
          shownAfterCommand(pi, ctx, command, (takingOut !== "" ? `${takingOut}\n` : "") + describeModules(statuses), "info", true, upToDate ? undefined : COMMAND_STARTED_REACTION);
        } catch (error) {
          say(error instanceof Error ? error.message : String(error), "error");
        }
      })().catch(() => {
        // The chat let go while it planned - closed, or rebuilt: there is nobody to say it to.
      });
    },
  });
}


/**
 * The module a /regenerate or /conform is for, and the words after it: the one its first words name, else the one
 * `module:` names, else the folder's top modules to pick from - checked to parse. Undefined, said why, when there is
 * none to take, or the person picked none.
 */
async function commandModule(
  cwd: string,
  ctx: ExtensionContext,
  args: string,
  say: (text: string, level: "info" | "warning" | "error") => void,
  words: { verb: "regenerate" | "conform"; outcome: string },
): Promise<{ plainFile: string; rest: string[] } | undefined> {
  const all = args.trim().split(/\s+/).filter((word) => word !== "");
  const [first = ""] = all;
  const { named, rest } = moduleNamedFirst(cwd, all);
  if (named === undefined && first.endsWith(".plain")) {
    say(`There is no ${first} here.`, "error");
    return undefined;
  }
  let plainFile = named;
  if (plainFile === undefined) {
    const modules = defaultMapFiles(cwd);
    if (modules.length === 0) {
      say(`No .plain file to ${words.verb}: name one - /${words.verb} app.plain - or set module: in config.turri.yaml.`, "warning");
      return undefined;
    }
    if (modules.length === 1 || !ctx.hasUI) plainFile = modules[0]!;
    else {
      const label = (file: string) => slashed(relative(cwd, file)) || basename(file);
      const picked = await ctx.ui.select(`${words.verb === "regenerate" ? "Regenerate" : "Conform"} which module?`, modules.map(label));
      plainFile = modules.find((file) => label(file) === picked);
      if (plainFile === undefined) return undefined;
    }
  }
  const check = checkModule(plainFile);
  if (!check.ok) {
    say(`${slashed(relative(cwd, plainFile)) || plainFile} does not parse, so nothing can be ${words.outcome} from it yet:\n${formatCheckResults([check])}`, "error");
    return undefined;
  }
  return { plainFile, rest };
}

/** The functional specs a command's words name first, each as module:func-id - a comma after one allowed - and the words after them. */
export function funcIdsNamedFirst(words: string[]): { funcIds: string[]; rest: string[] } {
  const rest = [...words];
  const funcIds: string[] = [];
  while (rest.length > 0 && /^[^\s:]+:[a-z0-9-]+,?$/.test(rest[0]!)) funcIds.push(rest.shift()!.replace(/,$/, ""));
  return { funcIds, rest };
}

/** Whether a /conform's words after its functional specs ask for a pulse a functional spec - "one by one", "separately". */
export function asksOneByOne(words: string): boolean {
  return /\b(one[\s-]+(by|at)[\s-]+(one|a[\s-]+time)|separately|each[\s-]+(on[\s-]+its[\s-]+own|alone))\b/i.test(words);
}

/**
 * Keep a command's output in the transcript without adding a message to the model's context. Unattended - pi's print
 * and json modes, `turri -p "/capture ..."` - nobody sees the chat's entries: a refusal or a warning is written to
 * standard error as well, and a refusal ends the run with exit code 1, so a script hears it.
 */
function showCommandEntry(pi: ExtensionAPI, ctx: ExtensionContext, entry: CommandOutcome & { text: string }): void {
  if ((ctx.mode === "print" || ctx.mode === "json") && (entry.level === "error" || entry.level === "warning")) {
    process.stderr.write(`${entry.text}\n`);
    if (entry.level === "error") process.exitCode = 1;
  }
  try {
    appendChatEntry(pi, COMMAND_OUTCOME, entry);
  } catch {
    if (ctx.hasUI) ctx.ui.notify(entry.text, entry.level);
  }
}

/**
 * What a slash command showed the person: kept in the chat, where they read it, and put in the conversation as well -
 * unseen there - so that when they speak of it next ("fix it"), the agent knows what they saw. A command runs outside
 * the agent's turns, and a notification is gone in seconds and reaches no model. Given `react`, the agent is started on
 * it too - at once when it is idle, else once its turn ends - told what to do with it.
 */
export function shownAfterCommand(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  command: string,
  text: string,
  level: NonNullable<CommandOutcome["level"]>,
  /** The command is in the chat already, above it (echoCommand): the text alone. */
  echoed = false,
  react?: string,
): void {
  showCommandEntry(pi, ctx, { command, text, level, ...(echoed ? { echoed } : {}) });
  const content = renderPrompt("chat/command-shown", { command, text, reacts: react !== undefined, react: react ?? "" });
  if (react === undefined) sendChatMessage(pi, { customType: COMMAND_OUTCOME, content, display: false });
  else sendChatMessage(pi, { customType: COMMAND_OUTCOME, content, display: false }, { triggerTurn: true, deliverAs: "followUp" });
}

/**
 * What a slash command found for the agent alone - guidance the person need not see: put in the conversation unseen,
 * and the agent started on it - at once when it is idle, else once its turn ends - told what to do with it.
 */
export function toldAfterCommand(pi: ExtensionAPI, command: string, text: string, react: string): void {
  const content = renderPrompt("chat/command-told", { command, text, react });
  sendChatMessage(pi, { customType: COMMAND_OUTCOME, content, display: false }, { triggerTurn: true, deliverAs: "followUp" });
}

/**
 * What the agent does once /regenerate or /conform has started pulses: a command's output alone leaves the chat silent,
 * and the person wondering whether to wait. It says what runs, and that they need not - and starts nothing itself.
 */
export const COMMAND_STARTED_REACTION = renderPrompt("chat/command-started");

/**
 * What the agent does when /conform found a step of adding tests still to take: takes it at once, asking nothing - the
 * /conform was the person's yes - and says what it writes as the way there, never as a failure: the person saw none.
 */
export const CONFORM_STEPS_REACTION = renderPrompt("chat/conform-steps");

/**
 * What the agent does when /conform started nothing for a reason that is not a step of adding tests - a functional spec
 * named that is not there, words it does not take: answers it at once - why, and what would let it start - rather than
 * leave the person with a refusal and a silent chat.
 */
export const CONFORM_REFUSED_REACTION = renderPrompt("chat/conform-refused");

export { COMMAND_OUTCOME };

/** Longer than a frame of the TUI's (16ms): an entry appended before it is drawn by its end. */
const ONE_FRAME_MS = 20;

/**
 * What the person typed, put in the chat the moment they send it - before the command does anything - and drawn before
 * it goes on: a command's work can hold the event loop (a long requires chain parsed), and the chat stays as it was
 * until it lets go. What the command says comes under it.
 */
export async function echoCommand(pi: ExtensionAPI, command: string): Promise<void> {
  try {
    appendChatEntry(pi, COMMAND_OUTCOME, { command });
  } catch {
    return;
  }
  await nextFrame();
}

/** Until the TUI has drawn what was just put in the chat. */
export const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, ONE_FRAME_MS));

/**
 * The module a /regenerate's first words name, and the words after it - all of them when none is named. A name typed
 * with spaces for its underscores - "d365_function executor" - is the module d365_function_executor: the most words
 * that name one win.
 */
export function moduleNamedFirst(cwd: string, words: string[]): { named?: string; rest: string[] } {
  for (let count = words.length; count >= 1; count -= 1) {
    const named = plainFileNamed(cwd, words.slice(0, count).join("_"));
    if (named !== undefined) return { named, rest: words.slice(count) };
  }
  return { rest: words };
}

/** The .plain file a /regenerate argument names - a path, or a module's name in the folder - if it names one. */
function plainFileNamed(cwd: string, word: string): string | undefined {
  for (const candidate of [word, `${word}.plain`]) {
    const path = resolve(cwd, candidate);
    // A test plain file names no module: it is refused where the module is taken.
    if (path.endsWith(".plain") && existsSync(path) && testPlainFileRefusal(path) === undefined) return path;
  }
  return undefined;
}

/** What is left to regenerate: the drift between a module's code and its spec - planning nothing, starting nothing. */
function registerDrift(pi: ExtensionAPI, cwd: string, jobs: JobRegistry) {
  pi.registerTool(driftTool({ cwd, jobs, loop: (ctx) => workLoopFor(jobs, cwd, ctx) }));
}

function registerBind(pi: ExtensionAPI, cwd: string, jobs: JobRegistry, turnOn: (plainFile: string) => string) {
  pi.registerTool(
    conformTool({
      cwd,
      jobs,
      loop: (ctx) => workLoopFor(jobs, cwd, ctx),
      model: (ctx, plainFile, named) => jobModel(ctx, named, plainFile),
      wait: (ctx, asked) => shouldWait(ctx.mode, asked),
    }),
  );

  // /conform: the same as the tool, from the person - a module's conformance tests written and run now, for the
  // functional specs named or every one with scenarios, in one pulse unless asked for one a functional spec. Asking for
  // them is asking for them on: off, they are turned on first. What would start nothing is found before anything is
  // said, and the chat's agent answers it at once.
  pi.registerCommand("conform", {
    description: "Write and run a module's conformance tests now - the functional specs named, or every one with scenarios - in one pulse, or one a functional spec when asked; those written already written again, named, or from scratch - the tests folder at the tip of its chain taken out, started again from the module it requires, or from nothing with whole chain; turned on first when they are off: /conform [module | file.plain] [module:func-id ...] [from scratch [whole chain]] [one by one]",
    handler: async (args, ctx) => {
      const command = `/conform ${args.trim()}`.trim();
      await echoCommand(pi, command);
      /** Nothing started: shown, and the agent told to answer it now. */
      const refuse = (text: string) => shownAfterCommand(pi, ctx, command, text, "error", true, CONFORM_REFUSED_REACTION);
      const picked = await commandModule(cwd, ctx, args, (text, level) => (level === "info" ? shownAfterCommand(pi, ctx, command, text, level, true) : refuse(text)), {
        verb: "conform",
        outcome: "conformance tested",
      });
      if (picked === undefined) return;
      const { plainFile } = picked;
      const { funcIds, rest } = funcIdsNamedFirst(picked.rest);
      const words = rest.join(" ").trim();
      const separately = asksOneByOne(words);
      // From scratch - the tests written again, the code untouched - asked in the person's words; the whole chain's with it.
      const scratch = asksFromScratch(words) ? (asksWholeChain(words) ? "chain" : "module") : undefined;
      // Nothing but the functional specs, from scratch and one by one: other words are not dropped unsaid.
      if (words !== "" && !separately && scratch === undefined) {
        refuse(`/conform takes functional specs, each as module:func-id, "from scratch" with "whole chain" and "one by one" - not "${words}". Nothing was started.`);
        return;
      }
      if (scratch !== undefined && funcIds.length > 0) {
        refuse("Name functional specs or ask for the conformance tests from scratch, not both: from scratch writes every one of them again. Nothing was started.");
        return;
      }
      // Off: turned on - written where the module's value comes from, every chat's tools switched - and said with what follows.
      let turnedOn: string | undefined;
      try {
        if (!conformanceTestsOn(plainFile)) turnedOn = `Conformance tests are on now - conformance-tests: true, written in ${turnOn(plainFile)}.`;
      } catch (error) {
        refuse(`Conformance tests could not be turned on: ${error instanceof Error ? error.message : String(error)}. Nothing was started.`);
        return;
      }
      const withTurnedOn = (text: string) => (turnedOn !== undefined ? `${turnedOn}\n${text}` : text);
      // What would start nothing - no scenarios, a functional spec not there, a step of adding tests skipped - read from the
      // ***plain alone, before anything is said.
      let refusal: { text: string; stepsMissing: boolean } | undefined;
      try {
        refusal = whenBuildable(plainFile, () => conformanceRefusal(plainFile, funcIds.length > 0 ? funcIds : undefined));
      } catch (error) {
        refusal = { text: error instanceof Error ? error.message : String(error), stepsMissing: false };
      }
      // A step of adding tests still to take - the test reqs, the script, the scenarios: the chat's to take, so told to it
      // alone, as what conform needs first. The person sees it take them, and conformance turned on, if it was.
      if (refusal?.stepsMissing === true) {
        if (turnedOn !== undefined) shownAfterCommand(pi, ctx, command, turnedOn, "info", true);
        toldAfterCommand(pi, command, refusal.text, CONFORM_STEPS_REACTION);
        return;
      }
      if (refusal !== undefined) {
        refuse(withTurnedOn(refusal.text));
        return;
      }
      const module = basename(plainFile).replace(/\.plain$/, "");
      const model = jobModel(ctx, undefined, plainFile);
      const starting =
        scratch !== undefined
          ? `Writing ${module}'s conformance tests${scratch === "chain" ? " and its whole chain's" : ""} again from scratch…`
          : `Starting ${funcIds.length > 0 ? `the conformance tests of ${funcIds.join(", ")}` : `${module}'s conformance tests`}…`;
      shownAfterCommand(pi, ctx, command, withTurnedOn(starting), "info", true);
      await nextFrame();
      // In the background, as /regenerate: a codebase built on the module may be stopped and deleted first.
      void (async () => {
        try {
          const statuses = await whenBuildable(plainFile, () =>
            workLoopFor(jobs, cwd, ctx).conformance(plainFile, {
              ...(funcIds.length > 0 ? { funcIds } : {}),
              ...(model !== undefined ? { model } : {}),
              ...(separately ? { separately: true } : {}),
              ...(scratch !== undefined ? { fromScratch: scratch } : {}),
            }),
          );
          // Nothing to write: said in the loop's words - "up to date" alone speaks of the code, not its tests.
          const upToDate = statuses.length > 0 && statuses.every(isUpToDate);
          const note = statuses.find((status) => status.conformanceNote !== undefined)?.conformanceNote;
          const text = upToDate ? `${(note ?? `the conformance tests of ${module} are written for it as built: there is nothing to write`).replace(/^./, (c) => c.toUpperCase())}.` : describeModules(statuses);
          shownAfterCommand(pi, ctx, command, text, "info", true, upToDate ? undefined : COMMAND_STARTED_REACTION);
        } catch (error) {
          if (error instanceof TestingStepsMissing) toldAfterCommand(pi, command, error.message, CONFORM_STEPS_REACTION);
          else refuse(error instanceof Error ? error.message : String(error));
        }
      })().catch(() => {
        // The chat let go meanwhile: there is nobody to say it to.
      });
    },
  });
}

/**
 * conform, for the conversation and for a skill that names it in its allowed-tools - the skill's on the conversation's
 * loop, its pulses scheduled like any other.
 */
function conformTool(options: {
  cwd: string;
  /** The pulses a waiting call tells of as it returns. */
  jobs: JobRegistry;
  loop: (ctx: ExtensionContext) => WorkLoop;
  model: (ctx: ExtensionContext, plainFile: string, named: string | undefined) => string | undefined;
  wait: (ctx: ExtensionContext, asked: boolean | undefined) => boolean;
}) {
  const { cwd } = options;
  return defineTool({
    name: "conform",
    label: "Conform",
    description:
      "Write and run the black-box conformance tests of a module's functional specs - the ones named, or every one with " +
      "scenarios - on the code as it is built, in a pulse of their own - every functional spec tested in one, as far as a size " +
      "guardrail lets, or one a functional spec when the user asks for that: each implements exactly the functional spec's " +
      "conformance and acceptance scenarios, at least one test each, by the spec's test reqs, runs them with the whole suite " +
      "the module inherits, and, where one fails, fixes the test or the code, whichever is wrong. What they are written for is " +
      "recorded apart from the code. The work loop starts these pulses by itself for every functional spec with scenarios whose " +
      "tests are behind, once the module's code is built; conform starts them now, or for the functional specs named - those alone: the module's others stay behind until conform names none, or the module is regenerated. " +
      "A functional spec named whose tests are written already has them written again - deleted and written anew from its " +
      "scenarios, its code untouched; with from_scratch, the module's whole tests folder is taken out and written again, at " +
      "the tip of each chain it is built in, as regenerate from scratch does its code. A " +
      "functional spec with no scenarios - no test plain file - is refused: there is nothing to test until scenarios " +
      "are written. So is one the spec does not have, and a module with scenarios that skipped a step of adding tests - " +
      "no test reqs, or no conformance testing script: the refusal names the next step. While conformance tests " +
      "are off it is refused too: they make each change take about twice as long, and turning them on is the person's - " +
      "with /conform - never yours.",
    promptSnippet: "conform: write and run the conformance tests of functional specs with scenarios",
    promptGuidelines: [
      "What is tested is the scenarios: a functional spec's conformance and acceptance scenarios, in its test plain file, tests/<module>/<func-id>.plain. When the user asks for conformance tests, decide in a sentence or two which scenarios to write, write them with the file tools - a test plain file's ***conformance tests*** and ***acceptance tests***, each scenario a # <scenario-id> heading and its text - then call regenerate for the module. Every scenario written is tested once the code is built: the loop starts the conformance pulse by itself. Never edit config.turri.yaml for it, and never name a functionality in funcIds to get them.",
      "Call conform when the user asks for the conformance tests to be written or run now, for a module or some of its functional specs with scenarios.",
      "What the user asks for comes first: for a module already regenerated, while a module built on it is being regenerated, conform stops that pulse, deletes the codebase built on it, writes the tests, and the module above is regenerated from it after - say so. For a module not regenerated yet, its tests are written once its code is built, before anything is built on it.",
      "Conformance tests go in one pulse for all the functional specs tested. Set one_by_one only when the user asks for a pulse a functional spec - one at a time, separately, or the like.",
      "Name a functional spec whose tests are written only when the user asks for its tests to be written again: they are deleted and written anew. Set from_scratch only when the user asks for a module's conformance tests - or its whole chain's - to be written again from scratch, never to fix tests that did not pass. Name funcIds or set from_scratch, not both.",
      'from_scratch works where the module\'s code lives - the tip of each chain it is built in, never a module in the middle - and takes that codebase\'s whole tests folder out, committed first so its lineage keeps it. "module" starts it again from a copy of the tests of the module the tip requires, and writes the tip\'s own tests anew on them; "chain" starts it from nothing, every functional spec of the chain written anew. Neither touches the code, nor any other codebase.',
    ],
    parameters: Type.Object({
      plain_file: Type.String({ description: "A .plain file of the module" }),
      working_dir: WORKING_DIR_PARAM,
      funcIds: Type.Optional(
        Type.Array(Type.String(), {
          description: "The functional specs to test, each as module:func-id (todo:add-task) - each with scenarios; one whose tests are written has them written again. Omitted: every one with scenarios",
        }),
      ),
      from_scratch: Type.Optional(
        Type.Union([Type.Literal("module"), Type.Literal("chain")], {
          description:
            "Only when the user asks for it: the tests folder where the module's code lives - the tip of its chain - taken out, committed first so its lineage keeps it, and written again from a copy of the tests of the module the tip requires; the code untouched. " +
            '"chain": written again from nothing - every functional spec of the chain\'s tests',
        }),
      ),
      one_by_one: Type.Optional(
        Type.Boolean({ description: "Only when the user asks for it: a pulse a functional spec. Omitted: every functional spec tested in one pulse, as far as the size guardrail lets" }),
      ),
      model: MODEL_PARAM,
      wait: WAIT_PARAM,
    }),
    async execute(_id, given, _signal, _onUpdate, ctx) {
      const params = fromWorkingDir(cwd, given);
      const plainFile = resolve(params.base, params.plain_file);
      refuseTestPlainFile(plainFile);
      return whenBuildable(plainFile, async () => {
        // Off: the person's to turn on, never the chat's - it is told to say why it wants them, and they decide.
        if (!conformanceTestsOn(plainFile)) return { content: [{ type: "text" as const, text: CONFORMANCE_OFF_REFUSAL }], details: { refused: true } };
        const model = options.model(ctx, plainFile, params.model);
        const loop = options.loop(ctx);
        const wait = options.wait(ctx, params.wait);
        const waiting = wait ? { jobs: options.jobs, wait: startWait(options.jobs) } : undefined;
        let statuses: ModuleStatus[];
        try {
          statuses = await planWork(loop, "conform", {
            plainFile,
            ...(params.funcIds !== undefined ? { funcIds: params.funcIds } : {}),
            ...(model !== undefined ? { model } : {}),
            ...(params.one_by_one === true ? { separately: true } : {}),
            ...(params.from_scratch !== undefined ? { fromScratch: params.from_scratch } : {}),
          });
        } catch (error) {
          if (waiting !== undefined) endWait(waiting.jobs, waiting.wait);
          throw error;
        }
        return loopReply(loop, statuses, wait, waiting);
      });
    },
  });
}

/** The config a spec is built with - its project's, with its module's own file over it - or, with no spec, the session folder's. */
function configOf(plainFile?: string) {
  return plainFile !== undefined ? configForSpec(resolve(process.cwd(), plainFile)) : readProjectConfig(process.cwd(), configModuleOf(process.cwd()));
}

/**
 * How many jobs the chat runs at once: `parallel-jobs:` in the session folder's config.turri.yaml - the only place it
 * is set - else half this machine's cores, between one and four.
 */
export function parallelJobs(cwd: string): number {
  return readProjectConfig(cwd).parallelJobs ?? defaultParallelJobs();
}

/**
 * This machine, for the chat's agent, read afresh every turn: which wall is up under the agents' commands, whether the
 * machine has the toolchains the project's modules name, and what in its testing scripts it lacks - for the person to
 * install or fix; the agents install nothing. `modules`: what the modules need, when it is known already - working it
 * out parses every spec of the project.
 */
export function machineBlock(cwd: string, modules: ReturnType<typeof stackOnMachine> = stackOnMachine(cwd)): string {
  const wall = sandboxAvailable();
  const needing = modules.filter(({ needs }) => needs.length > 0);
  const scripts = findTestScripts(cwd);
  const misfits = [scripts.unit, scripts.prepare, scripts.conformance].flatMap((script) => {
    if (script === undefined) return [];
    const text = readScript(script);
    const found = text !== undefined ? scriptAgainstMachine(text) : [];
    return found.length > 0 ? [`- ${slashed(relative(cwd, script))} does not fit this machine: it ${found.join("; ")} - the person's to fix.`] : [];
  });
  const needs = [
    ...needing.map(({ module, needs, missing, older }) =>
      `- ${module}: its implementation reqs need ${needs.map((need) => `${need.toolchain}${need.version !== undefined ? ` ${need.version}` : ""} (${need.words.join(", ")})`).join(", ")}${
        missing.length > 0 || older.length > 0
          ? ` - this machine ${[
              ...(missing.length > 0 ? [`LACKS ${missing.map((need) => need.toolchain).join(", ")}`] : []),
              ...older.map((need) => `has ${need.toolchain} ${need.found}, OLDER than ${need.version}`),
            ].join(", and ")}`
          : " - this machine has them"
      }.`,
    ),
    ...misfits,
  ];
  return renderPrompt("chat/machine", {
    sandboxed: wall.kind !== "none",
    sandbox: wall.kind === "seatbelt" ? "Seatbelt" : "bubblewrap",
    why: wall.kind === "none" ? wall.why : "",
    hasFix: wall.kind === "none" && wall.fix !== undefined,
    fix: wall.kind === "none" ? (wall.fix ?? "") : "",
    hasNeeds: needs.length > 0,
    needs: needs.join("\n"),
    toolchains: toolchainsBlock(),
  });
}

/**
 * What the project's modules need of this machine, kept between turns - working it out parses every spec, seconds on a
 * project of long requires chains. Worked out when the first turn asks - not as the session starts: a host's thread
 * would be held up opening a chat no one may write in - and again, once known, when a turn has settled and a spec
 * changed since: a turn is told what was known last, at most a turn behind.
 */
export function machineNeeds(cwd: string, work: (cwd: string) => ReturnType<typeof stackOnMachine> = stackOnMachine) {
  let known: { stamp: string; modules: ReturnType<typeof stackOnMachine> } | undefined;
  /** The project's specs as they are on disk: their names and when each last changed. */
  const stamp = (): string => {
    try {
      return readdirSync(cwd)
        .filter((name) => name.endsWith(".plain"))
        .sort()
        .map((name) => `${name}\0${statSync(join(cwd, name)).mtimeMs}`)
        .join("\n");
    } catch {
      return "";
    }
  };
  const refresh = () => {
    const now = stamp();
    if (known?.stamp === now) return;
    known = { stamp: now, modules: work(cwd) };
  };
  return {
    /** What is known - worked out now only when nothing is yet. */
    now(): ReturnType<typeof stackOnMachine> {
      if (known === undefined) refresh();
      return known!.modules;
    },
    /** Worked out again, if it is known and a spec changed - once the chat has drawn what it is drawing. */
    refreshSoon(): void {
      if (known === undefined) return;
      setTimeout(() => {
        try {
          refresh();
        } catch {
          // Told what was known last.
        }
      }, ONE_FRAME_MS);
    },
  };
}

/** Whether a folder holds a project's config: config.turri.yaml, a module's own, or the config.turri.yaml read until there is one. */
function hasConfig(dir: string): boolean {
  return hasProjectConfig(dir);
}

/**
 * The project's config.turri.yaml, for the chat's agent: what it says, and what that means for the
 * tools - so a question about the project's settings is answered from the file, not from the
 * tools' defaults.
 */
export function projectConfigBlock(root: string): string {
  // The session's folder, and the projects one folder down - specs kept in plain/, with its own
  // config.turri.yaml and plain_modules - which its specs are built in when named from here.
  const projects = [
    ...(hasConfig(root) ? [root] : []),
    ...readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules" && entry.name !== "plain_modules")
      .map((entry) => join(root, entry.name))
      .filter(hasConfig),
  ];
  if (projects.length === 0) return "";

  const describe = (dir: string): string[] => {
    const modules = moduleConfigsOf(dir);
    const here = dir === root;
    // Names for the agent, whose shell is bash - Git Bash on Windows: written with `/` on every OS.
    const folder = here ? "" : `${slashed(relative(root, dir))}/`;
    const at = (name: string) => (here ? name : posix.join(slashed(relative(root, dir)), name));
    return [
      settings(
        readProjectConfig(dir),
        withConfigModule(undefined, () => findTestScripts(dir)),
        { file: at(projectConfigFile(dir)), projectFile: projectConfigFile(dir), here, folder, modulesDir: here ? "" : posix.join(slashed(relative(root, dir)), "plain_modules") },
        modules.length > 0 ? "project of module files" : "project",
      ),
      // A module's own file: over the project's, for it and every module built on it that has no file of its own.
      ...modules.map((module) =>
        settings(
          readProjectConfig(dir, module),
          withConfigModule(module, () => findTestScripts(dir)),
          { file: at(moduleConfigFileIn(dir, module)), projectFile: projectConfigFile(dir), here, folder, modulesDir: "", fileModule: module },
          "module",
          readConfigFile(join(dir, moduleConfigFileIn(dir, module))),
        ),
      ),
    ];
  };

  const settings = (
    config: ReturnType<typeof readProjectConfig>,
    scripts: ReturnType<typeof findTestScripts>,
    /** Where the file is, and what it is for. */
    file: { file: string; projectFile: string; here: boolean; folder: string; modulesDir: string; fileModule?: string },
    /** The project's file, and whether modules have files of their own - whose scripts are theirs - or a module's. */
    of: "project" | "project of module files" | "module",
    /** A module's file as written: only what it sets itself is said - an inherited setting said again reads as its own. */
    own?: ReturnType<typeof readProjectConfig>,
  ): string => {
    const sets = (set: boolean) => own === undefined || set;
    // Each as it holds, with what it inherits: judge from coding, coding from harness.
    const models = projectModels(config);
    const shown = (choice: typeof models.coding) => modelSpec(choice) ?? "";
    // The other roles' own, where models: names them.
    const roleModels = AGENT_ROLES.filter((role) => role !== "coding" && role !== "chat").flatMap((role) => {
      const named = roleModel(config, role);
      return named !== undefined && sets(own?.models?.[role] !== undefined) ? [`- models: ${role}: ${shown(named)}`] : [];
    });
    const limits = AGENT_ROLES.flatMap((role) => (config.models?.[role]?.turnLimit !== undefined ? [`${role} ${config.models[role]!.turnLimit}s`] : []));
    const all = config.models?.default?.turnLimit ?? config.turnLimit;
    return renderPrompt("chat/project-config-settings", {
      ofModule: of === "module",
      ofProject: of !== "module",
      here: file.here,
      file: file.file,
      projectFile: file.projectFile,
      fileModule: file.fileModule ?? "",
      folder: file.folder,
      modulesDir: file.modulesDir,
      hasModule: config.module !== undefined && of !== "module",
      module: config.module ?? "",
      hasWhere: !file.here,
      hasBuildInto: config.buildInto !== undefined && of !== "module",
      buildInto: config.buildInto ?? "",
      hasCaptureFrom: config.captureFrom !== undefined && config.buildInto === undefined && of !== "module",
      captureFrom: config.captureFrom ?? "",
      showReview: sets(own?.review !== undefined),
      review: config.review === true,
      reviewFalse: config.review === false,
      showCoding: models.coding !== undefined && sets(own?.codingModel !== undefined || own?.models?.coding !== undefined || own?.models?.default !== undefined),
      coding: shown(models.coding),
      codingInherited: config.codingModel === undefined,
      showJudge: models.judge !== undefined && sets(own?.judgeModel !== undefined),
      judge: shown(models.judge),
      judgeInherited: config.judgeModel === undefined,
      showHarness: models.harness !== undefined && of !== "module",
      harness: shown(models.harness),
      hasRoleModels: roleModels.length > 0,
      roleModels: roleModels.join("\n"),
      showLimits: (all !== undefined || limits.length > 0) && sets(own?.turnLimit !== undefined || own?.models !== undefined),
      hasAll: all !== undefined,
      all: String(all ?? ""),
      hasLimits: limits.length > 0,
      limits: limits.join(", "),
      perModule: of === "project of module files",
      hasUnit: scripts.unit !== undefined,
      unit: scripts.unit !== undefined ? slashed(relative(root, scripts.unit)) : "",
      hasConformance: scripts.conformance !== undefined,
      conformance: scripts.conformance !== undefined ? slashed(relative(root, scripts.conformance)) : "",
      hasPrepare: scripts.prepare !== undefined,
      prepare: scripts.prepare !== undefined ? slashed(relative(root, scripts.prepare)) : "",
      showRunOn: sets(own?.testingScriptsRunOn !== undefined),
      copy: config.testingScriptsRunOn === "copy",
    });
  };

  return renderPrompt("chat/project-config", {
    configFile: CONFIG_FILE,
    legacyFile: LEGACY_CONFIG_FILE,
    projects: projects.map((dir) => describe(dir).join("\n\n")).join("\n\n"),
  });
}

/**
 * The model the spawned agents should use.
 *
 * Without this they fall back to whatever pi is configured to default to, which is not
 * necessarily the model the conversation is on - switching model mid-session would leave
 * every tool still building with the old one, silently.
 */
function conversationModel(ctx: ExtensionContext, override?: string): string | undefined {
  if (override !== undefined) return override;
  return ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
}

/**
 * The chat's model, read now - it can change while a skill runs - or, from a context that has
 * gone stale since, the model it had when it was last readable.
 */
/**
 * The model a launch runs on: the coding model of the codebase - a launch follows steps, and a small model thinking little
 * does that well. Without a chat's context yet, the config's as it names it.
 */
function launchModel(ctx: ExtensionContext | undefined, plainFile: string): string | undefined {
  try {
    if (ctx !== undefined) return projectModel(ctx, plainFile) ?? chatModelOf(ctx);
  } catch {
    /* a name the chat cannot resolve: the config's, as it is */
  }
  return modelSpec(projectModels(configForSpec(plainFile)).coding);
}

function chatModelOf(ctx: ExtensionContext): string | undefined {
  try {
    const now = conversationModel(ctx);
    lastChatModel = now ?? lastChatModel;
    return now;
  } catch {
    return lastChatModel;
  }
}
let lastChatModel: string | undefined;

/**
 * Conformance tests turned on, for the session: `conformance-tests: true` written where the module's value comes from
 * (conformance-switch.ts) - what /conform does when they are off, and a host's turnOnConformance. Every chat is told at
 * its next turn. `plainFile`, absolute or from the project, picks the module whose own file
 * is written when that names the key. Returns the file written, from the project. Starts no conformance pulse.
 */
export function turnOnConformance(core: TurriCore, plainFile?: string): string {
  const file = turnOnConformanceTests(core.cwd, plainFile !== undefined && plainFile.trim() !== "" ? resolve(core.cwd, plainFile) : undefined);
  return file;
}

/**
 * The capture this chat is doing - the codebase, the project it goes into, when this run of it began and the piece it
 * captures: the last capture brief in its conversation names it - or none.
 */
function captureOf(ctx: ExtensionContext): ChatMessageMap[typeof CAPTURE_MESSAGE] | undefined {
  const entries = ctx.sessionManager.getBranch();
  for (let at = entries.length - 1; at >= 0; at -= 1) {
    const entry = entries[at]!;
    if (isChatEntryOf(entry, CAPTURE_MESSAGE)) return entry.details;
  }
  return undefined;
}

/** The project this chat is capturing into, or none. */
function capturingInto(ctx: ExtensionContext): string | undefined {
  return captureOf(ctx)?.plainDir;
}

/**
 * Where a skill for `plainFile` runs: the chat's folder - or, for a module of a project below or beside it, a capture's,
 * that project, so what the skill writes is that project's and is read with its config.
 */
function skillCwd(cwd: string, plainFile: string | undefined): string {
  if (plainFile === undefined) return cwd;
  const project = projectDirOf(plainFile);
  return isWithin(cwd, project) ? cwd : project;
}

/** The skills running in the background, by project and skill - one at a time each, whichever chat started it - with what stops them. */
const backgroundSkillRuns = new Map<string, AbortController>();
/** The .plain file each run in `backgroundSkillRuns` is for. */
const backgroundSkillFor = new Map<string, string | undefined>();
/** The runs for other modules waiting their turn, by project and skill: each started as the one before it ends, or dropped as turri quits. */
const backgroundSkillQueue = new Map<string, Array<{ plainFile: string; start: () => void; drop: () => void }>>();

/**
 * The model a pulse's agents run on: the one named on the call, checked now so a wrong name fails here and not minutes
 * later in the background; else the coding model - `--coding-model`, or the module's config - else the conversation's.
 */
function jobModel(ctx: ExtensionContext, named?: string, plainFile?: string): string | undefined {
  const model = jobModelOf(ctx, named, plainFile);
  // The AWS region worked out again, with every model a job ran on this session: the config's may have changed since,
  // and one named on a call counts as the config's do - two needing two regions are said, not flipped between.
  if (model !== undefined) jobModels.add(model);
  applyBedrockRegion(plainFile !== undefined ? projectDirOf(plainFile) : process.cwd(), { also: [...jobModels] });
  return model;
}

/** Every model a job ran on in this session. */
const jobModels = new Set<string>();

function jobModelOf(ctx: ExtensionContext, named?: string, plainFile?: string): string | undefined {
  if (named !== undefined && named.trim() !== "") {
    const resolved = resolveModel(named, ctx.modelRegistry);
    if (!resolved.ok) throw new Error(describeResolution(resolved));
    return resolved.model;
  }
  return projectModel(ctx, plainFile) ?? chatModelOf(ctx);
}

/**
 * The coding model this session starts from, and where it was given: the project's config.turri.yaml, with the coding
 * model the session was opened with read as its `coding-model:` - read afresh, so an edit to the file holds for the next
 * render.
 */
function codingModelDefault(plainFile?: string): { named: string; from: string } | undefined {
  // The coding model inherits what it leaves out from the harness model.
  const named = modelSpec(projectModels(configOf(plainFile)).coding);
  if (named === undefined) return undefined;
  const given = modelSpec(configOverrides(plainFile !== undefined ? dirname(resolve(process.cwd(), plainFile)) : process.cwd()).codingModel);
  return { named, from: given === named ? "the coding model this session was opened with" : CONFIG_FILE };
}

/**
 * The default coding model, resolved as a name the person said would be. One that cannot be used
 * says so, and where it came from, rather than running on something else.
 */
function projectModel(ctx: ExtensionContext, plainFile?: string): string | undefined {
  const given = codingModelDefault(plainFile);
  if (given === undefined) return undefined;
  // The model is looked up by name; how hard it thinks goes along with it as it was given.
  const { model, thinking } = splitModelSpec(given.named);
  if (model === undefined) return modelSpec({ thinking });
  const resolved = resolveModel(model, ctx.modelRegistry);
  if (!resolved.ok) {
    throw new Error(`${given.from} names the coding model "${model}", which cannot be used here.\n\n${describeResolution(resolved)}`);
  }
  return modelSpec({ model: resolved.model, thinking });
}

/**
 * Run the work now, or start it as a background job and hand back an id.
 *
 * Background only makes sense where the session outlives the turn. In print, json and rpc
 * modes the process is gone the moment the answer is written, taking the job with it, so
 * those wait by default.
 */
/** The one work loop of a conversation's jobs: every tool that builds brings its modules up through it. */
const workLoops = new WeakMap<JobRegistry, { loop: WorkLoop; from: { ctx: ExtensionContext | undefined } }>();

/** A session's launches, by its jobs: the launch track every chat's launch tool and every pulse's launch share. */
const sessionLaunches = new WeakMap<JobRegistry, SessionLaunches>();

/** The capture this session was opened after, in the project it wrote, by its jobs. */
const projectHooks = new WeakMap<JobRegistry, { captured?: { summary: string } }>();

/**
 * The session's work loop, made once. With a chat's context - the last chat that asked for work - pulses build on the
 * coding model as that chat resolves it, and the planner runs on the chat's model; before any chat has asked, or with
 * none open, the config's models are used as they are named: the coding model builds, the harness model plans.
 */
function workLoopFor(jobs: JobRegistry, cwd: string, ctx?: ExtensionContext): WorkLoop {
  let shared = workLoops.get(jobs);
  if (shared === undefined) {
    const from: { ctx: ExtensionContext | undefined } = { ctx };
    const loop = createWorkLoop({
      registry: jobs,
      cwd,
      modelFor: (plainFile) => from.ctx !== undefined ? projectModel(from.ctx, plainFile) ?? chatModelOf(from.ctx) : codingModelDefault(plainFile)?.named,
      // The planner reasons about the whole of the work: it runs on the chat's model - or the harness model, with no chat.
      plannerModel: (plainFile) => from.ctx !== undefined ? chatModelOf(from.ctx) : modelSpec(projectModels(configOf(plainFile)).harness),
      // A pulse landed: its commit kept for the sentinel - and, under launch-after-pulse, launched in the background, the
      // codebase's next pulse not waiting on it.
      landed: (input) => sessionLaunches.get(jobs)?.landed(input),
    });
    shared = { loop, from };
    workLoops.set(jobs, shared);
  }
  if (ctx !== undefined) shared.from.ctx = ctx;
  return shared.loop;
}

async function deliver(
  jobs: JobRegistry,
  input: {
    kind: string;
    summary: string;
    model: string | undefined;
    wait: boolean | undefined;
    mode: string;
    /** What the job writes. See StartJobInput.lanes. */
    lanes: string[];
    onUpdate?: (result: { content: Array<{ type: "text"; text: string }>; details: unknown }) => void;
    /** For a render spec diff job: the diff, shown while it waits and runs. */
    diff?: string;
    run: (onDelta: (delta: string) => void) => Promise<JobOutcome>;
  },
) {
  const wait = shouldWait(input.mode, input.wait);

  if (wait) {
    let streamed = "";
    const { result: outcome, output } = await captureConsole(() =>
      input.run((delta) => {
        streamed += delta;
        input.onUpdate?.({ content: [{ type: "text" as const, text: streamed }], details: {} });
      }),
    );
    const noise = describeCaptured(output);
    return {
      content: [{ type: "text" as const, text: noise ? `${outcome.report}\n\n${noise}` : outcome.report }],
      details: outcome.details ?? {},
    };
  }

  // The job's name stays short for the panel; which model it runs on goes to the agent.
  const summary = input.summary;
  const onModel = input.model ? ` on ${input.model}` : "";
  const job = jobs.start({
    kind: input.kind,
    summary,
    diff: input.diff,
    model: input.model,
    lanes: input.lanes,
    // Background work writes through the same terminal the TUI is drawing on, so its
    // console output is collected rather than printed.
    run: async (onDelta) => {
      const { result, output } = await captureConsole(() => input.run(onDelta));
      const noise = describeCaptured(output);
      return noise ? { ...result, report: `${result.report}\n\n${noise}` } : result;
    },
  });
  return {
    content: [
      {
        type: "text" as const,
        text:
          (job.status === "queued"
            ? `Queued ${input.kind} as pulse ${job.id}: ${summary}${onModel}. It writes the same ` +
              `module as ${job.waitingOn.map((id) => `pulse ${id}`).join(" and ")}, so it starts when that ` +
              "finishes. Nothing to wait for: if what you are doing has a next step, take it now, in this same turn, and tell " +
              "the user it is queued and why alongside it, never as a reply that ends your turn - and that the two of you " +
              "can go on with the ***plain, or anything else, meanwhile: they need not wait for it. "
            : `Started ${input.kind} as pulse ${job.id}: ${summary}${onModel}.\n` +
              "It is running now and will report back when it finishes - nothing to wait for: if what you are doing has a " +
              "next step, take it now, in this same turn, and tell the user it has started alongside it, never as a reply " +
              "that ends your turn - and that the two of you can go on with the ***plain, or anything else, meanwhile: they " +
              "need not wait for it. ") +
          `Use pulses with "${job.id}" if they ask how it is going.`,
      },
    ],
    details: { jobId: job.id, status: job.status },
  };
}

/** Looking in on work that is still running, and collecting what finished. */
/** What heads a pulse told from the ledger: it is not this session's, and the facts are all there is of it. */
const pastPulseNote =
  "A pulse of an earlier session, as the ledger recorded it - facts, not its transcript. Its whole log is the file it names, " +
  "for the read tool.";

function registerJobTools(pi: ExtensionAPI, session: TurriCore) {
  const { jobs, cwd } = session;
  pi.registerTool(doctorTool({ cwd }));

  pi.registerTool({
    name: "pulses",
    label: "Pulses",
    description:
      "Pulses in every tense - earlier sessions', this session's, running now and what runs next. With no parameter: every pulse of " +
      "this session - finished, running, and planned, those of a look ahead marked as waiting for regenerate - the launches and what they started, " +
      "and the last runs of earlier sessions, a line a pulse - how each ended, how long, what it cost. With job_id, one pulse: " +
      "running, whether it still is and its latest output; finished, its report and what the ledger recorded of it - its rounds " +
      "and test runs (how many failed the same way), the verdicts, the healers, the model provider's trouble, what turri refused, " +
      "what it committed - and, one that did not land, why, from its whole transcript: its diagnosis, the stages that went wrong, " +
      "the last failing test run with its output, the last review that sent the work back, the tool calls that failed, and where " +
      "the whole log is; of an earlier session, told from the ledger; planned (planned-<module>-N), its cases and - the next pulse " +
      "of its codebase - the whole prompt its coding agent will get, from the plan regenerate runs. With plain_file, a look " +
      "ahead: that module's work planned as regenerate plans it, and kept - nothing started, its pulses waiting " +
      "for regenerate, which then runs this plan unless the ***plain changed - and what is planned listed. " +
      "What is left to regenerate, without a plan, is drift's. Every generation of a module's code and tests is a commit in its " +
      "history, read with git: git --git-dir=plain_modules/<module>/.plaingit log, and show <commit>.",
    promptSnippet: "pulses: every pulse or one - earlier, running or planned - why one did not land, and with plain_file what will run next and its prompt",
    promptGuidelines: [
      "When a pulse failed or did not land, call pulses with its id before you explain it or change the spec: go by what happened, not by the report alone.",
      "Call pulses with plain_file when the user wants to see or check what will run before it does, then with a planned row's id for its prompt. To change the plan, change the ***plain, then look again.",
    ],
    parameters: Type.Object({
      job_id: Type.Optional(
        Type.String({
          description: "One pulse: the id returned when it started, an earlier session's, or a planned row's (planned-<module>-N). Omitted: every pulse",
        }),
      ),
      plain_file: Type.Optional(
        Type.String({ description: "A look ahead: the .plain file of the module to plan, starting nothing. Not with job_id. Omitted: no look ahead" }),
      ),
      working_dir: WORKING_DIR_PARAM,
      wait: Type.Optional(
        Type.Boolean({ description: "With a pulse started: block until it finishes instead of reporting its current state (default false)" }),
      ),
      runs: Type.Optional(Type.Number({ description: `With no parameter: how many runs of earlier sessions to list (default ${EARLIER_RUNS})` })),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      if (params.plain_file !== undefined) {
        if (params.job_id !== undefined) return { content: [{ type: "text" as const, text: "Pass job_id or plain_file, not both: plain_file looks ahead at a module, job_id tells one pulse." }], details: { status: "refused" } };
        const given = fromWorkingDir(cwd, params);
        const plainFile = resolve(given.base, given.plain_file!);
        const loop = workLoopFor(jobs, cwd, ctx);
        const statuses = await lookAhead(loop, plainFile);
        return { content: [{ type: "text" as const, text: describeLookAhead(loop, statuses) }], details: { status: "looked ahead" } };
      }
      if (params.job_id === undefined) {
        const runs = params.runs !== undefined && Number.isFinite(params.runs) ? Math.max(1, Math.floor(params.runs)) : EARLIER_RUNS;
        return { content: [{ type: "text" as const, text: listJobs(jobs, cwd, runs) }], details: { status: "all" } };
      }
      const existing = jobs.get(params.job_id);
      const planned = shownJobs(jobs).find((job) => job.id === params.job_id && jobs.get(job.id) === undefined);
      if (planned !== undefined) {
        const pulse = await workLoops.get(jobs)?.loop.plannedPulse(planned.id);
        return { content: [{ type: "text" as const, text: describePlannedRow(planned, pulse) }], details: { status: "planned" } };
      }
      if (existing === undefined) {
        const past = describePastPulse(ledgerProjects(cwd), params.job_id);
        if (past !== undefined) return { content: [{ type: "text" as const, text: `${pastPulseNote}\n\n${past}` }], details: { status: "earlier" } };
        const known = shownJobs(jobs).map((job) => job.id);
        return {
          content: [
            {
              type: "text" as const,
              text: `No pulse ${params.job_id}. ${known.length > 0 ? `Known pulses: ${known.join(", ")}.` : "No pulses have been started."}`,
            },
          ],
          details: { status: "unknown" },
        };
      }

      const job = params.wait === true ? await jobs.wait(params.job_id) : existing;
      if (job.status === "running" || job.status === "queued") return { content: [{ type: "text" as const, text: describeJob(job) }], details: { status: job.status as string } };
      // Ended: how it went - why, for one that did not land - and what the ledger recorded of it besides: its rounds, test
      // runs, verdicts, healers and commits, as facts. A pulse that landed after a struggle shows it there.
      const told = didNotLand(job) ? whyFailed(job) : describeJob(job);
      const facts = describePastPulse(ledgerProjects(cwd), job.id, { report: false });
      const text = facts !== undefined ? `${told}\n\nWhat the ledger recorded of it:\n${facts}` : told;
      return { content: [{ type: "text" as const, text }], details: { status: job.status as string } };
    },
  });

  pi.registerCommand("halt", {
    description: "Halt a queued or running pulse, a module's planned pulses, a launch, or what a launch started: /halt [pulse id | module | launched <name | module>]",
    handler: async (args, ctx) => {
      if (!ctx.hasUI) return;
      const live = jobs.list().filter((job) => job.status === "running" || job.status === "queued");
      const servers = runningLaunched();
      const track = sessionLaunches.get(jobs)?.track;
      const underWay = (track?.list() ?? []).filter((launch) => launch.status === "running" || launch.status === "waiting");
      const loop = workLoops.get(jobs)?.loop;
      // A module's planned pulses, one line a module: halting one halts the module.
      const plannedRows = loop?.planned() ?? [];
      const planned = [...new Set(plannedRows.map((row) => row.module ?? ""))].filter((module) => module !== "");
      let id = args.trim();
      if (id === "") {
        if (live.length === 0 && servers.length === 0 && underWay.length === 0 && planned.length === 0) return ctx.ui.notify("Nothing is regenerating, queued, planned or launched.", "info");
        const label = (job: Job) => `${job.id}  ${job.status.padEnd(8)} ${pulseName(job)}`;
        const plannedLabel = (module: string) => {
          const rows = plannedRows.filter((row) => row.module === module);
          const waiting = rows.find((row) => row.id.endsWith("-waiting"));
          return `${module}  ${waiting !== undefined ? waiting.summary : `${rows.length} planned`} - halts the module`;
        };
        const labels = [
          ...live.map(label),
          ...planned.map(plannedLabel),
          ...underWay.map(describeLaunchLine),
          ...servers.map((item) => launchedLabel(item.name, item.url ?? item.command)),
        ];
        const picked = await ctx.ui.select("Halt which?", labels);
        const job = live.find((candidate) => picked !== undefined && label(candidate) === picked);
        const module = planned.find((name) => picked !== undefined && plannedLabel(name) === picked);
        const launch = underWay.find((candidate) => picked !== undefined && describeLaunchLine(candidate) === picked);
        const server = servers.find((item) => picked !== undefined && launchedLabel(item.name, item.url ?? item.command) === picked);
        if (server !== undefined) id = `launched ${server.name}`;
        else if (launch !== undefined) id = `launched ${launch.codebase}`;
        else if (job !== undefined) id = job.id;
        else if (module !== undefined) id = module;
        else return;
      }
      const name = /^launched\s+(.+)$/.exec(id)?.[1]?.trim();
      if (name !== undefined) return shownAfterCommand(pi, ctx, `/halt ${id}`, await haltLaunched(name, track), "info");
      ctx.ui.notify(stopJob(jobs, id, undefined, loop), "info");
    },
  });

  // Debug mode, for the render agents started from now on - see debug-log.ts.
  // A module's history: every render, regeneration and conformance run, as git commits.
  pi.registerCommand("lineage", {
    description: "Show a module's lineage - every generation of its code and tests, and what each was regenerated from: /lineage [module]",
    handler: async (args, ctx) => {
      if (!ctx.hasUI) return;
      const modules = modulesWithHistory(cwd);
      let name = args.trim();
      if (name === "") {
        if (modules.length === 0) return ctx.ui.notify("No module has any history yet.", "info");
        name = modules.length === 1 ? modules[0]! : ((await ctx.ui.select("Lineage of which module?", modules)) ?? "");
        if (name === "") return;
      }
      appendChatEntry(pi, HISTORY_ENTRY, { module: name, text: historyLog(defaultBuildDir(name, cwd)) });
    },
  });

  // /pulses: every pulse, regenerating, planned and finished, and what each regenerates - where the front end shows them,
  // else listed in the chat. What the agents did is in each pulse's log.
  pi.registerCommand("pulses", {
    description: "The pulses: every pulse, regenerating, planned and finished, and what each regenerates",
    handler: async (_args, ctx) => {
      if (session.host.reveal?.({ kind: "pulses" }, { chat: currentChat()?.id ?? "" }) === true) return;
      shownAfterCommand(pi, ctx, "/pulses", listJobs(jobs, cwd), "info");
    },
  });

  pi.registerCommand("subagents", {
    description: "The sub-agents: every sub-agent running, queued and finished, with its trace, model, time and cost",
    handler: async (_args, ctx) => {
      if (session.host.reveal?.({ kind: "subagents" }, { chat: currentChat()?.id ?? "" }) === true) return;
      shownAfterCommand(pi, ctx, "/subagents", listSubagents(session.subagents), "info");
    },
  });

  // /settings: every setting of config.turri.yaml from the chat, each taking effect as it says - what turri fixed at its
  // start changed here, as it runs.
  const live = {
    chatModel: async (spec, ctx) => {
      if (spec === undefined) return "The conversation keeps the model it runs on now; turri starts on pi's own choice next time.";
      const { model, thinking } = splitModelSpec(spec);
      if (model !== undefined) {
        const resolved = resolveModel(model, ctx.modelRegistry);
        if (!resolved.ok) return `The conversation keeps its model: ${model} cannot be used here.\n${describeResolution(resolved)}`;
        const slash = resolved.model.indexOf("/");
        const found = ctx.modelRegistry.find(resolved.model.slice(0, slash), resolved.model.slice(slash + 1));
        if (found === undefined || !(await pi.setModel(withCacheLifetimes(found)))) return `The conversation keeps its model: ${resolved.model} could not be switched to.`;
      }
      if (thinking !== undefined) pi.setThinkingLevel(thinking);
      return `The conversation runs on ${spec} now.`;
    },
    parallelJobs: (count) => {
      const limit = count ?? parallelJobs(cwd);
      jobs.setMaxRunning(limit);
      return `Up to ${limit} pulse${limit === 1 ? "" : "s"} run at once now.`;
    },
    harnessChanged: () => session.onHarnessModel(),
  } satisfies LiveHooks;
  registerSettings(pi, {
    cwd,
    rules: ruleNames,
    chatSpec: () => modelSpec(projectModels(readProjectConfig(cwd)).harness),
    // pi's own menu, last in /settings: the front end opens it where it has one.
    openPiMenu: () => session.host.openPiSettings?.() ?? false,
    live,
  });

  // /login: the models chosen as turri login chooses them, written, then their providers signed in to - in pi's own
  // dialog where the front end has it.
  registerLogin(pi, {
    cwd,
    ...(session.host.signIn !== undefined ? { signIn: session.host.signIn } : {}),
    modelsWritten: async (ctx, { reachable }) => {
      const said = [givenWay(cwd, "harnessModel", "the harness model"), givenWay(cwd, "codingModel", "the coding model")];
      if (reachable) said.push(await live.chatModel(modelSpec(projectModels(readProjectConfig(cwd)).harness), ctx));
      await live.harnessChanged();
      const lines = said.filter((line) => line !== undefined);
      return lines.length > 0 ? lines.join("\n") : undefined;
    },
  });
}

export { fromWorkingDir };

/**
 * What a chat's agent is told of a pulse it asked for that ended, with the sentinel off. One that landed under
 * launch-after-pulse is being launched as it is told: it says so, and offers nothing else for it - it is told once the
 * launch ends.
 */
export function pulseEndNote(job: Job, options: { launching?: boolean; quiet?: boolean } = {}): string {
  const landed = job.status === "succeeded" && job.details?.landed === true;
  return renderPrompt("chat/pulse-end", {
    id: job.id,
    kind: job.kind,
    duration: formatDuration(job),
    succeeded: job.status === "succeeded",
    report: job.report ?? "",
    stopped: job.status === "stopped",
    error: job.status === "stopped" ? (job.error ?? STOPPED_ON_REQUEST) : (job.error ?? ""),
    byPerson: job.error === undefined || job.error === STOPPED_ON_REQUEST,
    quiet: options.quiet === true,
    launching: landed && options.launching === true,
  });
}

/**
 * What the agent is to do with a job that just ended, unasked: what the project's guidance says to do then, or else say
 * in a line or two what ended - the person saw it end already, in the transcript.
 */
export const JOB_FINISHED_REACTION = renderPrompt("chat/pulse-end-reaction");


/** The modules in this project that have a history, by name. */
function modulesWithHistory(cwd: string): string[] {
  const root = join(cwd, "plain_modules");
  try {
    return readdirSync(root).filter((name) => existsSync(join(root, name, HISTORY_DIR)));
  } catch {
    return [];
  }
}

/** Stop a job by id or id prefix, and say what that means for the queue. */
/** Every job, in the order it was started, with what a queued one is waiting for. */
/** What a launch started, as /halt offers it. */
function launchedLabel(name: string, what: string): string {
  return `launched ${name}  running  ${what}`;
}

/** The jobs as the person is shown them: those started, and those the work loop has planned after them. */
export function shownJobs(jobs: JobRegistry): Job[] {
  return [...(workLoops.get(jobs)?.loop.planned() ?? []), ...jobs.list()];
}

/** The work loop of a session's jobs, once a chat has made it - never made here: what the side panel's map lays over the files. */
export function plannedLoop(jobs: JobRegistry): WorkLoop | undefined {
  return workLoops.get(jobs)?.loop;
}

/** A session's launches, by its jobs: the launch track every chat's launch tool and every pulse's launch share. */
export function sessionLaunchesOf(jobs: JobRegistry): SessionLaunches | undefined {
  return sessionLaunches.get(jobs);
}

function listJobs(jobs: JobRegistry, cwd: string, runs = EARLIER_RUNS): string {
  const all = [...shownJobs(jobs)].reverse().filter((job) => job.replacedBy === undefined);
  const servers = runningLaunched().map((item) => `launched ${item.name}  running  ${item.moduleName}: ${item.url ?? item.command}  (pid ${item.pid}, output in ${relative(process.cwd(), item.log) || item.log})`);
  const launches = (sessionLaunches.get(jobs)?.track.list() ?? []).slice(-10).reverse().map(describeLaunchLine);
  const listed =
    (launches.length > 0 ? `\n\nLaunches, newest first - /halt launched <module> halts one under way:\n${launches.join("\n")}` : "") +
    (servers.length > 0 ? `\n\nWhat launches started - /halt launched <name> halts one:\n${servers.join("\n")}` : "");
  const before = earlierRuns(jobs, cwd, runs);
  if (all.length === 0) return `No pulses have been started in this session.${listed}${before}`;
  return `${jobLines(all)}${listed}${before}`;
}

/** How many runs of earlier sessions `pulses` lists when it is asked for none. */
const EARLIER_RUNS = 3;

/** Earlier sessions' last runs and their pulses, from the ledger - nothing when it has none. */
function earlierRuns(jobs: JobRegistry, cwd: string, runs: number): string {
  try {
    const found = earlierPulses(ledgerProjects(cwd), new Set(jobs.list().map((job) => job.id)), runs);
    if (found.runs.length === 0) return "";
    const more = found.more > 0 ? `\n\n${found.more} earlier run${found.more === 1 ? "" : "s"} beyond these: ask with runs for more.` : "";
    return `\n\nEarlier sessions, from the ledger - pulses with a pulse's id tells one:\n${describeRuns(found.runs)}${more}`;
  } catch {
    return "";
  }
}

/** A look ahead, for the chat: what is planned in each codebase, each row by its id, and what happens next. */
function describeLookAhead(loop: WorkLoop, statuses: ModuleStatus[]): string {
  const modules = new Set(statuses.map((status) => status.module));
  const rows = loop.planned().filter((row) => row.module !== undefined && modules.has(row.module));
  const listed = rows.length > 0 ? `\n\nThe planned pulses - pulses with a row's id tells its cases and, for the next pulse of a codebase, the whole prompt its coding agent will get:\n${rows.map((row) => `${row.id}  ${row.summary}`).join("\n")}` : "";
  return (
    `${describeModules(statuses)}${listed}\n\n` +
    "Nothing was started. What is planned here waits for regenerate, conform or /regenerate, which runs this plan as it is - unless " +
    "the ***plain changes first, when it is planned again. To change the plan, change the ***plain, then " +
    "look again. Tell the user what will run and in what order - the parts they are likely to care about."
  );
}

/** A planned row, for the chat: what it is, and its prompt when it is the next pulse of its codebase. */
function describePlannedRow(row: Job, pulse: PlannedPulse | undefined): string {
  const head = `${row.id} · ${pulseName(row)}: ${row.note ?? "planned, not started"}${row.waitingOn.length > 0 ? ` It runs after ${row.waitingOn.join(", ")}.` : ""}`;
  if (pulse?.task !== undefined) {
    return (
      `${head}\n\nThe whole prompt its coding agent will get - built from the plan kept, the one regenerate runs:\n<prompt>\n${pulse.task}\n</prompt>\n\n` +
      "Tell the user what the pulse is and what it will be told - the parts they are likely to care about, not the whole prompt unless they ask."
    );
  }
  return pulse?.why !== undefined ? `${head}\n\nNo prompt shown: ${pulse.why}` : head;
}

function jobLines(all: Job[]): string {
  return all
    .map((job) => {
      // Planned by the work loop, not started: it has no job of the registry's yet.
      const planned = job.id.startsWith("planned-");
      const time = job.status === "queued" ? "waiting" : formatDuration(job);
      const after = job.status === "queued" && job.waitingOn.length > 0 ? `  (after ${job.waitingOn.join(", ")})` : "";
      const spent = describeUsage(job.usage);
      const model = job.model ? `  · ${job.model}` : "";
      const held = job.lookedAhead === true ? "  · looked ahead: waits for regenerate" : "";
      return `${job.id}  ${(planned ? "planned" : job.status).padEnd(9)} ${time.padStart(7)}  ${pulseName(job)}${model}${after}${held}${spent ? `  · ${spent}` : ""}`;
    })
    .join("\n");
}



/**
 * The ***plain parsed - its syntax and structure - regenerating nothing.
 *
 * This is the check that used to mean a renderer dry-run. It runs this repo's own parser,
 * so it needs no external tool, no API key and no credits - and it is the only honest way
 * to answer "is this spec valid?" without generating anything.
 */
function registerCheckPlain(pi: ExtensionAPI, cwd: string, dialogs?: AskUserIO, afterAnswer?: (answer: string) => string | undefined) {
  pi.registerTool(checkPlainTool(cwd));
  pi.registerTool(chatAskUserTool(dialogs, afterAnswer));
  // The web, for the conversation too - a library's documentation, an API, an error; curl is its
  // bash. Run here, like the rendering agents' (see render/web.ts).
  for (const tool of createWebTools()) pi.registerTool(tool);
}

/**
 * /capture [path] [what to capture] [--guide <file>] [--into <folder>]: the codebase at path - the chat's folder by
 * default - captured into ***plain in <path>/plain by this chat's own agent (docs/capture.md): with words, the piece they
 * name, built on the pieces captured before; with none, the whole codebase - or the rest of it, after pieces - and a piece
 * stopped before it was done is gone on with; a guide, followed where the capture leaves the choice to the agent. A command
 * alone, the person's: a capture turns conformance tests on in the project it writes. The harness makes that project, its
 * config and the codebase's map, keeps the piece, and briefs the agent; the agent does the rest here, as it sees fit -
 * writers, sub-agents, for its parts if it wants them. Unattended - pi's print and json modes, `turri -p "/capture"` -
 * nobody is asked, and the command waits for the agent, so the run ends as the capture does.
 *
 * The agent ends it with submit_capture, before it tells the person anything: turri waits for the testing scripts being
 * written in the background, checks the captured project (`captureUnfinished`) - the report this run's - and, once it is
 * done, has the agent say its summary; as the turn ends, every front end hears `captureDone`, with the summary and the
 * report. The terminal asks whether to open turri there, and the session it opens shows the report (`captured`).
 *
 * How far it has got the agent says with capture_progress - its plan first, then each phase and its items as it goes
 * (capture/progress.ts) - and every front end hears it as `captureProgress` events for the chat, to draw as it draws:
 * the terminal a bar above the input. It is kept in the capture's working files, so a capture that goes on shows where
 * it was, and taken off once the turn that ended the capture is over.
 */
function registerCapture(pi: ExtensionAPI, session: TurriCore, link: ChatLink) {
  const { cwd, jobs } = session;
  let progress: CaptureProgress | undefined;
  const showProgress = (next: CaptureProgress | undefined) => {
    progress = next;
    emitSessionEvent(session.host, { type: "captureProgress", chat: link.id, progress: next ?? null });
  };
  // Its spinner turns while the agent works on it, and stops while its turn is over - waiting on the person, or stopped.
  pi.on("agent_start", () => {
    if (progress !== undefined && !progress.working && progress.current < progress.phases.length) showProgress({ ...progress, working: true });
  });
  pi.on("agent_settled", () => {
    if (progress === undefined) return;
    // Done - every phase behind it, or none given - once the turn that ended it is over.
    if (progress.current >= 0 && progress.current >= progress.phases.length) showProgress(undefined);
    else if (progress.working) showProgress({ ...progress, working: false });
  });
  // A chat capturing a codebase records what it does in the project it writes - the codebase is left as it was - from
  // /capture on, and again as its conversation is opened again.
  pi.on("session_start", (_event, ctx) => {
    const capture = captureOf(ctx);
    if (capture !== undefined) recordChatInto(link.id, capture.plainDir);
  });
  // A session opened in the project a capture wrote: the capture's report shown in the first of the person's chats,
  // once - and in its agent's context, with the person's next message, so it can be asked about.
  pi.on("session_start", () => {
    const hooks = projectHooks.get(jobs);
    const told = hooks?.captured;
    if (told === undefined || link.role === SENTINEL) return;
    hooks!.captured = undefined;
    sendChatMessage(pi, { customType: CAPTURE_REPORT_MESSAGE, content: capturedText(cwd, told.summary), display: true, details: { report: captureReportFile(cwd) } });
  });
  // A capture this chat ended: said to every front end once the turn that ended it is over.
  let finished: { root: string; plainDir: string; summary: string; what?: string } | undefined;
  pi.on("agent_settled", () => {
    const done = finished;
    finished = undefined;
    if (done === undefined) return;
    emitSessionEvent(session.host, { type: "captureDone", chat: link.id, ...done, report: captureReportFile(done.plainDir) });
  });
  pi.registerCommand("capture", {
    description:
      "Capture an existing codebase into ***plain, whole or piece by piece - the chat's agent does it here, from a map of the code: " +
      "/capture [path] [what to capture, in your words] [--guide <file>] [--into <folder>] (this folder by default, into <path>/plain - " +
      "in a project that builds into a codebase, or one a capture wrote, that codebase, into the project; " +
      "with words, that piece, built on the pieces before; with none, the whole codebase or the rest of it)",
    handler: async (args, ctx) => {
      const command = `/capture ${args.trim()}`.trim();
      await echoCommand(pi, command);
      const refuse = (text: string) => shownAfterCommand(pi, ctx, command, text, "error", true);
      // In the project a capture wrote, or one that builds into a codebase (build-into:), /capture with no path captures
      // its codebase, into it: the chat goes on here, where its code is regenerated.
      const target = captureTarget(args, cwd, capturedCodebase(cwd) ?? builtInto(cwd));
      if ("problem" in target) return refuse(target.problem);
      const refusal = captureRefusal(target, cwd);
      if (refusal !== undefined) return refuse(refusal);
      // The models this session was opened with, over the config's: the captured project keeps them.
      const overrides = configOverrides(cwd);
      const harnessModel = modelSpec(overrides.harnessModel);
      const codingModel = modelSpec(overrides.codingModel);
      const captureConformance = overrides.captureConformance;
      const pulseMode = overrides.pulseMode;
      let prepared;
      try {
        prepared = await prepareCapture(target, {
          configFrom: cwd,
          ...(harnessModel !== undefined && harnessModel !== "" ? { harnessModel } : {}),
          ...(codingModel !== undefined && codingModel !== "" ? { codingModel } : {}),
          ...(captureConformance !== undefined ? { conformance: captureConformance } : {}),
          ...(pulseMode !== undefined ? { pulseMode } : {}),
        });
      } catch (error) {
        return refuse(`Nothing was started: ${error instanceof Error ? error.message : String(error)}`);
      }
      shownAfterCommand(pi, ctx, command, captureStartedText(prepared), "info", true);
      showProgress(startedProgress(prepared.root, prepared.plainDir));
      recordChatInto(link.id, prepared.plainDir);
      const unattended = ctx.mode === "print" || ctx.mode === "json";
      sendChatMessage(
        pi,
        // When this run began: its report is the one written since (captureUnfinished).
        // The piece it captures: submit_capture marks it done.
        {
          customType: CAPTURE_MESSAGE,
          content: captureBrief(prepared, { unattended, chatCwd: cwd }),
          display: false,
          details: { root: prepared.root, plainDir: prepared.plainDir, started: Date.now(), piece: prepared.piece.number, ...(prepared.piece.what !== undefined ? { what: prepared.piece.what } : {}) },
        },
        { triggerTurn: true, deliverAs: "followUp" },
      );
      if (unattended) await ctx.waitForIdle();
    },
  });
  pi.registerTool(
    defineTool({
      name: "capture_coverage",
      label: "Capture coverage",
      description:
        "The code of the codebase this chat is capturing that its working files do not name yet, by definition, from the map made " +
        "as /capture started. Code is named as `path` or `path:start-end` in any Markdown file of the capture's working folder - " +
        "a plan, the code beside the functional specs that capture it, what is left out; by default every one of them but the map " +
        "and the person's requests.",
      promptSnippet: "capture_coverage: the code of the codebase being captured that the capture's working files do not name yet",
      parameters: Type.Object({
        files: Type.Optional(
          Type.Array(Type.String(), {
            description: "Only these working files or folders, by path in the working folder - a folder for every Markdown file in it: the writers' folders, to see what they captured rather than what was planned.",
          }),
        ),
        code: Type.Optional(
          Type.Array(Type.String(), {
            description: "Only this code: files or folders, by path in the codebase as the map names them - a piece's code, to see what of it is not named yet. By default all of it.",
          }),
        ),
      }),
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const into = capturingInto(ctx);
        if (into === undefined) return { content: [{ type: "text" as const, text: "This chat is capturing no codebase: /capture starts one." }], details: { failed: true } };
        return { content: [{ type: "text" as const, text: captureCoverage(into, params.files, params.code) }], details: {} };
      },
    }),
  );
  pi.registerTool(
    defineTool({
      name: "capture_progress",
      label: "Capture progress",
      description:
        "Show the person how far the capture this chat is doing has got: a bar above their input, with your plan's phases. Call " +
        "it with `phases`, your plan, before any other work of the capture, and again whenever the plan changes; then with " +
        "`phase` as you start each phase, and `done` of `total` as its items are done - modules written, scenarios checked - " +
        "with `doing`, what you are on now. Call it as often as the work moves: it returns at once, saying where the bar is. " +
        "submit_capture ends the capture.",
      promptSnippet: "capture_progress: show the person the capture's plan, and how far it has got",
      parameters: Type.Object({
        phases: Type.Optional(
          Type.Array(
            Type.Object({
              title: Type.String({ description: "The phase in a few words, as the person reads it: `Write the modules`." }),
              share: Type.Optional(Type.Number({ description: "Its share of the whole work, against the other phases': the phase that takes longest the largest. Default 1." })),
            }),
            { description: "Your plan: the phases you will go through, in order. Given first, and again whole whenever it changes." },
          ),
        ),
        phase: Type.Optional(Type.Integer({ description: "The phase you start now, numbered from 1. Left out while you go on in the one you are in." })),
        done: Type.Optional(Type.Integer({ description: "How many of the current phase's items are done, of `total`." })),
        total: Type.Optional(Type.Integer({ description: "How many items the current phase has - given with its first `done`, and again when it changes." })),
        doing: Type.Optional(Type.String({ description: "What you are on now, in a few words: `module 3, orders`." })),
      }),
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const capture = captureOf(ctx);
        if (capture === undefined) return { content: [{ type: "text" as const, text: "This chat is capturing no codebase: /capture starts one." }], details: { failed: true } };
        const from = progress !== undefined && progress.plainDir === capture.plainDir ? progress : startedProgress(capture.root, capture.plainDir);
        const result = reportProgress({ ...from, working: true }, params);
        if ("problem" in result) return { content: [{ type: "text" as const, text: `${result.problem} The bar is as it was.` }], details: { failed: true } };
        showProgress(result.progress);
        keepProgress(result.progress);
        const now = result.progress;
        return {
          content: [{ type: "text" as const, text: `Shown to the person: ${progressText(now)}.` }],
          // What a transcript keeps of it: the plan as it was given, and each phase as it started.
          details: {
            ...(params.phases !== undefined ? { plan: now.phases.map((phase) => phase.title) } : {}),
            ...(now.current !== from.current && now.current >= 0 && now.current < now.phases.length ? { started: { phase: now.current + 1, of: now.phases.length, title: now.phases[now.current]!.title } } : {}),
          },
        };
      },
    }),
  );
  pi.registerTool(
    defineTool({
      name: "submit_capture",
      label: "Submit capture",
      description:
        "End the capture this chat is doing - the piece it captures - once you are done, as its last step, before you tell the person anything. turri " +
        "first waits for the testing scripts being written in the background to land, then checks the captured project: the " +
        "report, every config file parsing, every module parsing with no step of adding tests skipped, and the unit and " +
        "conformance testing scripts there. What is not done comes back, each with what puts it right: do it, and call this " +
        "again. Once it is done, the result says what to tell the person.",
      promptSnippet: "submit_capture: end the capture - turri waits for its testing scripts and checks the captured project",
      parameters: Type.Object({
        summary: Type.String({
          description:
            "The report in a few lines, for the person: the modules and their functional specs, the scenarios and " +
            "how they were checked against the original, the interface, what was left out and why, behaviour captured as it is " +
            "that looks wrong, and what you were unsure of. The report's path and how to regenerate it are told with it.",
        }),
      }),
      async execute(_id, params, signal, onUpdate, ctx) {
        const failed = (text: string) => ({ content: [{ type: "text" as const, text }], details: { failed: true } });
        const capture = captureOf(ctx);
        const into = capture?.plainDir;
        if (into === undefined) return failed("This chat is capturing no codebase: /capture starts one.");
        const writing = scriptsBeingWrittenIn(into);
        if (writing.length > 0) {
          const what = writing.map((kind) => testingScriptSkill(kind).what).join(" and the ");
          onUpdate?.({ content: [{ type: "text" as const, text: `Waiting for the ${what}, being written in the background.` }], details: {} });
          try {
            await scriptsWritten(into, signal);
          } catch {
            return failed(`Stopped while the ${what} was being written: the capture is not done. Call submit_capture again to wait for it.`);
          }
        }
        const left = captureUnfinished(into, capture?.started !== undefined ? { since: capture.started } : {});
        if (left.length > 0) {
          return {
            content: [{ type: "text" as const, text: ["The capture is not done yet:", ...left.map((item) => `- ${item}`), "Put each right, then call submit_capture again."].join("\n") }],
            details: { failed: true, left },
          };
        }
        if (progress !== undefined && progress.plainDir === into) {
          showProgress(finishedProgress(progress));
          keepProgress(progress);
        }
        // The piece done: the next /capture is a new one, built on it.
        if (capture!.piece !== undefined) finishPiece(into, capture!.piece);
        const report = captureReportFile(into);
        const folder = relative(cwd, into) || into;
        const { what } = capture!;
        // Said to the front ends as this turn ends.
        finished = { root: capture!.root, plainDir: into, summary: params.summary, ...(what !== undefined ? { what } : {}) };
        // In the captured project itself, it is regenerated - and the capture goes on - here.
        const here = resolve(into) === resolve(cwd);
        const built = what !== undefined ? "what is captured so far" : "it";
        const regenerate = here
          ? `/regenerate, here, regenerates ${built}, its first module first`
          : // Two commands, not `cd ... && turri`: Windows PowerShell 5.1, Windows Terminal's default, has no `&&`.
            `turri opened in ${into} regenerates ${built}, its first module first: \`cd ${folder}\`, then \`turri\`, then /regenerate`;
        const goOn = here ? "here" : `here, or from turri opened in ${into}`;
        return {
          content: [
            {
              type: "text" as const,
              text:
                what !== undefined
                  ? `This piece of the capture is done - piece ${capture!.piece ?? 1}: every testing script is on disk, and the project in ${into} checks out. ` +
                    `Now tell the person your summary, as you submitted it, in a few lines - the report is ${report} - and that /capture with ` +
                    `what to capture next, in their words, captures the next piece on top of this one, and /capture alone the rest of the ` +
                    `codebase - ${goOn} - and that ${regenerate}. Then end your turn.`
                  : `The capture is done: every testing script is on disk, and the project in ${into} checks out. Now tell the person your ` +
                    `summary, as you submitted it, in a few lines - the report is ${report} - and that ${regenerate}. Then end your turn.`,
            },
          ],
          details: { plainDir: into, report },
        };
      },
    }),
  );
}

/**
 * /btw, a question on the side (btw.ts): answered at once, even while a skill runs - pi runs a command mid-turn - and
 * shown in the transcript, never in a model's context.
 */
function registerSideQuestions(pi: ExtensionAPI, cwd: string, jobs: JobRegistry) {
  pi.registerCommand("btw", {
    description: "Ask turri something on the side - answered now, even mid-skill, and left out of the conversation: /btw <question>",
    handler: async (args, ctx) => {
      const question = args.trim();
      if (question === "") return ctx.ui.notify(BTW_HOW, "info");
      ctx.ui.notify(`Looking into it: ${question}`, "info");
      // Not awaited: the editor is free while it is answered, for another /btw or the conversation.
      void askOnTheSide(pi, ctx, cwd, jobs, question).catch((error: unknown) =>
        ctx.ui.notify(`The side question could not be answered: ${error instanceof Error ? error.message : String(error)}`, "error"),
      );
    },
  });
}

/** A side question answered - from the conversation, the skill running, the pulses - and kept in the transcript. */
async function askOnTheSide(pi: ExtensionAPI, ctx: ExtensionContext, cwd: string, jobs: JobRegistry, question: string): Promise<string> {
  let entries: unknown[] = [];
  try {
    entries = ctx.sessionManager.getEntries();
  } catch {
    // Without the conversation it is still answered, from the skill and the project.
  }
  const skill = runningSkill();
  const answer = await answerSideQuestion(
    {
      question,
      conversation: transcriptOf(entries, 24_000),
      ...(skill !== undefined ? { skill: { name: skill.skill, dir: skill.dir, step: skill.step(), trace: skill.trace(), session: skillSessionText(skill.runDir) } } : {}),
      pulses: jobs.list().map((job) => `${job.id} ${job.status}: ${pulseName(job)}`),
      projectDir: cwd,
      harnessDir: PACKAGE_ROOT,
      ...(surfaceOf(jobs) !== undefined ? { surface: surfaceOf(jobs) } : {}),
    },
    chatModelOf(ctx),
  );
  try {
    appendChatEntry(pi, SIDE_ENTRY, { question, answer });
  } catch {
    // Shown where it was asked all the same.
  }
  return answer;
}

/** A launch ended, told to a chat's agent - to tell the person where it runs, or why it did not come up. */
function tellLaunch(pi: ExtensionAPI, jobs: JobRegistry, launch: Launch): void {
  const job = "pulse" in launch.cause ? jobs.get(launch.cause.pulse) : undefined;
  sendChatMessage(pi,
    { customType: LAUNCH_MESSAGE, content: launchedNote(launch, job), display: false, details: { launch: launch.id, status: launch.status } },
    { triggerTurn: true, deliverAs: "followUp" },
  );
}

/** A newer launch took the place of one a chat asked for, told to its agent: it hears that one's end instead. */
function tellReplaced(pi: ExtensionAPI, jobs: JobRegistry, launch: Launch, next: Launch): void {
  const job = "pulse" in next.cause ? jobs.get(next.cause.pulse) : undefined;
  sendChatMessage(pi,
    { customType: LAUNCH_MESSAGE, content: replacedNote(launch, next, job), display: false, details: { launch: launch.id, status: launch.status, replacedBy: next.id } },
    { triggerTurn: true, deliverAs: "followUp" },
  );
}

function registerLaunch(pi: ExtensionAPI, cwd: string, jobs: JobRegistry) {
  const launches = sessionLaunches.get(jobs);
  if (launches !== undefined) {
    pi.registerTool(
      launchTool({
        cwd,
        track: launches.track,
        defaultPlainFile: () => readProjectConfig(cwd).module,
        chat: () => currentChat()?.id,
        // Told in the chat that asked, as a launch after a pulse is with the sentinel off.
        ended: (launch) => tellLaunch(pi, jobs, launch),
        replaced: (launch, next) => tellReplaced(pi, jobs, launch, next),
        wait: (ctx) => shouldWait(ctx.mode, undefined),
      }),
    );
  }
  pi.registerTool(haltTool({ jobs, workLoop: () => workLoops.get(jobs)?.loop, ...(launches !== undefined ? { launches: launches.track } : {}) }));
  // What launches started runs until turri ends - not when a chat is opened, closed, forked or reloaded.
  pi.on("session_shutdown", async (event) => {
    if (event.reason !== "quit") return;
    await launches?.track.stop();
    await stopLaunched();
  });
}

function announceJob(pi: ExtensionAPI, job: Job): void {
  if (job.status !== "succeeded" && job.status !== "failed" && job.status !== "stopped") return;
  const announcement: JobAnnouncement = {
    id: job.id,
    // Its module, kind and number - never what it regenerates, which is the agents' words and long.
    summary: pulseName(job),
    status: job.status,
    incomplete: job.status === "succeeded" && job.details?.passed === false,
    duration: formatDuration(job),
    spent: describeUsage(job.usage) || undefined,
    text:
      job.specConflict !== undefined
        ? describeSpecConflict(job.specConflict)
        : job.status === "succeeded"
        ? (job.announce ?? job.report ?? "")
        : job.status === "stopped"
          ? (job.note ?? (job.error !== undefined && job.error !== STOPPED_ON_REQUEST ? job.error : "Stopped on request: what it had done is rolled back, and the functionality it was on counts as not built."))
          : (job.error ?? "no error recorded"),
  };
  try {
    appendChatEntry(pi, JOB_ENTRY, announcement);
  } catch {
    // The agent still gets the report; losing the entry must not lose the result.
  }
}

/**
 * What the conversation's agent is asked to do about a spec that contradicts itself: confirm it
 * with analyze-2-func-specs, work out the ways out with resolve-spec-conflict, and put the choice
 * to the person - who decides. Nothing in the spec is changed before they have.
 */
function specConflictTask(conflict: SpecConflict): string {
  const [one, two] = conflict.specs;
  return renderPrompt("chat/spec-conflict", {
    conflict: describeSpecConflict(conflict),
    times: String(conflict.reasons.length),
    one: `${one!.module}:${one!.funcId}`,
    oneFile: one!.plainFile,
    two: `${two!.module}:${two!.funcId}`,
    twoFile: two!.plainFile,
  });
}

export type { Exchange };

/**
 * Each question and answer kept in the transcript, where the person can see it.
 *
 * A skill runs inside one tool call and asks through dialogs, so its interview leaves no
 * trace in the conversation - the questions vanish once answered. These are custom
 * *entries* rather than messages on purpose: they are durable and rendered, but they do
 * not enter the model's context, so a long interview is readable without being paid for
 * twice.
 */
function recordExchange(pi: ExtensionAPI, exchange: Exchange): void {
  try {
    appendChatEntry(pi, INTERVIEW_ENTRY, exchange);
  } catch {
    // The trace still carries it; a rendering failure must not lose the answer.
  }
}


/**
 * What the skill should be told about the conversation that started it.
 *
 * The agent's own summary comes first, because it knows which parts matter. The user's
 * recent messages are appended verbatim underneath: a summary drops the particulars - a
 * product name, a phrasing the user chose - and those are exactly what makes a skill's
 * first question sound like it was listening.
 */
function conversationContext(ctx: ExtensionContext, summary: string | undefined): string | undefined {
  const spoken = recentUserMessages(ctx, 12);
  const parts: string[] = [];
  if (summary !== undefined && summary.trim() !== "") parts.push(summary.trim());
  if (spoken.length > 0) {
    parts.push(`In their own words:\n${spoken.map((line) => `- ${line}`).join("\n")}`);
  }
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

function recentUserMessages(ctx: ExtensionContext, limit: number): string[] {
  let entries: unknown[];
  try {
    entries = ctx.sessionManager.getEntries();
  } catch {
    return [];
  }

  const said: string[] = [];
  for (const entry of entries) {
    const message = (entry as { type?: string; message?: { role?: string; content?: unknown } }).message;
    if ((entry as { type?: string }).type !== "message" || message?.role !== "user") continue;

    const text =
      typeof message.content === "string"
        ? message.content
        : Array.isArray(message.content)
          ? message.content
              .filter((part) => (part as { type?: string }).type === "text")
              .map((part) => (part as { text?: string }).text ?? "")
              .join(" ")
          : "";

    const trimmed = text.trim().replace(/\s+/g, " ");
    if (trimmed !== "") said.push(trimmed.length > 400 ? `${trimmed.slice(0, 400)}…` : trimmed);
  }

  return said.slice(-limit);
}


/**
 * The ***plain rules as the conversation has them in its system prompt, every turn - the standard library's
 * inventory among them, in its rule, so the conversation knows what a spec can import from the start.
 */
export function chatRulesBlock(rules = loadRules(join(PACKAGE_ROOT, "genome", "rules"))): string {
  return renderRulesBlock(rules);
}

/**
 * /stdlib, and the banner at the top of every chat - what it says, appended once a chat (BannerData); the view draws it
 * (its renderers, a front end's extension), and a host reads it.
 */
function registerBranding(pi: ExtensionAPI, skills: SkillCatalogue) {
  pi.registerCommand("stdlib", {
    description: "List the ***plain standard library: the stacks a spec can import instead of writing its implementation reqs.",
    handler: async (_args, ctx) => {
      if (ctx.hasUI) ctx.ui.notify(describeStdlib(), "info");
    },
  });

  let bannered = false;
  pi.on("session_start", (_event, ctx) => {
    // Once a chat: it starts again each time it is shown.
    if (bannered) return;
    bannered = true;
    try {
      // Who runs turri - the session's front end, else the core - as it said it.
      const identity = clientIdentity();
      appendChatEntry(pi, BANNER_ENTRY, {
        name: identity.name,
        version: identity.version ?? "0.0.0",
        ...(identity.git_commit !== null ? { commit: identity.git_commit.slice(0, 7) } : {}),
        changed: identity.git_dirty === true,
        pending: skills.pending.length,
        sandbox: sandboxSummary(),
        config: configLines(ctx.cwd),
      });
    } catch {
      // Branding is the least important thing here; never let it stop a session starting.
    }
  });
}
