import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { answerSideQuestion, BTW_HOW, runningSkill, skillSessionText, transcriptOf } from "./btw.ts";
import { appendChatEntry, LAUNCH_MESSAGE, sendChatMessage, SIDE_ENTRY } from "./chat-entries.ts";
import { currentChat } from "../ledger/index.ts";
import { chatModelOf, sessionLaunches, workLoops } from "./chat-state.ts";
import { readProjectConfig } from "../project/index.ts";
import { launchedNote, replacedNote } from "../sentinel/index.ts";
import { launchTool } from "../launch/index.ts";
import type { Launch } from "../launch/index.ts";
import { haltTool } from "./loop-tools.ts";
import { PACKAGE_ROOT } from "../plain/index.ts";
import { pulseName, shouldWait, type JobRegistry } from "../pulses/index.ts";
import { stopLaunched } from "../launch/index.ts";
import { surfaceOf } from "./surface.ts";

export function registerSideQuestions(pi: ExtensionAPI, cwd: string, jobs: JobRegistry) {
  pi.registerCommand("btw", {
    description: "Ask turri something on the side - answered now, even mid-skill, and left out of the conversation: /btw <question>",
    handler: async (args, ctx) => {
      const question = args.trim();
      if (question === "") return ctx.ui.notify(BTW_HOW, "info");
      ctx.ui.notify(`Looking into it: ${question}`, "info");
      void askOnTheSide(pi, ctx, cwd, jobs, question).catch((error: unknown) =>
        ctx.ui.notify(`The side question could not be answered: ${error instanceof Error ? error.message : String(error)}`, "error"),
      );
    },
  });
}

export async function askOnTheSide(pi: ExtensionAPI, ctx: ExtensionContext, cwd: string, jobs: JobRegistry, question: string): Promise<string> {
  let entries: unknown[] = [];
  try {
    entries = ctx.sessionManager.getEntries();
  } catch {}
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
  } catch {}
  return answer;
}

export function tellLaunch(pi: ExtensionAPI, jobs: JobRegistry, launch: Launch): void {
  const job = "pulse" in launch.cause ? jobs.get(launch.cause.pulse) : undefined;
  sendChatMessage(
    pi,
    { customType: LAUNCH_MESSAGE, content: launchedNote(launch, job), display: false, details: { launch: launch.id, status: launch.status } },
    { triggerTurn: true, deliverAs: "followUp" },
  );
}

export function tellReplaced(pi: ExtensionAPI, jobs: JobRegistry, launch: Launch, next: Launch): void {
  const job = "pulse" in next.cause ? jobs.get(next.cause.pulse) : undefined;
  sendChatMessage(
    pi,
    { customType: LAUNCH_MESSAGE, content: replacedNote(launch, next, job), display: false, details: { launch: launch.id, status: launch.status, replacedBy: next.id } },
    { triggerTurn: true, deliverAs: "followUp" },
  );
}

export function registerLaunch(pi: ExtensionAPI, cwd: string, jobs: JobRegistry) {
  const launches = sessionLaunches.get(jobs);
  if (launches !== undefined) {
    pi.registerTool(
      launchTool({
        cwd,
        track: launches.track,
        defaultPlainFile: () => readProjectConfig(cwd).module,
        chat: () => currentChat()?.id,
        ended: (launch) => tellLaunch(pi, jobs, launch),
        replaced: (launch, next) => tellReplaced(pi, jobs, launch, next),
        wait: (ctx) => shouldWait(ctx.mode, undefined),
      }),
    );
  }
  pi.registerTool(haltTool({ jobs, workLoop: () => workLoops.get(jobs)?.loop, ...(launches !== undefined ? { launches: launches.track } : {}) }));
  pi.on("session_shutdown", async (event) => {
    if (event.reason !== "quit") return;
    await launches?.track.stop();
    await stopLaunched();
  });
}
