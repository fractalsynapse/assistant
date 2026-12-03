import { randomUUID } from 'node:crypto';
import { CodexTurns, type AppServer, type AppServerMessage } from '@fractalsynapse/agent/codex';
import { isRecord } from '../../codex/src/protocol.js';
import type { McpService } from '../../mcp/src/plugin.js';
import { InputRequest, parseQuestions, type LocalQuestion } from './input-request.js';
import type { LocalTask, LocalTaskStore } from './task-store.js';
import { runDesktopTask, taskInstructions } from './task-execution.js';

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

export class LocalTasks {
  readonly #turns: CodexTurns;
  readonly #active = new Map<string, LocalTask>();
  readonly #running = new Set<Promise<void>>();
  readonly #waiting = new Map<number | string, Waiting>();
  readonly #stop = new AbortController();
  readonly #unsubscribe: () => void;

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

  start(text: string): string {
    if (!text.trim()) throw new Error('A task description is required');
    this.#stop.signal.throwIfAborted();
    const task: LocalTask = { id: randomUUID(), label: text.trim().slice(0, 110), status: 'running', created: Date.now() };
    this.#save(task);
    const execution = this.#execute(task, text.trim()).finally(() => { this.#running.delete(execution); });
    this.#running.add(execution);
    void execution.catch(() => undefined);
    return task.id;
  }

  async request({ method, id, params }: AppServerMessage, connection: AbortSignal): Promise<unknown> {
    if (method !== 'item/tool/requestUserInput' || id === undefined || !isRecord(params) ||
        typeof params.threadId !== 'string') throw new Error('Unsupported App Server request');
    const threadId = params.threadId;
    const task = this.#active.get(threadId);
    if (!task || params.isBlocking === false || this.#waiting.has(id)) throw new Error('Inactive task request');
    const questions = parseQuestions(params.questions);
    const input = new InputRequest(task.id, threadId, id, questions);
    const signal = AbortSignal.any([connection, this.#stop.signal]);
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
    const waiting = this.#waiting.values().next().value;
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

  async #execute(task: LocalTask, text: string): Promise<void> {
    const signal = AbortSignal.any([this.#stop.signal, this.server.signal]);
    let threadId: string | undefined;
    try {
      const { mcp: services, profile } = this.options;
      const mcp = services?.task(signal);
      const result = await this.server.request('thread/start', {
        cwd: this.workspace, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only',
        ...(profile ? { model: profile.model, config: { model_catalog_json: profile.catalog, web_search: 'disabled' } } : {}),
        ...(mcp?.hasServices ? { developerInstructions: taskInstructions(mcp) } : {}),
      }, signal);
      if (!isRecord(result) || !isRecord(result.thread) || typeof result.thread.id !== 'string' ||
          typeof result.model !== 'string') throw new Error('Invalid Codex task thread');
      threadId = result.thread.id;
      this.#active.set(threadId, task);
      const { status, detail } = await runDesktopTask(this.#turns, {
        threadId, model: result.model, text, signal, ...(mcp?.hasServices ? { mcp } : {}),
      });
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
