/**
 * FIFO concurrency gate with dynamic resizing and abortable waiters.
 * Implements system:share-capacity.
 */

interface Waiter {
  grant: () => void;
  cleanup: () => void;
}

function normalizeLimit(limit?: number): number {
  if (limit === undefined || !Number.isFinite(limit) || limit < 1) {
    return Infinity;
  }
  return Math.floor(limit);
}

// system:share-capacity - independent pool of simultaneous grants
export class ConcurrencyGate {
  #limit: number;
  #active = 0;
  #queue: Waiter[] = [];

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

    if (this.#active < this.#limit) {
      this.#active++;
      return Promise.resolve(this.#makeRelease());
    }

    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = {
        grant: () => {
          waiter.cleanup();
          this.#active++;
          resolve(this.#makeRelease());
        },
        cleanup: () => {
          if (signal) {
            signal.removeEventListener("abort", onAbort);
          }
        },
      };

      const onAbort = () => {
        const idx = this.#queue.indexOf(waiter);
        if (idx !== -1) {
          this.#queue.splice(idx, 1);
        }
        waiter.cleanup();
        reject(signal?.reason);
      };

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }
      this.#queue.push(waiter);
    });
  }

  #makeRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#active--;
      this.#drain();
    };
  }

  #drain(): void {
    while (this.#active < this.#limit && this.#queue.length > 0) {
      const next = this.#queue.shift();
      next?.grant();
    }
  }
}
