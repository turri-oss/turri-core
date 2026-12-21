/** FIFO capacity for one pool. Cancellation removes a waiter; only its owner can release an acquired slot. */
export class ConcurrencyGate {
  #limit = Infinity;
  #active = 0;
  readonly #waiting = new Set<() => void>();

  constructor(limit?: number) {
    this.resize(limit);
  }

  get active() {
    return this.#active;
  }
  get limit() {
    return this.#limit;
  }
  get full() {
    return this.#active >= this.#limit;
  }

  resize(limit?: number): void {
    this.#limit = limit !== undefined && limit >= 1 ? Math.floor(limit) : Infinity;
    this.#drain();
  }

  acquire(signal?: AbortSignal): Promise<() => void> {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const cancel = () => {
        this.#waiting.delete(grant);
        reject(signal?.reason);
      };
      const grant = () => {
        signal?.removeEventListener("abort", cancel);
        this.#active++;
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          this.#active--;
          this.#drain();
        });
      };
      if (!this.full) return grant();
      this.#waiting.add(grant);
      signal?.addEventListener("abort", cancel, { once: true });
    });
  }

  #drain(): void {
    for (const grant of this.#waiting) {
      if (this.full) break;
      this.#waiting.delete(grant);
      grant();
    }
  }
}
