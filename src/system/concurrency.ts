interface Waiter {
  grant: () => void;
}

function normalizeLimit(limit?: number): number {
  if (limit !== undefined && limit >= 1) return Math.floor(limit);
  return Infinity;
}

export class ConcurrencyGate {
  #active = 0;
  #limit: number;
  readonly #waiters: Waiter[] = [];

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
      this.#active++;
      return Promise.resolve(this.#makeRelease());
    }
    return new Promise<() => void>((resolve, reject) => {
      const onAbort = (): void => {
        const idx = this.#waiters.indexOf(waiter);
        if (idx >= 0) this.#waiters.splice(idx, 1);
        reject(signal?.reason);
      };
      const waiter: Waiter = {
        grant: () => {
          signal?.removeEventListener("abort", onAbort);
          this.#active++;
          resolve(this.#makeRelease());
        },
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#waiters.push(waiter);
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
    while (this.#active < this.#limit && this.#waiters.length > 0) {
      const next = this.#waiters.shift();
      next?.grant();
    }
  }
}
