import { existsSync } from "node:fs";
import { resolve, relative, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { skillRunStarted } from "./btw.ts";
import { conversationContext, askUserVia, recordExchange, asking, hostDialogs } from "./chat-ask.ts";
import { askOnTheSide } from "./chat-commands-side.ts";
import { conformTool } from "./chat-commands-work.ts";
import { appendChatEntry, SKILL_MESSAGE_ENTRY } from "./chat-entries.ts";
import { unqueue } from "./chat-queue.ts";
import { skillCwd, jobModel, conversationModel, workLoopFor, workLoops, sessionLaunches } from "./chat-state.ts";
import type { TurriCore, ChatLink } from "./chat-contracts.ts";
import { JobStoppedError } from "../context/index.ts";
import {
  scriptKindOfSkill,
  conformanceTestsOnIn,
  CONFORMANCE_OFF_REFUSAL,
  skillRunDir,
  configModuleFor,
  projectDirOf,
  slashed,
  moduleOfTestPlainFile,
} from "../project/index.ts";
import { shouldWait, writingScript } from "../pulses/index.ts";
import {
  type SkillCatalogue,
  createCommandGate,
  catalogueLine,
  leftOutNote,
  startedByCommandOnly,
  interruptedRun,
  type SkillMessages,
  describeGates,
  type Reporter,
  skillStatus,
  runSkill,
} from "../skills/index.ts";
import { plainEditableFiles, captureConsole, createWebTools, describeCaptured, changedFiles } from "../agent/index.ts";
import { regenerateTool, driftTool, haltTool } from "./loop-tools.ts";
import { checkPlainTool } from "./parse-tool.ts";
import { type SkillProgress, emitSessionEvent } from "./events.ts";
import { backgroundRunner } from "./background-runner.ts";

interface CultivateOptions {
  discoveredSkills: SkillCatalogue;
  gate: ReturnType<typeof createCommandGate>;
  contextNow: () => ExtensionContext | undefined;
  onMessage: (tell: ((text: string) => void) | undefined) => void;
}

type FoundSkill = SkillCatalogue["skills"][number];

function cultivateDescription(skills: FoundSkill[], catalogue: string, pendingNote: string) {
  return {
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
    executionMode: "sequential" as const,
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
  };
}

/** Register the person's skill commands and the chat's cultivate tool together so they share one command gate. */
export function registerCultivate(pi: ExtensionAPI, session: TurriCore, link: ChatLink, { discoveredSkills, gate, contextNow, onMessage }: CultivateOptions) {
  const { host, cwd, jobs } = session;
  const dialogs = link.dialogs ?? host.dialogs;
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

  const startInBackground = backgroundRunner(pi, link, contextNow, cwd);

  const chat = { pi, link, host, jobs, cwd, dialogs, onMessage };
  pi.registerTool({
    ...cultivateDescription(skills, catalogue, pendingNote),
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
      return runForeground(
        chat,
        skill,
        {
          ctx,
          signal,
          where,
          plainFile,
          runDir,
          context: params.context,
          resume: params.resume === true && interrupted !== undefined,
        },
        (text) => onUpdate?.({ content: [{ type: "text", text }], details: {} }),
      );
    },
  });
}

interface SkillChat {
  pi: ExtensionAPI;
  link: ChatLink;
  host: TurriCore["host"];
  jobs: TurriCore["jobs"];
  cwd: string;
  dialogs: ChatLink["dialogs"];
  onMessage: CultivateOptions["onMessage"];
}

interface ForegroundRun {
  ctx: ExtensionContext;
  signal: AbortSignal | undefined;
  where: string;
  plainFile: string | undefined;
  runDir: string;
  context: string | undefined;
  resume: boolean;
}

