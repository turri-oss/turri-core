import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DECLINED, runAsk, type AskUser, type AskUserIO, type AskUserRequest, type DialogAsked } from "../agent/index.ts";
import { askWithAsides } from "./btw.ts";
import { appendChatEntry, INTERVIEW_ENTRY, type Exchange } from "./chat-entries.ts";
import { currentChat } from "../context/index.ts";
import { createAskUserTool } from "../skills/index.ts";

export type { Exchange };

export const NO_USER_ANSWER =
  "No user is available to answer. Decide yourself what is yours to decide - the ***plain you were asked to write, a choice the " +
  "***plain leaves open - and say in your report what you assumed. What you asked because it is the person's - their testing " +
  "scripts, their config, any file of theirs you would replace or delete - leave as it is: say what you would change and why, " +
  "and go on without it.";

export function askUserVia(
  ctx: ExtensionContext,
  onExchange: (question: string, answer: string, said?: string) => void,
  aside?: (question: string) => Promise<string>,
  dialogs?: AskUserIO,
): AskUser {
  return async (request) => {
    if (dialogs === undefined && !ctx.hasUI) {
      return NO_USER_ANSWER;
    }
    const { declining, done } = asking(ctx.signal);
    if (dialogs === undefined) ctx.ui.setWorkingMessage("waiting for your answer");
    try {
      const io = dialogs !== undefined ? hostDialogs(dialogs, declining) : uiDialogs(ctx, declining);
      const askingNow: AskUser = (asked) => runAsk(asked, io);
      const bare: AskUserRequest = { ...request, said: undefined };
      const given = declining.declined ? DECLINED : aside !== undefined ? await askWithAsides(bare, askingNow, aside) : await askingNow(bare);
      const answer = declining.declined ? DECLINED : given;
      onExchange(
        request.question,
        answer,
        [request.context, request.said]
          .map((part) => part?.trim() ?? "")
          .filter((part) => part !== "")
          .join("\n\n") || undefined,
      );
      return answer;
    } finally {
      done();
      if (dialogs === undefined) ctx.ui.setWorkingMessage();
    }
  };
}

interface Declining {
  declined: boolean;
  close: (() => void) | undefined;
}

export function asking(turn: AbortSignal | undefined): { declining: Declining; decline: () => void; done: () => void } {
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

export function hostDialogs(dialogs: AskUserIO, declining: Declining): AskUserIO {
  const until = (asked: (signal: AbortSignal) => Promise<string | undefined>) => {
    if (declining.declined) return Promise.resolve(undefined);
    const over = new AbortController();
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

export function chatAskUserTool(dialogs?: AskUserIO, afterAnswer?: (answer: string) => string | undefined): ReturnType<typeof createAskUserTool> {
  let conversation: ExtensionContext | undefined;
  const tool = createAskUserTool(
    (request) =>
      conversation !== undefined ? askUserVia(conversation, () => {}, undefined, dialogs)(request) : Promise.resolve("No user is available to answer."),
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
      conversation = args[4];
      const result = await tool.execute(...args);
      const answer = result.details?.answer;
      const note = answer !== undefined && answer !== "" ? afterAnswer?.(answer) : undefined;
      return note !== undefined ? { ...result, content: [...result.content, { type: "text" as const, text: note }] } : result;
    },
  };
}

export function recordExchange(pi: ExtensionAPI, exchange: Exchange): void {
  try {
    appendChatEntry(pi, INTERVIEW_ENTRY, exchange);
  } catch {
    // The trace still carries it; a rendering failure must not lose the answer.
  }
}

export function conversationContext(ctx: ExtensionContext, summary: string | undefined): string | undefined {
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
