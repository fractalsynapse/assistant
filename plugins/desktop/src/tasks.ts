import { createHash, randomUUID } from 'node:crypto';
import { CodexTurns, type AppServer, type AppServerMessage } from '@fractalsynapse/agent/codex';
import { isRecord } from '../../codex/src/protocol.js';
import type { McpService } from '../../mcp/src/plugin.js';
import type { McpToolScope } from '../../mcp/src/task.js';
import { InputRequest, parseQuestions, type LocalQuestion } from './input-request.js';
import type { LocalTask, LocalTaskStore } from './task-store.js';
import { runDesktopTask } from './task-execution.js';

export interface DesktopTaskProfile {
  model: string;
  catalog: string;
}

interface TaskOptions {
  mcp?: Pick<McpService, 'task'>;
  profile?: DesktopTaskProfile | undefined;
}

interface Waiting {
  input: InputRequest;
  resolve: (result: unknown) => void;
  reject: (reason: Error) => void;
}

interface Conversation {
  scope: string;
  lifetime: AbortController;
  pending: Promise<void>;
}

export class LocalTasks {
  readonly #turns: CodexTurns;
  readonly #active = new Map<string, { task: LocalTask; signal: AbortSignal }>();
  readonly #running = new Set<Promise<void>>();
  readonly #waiting = new Map<number | string, Waiting>();
  readonly #stop = new AbortController();
  readonly #unsubscribe: () => void;
  #conversation: Conversation | undefined;

