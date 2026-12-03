import { type WatchAdapter, type WatchIdentity, type WatchNotice, type WatchSnapshot, type WatchStatus } from './contracts.js';
import type { StoredWatch, WatchStore } from './store.js';

interface WatchOptions {
  cadenceMs?: number | (() => number);
  changed?(): void;
  failed?(error: unknown): void;
}

export class WatchMonitor {
  readonly #current = new Map<string, WatchSnapshot>();
  readonly #pending = new Map<string, Promise<void>>();
  #session: AbortController | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #closed = false;

  constructor(
    private readonly store: WatchStore,
    private readonly adapters: ReadonlyMap<string, WatchAdapter>,
    private readonly options: WatchOptions = {},
  ) {}

  add(identity: WatchIdentity): boolean {
    if (!this.#adapter(identity)) throw new Error('Watch is outside the connection scope');
    if (!identity.id.trim() || identity.id.length > 200) throw new Error('Invalid watch identity');
    return this.store.add(identity);
  }

  list(): readonly WatchStatus[] {
    return this.store.list().map(({ key, identity, label, terminal }) => {
      const adapter = this.#adapter(identity);
      const current = this.#current.get(key);
      return {
        identity, source: adapter?.source ?? identity.connection, label: current?.label ?? label,
        status: adapter ? terminal ?? current?.state ?? 'unavailable' : 'unavailable',
      };
    });
  }

  get notice(): WatchNotice | undefined {
    if (!this.#session) return;
    for (const watch of this.store.list()) {
      const notice = this.#notice(watch);
      if (notice && !this.store.acknowledged(notice.key)) return notice;
    }
  }

  acknowledge(key: string): boolean {
    if (this.notice?.key !== key) return false;
    this.store.acknowledge(key);
    return true;
  }

  async resume(): Promise<void> {
    if (this.#closed) throw new Error('Watch monitor is closed');
    this.#session ??= new AbortController();
    await this.reconcile();
  }

  pause(): void {
    this.#session?.abort();
    this.#session = undefined;
    clearTimeout(this.#timer);
    this.#current.clear();
    this.#pending.clear();
  }

  async reconcile(): Promise<void> {
    const session = this.#session;
    if (!session) return;
    clearTimeout(this.#timer);
    await Promise.all(this.store.list().filter((watch) => !watch.terminal)
      .map((watch) => this.#read(watch, session.signal)));
    if (this.#session !== session) return;
    this.options.changed?.();
    clearTimeout(this.#timer);
    if (this.store.list().some((watch) => !watch.terminal && this.#adapter(watch.identity))) {
      this.#timer = setTimeout(() => {
        void this.reconcile().catch((error: unknown) => this.options.failed?.(error));
      }, typeof this.options.cadenceMs === 'function' ? this.options.cadenceMs() : this.options.cadenceMs ?? 300_000);
      this.#timer.unref();
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.pause();
    this.store.close();
  }

  #adapter(identity: WatchIdentity): WatchAdapter | undefined {
    const adapter = this.adapters.get(identity.connection);
    return adapter?.scope === identity.scope ? adapter : undefined;
  }

  #notice({ key, identity, label, terminal }: StoredWatch): WatchNotice | undefined {
    const adapter = this.#adapter(identity);
    if (!adapter) return;
    if (terminal) return { key: JSON.stringify([key, terminal]), source: adapter.source, label, kind: terminal };
    const snapshot = this.#current.get(key);
    if (!snapshot?.request) return;
    const { id, kind, text } = snapshot.request;
    return { key: JSON.stringify([key, kind, id]), source: adapter.source, label: snapshot.label, kind, text };
  }

  #read(watch: StoredWatch, signal: AbortSignal): Promise<void> | undefined {
    const { key, identity } = watch;
    const existing = this.#pending.get(key);
    if (existing) return existing;
    const adapter = this.#adapter(identity);
    if (!adapter) {
      this.#current.delete(key);
      return;
    }
    const read = this.#refresh(watch, adapter, signal).finally(() => {
      if (this.#pending.get(key) === read) this.#pending.delete(key);
    });
    this.#pending.set(key, read);
    return read;
  }

  async #refresh({ key, identity }: StoredWatch, adapter: WatchAdapter, signal: AbortSignal): Promise<void> {
    let state: WatchSnapshot;
    try {
      state = await adapter.read(identity.id, signal);
    } catch {
      if (!signal.aborted && this.#adapter(identity) === adapter) this.#current.delete(key);
      return;
    }
    if (signal.aborted || this.#adapter(identity) !== adapter) return;
    if (state.state === 'completed' || state.state === 'failed') {
      this.store.finish(key, state.label, state.state);
      this.#current.delete(key);
    } else this.#current.set(key, state);
  }
}
