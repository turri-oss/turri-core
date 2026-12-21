import { relative, resolve } from "node:path";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  builtInto,
  captureBrief,
  captureCoverage,
  capturedCodebase,
  capturedText,
  captureRefusal,
  captureReportFile,
  captureStartedText,
  captureTarget,
  captureUnfinished,
  finishedProgress,
  finishPiece,
  keepProgress,
  prepareCapture,
  progressText,
  reportProgress,
  startedProgress,
  type CaptureProgress,
} from "../capture/index.ts";
import { echoCommand, shownAfterCommand } from "./chat-commands-work.ts";
import { CAPTURE_MESSAGE, CAPTURE_REPORT_MESSAGE, sendChatMessage, type ChatMessageMap } from "./chat-entries.ts";
import { captureOf, capturingInto, projectHooks } from "./chat-state.ts";
import type { ChatLink, TurriCore } from "./chat-contracts.ts";
import { configOverrides, formatModelChoice, testingScriptSkill } from "../project/index.ts";
import { SENTINEL } from "../sentinel/index.ts";
import { recordChatInto } from "../ledger/index.ts";
import { scriptsBeingWrittenIn, scriptsWritten } from "../pulses/index.ts";
import { emitSessionEvent } from "./events.ts";

type FinishedCapture = { root: string; plainDir: string; summary: string; what?: string };
type ShowProgress = (next: CaptureProgress) => void;

export function registerCapture(pi: ExtensionAPI, session: TurriCore, link: ChatLink) {
  const { cwd, jobs } = session;
  let progress: CaptureProgress | undefined;
  const showProgress = (next: CaptureProgress | undefined) => {
    progress = next;
    emitSessionEvent(session.host, { type: "captureProgress", chat: link.id, progress: next ?? null });
  };
  pi.on("agent_start", () => {
    if (progress !== undefined && !progress.working && progress.current < progress.phases.length) showProgress({ ...progress, working: true });
  });
  pi.on("agent_settled", () => {
    if (progress === undefined) return;
    if (progress.current >= 0 && progress.current >= progress.phases.length) showProgress(undefined);
    else if (progress.working) showProgress({ ...progress, working: false });
  });
  pi.on("session_start", (_event, ctx) => {
    const capture = captureOf(ctx);
    if (capture !== undefined) recordChatInto(link.id, capture.plainDir);
  });
  pi.on("session_start", () => {
    const hooks = projectHooks.get(jobs);
    const told = hooks?.captured;
    if (told === undefined || link.role === SENTINEL) return;
    hooks!.captured = undefined;
    sendChatMessage(pi, {
      customType: CAPTURE_REPORT_MESSAGE,
      content: capturedText(cwd, told.summary),
      display: true,
      details: { report: captureReportFile(cwd) },
    });
  });
  // Clear the bar before telling the front end it can reopen in the captured project.
  let finished: FinishedCapture | undefined;
  pi.on("agent_settled", () => {
    const done = finished;
    finished = undefined;
    if (done === undefined) return;
    emitSessionEvent(session.host, { type: "captureDone", chat: link.id, ...done, report: captureReportFile(done.plainDir) });
  });
  const finishProgress = (into: string) => {
    if (progress !== undefined && progress.plainDir === into) {
      showProgress(finishedProgress(progress));
      keepProgress(progress);
    }
  };
  registerCaptureCommand(pi, cwd, link, showProgress);
  pi.registerTool(captureCoverageTool());
  pi.registerTool(captureProgressTool(() => progress, showProgress));
  pi.registerTool(
    submitCaptureTool(cwd, finishProgress, (done) => {
      finished = done;
    }),
  );
}

function registerCaptureCommand(pi: ExtensionAPI, cwd: string, link: ChatLink, showProgress: ShowProgress) {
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
      const target = captureTarget(args, cwd, capturedCodebase(cwd) ?? builtInto(cwd));
      if ("problem" in target) return refuse(target.problem);
      const refusal = captureRefusal(target, cwd);
      if (refusal !== undefined) return refuse(refusal);
      const overrides = configOverrides(cwd);
      const harnessModel = formatModelChoice(overrides.harnessModel);
      const codingModel = formatModelChoice(overrides.codingModel);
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
        {
          customType: CAPTURE_MESSAGE,
          content: captureBrief(prepared, { unattended, chatCwd: cwd }),
          display: false,
          details: {
            root: prepared.root,
            plainDir: prepared.plainDir,
            started: Date.now(),
            piece: prepared.piece.number,
            ...(prepared.piece.what !== undefined ? { what: prepared.piece.what } : {}),
          },
        },
        { triggerTurn: true, deliverAs: "followUp" },
      );
      if (unattended) await ctx.waitForIdle();
    },
  });
}

