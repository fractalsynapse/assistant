import type { WatchAdapter, WatchIdentity, WatchNotice, WatchReplyResult, WatchRequest, WatchSnapshot, WatchStatus } from './contracts.js';
import type { StoredWatch, WatchStore } from './store.js';
import { WatchSubscription } from './subscription.js';

interface WatchOptions {
  cadenceMs?: number | (() => number);
  reconnectMs?: number;
  changed?(): void;
  failed?(error: unknown): void;
}

interface ReplyTarget {
  token: string;
  watch: StoredWatch;
  request: WatchRequest;
  adapter: WatchAdapter;
}

export class WatchMonitor {
  readonly #current = new Map<string, WatchSnapshot>();
  readonly #pending = new Map<string, Promise<void>>();
  readonly #feeds = new Map<string, WatchSubscription>();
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
    const selected = this.reply?.token;
    for (const watch of this.store.list()) {
      const notice = this.#notice(watch);
      if (notice && (!notice.replyToken || notice.replyToken === selected) && !this.store.acknowledged(notice.key)) return notice;
    }
  }

  get reply(): { token: string; text: string; source: string } | undefined {
    const target = this.#replyTarget();
    if (target) return { token: target.token, text: target.request.text, source: target.adapter.source };
  }

  async answer(token: string, text: string): Promise<WatchReplyResult> {
    const target = this.#replyTarget(token);
    const signal = this.#session?.signal;
    if (!target || !signal || !text.trim() || text.length > 4000) return 'stale';
    const { adapter, watch, request } = target;
    const current = await this.#readReply(target, signal);
    if (!current || signal.aborted || this.#adapter(watch.identity) !== adapter) return 'unavailable';
    if (current.state !== 'waiting' || current.request?.kind !== 'question' ||
        current.request.id !== request.id || current.request.text !== request.text) {
      return 'stale';
    }
    if (this.store.replied(watch.key, request.id)) return 'uncertain-open';
    if (this.reply?.token !== token || !this.store.reserveReply(watch.key, request.id)) return 'stale';
    try {
      const queued = await adapter.answer!(watch.identity.id, request.id, text.trim(), signal);
      if (!signal.aborted && this.#adapter(watch.identity) === adapter) {
        this.store.settleReply(watch.key, request.id, 'queued');
        this.#observe(watch, queued);
      }
      return 'queued';
    } catch {
      if (signal.aborted || this.#adapter(watch.identity) !== adapter) return 'uncertain';
      this.store.settleReply(watch.key, request.id, 'uncertain');
      const observed = await this.#readReply(target, signal);
      if (!observed) return 'uncertain';
      return observed.request?.id === request.id ? 'uncertain-open' : 'uncertain-moved';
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
    for (const key of this.#feeds.keys()) this.#stopFeed(key);
  }

  disconnect(connection: string): void {
    for (const { key, identity } of this.store.list()) {
      if (identity.connection !== connection) continue;
      this.#stopFeed(key);
      this.#current.delete(key);
    }
  }

  async reconcile(): Promise<void> {
    const session = this.#session;
    if (!session) return;
    clearTimeout(this.#timer);
    const outstanding = this.store.list().filter((watch) => !watch.terminal);
    await Promise.all(outstanding.map((watch) => this.#read(watch, session.signal)));
    if (this.#session !== session) return;
    this.options.changed?.();
    clearTimeout(this.#timer);
    const live = this.store.list().filter((watch) => !watch.terminal && this.#adapter(watch.identity));
    for (const watch of live) this.#startFeed(watch);
    if (live.length) {
      this.#timer = setTimeout(() => {
        void this.reconcile().catch((error: unknown) => this.options.failed?.(error));
      }, typeof this.options.cadenceMs === 'function' ? this.options.cadenceMs() : this.options.cadenceMs ?? 300_000);
      this.#timer.unref();
    }
  }

  #startFeed(watch: StoredWatch): void {
    if (this.#feeds.has(watch.key)) return;
    const adapter = this.#adapter(watch.identity);
    if (!adapter?.follow) return;
    const feed = new WatchSubscription(watch.identity.id, adapter.follow.bind(adapter), async (signal) => {
      await this.#read(watch, signal);
      if (!signal.aborted || this.#session) this.options.changed?.();
    }, (error) => this.options.failed?.(error), this.options.reconnectMs ?? 2000);
    this.#feeds.set(watch.key, feed);
  }

  #stopFeed(key: string): void {
    this.#feeds.get(key)?.close();
    this.#feeds.delete(key);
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
    if (this.store.replied(key, id)) return;
    const notice = { key: JSON.stringify([key, kind, id]), source: adapter.source, label: snapshot.label, kind, text };
    return kind === 'question' && adapter.answer ? { ...notice, replyToken: replyToken(key, id) } : notice;
  }

  #replyTarget(token?: string): ReplyTarget | undefined {
    if (!this.#session) return;
    for (const watch of this.store.list()) {
      const adapter = this.#adapter(watch.identity);
      const current = this.#current.get(watch.key);
      const request = current?.request;
      if (watch.terminal || !adapter?.answer || current?.state !== 'waiting' || request?.kind !== 'question') continue;
      const candidate = replyToken(watch.key, request.id);
      if (token !== undefined ? token !== candidate : this.store.replied(watch.key, request.id)) continue;
      return { token: candidate, watch, request, adapter };
    }
  }

  async #readReply({ watch, adapter }: ReplyTarget, signal: AbortSignal): Promise<WatchSnapshot | undefined> {
    let snapshot: WatchSnapshot;
    try {
      snapshot = await adapter.read(watch.identity.id, signal);
    } catch {
      return;
    }
    if (signal.aborted || this.#adapter(watch.identity) !== adapter) return;
    this.#observe(watch, snapshot);
    return snapshot;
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

  async #refresh(watch: StoredWatch, adapter: WatchAdapter, signal: AbortSignal): Promise<void> {
    const { key, identity } = watch;
    let state: WatchSnapshot;
    try {
      state = await adapter.read(identity.id, signal);
    } catch {
      if (!signal.aborted && this.#adapter(identity) === adapter) this.#current.delete(key);
      return;
    }
    if (signal.aborted || this.#adapter(identity) !== adapter) return;
    this.#observe(watch, state);
  }

  #observe({ key }: StoredWatch, state: WatchSnapshot): void {
    if (state.state === 'completed' || state.state === 'failed') {
      this.store.finish(key, state.label, state.state);
      this.#current.delete(key);
      this.#stopFeed(key);
    } else this.#current.set(key, state);
  }
}

function replyToken(watch: string, request: string): string {
  return 'watch:' + JSON.stringify([watch, request]);
}
