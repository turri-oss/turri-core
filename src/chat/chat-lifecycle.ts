import type { ChatDriver, ChatState } from "./chat-contracts.ts";
import type { AgentSession } from "@earendil-works/pi-coding-agent";

/** A chat's session, as stopping what it does reaches it. */
export type Stoppable = Pick<AgentSession, "isStreaming" | "isCompacting" | "isRetrying" | "isBashRunning" | "abort" | "abortBash">;

/** A second interrupt this soon after one that stopped something stops nothing more and ends nothing: one pressed twice to be sure. */
export const INTERRUPT_SETTLE_MS = 500;

/**
 * ctrl+c in a chat, the terminal's or a host's: what the chat is doing stopped - its turn, a skill or a tool in it, a
 * `!` command, a compaction, a retry - and nothing in the other chats. `stopTurn` ends its turn: pi's own esc in the
 * terminal. A chat doing nothing gets `idle`'s answer - the session ended - unless the last interrupt, at `lastStop`,
 * stopped something a moment ago: then it is `ignored`.
 */
export function interruptChat<R>(
  session: Stoppable,
  asked: { lastStop: number; now?: number; stopTurn?: () => void; idle: () => R },
): "stopped" | "ignored" | R {
  if (session.isBashRunning || session.isStreaming || session.isCompacting || session.isRetrying) {
    if (session.isBashRunning) session.abortBash();
    if (session.isStreaming) (asked.stopTurn ?? (() => void session.abort()))();
    else if (session.isCompacting || session.isRetrying) void session.abort();
    return "stopped";
  }
  if ((asked.now ?? Date.now()) - asked.lastStop < INTERRUPT_SETTLE_MS) return "ignored";
  return asked.idle();
}

/** A chat's title from what it says: its name, else its first message, short. */
export function titleOf(session: AgentSession | undefined): string | undefined {
  if (session === undefined) return undefined;
  try {
    const named = session.sessionManager.getSessionName()?.trim();
    if (named) return named;
    for (const message of session.messages) {
      if (message.role !== "user") continue;
      const content = (message as { content?: unknown }).content;
      const text =
        typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part as { text?: string }).text ?? "").join(" ") : "";
      const words = text.replace(/\s+/g, " ").trim();
      if (words !== "") return words.length > TITLE_CHARS ? `${words.slice(0, TITLE_CHARS - 1)}…` : words;
    }
  } catch {
    /* a session let go has no title to read */
  }
  return undefined;
}

const TITLE_CHARS = 32;

/** A chat's open questions: `onChange` told as each opens and closes - the chat's "question" status. */
export function watchedQuestions(onChange: () => void): Set<() => void> {
  const questions = new Set<() => void>();
  const add = questions.add.bind(questions);
  const remove = questions.delete.bind(questions);
  questions.add = (decline) => {
    add(decline);
    onChange();
    return questions;
  };
  questions.delete = (decline) => {
    const had = remove(decline);
    if (had) onChange();
    return had;
  };
  return questions;
}

/** The driver builds pi's extension during create. Route it to the right chat, even after a failed open. */
export function chatOpenings() {
  let pending: Promise<unknown> = Promise.resolve();
  let attaching: ChatState | undefined;
  return {
    attaching: () => attaching,
    next<T>(open: () => Promise<T>): Promise<T> {
      const done = pending.then(open);
      pending = done.catch(() => undefined);
      return done;
    },
    async attach(driver: ChatDriver, chat: ChatState, file: string | undefined) {
      attaching = chat;
      try {
        await driver.create(chat, file);
      } finally {
        attaching = undefined;
      }
    },
  };
}