function skillMessages({ pi, link, onMessage }: SkillChat, skill: FoundSkill) {
  // What the person said to it while it ran, its agent having read it: told to this chat's agent with the result.
  const heard: string[] = [];
  const messages: SkillMessages = {
    open: (tell) => {
      onMessage(tell);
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
  return { heard, messages };
}

function skillInterview({ pi, cwd, jobs, dialogs }: SkillChat, ctx: ExtensionContext, skill: FoundSkill, push: (line: string) => void) {
  return askUserVia(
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
  );
}

function skillLoopTools(cwd: string, jobs: TurriCore["jobs"], ctx: ExtensionContext) {
  // The conversation's own regenerate, drift, halt and conform, on its loop: a skill waits for nothing, and regenerates on the model chosen.
  return [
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
  ];
}

function reviewGate(
  dialogs: SkillChat["dialogs"],
  ctx: ExtensionContext,
  signal: AbortSignal | undefined,
  skill: FoundSkill,
  push: (line: string) => void,
): Parameters<typeof runSkill>[0]["escalate"] {
  // The escalation becomes a real dialog - the host's own, when it has them. Without one there is nobody to ask,
  // so the gate stands.
  return async ({ question, critique }) => {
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
  };
}

async function runForeground(chat: SkillChat, skill: FoundSkill, run: ForegroundRun, update: (text: string) => void) {
  const { host, link, cwd, jobs, dialogs } = chat;
  const { ctx, signal, where, plainFile, runDir, resume, context } = run;
  const { heard, messages } = skillMessages(chat, skill);
  const progressChanged = (progress: SkillProgress | null) => {
    emitSessionEvent(host, { type: "skillProgress", chat: link.id, progress });
  };
  const { trace, live, push, ticker, phases, report } = skillReporter(skill, progressChanged, update);
  // What the run changes in the project's ***plain - its mementos, resources, scripts - is said with its result: a skill
  // that writes nothing is not taken for one that did its work. Only those: a launch or a running app changes other
  // files while it runs, and they are not its doing.
  const filesBefore = plainEditableFiles(where);
  // A side question asked while it runs is told what it has done so far.
  const endSideQuestions = skillRunStarted({ skill: skill.name, dir: skill.dir, step: () => live.step, trace: () => [...trace], runDir });
  // A testing script being written - here to its end, in print mode - holds the modules it is for, as in the background:
  // a pulse started meanwhile, by a regenerate called beside it, would run against the script as it was.
  const kind = scriptKindOfSkill(skill.name);
  const configModule = plainFile !== undefined ? configModuleFor(plainFile) : undefined;
  const releaseScript =
    kind !== undefined
      ? writingScript({ project: plainFile !== undefined ? projectDirOf(plainFile) : cwd, kind, ...(configModule !== undefined ? { configModule } : {}) })
      : () => {};
  progressChanged({ skill: skill.name, phases, current: -1, attempt: 1 });
  const ran = await captureConsole(() =>
    runSkill({
      skillDir: skill.dir,
      // The chat's turn stopped - ctrl+c, esc - stops the run with it.
      signal,
      cwd: where,
      runDir,
      resume,
      report,
      context: conversationContext(ctx, context),
      messages,
      askUser: skillInterview(chat, ctx, skill, push),
      model: skill.model === "coding" ? jobModel(ctx, undefined, plainFile) : conversationModel(ctx),
      // Regenerations queued by a step land in the same registry as everything else, so
      // pulses sees them without knowing a skill started them.
      // Asked per job as it is queued, so a model chosen mid-interview applies from then on.
      regenerationQueue: workLoopFor(jobs, cwd, ctx),
      // The person answers the skill's agent while it runs, so it can take "regenerate these with ..." too.
      // parse too: a skill parses what it wrote with the same check the conversation has.
      sharedTools: [checkPlainTool(cwd), ...createWebTools()],
      loopTools: skillLoopTools(cwd, jobs, ctx),
      escalate: reviewGate(dialogs, ctx, signal, skill, push),
    }),
  )
    .catch((error: unknown) => {
      if (!(error instanceof JobStoppedError)) throw error;
      return undefined;
    })
    .finally(() => {
      releaseScript();
      endSideQuestions();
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
  return skillResult(skill, result, changeSummary(skill, changes, cwd), heard, trace);
}

function changeSummary(skill: FoundSkill, changes: string[], cwd: string) {
  // A skill that only reads and reports - an analysis - changes nothing, and its result is its verdict.
  const writes = ["write", "edit", "bash"].some((tool) => skill.allowedTools.includes(tool));
  const changed =
    changes.length > 0
      ? `It changed ${changes.length} file${changes.length === 1 ? "" : "s"} in the project: ${changes.join(", ")}.`
      : writes
        ? "It changed no file in the project - whatever it said it wrote is not there. Say so to the user; do not report the work as done."
        : "It only reads: what it found is the artifact below.";
  // A skill that edits the memento with the file tools builds nothing: the change is the conversation's to regenerate.
  // A test plain file is its module's: the module is what regenerate is called for, its scenarios' tests brought up with it.
  const plainChanges = changes.filter((path) => path.endsWith(".plain"));
  const named = plainChanges.map((path) => {
    const owner = moduleOfTestPlainFile(resolve(cwd, path));
    return owner === undefined
      ? path
      : `${path} (a test plain file of ${owner.plainFile !== undefined ? slashed(relative(cwd, owner.plainFile)) : owner.module})`;
  });
  const toRegenerate =
    plainChanges.length > 0
      ? `${named.join(", ")} changed, and nothing is regenerated from that yet: call regenerate for ${named.length === 1 ? "its module" : "their modules"}, and the code and its conformance tests are brought up to the memento.`
      : "";
  return { changed, toRegenerate };
}

function skillResult(
  skill: FoundSkill,
  result: Awaited<ReturnType<typeof runSkill>>,
  { changed, toRegenerate }: ReturnType<typeof changeSummary>,
  heard: string[],
  trace: string[],
) {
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
        ...(toRegenerate !== "" ? [toRegenerate] : []),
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
}

function skillReporter(skill: FoundSkill, progressChanged: (progress: SkillProgress | null) => void, update: (text: string) => void) {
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
    update([...view, ...trace].join("\n"));
  };
  const push = (line: string) => {
    trace.push(line);
    show();
  };
  const ticker = setInterval(show, 5000);
  ticker.unref?.();

  // Above the input, while it runs: every phase by name, the one it is in, and how far through - and under it, what that phase does.
  const phases = skill.steps.map((step) => step.name);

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

  return { trace, live, push, ticker, phases, report };
}
