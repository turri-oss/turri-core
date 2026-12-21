import { existsSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { defineTool, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { chatAskUserTool } from "./chat-ask.ts";
import { ONE_FRAME_MS } from "./chat-context.ts";
import { appendChatEntry, COMMAND_OUTCOME, sendChatMessage, type CommandOutcome } from "./chat-entries.ts";
import { jobModel, workLoopFor } from "./chat-state.ts";
import {
  buildIntoOf,
  checkModule,
  CONFORMANCE_OFF_REFUSAL,
  conformanceTestsOn,
  formatCheckResults,
  projectDirOf,
  refuseTestPlainFile,
  slashed,
  testPlainFileRefusal,
} from "../project/index.ts";
import {
  asksFromScratch,
  asksWholeChain,
  driftTool,
  endWait,
  fromWorkingDir,
  loopReply,
  MODEL_PARAM,
  regenerateTool,
  startWait,
  WAIT_PARAM,
  WORKING_DIR_PARAM,
} from "./loop-tools.ts";
import { checkPlainTool } from "./parse-tool.ts";
import { formatPrompt } from "../prompts/index.ts";
import {
  bringUpOrRegenerateAgain,
  conformanceRefusal,
  defaultMapFiles,
  describeModules,
  isUpToDate,
  planWork,
  shouldWait,
  takeOutNote,
  TestingStepsMissing,
  whenBuildable,
  type JobRegistry,
  type ModuleStatus,
  type WorkLoop,
} from "../pulses/index.ts";
import { createWebTools, type AskUserIO } from "../agent/index.ts";

export { COMMAND_OUTCOME, fromWorkingDir };

export function registerRegenerate(pi: ExtensionAPI, cwd: string, jobs: JobRegistry) {
  pi.registerTool(
    regenerateTool({
      cwd,
      jobs,
      loop: (ctx) => workLoopFor(jobs, cwd, ctx),
      model: (ctx, plainFile, named) => jobModel(ctx, named, plainFile),
      wait: (ctx, asked) => shouldWait(ctx.mode, asked),
    }),
  );

  pi.registerCommand("regenerate", {
    description:
      "Regenerate a module from its ***plain as it is now, in pulses the planner cuts - all its functional specs again when it is up to date, named functional specs though they did not change, or all of it from scratch, its whole chain too when asked: /regenerate [module | file.plain] [module:func-id ...] [from scratch [whole chain]]",
    handler: async (args, ctx) => {
      const command = `/regenerate ${args.trim()}`.trim();
      await echoCommand(pi, command);
      const say = (text: string, level: "info" | "warning" | "error") => shownAfterCommand(pi, ctx, command, text, level, true);
      const picked = await commandModule(cwd, ctx, args, say, { verb: "regenerate", outcome: "regenerated" });
      if (picked === undefined) return;
      const { plainFile } = picked;
      const { funcIds: again, rest } = funcIdsNamedFirst(picked.rest);
      const words = rest.join(" ").trim();
      const scratch = asksFromScratch(words);
      const chain = scratch && asksWholeChain(words);
      const module = basename(plainFile).replace(/\.plain$/, "");
      if (words !== "" && !scratch) {
        say(
          `/regenerate takes functional specs, each as module:func-id, and "from scratch" with "whole chain" - not "${words}". Nothing was started.`,
          "warning",
        );
        return;
      }
      if (scratch && again.length > 0) {
        say("Name functional specs or ask for it from scratch, not both: from scratch regenerates every one of them.", "warning");
        return;
      }
      const loop = workLoopFor(jobs, cwd, ctx);
      const model = jobModel(ctx, undefined, plainFile);
      const request = { ...(model !== undefined ? { model } : {}) };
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
      const target = plainFile;
      void (async () => {
        try {
          const statuses = await whenBuildable(target, () =>
            scratch
              ? loop.fromScratch(target, { ...request, chain })
              : again.length > 0
                ? loop.regenerateAgain(target, again, request)
                : bringUpOrRegenerateAgain(loop, cwd, target, request),
          );
          const takingOut = scratch ? takeOutNote(loop.drift(target)) : "";
          const upToDate = statuses.length > 0 && statuses.every(isUpToDate);
          shownAfterCommand(
            pi,
            ctx,
            command,
            (takingOut !== "" ? `${takingOut}\n` : "") + describeModules(statuses),
            "info",
            true,
            upToDate ? undefined : COMMAND_STARTED_REACTION,
          );
        } catch (error) {
          say(error instanceof Error ? error.message : String(error), "error");
        }
      })().catch(() => {});
    },
  });
}

async function commandModule(
  cwd: string,
  ctx: ExtensionContext,
  args: string,
  say: (text: string, level: "info" | "warning" | "error") => void,
  words: { verb: "regenerate" | "conform"; outcome: string },
): Promise<{ plainFile: string; rest: string[] } | undefined> {
  const all = args
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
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
    say(
      `${slashed(relative(cwd, plainFile)) || plainFile} does not parse, so nothing can be ${words.outcome} from it yet:\n${formatCheckResults([check])}`,
      "error",
    );
    return undefined;
  }
  return { plainFile, rest };
}

export function funcIdsNamedFirst(words: string[]): { funcIds: string[]; rest: string[] } {
  const rest = [...words];
  const funcIds: string[] = [];
  while (rest.length > 0 && /^[^\s:]+:[a-z0-9-]+,?$/.test(rest[0]!)) funcIds.push(rest.shift()!.replace(/,$/, ""));
  return { funcIds, rest };
}

export function asksOneByOne(words: string): boolean {
  return /\b(one[\s-]+(by|at)[\s-]+(one|a[\s-]+time)|separately|each[\s-]+(on[\s-]+its[\s-]+own|alone))\b/i.test(words);
}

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

export function shownAfterCommand(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  command: string,
  text: string,
  level: NonNullable<CommandOutcome["level"]>,
  echoed = false,
  react?: string,
): void {
  showCommandEntry(pi, ctx, { command, text, level, ...(echoed ? { echoed } : {}) });
  const content = formatPrompt("chat/command-shown", { command, text, reacts: react !== undefined, react: react ?? "" });
  if (react === undefined) sendChatMessage(pi, { customType: COMMAND_OUTCOME, content, display: false });
  else sendChatMessage(pi, { customType: COMMAND_OUTCOME, content, display: false }, { triggerTurn: true, deliverAs: "followUp" });
}

export function toldAfterCommand(pi: ExtensionAPI, command: string, text: string, react: string): void {
  const content = formatPrompt("chat/command-told", { command, text, react });
  sendChatMessage(pi, { customType: COMMAND_OUTCOME, content, display: false }, { triggerTurn: true, deliverAs: "followUp" });
}

export const COMMAND_STARTED_REACTION = formatPrompt("chat/command-started");
export const CONFORM_STEPS_REACTION = formatPrompt("chat/conform-steps");
export const CONFORM_REFUSED_REACTION = formatPrompt("chat/conform-refused");

export async function echoCommand(pi: ExtensionAPI, command: string): Promise<void> {
  try {
    appendChatEntry(pi, COMMAND_OUTCOME, { command });
  } catch {
    return;
  }
  await nextFrame();
}

export const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, ONE_FRAME_MS));