  constructor(
    private readonly server: AppServer,
    private readonly store: LocalTaskStore,
    private readonly workspace: string,
    private readonly changed: (task?: LocalTask) => void,
    private readonly options: TaskOptions = {},
  ) {
    this.#turns = new CodexTurns(server);
    store.recover();
    this.#unsubscribe = server.onNotification(({ method, params }) => {
      if (method === 'serverRequest/resolved' && isRecord(params) &&
          (typeof params.requestId === 'string' || typeof params.requestId === 'number')) {
        this.#waiting.get(params.requestId)?.reject(new Error('Codex resolved the request'));
      }
    });
  }

  list(): readonly LocalTask[] {
    return this.store.list();
  }

  get question(): LocalQuestion | undefined {
    return this.#waiting.values().next().value?.input.question;
  }

  start(text: string, scope?: McpToolScope): string {
    return this.#start(text, undefined, scope);
  }

  assigned(id: string): LocalTask | undefined { return this.store.get(id); }

  get busy(): boolean { return this.store.busy; }

  startAssigned(id: string, text: string): void {
    if (!this.store.get(id)) this.#start(text, undefined, undefined, id);
  }

  questionFor(taskId: string): LocalQuestion | undefined {
    return [...this.#waiting.values()].find(({ input }) => input.taskId === taskId)?.input.question;
  }

  converse(text: string): string {
    return this.#start(text, this.#conversation);
  }

  setConversationOwner(owner: string | undefined): void {
    const scope = owner ? createHash('sha256').update(JSON.stringify([owner, this.workspace])).digest('hex') : undefined;
    if (scope !== this.#conversation?.scope) this.#replaceConversation(scope);
  }

  newConversation(): boolean {
    if (!this.#conversation) return false;
    const { scope } = this.#conversation;
    this.store.forgetConversation(scope);
    this.#replaceConversation(scope);
    return true;
  }

  #replaceConversation(scope?: string): void {
    this.#conversation?.lifetime.abort();
    this.#conversation = scope ? { scope, lifetime: new AbortController(), pending: Promise.resolve() } : undefined;
  }

  #start(text: string, conversation?: Conversation, scope?: McpToolScope, id: string = randomUUID()): string {
    if (!text.trim()) throw new Error('A task description is required');
    this.#stop.signal.throwIfAborted();
    const task: LocalTask = { id, label: text.trim().slice(0, 110), status: 'running', created: Date.now() };
    this.#save(task);
    const run = () => this.#execute(task, text.trim(), conversation, scope);
    const execution = (conversation ? conversation.pending.then(run) : run())
      .finally(() => { this.#running.delete(execution); });
    if (conversation) conversation.pending = execution.catch(() => undefined);
    this.#running.add(execution);
    void execution.catch(() => undefined);
    return task.id;
  }

  async request({ method, id, params }: AppServerMessage, connection: AbortSignal): Promise<unknown> {
    if (method !== 'item/tool/requestUserInput' || id === undefined || !isRecord(params) ||
        typeof params.threadId !== 'string') throw new Error('Unsupported App Server request');
    const threadId = params.threadId;
    const active = this.#active.get(threadId);
    if (!active || params.isBlocking === false || this.#waiting.has(id)) throw new Error('Inactive task request');
    const { task } = active;
    const questions = parseQuestions(params.questions);
    const input = new InputRequest(task.id, threadId, id, questions);
    const signal = AbortSignal.any([connection, active.signal]);
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const abort = () => settle(new Error('Task request interrupted'));
      const settle = (failure?: Error, result?: unknown) => {
        signal.removeEventListener('abort', abort);
        this.#waiting.delete(id);
        if (this.#active.has(threadId) && ![...this.#waiting.values()].some((item) => item.input.threadId === threadId)) {
          this.#save({ ...task, status: 'running' });
        }
        if (failure) reject(failure);
        else resolve(result);
      };
      this.#waiting.set(id, { input, resolve: (result) => settle(undefined, result), reject: settle });
      signal.addEventListener('abort', abort, { once: true });
      this.#save({ ...task, status: 'waiting' });
    });
  }

  answer(token: string, text: string): boolean {
    return this.#answer(this.#waiting.values().next().value, token, text);
  }

  answerAssigned(taskId: string, token: string, text: string): boolean {
    const waiting = [...this.#waiting.values()].find(({ input }) => input.taskId === taskId && input.question.token === token);
    return this.#answer(waiting, token, text);
  }

  #answer(waiting: Waiting | undefined, token: string, text: string): boolean {
    if (!waiting) return false;
    const answer = waiting.input.answer(token, text);
    if (answer === 'rejected') return false;
    if (answer === 'pending') this.changed();
    else waiting.resolve(answer);
    return true;
  }

  async close(): Promise<void> {
    this.#stop.abort();
    this.#unsubscribe();
    await Promise.allSettled(this.#running);
  }

  async #execute(task: LocalTask, text: string, conversation?: Conversation, scope?: McpToolScope): Promise<void> {
    const signals = [this.#stop.signal, this.server.signal];
    if (conversation) signals.push(conversation.lifetime.signal);
    const signal = AbortSignal.any(signals);
    let threadId: string | undefined;
    try {
      signal.throwIfAborted();
      const { mcp: services, profile } = this.options;
      const mcp = services?.task(signal, scope);
      if (scope && !mcp?.hasServices) throw new Error('The selected MCP service is unavailable');
      const stored = conversation && this.store.conversation(conversation.scope);
      const result = await this.server.request(stored ? 'thread/resume' : 'thread/start', {
        cwd: this.workspace, approvalPolicy: 'never', sandbox: 'read-only',
        ...(stored ? { threadId: stored, excludeTurns: true } : { ephemeral: !conversation }),
        ...(profile ? { model: profile.model, config: { model_catalog_json: profile.catalog, web_search: 'disabled' } } : {}),
      }, signal);
      if (!isRecord(result) || !isRecord(result.thread) || typeof result.thread.id !== 'string' ||
          typeof result.model !== 'string') throw new Error('Invalid Codex task thread');
      if (stored && result.thread.id !== stored) throw new Error('Codex resumed a different conversation');
      threadId = result.thread.id;
      signal.throwIfAborted();
      this.#active.set(threadId, { task, signal });
      const { status, detail } = await runDesktopTask(this.#turns, {
        threadId, model: result.model, text, signal, ...(mcp?.hasServices ? { mcp } : {}),
      });
      if (conversation && !stored && status === 'completed') {
        signal.throwIfAborted();
        this.store.rememberConversation(conversation.scope, threadId);
      }
      this.#save({ ...task, status, ...(detail ? { detail } : {}) });
    } catch {
      this.#save({ ...task, status: signal.aborted || this.server.signal.aborted ? 'interrupted' : 'failed' });
    } finally {
      if (threadId) {
        this.#active.delete(threadId);
        for (const waiting of this.#waiting.values()) {
          if (waiting.input.threadId === threadId) waiting.reject(new Error('Codex task ended'));
        }
        await this.server.request('thread/unsubscribe', { threadId }, AbortSignal.timeout(1000)).catch(() => undefined);
      }
    }
  }

  #save(task: LocalTask): void {
    this.store.save(task);
    this.changed(task);
  }
}
