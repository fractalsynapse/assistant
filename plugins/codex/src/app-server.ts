import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { isRecord } from './protocol.js';

export interface AppServerMessage {
  method: string;
  params?: unknown;
  id?: string | number;
}

export interface AppServerOptions {
  executable: string;
  args?: readonly string[];
  cwd?: string;
  environment: NodeJS.ProcessEnv;
  clientInfo: { name: string; version: string; title?: string };
  experimentalApi?: boolean;
  onRequest?: (message: AppServerMessage, signal: AbortSignal) => unknown | Promise<unknown>;
}

type AppServerChild = ChildProcessByStdio<Writable, Readable, null>;
type EventMap = { notification: [AppServerMessage] };
type Pending = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};

export class AppServerRpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message);
    this.name = 'AppServerRpcError';
  }
}

/** Owns one Codex JSON-lines connection, independent of the host's workspace and auth policy. */
export class AppServer {
  readonly #events = new EventEmitter<EventMap>();
  readonly #lifetime = new AbortController();
  readonly #pending = new Map<number, Pending>();
  readonly #exited: Promise<void>;
  readonly #child: AppServerChild;
  readonly #options: AppServerOptions;
  #nextId = 0;
  #closing?: Promise<void>;
  #initialization!: Readonly<{ userAgent: string }>;

  private constructor(child: AppServerChild, options: AppServerOptions) {
    this.#child = child;
    this.#options = options;
    this.#exited = new Promise((resolve) => {
      child.once('close', () => {
        this.#fail(new Error('App Server disconnected'));
        resolve();
      });
    });
    child.once('error', (error) => this.#fail(error));
    child.stdin.on('error', (error) => this.#terminate(error));
    child.stdout.on('error', (error) => this.#terminate(error));
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => this.#read(line));
    lines.on('error', (error) => this.#terminate(error));
  }

  static async open(options: AppServerOptions, signal?: AbortSignal): Promise<AppServer> {
    signal?.throwIfAborted();
    const child = spawn(options.executable, options.args ?? ['app-server'], {
      cwd: options.cwd,
      env: options.environment,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const server = new AppServer(child, options);
    try {
      const result = await server.request('initialize', {
        clientInfo: options.clientInfo,
        capabilities: { experimentalApi: options.experimentalApi === true },
      }, signal);
      if (!isRecord(result) || typeof result.userAgent !== 'string') {
        throw new Error('Invalid App Server initialize response');
      }
      server.#initialization = Object.freeze({ userAgent: result.userAgent });
      await server.#write({ method: 'initialized' });
      return server;
    } catch (error) {
      await server.close();
      throw error;
    }
  }

  get initialization(): Readonly<{ userAgent: string }> {
    return this.#initialization;
  }

  get signal(): AbortSignal {
    return this.#lifetime.signal;
  }

  /**
   * Request cancellation detaches the caller. Stopping the remote operation
   * also requires its protocol command, such as `turn/interrupt`.
   */
  request(method: string, params?: unknown, signal?: AbortSignal): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.signal.throwIfAborted();
      signal?.throwIfAborted();
      const id = ++this.#nextId;
      const abort = () => this.#pending.get(id)?.reject(signal?.reason);
      const finish = () => {
        this.#pending.delete(id);
        signal?.removeEventListener('abort', abort);
      };
      this.#pending.set(id, {
        resolve: (value) => { finish(); resolve(value); },
        reject: (error) => { finish(); reject(error); },
      });
      signal?.addEventListener('abort', abort, { once: true });
      void this.#write({ id, method, params }).catch((error) => this.#pending.get(id)?.reject(error));
    });
  }

  onNotification(listener: (event: AppServerMessage) => void): () => void {
    this.#events.on('notification', listener);
    return () => { this.#events.off('notification', listener); };
  }

  close(): Promise<void> {
    return this.#closing ??= this.#stop();
  }

  async #stop(): Promise<void> {
    this.#fail(new Error('App Server closed'));
    this.#child.stdin.destroy();
    this.#child.kill();
    const timer = setTimeout(() => this.#child.kill('SIGKILL'), 2000);
    try {
      await this.#exited;
    } finally {
      clearTimeout(timer);
    }
  }

  #write(message: unknown): Promise<void> {
    return new Promise((resolve, reject) => {
      this.signal.throwIfAborted();
      this.#child.stdin.write(JSON.stringify(message) + '\n', (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  #read(line: string): void {
    if (!line.trim() || this.signal.aborted) return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      this.#terminate(new Error('Invalid JSON from App Server'));
      return;
    }
    if (!isRecord(message)) {
      this.#terminate(new Error('Invalid message from App Server'));
      return;
    }
    if (typeof message.method === 'string') {
      const event = { method: message.method, params: message.params };
      if (typeof message.id === 'string' || typeof message.id === 'number') {
        void this.#answer(message.id, { ...event, id: message.id }).catch((error) => this.#terminate(error));
      } else {
        this.#events.emit('notification', event);
      }
    } else if (typeof message.id === 'number') {
      this.#receiveResponse(message.id, message);
    }
  }

  #receiveResponse(id: number, message: Record<string, unknown>): void {
    const pending = this.#pending.get(id);
    if (!pending) return;
    const { error } = message;
    if (isRecord(error) && typeof error.code === 'number' && typeof error.message === 'string') {
      pending.reject(new AppServerRpcError(error.code, error.message, error.data));
    } else if (Object.hasOwn(message, 'result')) {
      pending.resolve(message.result);
    } else {
      pending.reject(new Error('Invalid App Server response'));
    }
  }

  async #answer(id: string | number, event: AppServerMessage): Promise<void> {
    const handler = this.#options.onRequest;
    if (!handler) {
      await this.#write({ id, error: { code: -32601, message: 'Unsupported App Server request' } });
      return;
    }
    let result: unknown;
    try {
      result = await handler(event, this.signal);
    } catch {
      await this.#write({ id, error: { code: -32603, message: 'App Server request failed' } });
      return;
    }
    await this.#write({ id, result: result ?? null });
  }

  #terminate(error: Error): void {
    this.#fail(error);
    void this.close();
  }

  #fail(error: Error): void {
    if (this.signal.aborted) return;
    this.#lifetime.abort(error);
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#events.removeAllListeners();
  }
}
