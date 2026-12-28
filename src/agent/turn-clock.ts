import type { AgentSession } from "@earendil-works/pi-coding-agent";

export function seconds(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** "2 minutes", "90 seconds". */
export function formatLimit(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds % 60 === 0) return `${seconds / 60} minute${seconds === 60 ? "" : "s"}`;
  return `${seconds} second${seconds === 1 ? "" : "s"}`;
}

/** Yield before the next billed request, allowing the current request or tool a bounded grace period. */
export function watchTurn(session: AgentSession, limitMs = 0, graceMs: number, stop: (ms: number, how: string) => void) {
  if (limitMs <= 0) return { dispose() {} };
  let outOfTime = false;
  let stopped = false;
  let backstop: ReturnType<typeof setTimeout> | undefined;
  const endTurn = (how: string) => {
    if (stopped) return;
    stopped = true;
    stop(limitMs, how);
  };
  const unsubscribe = session.subscribe((event) => {
    if (outOfTime && event.type === "turn_start") endTurn("");
  });
  const timer = setTimeout(() => {
    outOfTime = true;
    backstop = setTimeout(() => endTurn(" - and the grace after it: ended where it was"), graceMs);
  }, limitMs);
  return {
    dispose() {
      clearTimeout(timer);
      clearTimeout(backstop);
      unsubscribe();
    },
  };
}
