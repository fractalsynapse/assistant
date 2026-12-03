import { setTimeout as delay } from 'node:timers/promises';
import type { WatchAdapter } from './contracts.js';

export class WatchSubscription {
  readonly #lifetime = new AbortController();
  #refreshing = false;
  #dirty = false;

  constructor(
    id: string,
    follow: NonNullable<WatchAdapter['follow']>,
    private readonly refresh: (signal: AbortSignal) => Promise<void>,
    private readonly failed: (error: unknown) => void,
    initialRetry: number,
  ) {
    void this.#run(id, follow, initialRetry).catch((error: unknown) => {
      if (!this.#lifetime.signal.aborted) this.failed(error);
    });
  }

  close(): void { this.#lifetime.abort(); }

  async #run(id: string, follow: NonNullable<WatchAdapter['follow']>, initialRetry: number): Promise<void> {
    const signal = this.#lifetime.signal;
    let retry = initialRetry;
    while (!signal.aborted) {
      try {
        await follow(id, () => { retry = initialRetry; this.#hint(signal); }, signal);
      } catch {
        // Reconciliation remains available when the subscription cannot be opened.
      }
      await delay(retry, undefined, { signal, ref: false });
      retry = Math.min(retry * 2, 60_000);
      await this.refresh(signal);
    }
  }

  #hint(signal: AbortSignal): void {
    if (signal.aborted) return;
    this.#dirty = true;
    if (this.#refreshing) return;
    this.#refreshing = true;
    void this.#flush(signal).catch((error: unknown) => {
      if (!signal.aborted) this.failed(error);
    }).finally(() => { this.#refreshing = false; });
  }

  async #flush(signal: AbortSignal): Promise<void> {
    while (this.#dirty && !signal.aborted) {
      await delay(100, undefined, { signal, ref: false });
      this.#dirty = false;
      await this.refresh(signal);
    }
  }
}
