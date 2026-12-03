import { createHash } from 'node:crypto';
import type { AgentBatch, AgentDefinition, HumanReply, HumanRequest, JsonValue } from './contracts.js';

export type AgentRunState =
  | 'queued' | 'running' | 'waiting' | 'prepared' | 'committing'
  | 'committed' | 'stale' | 'failed';

export interface AgentRun {
  readonly id: string;
  readonly source: string;
  readonly definitionId: string;
  readonly definitionRevision: string;
  readonly update: number;
  readonly state: AgentRunState;
  readonly batch: AgentBatch;
  readonly request?: HumanRequest;
  readonly reply?: HumanReply;
  readonly result?: JsonValue;
}

export interface JournalUpdate<T> {
  value: T;
  writes?: readonly AgentRun[];
}

/** Apply the callback and its writes atomically within the given deployment scope. */
export interface JournalStorage {
  transaction<T>(scope: string, apply: (rows: readonly AgentRun[]) => JournalUpdate<T>): Promise<T>;
}

type RunPatch = Partial<Pick<AgentRun, 'state' | 'request' | 'reply' | 'result'>>;

const liveStates = new Set<AgentRunState>(['queued', 'running', 'waiting', 'prepared', 'committing']);

export class AgentJournal {
  constructor(private readonly storage: JournalStorage) {}

  list(scope: string, definition: AgentDefinition): Promise<readonly AgentRun[]> {
    return this.storage.transaction(scope, (rows) => ({
      value: rows.filter((row) => belongsTo(row, definition)),
    }));
  }

  start(scope: string, definition: AgentDefinition, batch: AgentBatch): Promise<AgentRun | undefined> {
    const keys = new Set(batch.inputs.map(({ key }) => key));
    if (!keys.size || keys.size !== batch.inputs.length ||
        batch.inputs.some(({ key, version }) => !key.trim() || !version.trim())) {
      throw new Error('Batch inputs must have distinct keys and versions');
    }
    const pairs = batch.inputs.map(({ key, version }) => [key, version] as const).sort(([a], [b]) =>
      a < b ? -1 : a === b ? 0 : 1,
    );
    const id = createHash('sha256').update(JSON.stringify(
      [scope, definition.id, definition.revision, definition.source, pairs],
    )).digest('hex');
    return this.storage.transaction(scope, (rows) => {
      if (rows.some((run) => run.id === id || (
        run.source === definition.source && liveStates.has(run.state) &&
        run.batch.inputs.some(({ key }) => keys.has(key))
      ))) return { value: undefined };
      const run: AgentRun = {
        id, source: definition.source, definitionId: definition.id,
        definitionRevision: definition.revision, batch, state: 'running', update: 1,
      };
      return { value: run, writes: [run] };
    });
  }

  /** Fence writes from any claimant invalidated by an exclusive restart. */
  change(scope: string, previous: AgentRun, patch: RunPatch): Promise<AgentRun | undefined> {
    return this.storage.transaction(scope, (rows) => {
      const current = rows.find(({ id }) => id === previous.id);
      if (!current || current.update !== previous.update) return { value: undefined };
      const next = advance(current, patch);
      return { value: next, writes: [next] };
    });
  }

  answer(scope: string, definition: AgentDefinition, runId: string, reply: HumanReply): Promise<boolean> {
    return this.storage.transaction(scope, (rows) => {
      const run = rows.find(({ id }) => id === runId);
      if (!run || !belongsTo(run, definition) || run.state !== 'waiting' || run.request?.id !== reply.requestId) {
        return { value: false };
      }
      const value = reply.value.trim();
      if (!value || (run.request.choices && !run.request.choices.includes(value))) return { value: false };
      return { value: true, writes: [advance(run, { state: 'queued', reply: { requestId: reply.requestId, value } })] };
    });
  }

  recover(scope: string, definition: AgentDefinition): Promise<void> {
    return this.storage.transaction(scope, (rows) => ({
      value: undefined,
      writes: rows.filter((row) => belongsTo(row, definition)).flatMap((row) => {
        if (row.state === 'running') return [advance(row, { state: 'queued' })];
        if (row.state === 'committing') return [advance(row, { state: 'prepared' })];
        return [];
      }),
    }));
  }
}

function advance(previous: AgentRun, patch: RunPatch): AgentRun {
  return { ...previous, ...patch, update: previous.update + 1 };
}

function belongsTo(run: AgentRun, definition: AgentDefinition): boolean {
  return run.definitionId === definition.id &&
    run.definitionRevision === definition.revision && run.source === definition.source;
}