function captureCoverageTool() {
  return defineTool({
    name: "capture_coverage",
    label: "Capture coverage",
    description:
      "The code of the codebase this chat is capturing that its working files do not name yet, by definition, from the map made " +
      "as /capture started. Code is named as `path` or `path:start-end` in any Markdown file of the capture's working folder - " +
      "a plan, the code beside the functional specs that capture it, what is left out; by default every one of them but the map " +
      "and the person's requests.",
    promptSnippet: "capture_coverage: the code of the codebase being captured that the capture's working files do not name yet",
    executionMode: "sequential",
    parameters: Type.Object({
      files: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Only these working files or folders, by path in the working folder - a folder for every Markdown file in it: the writers' folders, to see what they captured rather than what was planned.",
        }),
      ),
      code: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Only this code: files or folders, by path in the codebase as the map names them - a piece's code, to see what of it is not named yet. By default all of it.",
        }),
      ),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const into = capturingInto(ctx);
      if (into === undefined)
        return { content: [{ type: "text" as const, text: "This chat is capturing no codebase: /capture starts one." }], details: { failed: true } };
      return { content: [{ type: "text" as const, text: captureCoverage(into, params.files, params.code) }], details: {} };
    },
  });
}

function captureProgressTool(current: () => CaptureProgress | undefined, showProgress: ShowProgress) {
  return defineTool({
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
            share: Type.Optional(
              Type.Number({ description: "Its share of the whole work, against the other phases': the phase that takes longest the largest. Default 1." }),
            ),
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
      if (capture === undefined)
        return { content: [{ type: "text" as const, text: "This chat is capturing no codebase: /capture starts one." }], details: { failed: true } };
      const progress = current();
      const from = progress !== undefined && progress.plainDir === capture.plainDir ? progress : startedProgress(capture.root, capture.plainDir);
      const result = reportProgress({ ...from, working: true }, params);
      if ("problem" in result) return { content: [{ type: "text" as const, text: `${result.problem} The bar is as it was.` }], details: { failed: true } };
      showProgress(result.progress);
      keepProgress(result.progress);
      const now = result.progress;
      return {
        content: [{ type: "text" as const, text: `Shown to the person: ${progressText(now)}.` }],
        details: {
          ...(params.phases !== undefined ? { plan: now.phases.map((phase) => phase.title) } : {}),
          ...(now.current !== from.current && now.current >= 0 && now.current < now.phases.length
            ? { started: { phase: now.current + 1, of: now.phases.length, title: now.phases[now.current]!.title } }
            : {}),
        },
      };
    },
  });
}

function submitCaptureTool(cwd: string, finishProgress: (into: string) => void, onFinished: (done: FinishedCapture) => void) {
  return defineTool({
    name: "submit_capture",
    label: "Submit capture",
    description:
      "End the capture this chat is doing - the piece it captures - once you are done, as its last step, before you tell the person anything. turri " +
      "first waits for the testing scripts being written in the background to land, then checks the captured project: the " +
      "report, every config file parsing, every module parsing with no step of adding tests skipped, and the unit and " +
      "conformance testing scripts there. What is not done comes back, each with what puts it right: do it, and call this " +
      "again. Once it is done, the result says what to tell the person.",
    promptSnippet: "submit_capture: end the capture - turri waits for its testing scripts and checks the captured project",
    executionMode: "sequential",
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
      if (capture?.plainDir === undefined) return failed("This chat is capturing no codebase: /capture starts one.");
      const into = capture.plainDir;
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
      const left = captureUnfinished(into, capture.started !== undefined ? { since: capture.started } : {});
      if (left.length > 0) {
        return {
          content: [
            {
              type: "text" as const,
              text: ["The capture is not done yet:", ...left.map((item) => `- ${item}`), "Put each right, then call submit_capture again."].join("\n"),
            },
          ],
          details: { failed: true, left },
        };
      }
      finishProgress(into);
      if (capture.piece !== undefined) finishPiece(into, capture.piece);
      const report = captureReportFile(into);
      const folder = relative(cwd, into) || into;
      const { what } = capture;
      onFinished({ root: capture.root, plainDir: into, summary: params.summary, ...(what !== undefined ? { what } : {}) });
      return submissionResult(cwd, capture, report, folder);
    },
  });
}

function submissionResult(cwd: string, capture: ChatMessageMap[typeof CAPTURE_MESSAGE], report: string, folder: string) {
  const { plainDir: into, what, piece } = capture;
  const here = resolve(into) === resolve(cwd);
  const built = what !== undefined ? "what is captured so far" : "it";
  const regenerate = here
    ? `/regenerate, here, regenerates ${built}, its first module first`
    : `turri opened in ${into} regenerates ${built}, its first module first: \`cd ${folder}\`, then \`turri\`, then /regenerate`;
  const goOn = here ? "here" : `here, or from turri opened in ${into}`;
  return {
    content: [
      {
        type: "text" as const,
        text:
          what !== undefined
            ? `This piece of the capture is done - piece ${piece ?? 1}: every testing script is on disk, and the project in ${into} checks out. ` +
              `Now tell the person your summary, as you submitted it, in a few lines - the report is ${report} - and that /capture with ` +
              `what to capture next, in their words, captures the next piece on top of this one, and /capture alone the rest of the ` +
              `codebase - ${goOn} - and that ${regenerate}. Then end your turn.`
            : `The capture is done: every testing script is on disk, and the project in ${into} checks out. Now tell the person your ` +
              `summary, as you submitted it, in a few lines - the report is ${report} - and that ${regenerate}. Then end your turn.`,
      },
    ],
    details: { plainDir: into, report },
  };
}