export function moduleNamedFirst(cwd: string, words: string[]): { named?: string; rest: string[] } {
  for (let count = words.length; count >= 1; count -= 1) {
    const named = plainFileNamed(cwd, words.slice(0, count).join("_"));
    if (named !== undefined) return { named, rest: words.slice(count) };
  }
  return { rest: words };
}

function plainFileNamed(cwd: string, word: string): string | undefined {
  for (const candidate of [word, `${word}.plain`]) {
    const path = resolve(cwd, candidate);
    if (path.endsWith(".plain") && existsSync(path) && testPlainFileRefusal(path) === undefined) return path;
  }
  return undefined;
}

export function registerDrift(pi: ExtensionAPI, cwd: string, jobs: JobRegistry) {
  pi.registerTool(driftTool({ cwd, jobs, loop: (ctx) => workLoopFor(jobs, cwd, ctx) }));
}

export function registerBind(pi: ExtensionAPI, cwd: string, jobs: JobRegistry, turnOn: (plainFile: string) => string) {
  pi.registerTool(
    conformTool({
      cwd,
      jobs,
      loop: (ctx) => workLoopFor(jobs, cwd, ctx),
      model: (ctx, plainFile, named) => jobModel(ctx, named, plainFile),
      wait: (ctx, asked) => shouldWait(ctx.mode, asked),
    }),
  );

  pi.registerCommand("conform", {
    description:
      "Write and run a module's conformance tests now - the functional specs named, or every one with scenarios - in one pulse, or one a functional spec when asked; those written already written again, named, or from scratch - the tests folder at the tip of its chain taken out, started again from the tip's base module, or from nothing with whole chain; turned on first when they are off: /conform [module | file.plain] [module:func-id ...] [from scratch [whole chain]] [one by one]",
    handler: async (args, ctx) => {
      const command = `/conform ${args.trim()}`.trim();
      await echoCommand(pi, command);
      const refuse = (text: string) => shownAfterCommand(pi, ctx, command, text, "error", true, CONFORM_REFUSED_REACTION);
      const picked = await commandModule(
        cwd,
        ctx,
        args,
        (text, level) => (level === "info" ? shownAfterCommand(pi, ctx, command, text, level, true) : refuse(text)),
        {
          verb: "conform",
          outcome: "conformance tested",
        },
      );
      if (picked === undefined) return;
      const { plainFile } = picked;
      const { funcIds, rest } = funcIdsNamedFirst(picked.rest);
      const words = rest.join(" ").trim();
      const separately = asksOneByOne(words);
      const scratch = asksFromScratch(words) ? (asksWholeChain(words) ? "chain" : "module") : undefined;
      if (words !== "" && !separately && scratch === undefined) {
        refuse(
          `/conform takes functional specs, each as module:func-id, "from scratch" with "whole chain" and "one by one" - not "${words}". Nothing was started.`,
        );
        return;
      }
      if (scratch !== undefined && funcIds.length > 0) {
        refuse(
          "Name functional specs or ask for the conformance tests from scratch, not both: from scratch writes every one of them again. Nothing was started.",
        );
        return;
      }
      let turnedOn: string | undefined;
      try {
        if (!conformanceTestsOn(plainFile)) turnedOn = `Conformance tests are on now - conformance-tests: true, written in ${turnOn(plainFile)}.`;
      } catch (error) {
        refuse(`Conformance tests could not be turned on: ${error instanceof Error ? error.message : String(error)}. Nothing was started.`);
        return;
      }
      const withTurnedOn = (text: string) => (turnedOn !== undefined ? `${turnedOn}\n${text}` : text);
      let refusal: { text: string; stepsMissing: boolean } | undefined;
      try {
        refusal = whenBuildable(plainFile, () => conformanceRefusal(plainFile, funcIds.length > 0 ? funcIds : undefined));
      } catch (error) {
        refusal = { text: error instanceof Error ? error.message : String(error), stepsMissing: false };
      }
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
          const upToDate = statuses.length > 0 && statuses.every(isUpToDate);
          const note = statuses.find((status) => status.conformanceNote !== undefined)?.conformanceNote;
          const text = upToDate
            ? `${(note ?? `the conformance tests of ${module} are written for it as built: there is nothing to write`).replace(/^./, (c) => c.toUpperCase())}.`
            : describeModules(statuses);
          shownAfterCommand(pi, ctx, command, text, "info", true, upToDate ? undefined : COMMAND_STARTED_REACTION);
        } catch (error) {
          if (error instanceof TestingStepsMissing) toldAfterCommand(pi, command, error.message, CONFORM_STEPS_REACTION);
          else refuse(error instanceof Error ? error.message : String(error));
        }
      })().catch(() => {});
    },
  });
}

