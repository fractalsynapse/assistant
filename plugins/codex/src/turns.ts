import type { AppServer, AppServerMessage } from './app-server.js';
import { isRecord } from './protocol.js';

export interface CodexTurnParams extends Record<string, unknown> {
  threadId: string;
  input: readonly unknown[];
}

export interface CodexTurnOptions {
  signal?: AbortSignal;
  observe?: (event: AppServerMessage) => void;
}

export interface CodexTurnResult {
  id: string;
  status: 'completed' | 'failed' | 'interrupted';
  error?: unknown;
}

/** Use one runner per connection to allow concurrency across threads. */
export class CodexTurns {
  readonly #active = new Set<string>();

  constructor(private readonly server: AppServer) {}

  async run(params: CodexTurnParams, options: CodexTurnOptions = {}): Promise<CodexTurnResult> {
    if (this.#active.has(params.threadId)) throw new Error('Thread already has an active turn');
    this.#active.add(params.threadId);
    try {
      return await new ActiveTurn(this.server, params, options).run();
    } finally {
      this.#active.delete(params.threadId);
    }
  }
}

class ActiveTurn {
  readonly #early: AppServerMessage[] = [];
  #turnId?: string;
  #interrupting?: Promise<void>;
  #terminal = false;
  #observationError?: Error;
  #resolve!: (result: CodexTurnResult) => void;
  #reject!: (reason: unknown) => void;
  readonly #completion = new Promise<CodexTurnResult>((resolve, reject) => {
    this.#resolve = resolve;
    this.#reject = reject;
  });

  constructor(
    private readonly server: AppServer,
    private readonly params: CodexTurnParams,
    private readonly options: CodexTurnOptions,
  ) {
    // A disconnect can occur while turn/start still holds the first response.
    void this.#completion.catch(() => {});
  }

  async run(): Promise<CodexTurnResult> {
    const { signal } = this.options;
    signal?.throwIfAborted();
    this.server.signal.throwIfAborted();
    const unsubscribe = this.server.onNotification((event) => this.#receive(event));
    const onDisconnect = () => this.#reject(this.server.signal.reason);
    const onAbort = () => this.#interrupt();
    this.server.signal.addEventListener('abort', onDisconnect, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      // Keep waiting for the assigned ID if the caller cancels before the start reply.
      this.#turnId = turnIdFrom(await this.server.request('turn/start', this.params));
      for (const event of this.#early.splice(0)) this.#receive(event);
      if (signal?.aborted) this.#interrupt();
      const result = await this.#completion;
      if (this.#observationError) throw this.#observationError;
      signal?.throwIfAborted();
      return result;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      this.server.signal.removeEventListener('abort', onDisconnect);
      unsubscribe();
      await this.#interrupting;
    }
  }

  #receive(event: AppServerMessage): void {
    const { params } = event;
    if (this.#terminal || !isRecord(params) || params.threadId !== this.params.threadId) return;
    const candidateId = notificationTurnId(params);
    if (!candidateId) return;
    if (!this.#turnId) {
      this.#early.push(event);
      return;
    }
    if (candidateId !== this.#turnId) return;
    if (event.method === 'turn/completed') {
      this.#terminal = true;
      const turn = params.turn;
      if (!isRecord(turn) || !isTerminalStatus(turn.status)) {
        this.#reject(new Error('Invalid App Server turn completion'));
        return;
      }
      const result: CodexTurnResult = { id: candidateId, status: turn.status };
      if (Object.hasOwn(turn, 'error')) result.error = turn.error;
      this.#resolve(result);
    }
    try {
      this.options.observe?.(event);
    } catch (error) {
      this.#observationError ??= new Error('App Server turn observer failed', { cause: error });
      this.#interrupt();
    }
  }

  #interrupt(): void {
    if (this.#terminal || !this.#turnId || this.#interrupting) return;
    this.#interrupting = this.server.request('turn/interrupt', {
      threadId: this.params.threadId,
      turnId: this.#turnId,
    }).then(() => undefined, (error) => this.#reject(error));
  }
}

function turnIdFrom(response: unknown): string {
  if (!isRecord(response) || !isRecord(response.turn) || typeof response.turn.id !== 'string') {
    throw new Error('Invalid App Server turn/start response');
  }
  return response.turn.id;
}

function notificationTurnId(params: Record<string, unknown>): string | undefined {
  if (typeof params.turnId === 'string') return params.turnId;
  if (isRecord(params.turn) && typeof params.turn.id === 'string') return params.turn.id;
}

function isTerminalStatus(status: unknown): status is CodexTurnResult['status'] {
  return status === 'completed' || status === 'failed' || status === 'interrupted';
}
