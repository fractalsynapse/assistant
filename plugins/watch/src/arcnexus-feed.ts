import { createParser, type EventSourceMessage } from 'eventsource-parser';
import { isRecord } from '../../codex/src/protocol.js';
import type { TimelinePoint } from './contracts.js';
import { authorization, exactId, readSignal, type Credential } from './remote-http.js';

export type FeedHttp = (url: URL, init: RequestInit & { signal: AbortSignal }) => Promise<Response>;

export class ArcNexusFeed {
  constructor(private readonly base: URL, private readonly scope: string,
              private readonly credential: Credential | undefined, private readonly http: FeedHttp,
              private readonly prefix = '') {}

  async follow(id: string, hint: () => void, signal: AbortSignal): Promise<void> {
    await this.#open('/commands/' + exactId(id), (event) => {
      if (event.event !== 'receipt') return;
      const receipt: unknown = JSON.parse(event.data);
      if (isRecord(receipt) && receipt.id === id) hint();
    }, signal);
  }

  async timeline(execution: string, after: string | undefined, receive: (point: TimelinePoint) => void, signal: AbortSignal): Promise<void> {
    if (!/^[^\x00-\x20]{1,200}$/.test(execution) || execution === '.' || execution === '..') throw new Error('Invalid execution');
    await this.#open('/executions/' + encodeURIComponent(execution) + '/events', (event) => {
      if (event.event !== 'observation') return;
      const cursor = decodeCursor(event.id, this.scope, execution);
      const data: unknown = JSON.parse(event.data);
      if (cursor && isRecord(data) && data.sequence === cursor.sequence) {
        receive({ cursor: event.id!, sequence: cursor.sequence });
      }
    }, signal, decodeCursor(after, this.scope, execution) ? after : undefined);
  }

  async #open(path: string, event: (frame: EventSourceMessage) => void, signal: AbortSignal, cursor?: string): Promise<void> {
    const url = new URL(this.prefix + '/projects/' + encodeURIComponent(this.scope) + path, this.base);
    const headers = new AbortController();
    const active = AbortSignal.any([signal, headers.signal]);
    const deadline = setTimeout(() => headers.abort(), 8000);
    let response: Response;
    try {
      const bearer = this.credential ? await authorization(this.credential, readSignal(active)) : undefined;
      response = await this.http(url, {
        signal: active, redirect: 'error',
        headers: { ...(bearer ? { authorization: bearer } : {}), accept: 'text/event-stream',
          ...(cursor ? { 'last-event-id': cursor } : {}) },
      });
    } finally {
      clearTimeout(deadline);
    }
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'text/event-stream' || !response.body) {
      await response.body?.cancel();
      throw new Error('ArcNexus feed unavailable');
    }
    const parser = createParser({
      maxBufferSize: 128 * 1024,
      onEvent(frame) {
        if (frame.event === 'gateway-unavailable') throw new Error('ArcNexus feed unavailable');
        event(frame);
      },
      onError(error) {
        if (error.type === 'max-buffer-size-exceeded') throw new Error('ArcNexus event exceeded the read limit');
      },
    });
    const decode = new TextDecoder();
    const reader = response.body.getReader();
    const cancel = () => { void reader.cancel().catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      while (!signal.aborted) {
        const chunk = await reader.read();
        if (chunk.done) break;
        parser.feed(decode.decode(chunk.value, { stream: true }));
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}

interface ArcCursor { project: string; execution: string; sequence: string }

export function decodeCursor(cursor: string | undefined, project: string, execution: string): ArcCursor | undefined {
  if (!cursor || !/^[A-Za-z0-9_-]{1,1024}$/.test(cursor)) return;
  try {
    return verifiedCursor(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')), project, execution);
  } catch {
    return;
  }
}

export function verifiedCursor(value: unknown, project: string, execution: string): ArcCursor | undefined {
  if (isRecord(value) && value.project === project && value.execution === execution &&
      typeof value.sequence === 'string' && /^[1-9]\d{0,19}$/.test(value.sequence)) {
    return { project, execution, sequence: value.sequence };
  }
}
