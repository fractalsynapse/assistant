import { createParser } from 'eventsource-parser';
import { isRecord } from '../../codex/src/protocol.js';
import { authorization, exactId, readSignal, type Credential } from './remote-http.js';

export class ReceiptFeed {
  constructor(private readonly base: URL, private readonly scope: string,
              private readonly credential: Credential, private readonly http: typeof fetch) {}

  async follow(id: string, hint: () => void, signal: AbortSignal): Promise<void> {
    const path = '/projects/' + encodeURIComponent(this.scope) + '/commands/' + exactId(id);
    const url = new URL(path, this.base);
    const bearer = await authorization(this.credential, readSignal(signal));
    const headers = new AbortController();
    const deadline = setTimeout(() => headers.abort(), 8000);
    let response: Response;
    try {
      response = await this.http(url, {
        signal: AbortSignal.any([signal, headers.signal]), redirect: 'error',
        headers: { authorization: bearer, accept: 'text/event-stream' },
      });
    } finally {
      clearTimeout(deadline);
    }
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'text/event-stream' || !response.body) {
      await response.body?.cancel();
      throw new Error('ArcNexus receipt feed unavailable');
    }
    const parser = createParser({
      maxBufferSize: 128 * 1024,
      onEvent(event) {
        if (event.event !== 'receipt') return;
        const receipt: unknown = JSON.parse(event.data);
        if (isRecord(receipt) && receipt.id === id) hint();
      },
      onError(error) {
        if (error.type === 'max-buffer-size-exceeded') throw new Error('ArcNexus receipt event exceeded the read limit');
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
