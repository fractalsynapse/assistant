import type { Context } from 'cordis';
import { randomUUID } from 'node:crypto';
import { isRecord } from '../../codex/src/protocol.js';
import type { McpService } from '../../mcp/src/plugin.js';
import { ArcNexusWatch, operatorProject } from './arcnexus.js';
import type { WatchAdapter } from './contracts.js';
import { WatchMonitor } from './monitor.js';
import { PlatfolioWatch } from './platfolio.js';
import { exactId, requiredText } from './remote-http.js';
import { WatchStore, type WatchConnection } from './store.js';
import { SecretServiceVault, type CredentialVault } from '../../mcp/src/vault.js';

interface WatchPluginOptions {
  path: string;
  vault?: CredentialVault;
  mcp?: Pick<McpService, 'list' | 'onChange' | 'use' | 'getAtOrigin'>;
  http?: typeof fetch;
  cadenceMs?(): number;
  failed?(error: unknown): void;
}

declare module 'cordis' {
  interface Context { readonly desktopWatches: WatchService; }
}

export function watchPlugin(context: Context, options: WatchPluginOptions): void {
  const store = new WatchStore(options.path);
  try {
    const service = new WatchService(store, options.vault ?? new SecretServiceVault(options.path), options);
    context.effect(() => () => service.close());
    context.provide('desktopWatches', service);
  } catch (error) {
    store.close();
    throw error;
  }
}

export class InvalidWatchSettings extends Error {}

type McpWatchConnection = WatchConnection & { mcp: true };

export class WatchService {
  readonly #adapters = new Map<string, WatchAdapter>();
  readonly #pending = new Set<string>();
  readonly #monitor: WatchMonitor;
  readonly #listeners = new Set<() => void>();
  readonly #linked = new Map<string, McpWatchConnection>();
  readonly #detachMcp: (() => void) | undefined;

