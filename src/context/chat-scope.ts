// Chat scope tracking across asynchronous work and loaded library copies.
// func-id: track-chat

import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The chat a piece of work runs for: its tools, its commands, its event handlers - and what they start, a pulse
 * queued from them among it. A turri session holds several chats (chats.ts); what each keeps for itself rides along
 * with its work here: its id, which pulses and the ledger's events carry.
 */
export interface ChatScope {
  id: string;
  /** The questions it asks now, each with what declines it: a host declines them with `Turri.decline`. */
  readonly asking: Set<() => void>;
}

const CHAT_SCOPE_KEY = Symbol.for("turri.chat-scope");
const globalScope = globalThis as Record<symbol, AsyncLocalStorage<ChatScope> | undefined>;
const chatStorage: AsyncLocalStorage<ChatScope> = (globalScope[CHAT_SCOPE_KEY] ??= new AsyncLocalStorage<ChatScope>());

/** The chat this code runs for - undefined outside every chat: the command line, a test. */
export function currentChat(): ChatScope | undefined {
  return chatStorage.getStore();
}

/** Run `work` for `chat`: what it starts, and what that starts, is the chat's. */
export function inChat<T>(chat: ChatScope, work: () => T): T {
  return chatStorage.run(chat, work);
}
