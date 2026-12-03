import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { isRecord } from '../../codex/src/protocol.js';
import type { WatchAdapter, WatchRequest, WatchSnapshot } from './contracts.js';
import { authorization, exactId, readSignal, requiredText, trustedOrigin, type Credential } from './remote-http.js';

const workflowLabels = new Map([
  ['task_plan', 'Plan'], ['task_run', 'Run'], ['architecture_update', 'Architect'], ['refine', 'Refine'],
]);

export class ArcNexusWatch implements WatchAdapter {
  readonly source = 'ArcNexus';
  readonly #endpoint: URL;

  constructor(origin: string, readonly scope: string, private readonly credential: Credential, private readonly http = fetch) {
    if (!/^[a-z0-9_-][a-z0-9._-]{0,127}$/i.test(scope)) throw new Error('Invalid ArcNexus project');
    this.#endpoint = new URL('/projects/' + encodeURIComponent(scope) + '/mcp', trustedOrigin(origin));
  }

  async read(id: string, cancellation: AbortSignal): Promise<WatchSnapshot> {
    exactId(id);
    const signal = readSignal(cancellation);
    const bearer = await authorization(this.credential, signal);
    const transport = new StreamableHTTPClientTransport(this.#endpoint, {
      requestInit: { headers: { authorization: bearer } },
      fetch: (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url !== this.#endpoint.href) throw new Error('MCP endpoint changed');
        const active = init?.signal ? AbortSignal.any([signal, init.signal]) : signal;
        return this.http(input, { ...init, signal: active, redirect: 'error' });
      },
    });
    const client = new Client({ name: 'assistant-desktop', version: '0.1.0' });
    try {
      await client.connect(transport, { signal });
      const result = await client.callTool({ name: 'read_workflow', arguments: { id } }, undefined, { signal });
      if (result.isError) throw new Error('ArcNexus receipt unavailable');
      return snapshot(id, result.structuredContent);
    } finally {
      await client.close();
    }
  }
}

function snapshot(id: string, value: unknown): WatchSnapshot {
  if (!isRecord(value) || value.id !== id || !isRecord(value.request)) throw new Error('Expected exact receipt');
  const command = requiredText(value.request.command) ? workflowLabels.get(value.request.command) : undefined;
  if (!command) throw new Error('Unsupported ArcNexus workflow');
  const label = command + ' ' + id.split('-')[0];
  switch (value.state) {
    case 'queued':
    case 'running': return { label, state: 'running' };
    case 'waiting': return { label, state: 'waiting', request: question(value.gate) };
    case 'finished': {
      if (!isRecord(value.outcome)) throw new Error('ArcNexus workflow outcome unavailable');
      const failed = ['failed', 'blocked', 'cancelled'].includes(String(value.outcome.kind)) ||
        (value.outcome.kind === 'round' && value.outcome.completed === false);
      return { label, state: failed ? 'failed' : 'completed' };
    }
    default: throw new Error('Unsupported ArcNexus workflow state');
  }
}

function question(gate: unknown): WatchRequest {
  if (!isRecord(gate) || !requiredText(gate.id) || !requiredText(gate.question)) {
    throw new Error('ArcNexus gate is unavailable');
  }
  const { id, question: text, review } = gate;
  if (review === undefined) return { id, text, kind: 'question' };
  if (isRecord(review) && review.kind === 'architecture' && requiredText(review.id) && requiredText(review.baseline)) {
    return { id, text, kind: 'review', review: { id: review.id, baseline: review.baseline } };
  }
  return { id, text, kind: 'review' };
}