  constructor(
    private readonly store: WatchStore,
    private readonly vault: CredentialVault,
    private readonly options: WatchPluginOptions,
  ) {
    this.#monitor = new WatchMonitor(store, this.#adapters, {
      ...options, changed: () => this.#listeners.forEach((listener) => listener()),
    });
    for (const connection of store.connections()) {
      if (!connection.unavailable) this.#adapters.set(connection.id, this.#makeAdapter(connection));
    }
    this.#syncMcp();
    this.#detachMcp = options.mcp?.onChange(() => this.#syncMcp());
  }

  status() { return { connections: [...this.store.connections(), ...this.#linked.values()], watches: this.list() }; }
  list() { return this.#monitor.list(); }
  watchCurrent(source: string, scope?: string) { return this.#monitor.watchCurrent(source, scope); }
  get notice() { return this.#monitor.notice; }
  get reply() { return this.#monitor.reply; }
  get review() { return this.#monitor.review; }
  acknowledge(key: string) { return this.#monitor.acknowledge(key); }
  answer(token: string, text: string) { return this.#monitor.answer(token, text); }
  reviewLink(token: string) { return this.#monitor.reviewLink(token); }
  resume() { return this.#monitor.resume(); }
  pause() { this.#monitor.pause(); }
  close() {
    this.#detachMcp?.();
    this.#monitor.close();
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  async connect(input: unknown): Promise<void> {
    if (!isRecord(input) || (input.kind !== 'arcnexus' && input.kind !== 'platfolio') ||
        !requiredText(input.origin) || !requiredText(input.scope) || typeof input.credential !== 'string' ||
        !/^[\x21-\x7e]{1,4096}$/.test(input.credential) ||
        ![input.feedOrigin, input.webOrigin].every((value) => value === undefined || (input.kind === 'arcnexus' && requiredText(value)))) {
      throw new InvalidWatchSettings('Enter a service origin, scope and scoped bearer credential');
    }
    const connection: WatchConnection = {
      id: randomUUID(), kind: input.kind, origin: input.origin, scope: input.scope,
      ...(typeof input.feedOrigin === 'string' ? { feedOrigin: input.feedOrigin } : {}),
      ...(typeof input.webOrigin === 'string' ? { webOrigin: input.webOrigin } : {}),
    };
    let adapter: WatchAdapter;
    try {
      adapter = this.#makeAdapter(connection);
    } catch {
      throw new InvalidWatchSettings('Enter an HTTPS origin and a valid service scope');
    }
    const { id } = connection;
    this.store.connect({ ...connection, scope: adapter.scope });
    this.#pending.add(id);
    try {
      await this.vault.set(id, input.credential);
      this.store.activate(id);
      this.#adapters.set(id, adapter);
    } catch (error) {
      await this.vault.clear(id);
      this.store.disconnect(id);
      throw error;
    } finally {
      this.#pending.delete(id);
    }
  }

  async disconnect(input: unknown): Promise<void> {
    const connection = this.#identity(input);
    if (this.#pending.has(connection) || !this.store.deactivate(connection)) {
      throw new InvalidWatchSettings('Choose an existing service connection');
    }
    this.#pending.add(connection);
    try {
      this.#adapters.delete(connection);
      this.#monitor.disconnect(connection);
      await this.vault.clear(connection);
      this.store.disconnect(connection);
    } finally {
      this.#pending.delete(connection);
    }
  }

  async watch(input: unknown): Promise<void> {
    const connection = this.#identity(input);
    const adapter = this.#adapters.get(connection);
    if (!adapter) throw new InvalidWatchSettings('Choose an active service connection');
    let id: string;
    try {
      id = exactId(isRecord(input) && typeof input.task === 'string' ? input.task : '');
    } catch {
      throw new InvalidWatchSettings('Enter the exact task UUID');
    }
    if (this.#linked.has(connection)) {
      try {
        await adapter.read(id, AbortSignal.timeout(8000));
      } catch {
        throw new InvalidWatchSettings('The operator service could not verify that receipt');
      }
      if (this.#adapters.get(connection) !== adapter) throw new InvalidWatchSettings('Choose an active service connection');
    }
    this.#monitor.add({ connection, scope: adapter.scope, id });
    await this.#monitor.reconcile();
  }

  #syncMcp(): void {
    const mcp = this.options.mcp;
    if (!mcp) return;
    const active = new Set<string>();
    for (const connection of mcp.list()) {
      if (connection.unavailable) continue;
      const endpoint = new URL(connection.url);
      const scope = operatorProject(endpoint);
      if (!scope) continue;
      const { id } = connection;
      active.add(id);
      if (this.#linked.has(id)) continue;
      const origin = endpoint.origin;
      this.#linked.set(id, { id, kind: 'arcnexus', origin, scope, mcp: true });
      this.#adapters.set(id, new ArcNexusWatch(origin, scope, undefined, {
        operator: (signal, action) => mcp.use(id, signal, action),
        ...(endpoint.pathname.startsWith('/api/') ? {
          webGateway: (url, init) => mcp.getAtOrigin(id, url, init),
        } : {}),
      }));
    }
    for (const id of this.#linked.keys()) {
      if (active.has(id)) continue;
      this.#linked.delete(id);
      this.#adapters.delete(id);
      this.#monitor.disconnect(id);
    }
  }

  #identity(input: unknown): string {
    if (!isRecord(input) || typeof input.connection !== 'string') {
      throw new InvalidWatchSettings('Choose an existing service connection');
    }
    return input.connection;
  }

  #makeAdapter(connection: WatchConnection): WatchAdapter {
    const credential = (signal: AbortSignal) => this.vault.get(connection.id, signal);
    if (connection.kind === 'platfolio') return new PlatfolioWatch(connection.origin, connection.scope, credential, this.options.http);
    return new ArcNexusWatch(connection.origin, connection.scope, credential, {
      ...(this.options.http ? { fetch: this.options.http } : {}),
      ...(connection.feedOrigin ? { feedOrigin: connection.feedOrigin } : {}),
      ...(connection.webOrigin ? { webOrigin: connection.webOrigin } : {}),
    });
  }
}
