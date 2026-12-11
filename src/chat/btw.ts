/**
 * /btw: a question on the side, answered while the conversation is busy - a skill's interview, its long steps - without
 * waiting for it, and without changing it.
 *
 * A skill runs inside one tool call, so the chat model can answer nothing until the skill returns, and whatever the
 * person types meanwhile waits for it as a message. pi runs an extension's command at once, even mid-turn: /btw starts
 * an agent of its own - fresh, read only - that is shown the conversation, what the running skill has done and said so
 * far, and what is regenerating, and answers. Its answer is shown and kept out of every model's context: the
 * conversation and the skill go on as if nothing was asked. While a question of the skill's has the keys, the same is
 * typed into its "Something else…" - answered, and the question asked again with the answer above it.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AskUser, AskUserRequest } from "../agent/index.ts";
import { confinedTools } from "../agent/index.ts";
import { ask, BEGIN, createExecutor } from "../agent/index.ts";
import { renderPrompt } from "../project/index.ts";

/** How many tool calls the side agent may make before it is told to answer. */
export const SIDE_CALLS = 20;

/** How much of a transcript the side agent is shown, from its end. */
const CONVERSATION_CHARS = 24_000;
const SKILL_SESSION_CHARS = 16_000;

/** "/btw what is a func-id?" -> "what is a func-id?"; "/btw" alone -> ""; anything else is not a side question. */
export function sideQuestionOf(text: string): string | undefined {
  const match = /^\s*\/btw(?:\s+|$)([\s\S]*)$/i.exec(text);
  return match === null ? undefined : match[1]!.trim();
}

/** The skill running now, as the side agent is told of it. */
export interface SkillRunNow {
  skill: string;
  /** Its folder: turri's own, or the project's. */
  dir: string;
  /** The step it is in, and its attempt - "" before the first. */
  step(): string;
  /** Its trace so far: steps, gates, each question and answer. */
  trace(): string[];
  /** Its run folder: run.json there names the agent's saved session. */
  runDir: string;
}

let running: SkillRunNow | undefined;

/** Says a skill is running, until the function it returns is called. */
export function skillRunStarted(run: SkillRunNow): () => void {
  running = run;
  return () => {
    if (running === run) running = undefined;
  };
}

export function runningSkill(): SkillRunNow | undefined {
  return running;
}

/**
 * A session's messages as plain text - who said what, tool calls named - its last `maxChars`. Thinking and tool
 * results are left out: what was said, and what was done, is what a side question is about.
 */
export function transcriptOf(entries: unknown[], maxChars: number): string {
  const lines: string[] = [];
  for (const entry of entries) {
    const { type, message } = entry as { type?: string; message?: { role?: string; content?: unknown } };
    if (type !== "message" || message === undefined) continue;
    const who = message.role === "user" ? "user" : message.role === "assistant" ? "assistant" : undefined;
    if (who === undefined) continue;
    const parts = typeof message.content === "string" ? [{ type: "text", text: message.content }] : Array.isArray(message.content) ? message.content : [];
    for (const part of parts as { type?: string; text?: string; name?: string }[]) {
      if (part.type === "text" && part.text !== undefined && part.text.trim() !== "") lines.push(`${who}: ${part.text.trim()}`);
      else if (part.type === "toolCall" && part.name !== undefined) lines.push(`${who} called ${part.name}`);
    }
  }
  const text = lines.join("\n\n");
  return text.length > maxChars ? `…${text.slice(-maxChars)}` : text;
}

/** The running skill's agent's session, as text: its last turns, read from the session file run.json names. */
export function skillSessionText(runDir: string, maxChars = SKILL_SESSION_CHARS): string {
  try {
    const manifest = JSON.parse(readFileSync(join(runDir, "run.json"), "utf8")) as { sessionFile?: string };
    if (manifest.sessionFile === undefined) return "";
    const entries = readFileSync(manifest.sessionFile, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as unknown];
        } catch {
          return [];
        }
      });
    return transcriptOf(entries, maxChars);
  } catch {
    return "";
  }
}

export interface SideQuestion {
  question: string;
  /** The conversation so far, as text. */
  conversation: string;
  /** The skill running now, if one is. */
  skill?: { name: string; dir: string; step: string; trace: string[]; session: string };
  /** What is regenerating and has been regenerated this session, a line a pulse. */
  pulses: string[];
  projectDir: string;
  /** turri's own folder: its source, skills, rules and docs. */
  harnessDir: string;
  /** The front end's surface, in its own words (TurriHost.surface): where the person watches the work. None: no view is named. */
  surface?: string;
}

export function sideQuestionPrompt(side: SideQuestion): string {
  const surface = side.surface?.trim() ?? "";
  return renderPrompt("btw/side-question", {
    hosted: surface !== "",
    surface,
    projectDir: side.projectDir,
    harnessDir: side.harnessDir,
    hasConversation: side.conversation.trim() !== "",
    conversation: side.conversation,
    hasSkill: side.skill !== undefined,
    skill: side.skill?.name ?? "",
    hasStep: side.skill !== undefined && side.skill.step !== "",
    step: side.skill?.step ?? "",
    skillDir: side.skill?.dir ?? "",
    hasTrace: side.skill !== undefined && side.skill.trace.length > 0,
    trace: side.skill?.trace.join("\n") ?? "",
    hasSession: side.skill !== undefined && side.skill.session.trim() !== "",
    session: side.skill?.session ?? "",
    hasPulses: side.pulses.length > 0,
    pulses: side.pulses.map((line) => `- ${line}`).join("\n"),
    question: side.question,
  });
}

/** Answers a side question with an agent of its own, read only, on `model`. */
export async function answerSideQuestion(side: SideQuestion, model?: string): Promise<string> {
  const fence = confinedTools({ workdir: side.projectDir, read: [side.projectDir, side.harnessDir], write: [], noBash: true });
  const session = await createExecutor({
    cwd: side.projectDir,
    customTools: fence.tools,
    tools: fence.names,
    model,
    label: "side question",
    role: "chat",
    system: fence.note,
    task: sideQuestionPrompt(side),
    budget: { calls: SIDE_CALLS, finish: [] },
  });
  try {
    const answer = (await ask(session, BEGIN)).trim();
    return answer !== "" ? answer : "(no answer came back)";
  } finally {
    session.dispose();
  }
}

/** The answer to a side question, as it is shown above the question it was asked under. */
export function asideBlock(question: string, answer: string): string {
  return `btw: ${question}\n${answer}`;
}

export const BTW_HOW = "Type your question after /btw - /btw what does this step do?";

/**
 * A question put to the person, where "/btw ..." typed as the answer is a side question: answered, and the same
 * question asked again with the answer above it - the asker never sees it. Only the latest is kept above the question.
 */
export async function askWithAsides(request: AskUserRequest, askUser: AskUser, aside: (question: string) => Promise<string>): Promise<string> {
  let current = request;
  for (;;) {
    const answer = await askUser(current);
    const side = sideQuestionOf(answer);
    if (side === undefined) return answer;
    let reply: string;
    try {
      reply = side === "" ? BTW_HOW : await aside(side);
    } catch (error) {
      reply = `The side question could not be answered: ${error instanceof Error ? error.message : String(error)}`;
    }
    const above = side === "" ? reply : asideBlock(side, reply);
    current = { ...request, context: [above, request.context?.trim() ?? ""].filter((part) => part !== "").join("\n\n") };
  }
}
