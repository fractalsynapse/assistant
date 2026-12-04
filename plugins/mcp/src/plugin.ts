import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Context } from 'cordis';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { isRecord } from '../../codex/src/protocol.js';
import { openDatabase } from '../../journal/src/database.js';
import { SecretServiceVault, type CredentialVault } from './vault.js';
import { mcpUrl, useMcpClient } from './client.js';
import { McpTask, type McpToolScope } from './task.js';

interface McpOptions { path: string; vault?: CredentialVault; http?: typeof fetch }

export interface McpConnection {
  id: string;
  url: string;
  instructions: string;
  unavailable?: true;
}

declare module 'cordis' {
  interface Context { readonly desktopMcp: McpService; }
}

export function mcpPlugin(context: Context, options: McpOptions): void {
  const service = new McpService(options);
  context.effect(() => () => service.close());
  context.provide('desktopMcp', service);
}

export class InvalidMcpSettings extends Error {}

export class McpService {
  readonly #database: DatabaseSync;
  readonly #vault: CredentialVault;
  readonly #http: typeof fetch;
  readonly #active = new Map<string, AbortController>();
  readonly #pending = new Set<string>();
  readonly #listeners = new Set<() => void>();

  constructor(options: McpOptions) {
    this.#vault = options.vault ?? new SecretServiceVault(options.path);
    this.#http = options.http ?? fetch;
    this.#database = openDatabase(options.path, `
      CREATE TABLE IF NOT EXISTS desktop_mcp_services (
        id TEXT PRIMARY KEY, url TEXT NOT NULL UNIQUE, instructions TEXT NOT NULL,
        ready INTEGER NOT NULL CHECK (ready IN (0, 1))
      ) STRICT;
    `);
    for (const connection of this.list()) if (!connection.unavailable) this.#activate(connection.id);
  }

  list(): readonly McpConnection[] {
    return this.#database.prepare('SELECT id, url, instructions, ready FROM desktop_mcp_services ORDER BY rowid').all()
      .map(({ id, url, instructions, ready }) => ({
        id: String(id), url: String(url), instructions: String(instructions),
        ...(ready === 1 ? {} : { unavailable: true as const }),
      }));
  }

  async add(input: unknown): Promise<void> {
    if (!isRecord(input) || typeof input.url !== 'string' || input.url.length > 2048 ||
        typeof input.token !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(input.token) ||
        typeof input.instructions !== 'string' || input.instructions.length > 2000) {
      throw new InvalidMcpSettings('Enter the endpoint URL, its token, and service instructions');
    }
    let url: string;
    try { url = mcpUrl(input.url.trim()).href; }
    catch { throw new InvalidMcpSettings('Use an HTTPS MCP endpoint URL, with the token in its own field'); }
    const id = randomUUID();
    if (!this.#database.prepare('INSERT OR IGNORE INTO desktop_mcp_services VALUES (?, ?, ?, 0)')
      .run(id, url, input.instructions.trim()).changes) {
      throw new InvalidMcpSettings('This MCP endpoint is already in settings');
    }
    this.#pending.add(id);
    try {
      await this.#vault.set(id, input.token);
      this.#database.prepare('UPDATE desktop_mcp_services SET ready = 1 WHERE id = ?').run(id);
      this.#activate(id);
    } catch (error) {
      // Keep an inactive row if cleanup fails so that removal can be retried.
      await this.#vault.clear(id);
      this.#delete(id);
      throw error;
    } finally {
      this.#pending.delete(id);
    }
    this.#changed();
  }

  async remove(input: unknown): Promise<void> {
    if (!isRecord(input) || typeof input.id !== 'string' || this.#pending.has(input.id) ||
        !this.#database.prepare('SELECT id FROM desktop_mcp_services WHERE id = ?').get(input.id)) {
      throw new InvalidMcpSettings('Choose an MCP service in settings');
    }
    const { id } = input;
    this.#pending.add(id);
    this.#database.prepare('UPDATE desktop_mcp_services SET ready = 0 WHERE id = ?').run(id);
    this.#active.get(id)?.abort();
    this.#active.delete(id);
    try {
      this.#changed();
      await this.#vault.clear(id);
      this.#delete(id);
    } finally {
      this.#pending.delete(id);
    }
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async use<T>(id: string, signal: AbortSignal,
               action: (client: Client, signal: AbortSignal) => Promise<T>): Promise<T> {
    const connection = this.list().find((service) => service.id === id);
    if (!connection) throw new Error('MCP service is not connected');
    return this.#connect(connection, signal, (client, _token, scopedSignal) => action(client, scopedSignal));
  }

  async getAtOrigin(id: string, url: URL, init: { signal: AbortSignal; headers?: HeadersInit }): Promise<Response> {
    const connection = this.list().find((service) => service.id === id);
    if (!connection || url.origin !== new URL(connection.url).origin || url.username || url.password) {
      throw new Error('MCP companion endpoint is outside its configured origin');
    }
    const signal = this.#connectionSignal(id, init.signal);
    const token = await this.#token(id, signal);
    const headers = new Headers(init.headers);
    headers.set('authorization', 'Bearer ' + token);
    return this.#http(url, { method: 'GET', headers, signal, redirect: 'error' });
  }

  task(signal: AbortSignal, scope?: McpToolScope): McpTask {
    return new McpTask(this.list().filter(({ id }) => this.#active.has(id) && (!scope || scope.service === id)),
      signal, this.#connect.bind(this), scope?.tool);
  }

  close(): void {
    for (const active of this.#active.values()) active.abort();
    this.#active.clear();
    this.#database.close();
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }

  #activate(id: string): void {
    this.#active.set(id, new AbortController());
  }

  #delete(id: string): void {
    this.#database.prepare('DELETE FROM desktop_mcp_services WHERE id = ?').run(id);
  }

  async #connect<T>(service: McpConnection, task: AbortSignal,
                    action: (client: Client, token: string, signal: AbortSignal) => Promise<T>): Promise<T> {
    const signal = this.#connectionSignal(service.id, AbortSignal.any([task, AbortSignal.timeout(10_000)]));
    const token = await this.#token(service.id, signal);
    return useMcpClient(new URL(service.url), 'Bearer ' + token, signal, this.#http, (client) => action(client, token, signal));
  }

  #connectionSignal(id: string, signal: AbortSignal): AbortSignal {
    const active = this.#active.get(id);
    if (!active) throw new Error('MCP service is not connected');
    return AbortSignal.any([signal, active.signal]);
  }

  async #token(id: string, signal: AbortSignal): Promise<string> {
    const token = await this.#vault.get(id, signal);
    signal.throwIfAborted();
    if (!token || /\s/.test(token)) throw new Error('MCP credential unavailable');
    return token;
  }
}
