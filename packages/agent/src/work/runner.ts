import { randomUUID } from 'node:crypto';
import type { AgentDecision, AgentDefinition, AgentRuntime, AgentSource, HumanReply } from './contracts.js';
import type { CapabilityRegistry } from './capabilities.js';
import type { AgentJournal, AgentRun } from './journal.js';

export interface AgentRunnerOptions {
  scope: string;
  definition: AgentDefinition;
  capabilities: CapabilityRegistry;
  journal: AgentJournal;
  source: AgentSource;
  runtime: AgentRuntime;
}

export class AgentRunner {
  readonly #stop = new AbortController();
  readonly #passes = new Set<Promise<readonly AgentRun[]>>();
  readonly #tools;
  readonly #scope: string;
  readonly #definition: AgentDefinition;
  readonly #journal: AgentJournal;
  readonly #source: AgentSource;
  readonly #runtime: AgentRuntime;

  constructor(options: AgentRunnerOptions) {
    const { scope, definition, capabilities, journal, source, runtime } = options;
    if (![scope, definition.id, definition.revision, definition.instructions].every((value) => value.trim())) {
      throw new Error('Scope, agent identity, revision and instructions are required');
    }
    if (!source.name.trim() || definition.source !== source.name) throw new Error('Agent source is unavailable');
    this.#scope = scope;
    this.#definition = definition;
    this.#journal = journal;
    this.#source = source;
    this.#runtime = runtime;
    this.#tools = capabilities.bind(definition.capabilities);
  }

  list(): Promise<readonly AgentRun[]> {
    return this.#journal.list(this.#scope, this.#definition);
  }

  answer({ runId, ...reply }: HumanReply & { runId: string }): Promise<boolean> {
    return this.#journal.answer(this.#scope, this.#definition, runId, reply);
  }

  /** The gateway may recover only after the prior owner of this scope has stopped. */
  recover(): Promise<void> {
    return this.#journal.recover(this.#scope, this.#definition);
  }

  async runOnce(signal?: AbortSignal): Promise<readonly AgentRun[]> {
    const lifetime = signal ? AbortSignal.any([signal, this.#stop.signal]) : this.#stop.signal;
    lifetime.throwIfAborted();
    const pass = this.#scan(lifetime);
    this.#passes.add(pass);
    try {
      return await pass;
    } finally {
      this.#passes.delete(pass);
    }
  }

  async close(): Promise<void> {
    this.#stop.abort(new Error('Agent runner stopped'));
    await Promise.allSettled(this.#passes);
  }

  async #scan(signal: AbortSignal): Promise<readonly AgentRun[]> {
    const outcomes: AgentRun[] = [];
    for (const pending of await this.list()) {
      if (signal.aborted) return outcomes;
      if (pending.state === 'prepared') outcomes.push(await this.#commit(pending, signal));
      if (pending.state === 'queued') {
        const claimed = await this.#change(pending, { state: 'running' });
        if (claimed) outcomes.push(await this.#run(claimed, signal));
      }
    }
    if (signal.aborted) return outcomes;
    for (const batch of await this.#source.scan(signal)) {
      if (signal.aborted) break;
      const claimed = await this.#journal.start(this.#scope, this.#definition, batch);
      if (claimed) outcomes.push(await this.#run(claimed, signal));
    }
    return outcomes;
  }

  async #run(run: AgentRun, signal: AbortSignal): Promise<AgentRun> {
    const lifetime = new AbortController();
    const scopedSignal = AbortSignal.any([signal, lifetime.signal]);
    const context = { scope: this.#scope, runId: run.id, inputs: run.batch.inputs, signal: scopedSignal };
    let decision: AgentDecision;
    try {
      scopedSignal.throwIfAborted();
      decision = await this.#runtime.run({
        runId: run.id,
        instructions: this.#definition.instructions,
        batch: run.batch,
        ...(run.state === 'running' && run.reply ? { reply: run.reply } : {}),
        capabilities: this.#tools.descriptions,
        invoke: this.#tools.invoke.bind(undefined, context),
        signal: scopedSignal,
      });
      validateDecision(decision);
    } catch {
      return await this.#change(run, { state: signal.aborted ? 'queued' : 'failed' }) ?? run;
    } finally {
      lifetime.abort(new Error('Runtime capability scope ended'));
    }
    if (signal.aborted) return await this.#change(run, { state: 'queued' }) ?? run;
    if (decision.kind === 'waiting') {
      const { question, choices } = decision;
      const request = { id: randomUUID(), question, ...(choices ? { choices } : {}) };
      return await this.#change(run, { state: 'waiting', request }) ?? run;
    }
    const prepared = await this.#change(run, { state: 'prepared', result: decision.result });
    return prepared ? this.#commit(prepared, signal) : run;
  }

  async #commit(prepared: AgentRun, signal: AbortSignal): Promise<AgentRun> {
    if (signal.aborted || prepared.result === undefined) return prepared;
    const claimed = await this.#change(prepared, { state: 'committing' });
    if (!claimed) return prepared;
    let state: 'committed' | 'stale' | 'prepared';
    try {
      signal.throwIfAborted();
      state = await this.#source.commit({
        operationId: claimed.id, batch: claimed.batch, result: prepared.result,
      }, signal);
    } catch {
      // The target might already have applied this operation. Reuse the prepared receipt identity.
      state = 'prepared';
    }
    return await this.#change(claimed, { state }) ?? claimed;
  }

  #change(run: AgentRun, patch: Parameters<AgentJournal['change']>[2]) {
    return this.#journal.change(this.#scope, run, patch);
  }
}

function validateDecision(decision: AgentDecision): void {
  if (decision.kind === 'ready' && decision.result !== undefined) return;
  if (decision.kind === 'waiting' && decision.question.trim()) {
    const choices = decision.choices;
    if (!choices || (choices.length && new Set(choices).size === choices.length &&
        choices.every((choice) => choice && choice.trim() === choice))) return;
  }
  throw new Error('Runtime returned an invalid agent decision');
}
