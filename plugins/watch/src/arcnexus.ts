import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { isRecord } from '../../codex/src/protocol.js';
import type { WatchAdapter, WatchRequest, WatchSnapshot } from './contracts.js';
import { ReceiptFeed } from './receipt-feed.js';
import { authorization, exactId, readSignal, requiredText, trustedOrigin, type Credential } from './remote-http.js';

const workflowLabels = new Map([
  ['task_plan', 'Plan'], ['task_run', 'Run'], ['architecture_update', 'Architect'], ['refine', 'Refine'],
]);

export class ArcNexusWatch implements WatchAdapter {
  readonly source = 'ArcNexus';
  readonly follow?: NonNullable<WatchAdapter['follow']>;
  readonly #endpoint: URL;
  readonly #http: typeof fetch;

  constructor(origin: string, readonly scope: string, private readonly credential: Credential,
              options: { fetch?: typeof fetch; feedOrigin?: string } = {}) {
    if (!/^[a-z0-9_-][a-z0-9._-]{0,127}$/i.test(scope)) throw new Error('Invalid ArcNexus project');
    this.#endpoint = new URL('/projects/' + encodeURIComponent(scope) + '/mcp', trustedOrigin(origin));
    this.#http = options.fetch ?? fetch;
    if (options.feedOrigin) {
      const feed = new ReceiptFeed(trustedOrigin(options.feedOrigin), scope, credential, this.#http);
      this.follow = feed.follow.bind(feed);
    }
  }

  async read(id: string, cancellation: AbortSignal): Promise<WatchSnapshot> {
    return snapshot(id, await this.#call('read_workflow', { id: exactId(id) }, cancellation));
  }

  async answer(id: string, gate: string, text: string, signal: AbortSignal): Promise<WatchSnapshot> {
    if (!requiredText(gate) || !requiredText(text)) throw new Error('An exact gate and ordinary reply are required');
    const result = await this.#call('answer_workflow', { id: exactId(id), gate, answer: text }, signal);
    if (!isRecord(result) || result.state !== 'queued' || !isRecord(result.gate) || result.gate.id !== gate) {
      throw new Error('ArcNexus did not acknowledge the exact reply');
    }
    return snapshot(id, result);
  }

  async #call(tool: 'read_workflow' | 'answer_workflow', args: Record<string, string>, cancellation: AbortSignal): Promise<unknown> {
    const signal = readSignal(cancellation);
    const bearer = await authorization(this.credential, signal);
    const transport = new StreamableHTTPClientTransport(this.#endpoint, {
      requestInit: { headers: { authorization: bearer } },
      fetch: (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url !== this.#endpoint.href) throw new Error('MCP endpoint changed');
        const active = init?.signal ? AbortSignal.any([signal, init.signal]) : signal;
        return this.#http(input, { ...init, signal: active, redirect: 'error' });
      },
    });
    const client = new Client({ name: 'assistant-desktop', version: '0.1.0' });
    try {
      await client.connect(transport, { signal });
      const result = await client.callTool({ name: tool, arguments: args }, undefined, { signal });
      if (result.isError) throw new Error('ArcNexus operation unavailable');
      return result.structuredContent;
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
