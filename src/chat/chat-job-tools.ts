import { existsSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { listSubagents } from "../capture/index.ts";
import { shownAfterCommand } from "./chat-commands-work.ts";
import { parallelJobs } from "./chat-context.ts";
import { appendChatEntry, HISTORY_ENTRY, JOB_ENTRY, type JobAnnouncement } from "./chat-entries.ts";
import { currentChat } from "../ledger/index.ts";
import { sessionLaunches, shownJobs, workLoopFor, workLoops } from "./chat-state.ts";
import type { TurriCore } from "./chats.ts";
import { modelSpec, projectModels, readProjectConfig, splitModelSpec } from "../project/index.ts";
import { doctorTool } from "./doctor-tool.ts";
import { describeLaunchLine } from "../launch/index.ts";
import { registerLogin } from "./login-command.ts";
import { fromWorkingDir, haltLaunched, stopJob, WORKING_DIR_PARAM } from "./loop-tools.ts";
import { withCacheLifetimes } from "../agent/index.ts";
import { lookAhead } from "../pulses/index.ts";
import { renderPrompt } from "../project/index.ts";
import { captureConsole, describeCaptured } from "../agent/index.ts";
import { describeUsage, type SpecConflict } from "../ledger/index.ts";
import { whyFailed } from "../pulses/index.ts";
import { didNotLand } from "../pulses/index.ts";
import { describeJob, formatDuration, pulseName, shouldWait, STOPPED_ON_REQUEST, type Job, type JobOutcome, type JobRegistry } from "../pulses/index.ts";
import { runningLaunched } from "../launch/index.ts";
import { describePastPulse, describeRuns, earlierPulses, ledgerProjects } from "../pulses/index.ts";
import { HISTORY_DIR, historyLog } from "../project/index.ts";
import { describeModules, type ModuleStatus, type PlannedPulse, type WorkLoop } from "../pulses/index.ts";
import { describeResolution, resolveModel } from "../models/index.ts";
import { defaultBuildDir } from "../project/index.ts";
import { describeSpecConflict } from "../regenerate/index.ts";
import { givenWay, registerSettings, ruleNames, type LiveHooks } from "./settings.ts";

const EARLIER_RUNS = 3;

const pastPulseNote =
  "A pulse of an earlier session, as the ledger recorded it - facts, not its transcript. Its whole log is the file it names, " +
  "for the read tool.";

export async function deliver(
  jobs: JobRegistry,
  input: {
    kind: string;
    summary: string;
    model: string | undefined;
    wait: boolean | undefined;
    mode: string;
    lanes: string[];
    onUpdate?: (result: { content: Array<{ type: "text"; text: string }>; details: unknown }) => void;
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

  const summary = input.summary;
  const onModel = input.model ? ` on ${input.model}` : "";
  const job = jobs.start({
    kind: input.kind,
    summary,
    diff: input.diff,
    model: input.model,
    lanes: input.lanes,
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

export function registerJobTools(pi: ExtensionAPI, session: TurriCore) {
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
    executionMode: "sequential",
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
    openPiMenu: () => session.host.openPiSettings?.() ?? false,
    live,
  });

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

export const JOB_FINISHED_REACTION = renderPrompt("chat/pulse-end-reaction");

function modulesWithHistory(cwd: string): string[] {
  const root = join(cwd, "plain_modules");
  try {
    return readdirSync(root).filter((name) => existsSync(join(root, name, HISTORY_DIR)));
  } catch {
    return [];
  }
}

function launchedLabel(name: string, what: string): string {
  return `launched ${name}  running  ${what}`;
}

export function listJobs(jobs: JobRegistry, cwd: string, runs = EARLIER_RUNS): string {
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

export function announceJob(pi: ExtensionAPI, job: Job): void {
  if (job.status !== "succeeded" && job.status !== "failed" && job.status !== "stopped") return;
  const announcement: JobAnnouncement = {
    id: job.id,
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
  } catch {}
}

export function specConflictTask(conflict: SpecConflict): string {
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