export function conformTool(options: {
  cwd: string;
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
      "conformance and acceptance scenarios, at least one test each, by the memento's test reqs, runs them with the whole suite " +
      "the module inherits, and, where one fails, fixes the test or the code, whichever is wrong. What they are written for is " +
      "recorded apart from the code. The work loop starts these pulses by itself for every functional spec with scenarios whose " +
      "tests are behind, once the module's code is built; conform starts them now, or for the functional specs named - those alone: the module's others stay behind until conform names none, or the module is regenerated. " +
      "A functional spec named whose tests are written already has them written again - deleted and written anew from its " +
      "scenarios, its code untouched; with from_scratch, the module's whole tests folder is taken out and written again, at " +
      "the tip of each chain it is built in, as regenerate from scratch does its code. A " +
      "functional spec with no scenarios - no test plain file - is refused: there is nothing to test until scenarios " +
      "are written. So is one the memento does not have, and a module with scenarios that skipped a step of adding tests - " +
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
      "from_scratch works where the module's code lives - the tip of each chain it is built in, never a module in the middle - and takes that codebase's whole tests folder out, committed first so its lineage keeps it. \"module\" starts it again from a copy of the tests of the tip's base module, and writes the tip's own tests anew on them; \"chain\" starts it from nothing, every functional spec of the chain written anew. Neither touches the code, nor any other codebase.",
    ],
    executionMode: "sequential",
    parameters: Type.Object({
      plain_file: Type.String({ description: "A .plain file of the module" }),
      working_dir: WORKING_DIR_PARAM,
      funcIds: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "The functional specs to test, each as module:func-id (todo:add-task) - each with scenarios; one whose tests are written has them written again. Omitted: every one with scenarios",
        }),
      ),
      from_scratch: Type.Optional(
        Type.Union([Type.Literal("module"), Type.Literal("chain")], {
          description:
            "Only when the user asks for it: the tests folder where the module's code lives - the tip of its chain - taken out, committed first so its lineage keeps it, and written again from a copy of the tests of the tip's base module; the code untouched. " +
            '"chain": written again from nothing - every functional spec of the chain\'s tests',
        }),
      ),
      one_by_one: Type.Optional(
        Type.Boolean({
          description:
            "Only when the user asks for it: a pulse a functional spec. Omitted: every functional spec tested in one pulse, as far as the size guardrail lets",
        }),
      ),
      model: MODEL_PARAM,
      wait: WAIT_PARAM,
    }),
    async execute(_id, given, _signal, _onUpdate, ctx) {
      const params = fromWorkingDir(cwd, given);
      const plainFile = resolve(params.base, params.plain_file);
      refuseTestPlainFile(plainFile);
      return whenBuildable(plainFile, async () => {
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

export function registerCheckPlain(pi: ExtensionAPI, cwd: string, dialogs?: AskUserIO, afterAnswer?: (answer: string) => string | undefined) {
  pi.registerTool(checkPlainTool(cwd));
  pi.registerTool(chatAskUserTool(dialogs, afterAnswer));
  for (const tool of createWebTools()) pi.registerTool(tool);
}
