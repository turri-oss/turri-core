// Independent capacity gate granting simultaneous slots in FIFO order with dynamic resizing and cancellation.
interface Waiter {
  resolve: (release: () => void) => void;
  reject: (reason?: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

function normalizeLimit(limit?: number): number {
  if (limit === undefined || !Number.isFinite(limit) || limit < 1) return Infinity;
  return Math.floor(limit);
}

export class ConcurrencyGate {
  #active = 0;
  #limit: number;
  #waiters: Waiter[] = [];

  constructor(limit?: number) {
    this.#limit = normalizeLimit(limit);
  }

  get active(): number {
    return this.#active;
  }

  get limit(): number {
    return this.#limit;
  }

  get full(): boolean {
    return this.#active >= this.#limit;
  }

  resize(limit?: number): void {
    this.#limit = normalizeLimit(limit);
    this.#drain();
  }

  acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      return Promise.reject(signal.reason);
    }
    if (this.#active < this.#limit && this.#waiters.length === 0) {
      this.#active += 1;
      return Promise.resolve(this.#makeRelease());
    }
    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, signal };
      if (signal) {
        const onAbort = (): void => {
          const index = this.#waiters.indexOf(waiter);
          if (index !== -1) this.#waiters.splice(index, 1);
          signal.removeEventListener("abort", onAbort);
          reject(signal.reason);
        };
        waiter.onAbort = onAbort;
        signal.addEventListener("abort", onAbort, { once: true });
      }
      this.#waiters.push(waiter);
    });
  }

  #makeRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#active -= 1;
      this.#drain();
    };
  }

  #drain(): void {
    while (this.#active < this.#limit && this.#waiters.length > 0) {
      const next = this.#waiters.shift();
      if (!next) break;
      if (next.signal && next.onAbort) {
        next.signal.removeEventListener("abort", next.onAbort);
      }
      this.#active += 1;
      next.resolve(this.#makeRelease());
    }
  }
}
