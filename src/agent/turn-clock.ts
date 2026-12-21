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

/** A normal turn yields at its limit. A coding turn can keep working while tokens arrive or tools run,
 * until a full interval of silence or the hard outer cap. Do not interrupt a billed request in flight. */
export function watchTurn(
  session: AgentSession,
  timing: { limitMs: number; silenceMs?: number; maxMs?: number } | undefined,
  graceMs: number,
  progress: Readonly<{ toolsRunning: number; lastActiveAt: number }>,
  stop: (ms: number, how: string) => void,
) {
  const limitMs = timing?.limitMs ?? 0;
  const silenceMs = timing?.silenceMs;
  const maxMs = Math.max(limitMs, timing?.maxMs ?? limitMs);
  const timed = limitMs > 0;
  const liveness = timed && silenceMs !== undefined && silenceMs > 0;
  let outOfTime = false;
  let pastSoftLimit = false;
  let softTimer: ReturnType<typeof setTimeout> | undefined;
  let outerTimer: ReturnType<typeof setTimeout> | undefined;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  let backstop: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const endTurn = (reachedMs: number, how: string) => {
    if (stopped) return;
    stopped = true;
    if (silenceTimer !== undefined) {
      clearTimeout(silenceTimer);
      silenceTimer = undefined;
    }
    stop(reachedMs, how);
  };
  const scheduleSilence = (waitMs = silenceMs ?? 0) => {
    if (silenceTimer !== undefined) {
      clearTimeout(silenceTimer);
      silenceTimer = undefined;
    }
    if (!liveness || !pastSoftLimit || outOfTime || stopped || progress.toolsRunning > 0 || waitMs <= 0) return;
    silenceTimer = setTimeout(() => {
      silenceTimer = undefined;
      if (progress.toolsRunning > 0 || outOfTime || stopped) return;
      endTurn(limitMs, ` - silent for ${seconds(silenceMs)}`);
    }, waitMs);
  };
  const activity = (retryDelayMs?: number) => {
    if (!liveness || !pastSoftLimit || outOfTime || stopped) return;
    scheduleSilence((retryDelayMs ?? 0) + silenceMs);
  };
  const deadline = liveness ? maxMs : limitMs;
  const atNextRequest = timed
    ? session.subscribe((event) => {
        if (outOfTime && (event as { type?: string }).type === "turn_start") endTurn(deadline, "");
      })
    : undefined;
  // At the hard limit, yield before the next model request. A hung request gets only the grace period.
  if (timed) {
    if (liveness) {
      softTimer = setTimeout(() => {
        pastSoftLimit = true;
        if (outOfTime || stopped || progress.toolsRunning > 0) return;
        const silentFor = Date.now() - progress.lastActiveAt;
        if (silentFor >= silenceMs) endTurn(limitMs, ` - silent for ${seconds(silenceMs)}`);
        else scheduleSilence(silenceMs - silentFor);
      }, limitMs);
    }
    outerTimer = setTimeout(() => {
      if (silenceTimer !== undefined) clearTimeout(silenceTimer);
      outOfTime = true;
      backstop = setTimeout(() => endTurn(deadline, " - and the grace after it: ended where it was"), graceMs);
    }, deadline);
  }
  return {
    activity,
    dispose() {
      clearTimeout(softTimer);
      clearTimeout(outerTimer);
      clearTimeout(silenceTimer);
      clearTimeout(backstop);
      atNextRequest?.();
    },
  };
}
