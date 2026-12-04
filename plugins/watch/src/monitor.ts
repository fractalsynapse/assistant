import { createHash } from 'node:crypto';
import { ServiceAccessDenied } from '../../mcp/src/http-access.js';
import type {
  WatchAdapter, WatchCurrentResult, WatchIdentity, WatchNotice, WatchReplyOffer, WatchReplyResult, WatchRequest, WatchSnapshot, WatchStatus,
} from './contracts.js';
import type { StoredWatch, WatchStore } from './store.js';
import { WatchSubscription } from './subscription.js';

const reviewTokenPrefix = 'review:';
const replyTokenPrefix = 'watch:';

interface WatchOptions {
  cadenceMs?: number | (() => number);
  reconnectMs?: number;
  changed?(): void;
  failed?(error: unknown): void;
}

interface InputTarget {
  token: string;
  watch: StoredWatch;
  request: WatchRequest;
  adapter: WatchAdapter;
}

interface ReplySubmission {
  watchKey: string;
  signal: AbortSignal;
  receiptSeen: boolean;
}

export class WatchMonitor {
  readonly #current = new Map<string, WatchSnapshot>();
  readonly #pending = new Map<string, Promise<void>>();
  readonly #submitting = new Map<string, ReplySubmission>();
  readonly #connectionLifetimes = new Map<string, AbortController>();
  readonly #feeds = new Map<string, WatchSubscription>();
  readonly #timelines = new Map<string, { execution: string; subscription: WatchSubscription }>();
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

  async watchCurrent(source: string, scope?: string): Promise<WatchCurrentResult> {
    const session = this.#session;
    if (!session) return { outcome: 'unavailable' };
    const matches = [...this.adapters].filter(([, adapter]) => adapter.current && adapter.source === source &&
      (scope === undefined || adapter.scope.toLowerCase() === scope.toLowerCase()));
    const selected = matches[0];
    if (!selected) return { outcome: 'no-connection' };
    if (matches.length > 1) return { outcome: 'ambiguous' };
    const [connection, adapter] = selected;
    const signal = this.#connectionSignal(connection, session.signal);
    let id: string | undefined;
    try {
      id = await adapter.current!(signal);
    } catch {
      return { outcome: 'unavailable' };
    }
    if (signal.aborted || this.adapters.get(connection) !== adapter) return { outcome: 'unavailable' };
    if (!id) return { outcome: 'no-workflow' };
    const added = this.add({ connection, scope: adapter.scope, id });
    if (added) void this.reconcile().catch((error: unknown) => this.options.failed?.(error));
    return { outcome: added ? 'added' : 'already-watching', scope: adapter.scope };
  }

  list(): readonly WatchStatus[] {
    return this.store.list().map(({ key, identity, label, terminal }) => {
      const adapter = this.#adapter(identity);
      const current = this.#current.get(key);
      const status = this.#session ? current?.state ?? 'unavailable' : 'paused';
      return {
        identity, source: adapter?.source ?? identity.connection, label: current?.label ?? label,
        status: adapter ? terminal ?? status : 'unavailable',
      };
    });
  }

