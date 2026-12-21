import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { ChatLink } from "./chat-contracts.ts";

/**
 * Whether a chat is busy, for what turri tells it of its own accord - a background skill run's end - and so waits: its
 * agent working, or the person typing - or no session to tell yet. Nothing told so interrupts.
 */
export function chatBusy(link: ChatLink, context: () => ExtensionContext | undefined): boolean {
  const session = link.session();
  if (session === undefined || session.isStreaming || session.isCompacting || session.isRetrying) return true;
  const ctx = context();
  try {
    if (ctx !== undefined && (!ctx.isIdle() || ctx.hasPendingMessages())) return true;
    if (ctx?.hasUI === true && ctx.ui.getEditorText().trim() !== "") return true;
  } catch {
    /* a context let go: the session says enough */
  }
  return false;
}

/** Each chat owns its timer. Busy chats and sessions not bound yet retain their pending deliveries. */
export function idleDelivery<T>(
  pi: ExtensionAPI,
  link: ChatLink,
  context: () => ExtensionContext | undefined,
  policy: {
    take: "one" | "all";
    current?: (item: T) => boolean;
    send: (items: T[]) => void;
  },
) {
  const waiting: T[] = [];
  const recheckMs = 2000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function later(ms: number) {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      deliver();
    }, ms);
    timer.unref?.();
  }
  function deliver() {
    if (policy.current) {
      for (let i = waiting.length - 1; i >= 0; i--) if (!policy.current(waiting[i]!)) waiting.splice(i, 1);
    }
    if (!waiting.length) return;
    if (chatBusy(link, context)) return later(recheckMs);
    const batch = waiting.splice(0, policy.take === "all" ? waiting.length : 1);
    try {
      policy.send(batch);
    } catch {
      waiting.unshift(...batch);
    }
    if (waiting.length) later(recheckMs);
  }
  pi.on("agent_settled", () => deliver());
  pi.on("session_start", () => later(0));
  return (item: T) => {
    waiting.push(item);
    later(0);
  };
}
