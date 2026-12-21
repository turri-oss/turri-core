import type { LedgerEntry } from "../ledger/index.ts";
import type { FailurePlace, TurriEvent } from "./contracts.ts";

/** Where a ledger entry happened, as a failure carries it. */
export function placeOf(entry: LedgerEntry): FailurePlace {
  return {
    run: entry.run,
    ...(entry.job !== undefined ? { job: entry.job } : {}),
    ...(entry.module !== undefined ? { module: entry.module } : {}),
    ...(entry.chat !== undefined ? { chat: entry.chat } : {}),
  };
}

/**
 * A front end's listener threw: a warning coded `TURRI_LISTENER`, its stack the detail - never turri's own error. Given
 * an Error, Node drops the code, so the warning is the message.
 */
export function listenerThrew(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  process.emitWarning(message, { code: "TURRI_LISTENER", ...(error instanceof Error && error.stack !== undefined ? { detail: error.stack } : {}) });
}

/** Plain data of what turri keeps live: a copy a front end may keep, send or change. */
export function snapshot<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
}

/** The events from now on as an async iterable, until `signal` or `closed` is aborted. */
export function eventStream(
  subscribe: (listener: (event: TurriEvent) => void) => () => void,
  signal: AbortSignal | undefined,
  closed: AbortController,
): AsyncIterable<TurriEvent> {
  return {
    [Symbol.asyncIterator]() {
      const queue: TurriEvent[] = [];
      let wake: (() => void) | undefined;
      let ended = false;
      const unsubscribe = subscribe((event) => {
        queue.push(event);
        wake?.();
      });
      const end = () => {
        ended = true;
        unsubscribe();
        wake?.();
      };
      signal?.addEventListener("abort", end, { once: true });
      closed.signal.addEventListener("abort", end, { once: true });
      if (signal?.aborted === true || closed.signal.aborted) end();
      return {
        async next(): Promise<IteratorResult<TurriEvent>> {
          while (queue.length === 0 && !ended) await new Promise<void>((resolve) => (wake = resolve));
          wake = undefined;
          const event = queue.shift();
          return event !== undefined ? { value: event, done: false } : { value: undefined, done: true };
        },
        async return(): Promise<IteratorResult<TurriEvent>> {
          end();
          return { value: undefined, done: true };
        },
      };
    },
  };
}