  get notice(): WatchNotice | undefined {
    if (!this.#session) return;
    const selected = this.#replyTarget()?.token;
    for (const watch of this.store.list()) {
      const notice = this.#notice(watch);
      if (notice && (!notice.replyToken || notice.replyToken === selected) &&
          !this.store.acknowledged(notice.key)) return notice;
    }
  }

  get reply(): WatchReplyOffer | undefined {
    const target = this.#replyTarget();
    if (!target) return;
    return {
      token: target.token, text: target.request.text, source: target.adapter.source,
      offered: this.store.latestOffer() === target.token,
    };
  }

  get review(): { token: string; source: string } | undefined {
    if (!this.#session) return;
    const token = this.store.latestAcknowledgment(reviewTokenPrefix);
    const target = token && this.#reviewTarget(token);
    if (target) return { token: target.token, source: target.adapter.source };
  }

  async reviewLink(token: string): Promise<string | undefined> {
    const target = this.#reviewTarget(token);
    const session = this.#session;
    if (!target || !session || !this.store.acknowledged(token)) return;
    const { adapter, watch, request } = target;
    const signal = this.#connectionSignal(watch.identity.connection, session.signal);
    const stillCurrent = () => !signal.aborted && this.#reviewTarget(token)?.adapter === adapter;
    try {
      const result = await adapter.resolveReview!(watch.identity.id, request, signal);
      if (!stillCurrent()) return;
      if ('url' in result) return result.url;
      this.#observe(watch, result.snapshot);
    } catch (error) {
      if (!(error instanceof ServiceAccessDenied)) throw error;
      if (stillCurrent()) this.#readFailed(watch, adapter, signal, error);
    }
  }

  async answer(token: string, text: string): Promise<WatchReplyResult> {
    const target = this.#replyTarget(token);
    const session = this.#session;
    if (!target || !session || !text.trim() || text.length > 4000) return 'stale';
    const { adapter, watch, request } = target;
    const signal = this.#connectionSignal(watch.identity.connection, session.signal);
    const current = await this.#readReply(target, signal);
    if (!current || signal.aborted || this.#adapter(watch.identity) !== adapter) return 'unavailable';
    this.#observe(watch, current);
    if (current.state !== 'waiting' || current.request?.kind !== 'question' || current.request.canAnswer === false ||
        current.request.id !== request.id || current.request.text !== request.text) {
      return 'stale';
    }
    if (this.store.replied(watch.key, request.id)) return 'uncertain-open';
    if (this.reply?.token !== token) return 'stale';
    const operation = this.store.reserveReply(watch.key, request.id);
    if (!operation) return 'stale';
    const submission = { watchKey: watch.key, signal, receiptSeen: false };
    this.#submitting.set(operation, submission);
    try {
      const queued = await adapter.answer!(watch.identity.id, request.id, text.trim(), signal, operation);
      if (!signal.aborted && this.#adapter(watch.identity) === adapter) {
        this.store.settleReply(watch.key, request.id, 'queued');
        if (!submission.receiptSeen) this.#observe(watch, queued);
      }
      return 'queued';
    } catch {
      return await this.#reconcileReply(target, operation, submission);
    } finally {
      this.#submitting.delete(operation);
    }
  }

  async #reconcileReply(target: InputTarget, operation: string, submission: ReplySubmission): Promise<WatchReplyResult> {
    const { watch, request, adapter } = target;
    const { signal } = submission;
    if (signal.aborted || this.#adapter(watch.identity) !== adapter) return 'uncertain';
    const observed = submission.receiptSeen ? undefined : await this.#readReply(target, signal);
    if (signal.aborted || this.#adapter(watch.identity) !== adapter) return 'uncertain';
    const verified = submission.receiptSeen || (observed && hasReplyReceipt(observed, request.id, operation));
    this.store.settleReply(watch.key, request.id, verified ? 'queued' : 'uncertain');
    // The background refresh already applied the snapshot that verified this reply.
    if (submission.receiptSeen) return 'queued';
    if (!observed) return 'uncertain';
    // Persist the reply result before a terminal snapshot stops further reads.
    this.#observe(watch, observed);
    if (verified) return 'queued';
    return observed.request?.id === request.id ? 'uncertain-open' : 'uncertain-moved';
  }

  acknowledge(key: string): boolean {
    if (key.startsWith(replyTokenPrefix) && this.#replyTarget()?.token === key) {
      this.store.acknowledgeOffer(key);
      return true;
    }
    if (this.notice?.key !== key) return false;
    this.store.acknowledge(key);
    return true;
  }

  async resume(): Promise<void> {
    if (this.#closed) throw new Error('Watch monitor is closed');
    this.#session ??= new AbortController();
    await this.reconcile(true);
  }

  pause(): void {
    this.#session?.abort();
    this.#session = undefined;
    clearTimeout(this.#timer);
    this.#current.clear();
    this.#pending.clear();
    for (const key of this.#feeds.keys()) this.#stopFeed(key);
    for (const key of this.#timelines.keys()) this.#stopTimeline(key);
  }

  disconnect(connection: string): void {
    this.#connectionLifetimes.get(connection)?.abort();
    this.#connectionLifetimes.delete(connection);
    for (const { key, identity } of this.store.list()) {
      if (identity.connection !== connection) continue;
      this.#stopFeed(key);
      this.#stopTimeline(key);
      this.#current.delete(key);
    }
    this.options.changed?.();
  }

  async reconcile(recoverTerminal = false): Promise<void> {
    const session = this.#session;
    if (!session) return;
    clearTimeout(this.#timer);
    const outstanding = this.store.list().filter((watch) =>
      !watch.terminal || (recoverTerminal && this.store.hasReplyToRecover(watch.key)));
    await Promise.all(outstanding.map((watch) => this.#read(watch, session.signal)));
    if (this.#session !== session) return;
    this.options.changed?.();
    clearTimeout(this.#timer);
    const live = this.store.list().filter((watch) => !watch.terminal && this.#adapter(watch.identity));
    for (const watch of live) if (!watch.accessNotice) this.#startFeed(watch);
    if (live.length) {
      this.#timer = setTimeout(() => {
        void this.reconcile().catch((error: unknown) => this.options.failed?.(error));
      }, typeof this.options.cadenceMs === 'function' ? this.options.cadenceMs() : this.options.cadenceMs ?? 300_000);
      this.#timer.unref();
    }
  }

  #startFeed(watch: StoredWatch): void {
    if (this.#feeds.has(watch.key) || !this.#current.has(watch.key)) return;
    const adapter = this.#adapter(watch.identity);
    if (!adapter?.follow) return;
    this.#feeds.set(watch.key, this.#subscribe(watch, watch.identity.id, adapter.follow.bind(adapter)));
  }

  #subscribe(watch: StoredWatch, id: string, follow: NonNullable<WatchAdapter['follow']>): WatchSubscription {
    return new WatchSubscription(id, follow, async (signal) => {
      await this.#read(watch, signal);
      if (!signal.aborted || this.#session) this.options.changed?.();
    }, (error) => this.options.failed?.(error), this.options.reconnectMs ?? 2000);
  }

  #trackTimeline(watch: StoredWatch, execution: string | undefined): void {
    const { key, identity } = watch;
    if (this.#timelines.get(key)?.execution === execution) return;
    this.#stopTimeline(key);
    const adapter = this.#adapter(identity);
    if (!execution || !adapter?.timeline) return;
    const subscription = this.#subscribe(watch, execution, (selected, hint, signal) =>
      adapter.timeline!(selected, this.store.cursor(key, selected), (point) => {
        if (!signal.aborted && this.#adapter(identity) === adapter && this.store.advance(key, selected, point)) hint();
      }, signal));
    this.#timelines.set(key, { execution, subscription });
  }

  #stopFeed(key: string): void {
    this.#feeds.get(key)?.close();
    this.#feeds.delete(key);
  }

  #stopTimeline(key: string): void {
    this.#timelines.get(key)?.subscription.close();
    this.#timelines.delete(key);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.pause();
    this.#connectionLifetimes.clear();
    this.store.close();
  }

  #connectionSignal(connection: string, signal: AbortSignal): AbortSignal {
    let lifetime = this.#connectionLifetimes.get(connection);
    if (!lifetime) {
      lifetime = new AbortController();
      this.#connectionLifetimes.set(connection, lifetime);
    }
    return AbortSignal.any([lifetime.signal, signal]);
  }

  #adapter(identity: WatchIdentity): WatchAdapter | undefined {
    const adapter = this.adapters.get(identity.connection);
    return adapter?.scope === identity.scope ? adapter : undefined;
  }

  #notice({ key, identity, label, terminal, accessNotice }: StoredWatch): WatchNotice | undefined {
    const adapter = this.#adapter(identity);
    if (!adapter) return;
    if (accessNotice && !this.store.acknowledged(accessNotice)) {
      return { key: accessNotice, source: adapter.source, label, kind: 'access-denied' };
    }
    for (const { gate, recovery } of this.store.recoveredReplies(key)) {
      const noticeKey = JSON.stringify([key, gate, 'recovered-reply', recovery]);
      if (!this.store.acknowledged(noticeKey)) {
        return { key: noticeKey, source: adapter.source, label: this.#current.get(key)?.label ?? label, kind: `reply-${recovery}` };
      }
    }
    if (terminal) {
      const submitting = [...this.#submitting.values()].some(
        (reply) => reply.watchKey === key && !reply.signal.aborted,
      );
      if (!submitting) return { key: JSON.stringify([key, terminal]), source: adapter.source, label, kind: terminal };
      return;
    }
    const snapshot = this.#current.get(key);
    if (!snapshot?.request) return;
    const { id, kind, text } = snapshot.request;
    if (this.store.replied(key, id)) return;
    const reply = kind === 'question' ? replyToken(key, snapshot.request) : undefined;
    const review = kind === 'review' && snapshot.request.review ? reviewToken(key, snapshot.request) : undefined;
    const notice = { key: reply ?? review ?? JSON.stringify([key, kind, id]), source: adapter.source, label: snapshot.label, kind, text };
    if (reply && adapter.answer && snapshot.request.canAnswer !== false) return { ...notice, replyToken: reply };
    if (review && adapter.resolveReview) return { ...notice, reviewToken: review };
    return notice;
  }

  #replyTarget(token?: string): InputTarget | undefined {
    if (!this.#session) return;
    for (const watch of this.store.list()) {
      const adapter = this.#adapter(watch.identity);
      const current = this.#current.get(watch.key);
      const request = current?.request;
      if (watch.terminal || !adapter?.answer || current?.state !== 'waiting' ||
          request?.kind !== 'question' || request.canAnswer === false) continue;
      const candidate = replyToken(watch.key, request);
      if (token !== undefined ? token !== candidate : this.store.replied(watch.key, request.id)) continue;
      return { token: candidate, watch, request, adapter };
    }
  }

  #reviewTarget(token: string): InputTarget | undefined {
    if (!this.#session) return;
    for (const watch of this.store.list()) {
      const adapter = this.#adapter(watch.identity);
      const current = this.#current.get(watch.key);
      const request = current?.request;
      if (!watch.terminal && adapter?.resolveReview && current?.state === 'waiting' &&
          request?.kind === 'review' && request.review && reviewToken(watch.key, request) === token) {
        return { token, watch, request, adapter };
      }
    }
  }

  async #readReply({ watch, adapter }: InputTarget, signal: AbortSignal): Promise<WatchSnapshot | undefined> {
    let snapshot: WatchSnapshot;
    try {
      snapshot = await adapter.read(watch.identity.id, signal);
    } catch (error) {
      if (error instanceof ServiceAccessDenied) this.#readFailed(watch, adapter, signal, error);
      return;
    }
    if (signal.aborted || this.#adapter(watch.identity) !== adapter) return;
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
    const read = this.#refresh(watch, adapter, this.#connectionSignal(identity.connection, signal)).finally(() => {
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
    } catch (error) {
      this.#readFailed(watch, adapter, signal, error);
      return;
    }
    if (signal.aborted || this.#adapter(identity) !== adapter) return;
    this.#recoverReplies(key, state);
    if (!watch.terminal) this.#observe(watch, state);
  }

  #readFailed(watch: StoredWatch, adapter: WatchAdapter, signal: AbortSignal, error: unknown): void {
    if (signal.aborted || this.#adapter(watch.identity) !== adapter) return;
    const { key } = watch;
    if (!watch.terminal && error instanceof ServiceAccessDenied) {
      this.store.denyAccess(key);
      this.#stopFeed(key);
    }
    this.#current.delete(key);
    this.#stopTimeline(key);
  }

  #recoverReplies(key: string, state: WatchSnapshot): void {
    for (const { gate, operation, interrupted } of this.store.unconfirmedReplies(key)) {
      const submitting = operation && this.#submitting.get(operation);
      const verified = !!operation && hasReplyReceipt(state, gate, operation);
      if (submitting && !submitting.signal.aborted) {
        submitting.receiptSeen ||= verified;
        continue;
      }
      if (operation && verified) {
        this.store.recoverReply(key, gate, operation, 'queued');
      } else if (interrupted) {
        const open = state.request?.kind === 'question' && state.request.id === gate;
        this.store.recoverReply(key, gate, operation, open ? 'uncertain-open' : 'uncertain-moved');
      }
    }
  }

  #observe(watch: StoredWatch, state: WatchSnapshot): void {
    const { key } = watch;
    // A reply or reconciliation may return a snapshot taken before another read finished the watch.
    if (this.store.isTerminal(key)) return;
    if (state.state === 'completed' || state.state === 'failed') {
      this.store.finish(key, state.label, state.state);
      this.#current.delete(key);
      this.#stopFeed(key);
      this.#stopTimeline(key);
    } else {
      this.store.recordAccess(key, state.label);
      this.#current.set(key, state);
      this.#trackTimeline(watch, state.execution);
    }
  }
}

function hasReplyReceipt(state: WatchSnapshot, gate: string, operation: string): boolean {
  return state.replyReceipts?.some((receipt) => receipt.operation === operation && receipt.request === gate) ?? false;
}

function replyToken(watch: string, request: WatchRequest): string {
  // The gate can keep its ID after an edit. Persist a digest in the notice key.
  const prompt = createHash('sha256').update(request.text).digest('hex');
  return replyTokenPrefix + JSON.stringify([watch, request.id, prompt]);
}

function reviewToken(watch: string, request: WatchRequest): string {
  return reviewTokenPrefix + JSON.stringify([watch, request.id, request.review?.kind, request.review?.id, request.review?.baseline]);
}
