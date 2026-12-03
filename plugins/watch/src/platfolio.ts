import { isRecord } from '../../codex/src/protocol.js';
import type { WatchAdapter, WatchSnapshot } from './contracts.js';
import { authorization, exactId, readSignal, requiredText, trustedOrigin, type Credential } from './remote-http.js';

export class PlatfolioWatch implements WatchAdapter {
  readonly source = 'Platfolio';
  readonly scope: string;
  readonly #endpoint: URL;

  constructor(origin: string, site: string, private readonly credential: Credential, private readonly http = fetch) {
    this.#endpoint = new URL('/api/v1/support/reports', trustedOrigin(origin));
    this.scope = trustedOrigin(site).origin;
  }

  async read(id: string, cancellation: AbortSignal): Promise<WatchSnapshot> {
    exactId(id);
    const signal = readSignal(cancellation);
    const response = await this.http(this.#endpoint, {
      method: 'GET', signal, redirect: 'error',
      headers: { authorization: await authorization(this.credential, signal), accept: 'application/json' },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Platfolio report unavailable (' + response.status + ')');
    }
    const body: unknown = await response.json();
    const reports = Array.isArray(body) ? body : [];
    const report = reports.find((item: unknown) => isRecord(item) && item.id === id && item.site === this.scope);
    if (!isRecord(report)) throw new Error('Expected exact report in the configured site');
    return snapshot(report, id);
  }
}

function snapshot(report: Record<string, unknown>, id: string): WatchSnapshot {
  const label = 'Support report ' + id.split('-')[0];
  switch (report.status) {
    case 'received':
    case 'under-review':
    case 'proposed': return { label, state: 'running' };
    case 'closed': return { label, state: 'completed' };
    case 'needs-clarification': {
      const history = Array.isArray(report.history) ? report.history : [];
      const entry = [...history].reverse().find((item: unknown) => isRecord(item) &&
        item.by === 'maintainer' && item.status === 'needs-clarification');
      if (!isRecord(entry) || !requiredText(entry.id) || !requiredText(entry.message)) {
        throw new Error('Platfolio clarification is unavailable');
      }
      return { label, state: 'waiting', request: { id: entry.id, kind: 'question', text: entry.message } };
    }
    default: throw new Error('Unsupported Platfolio support status');
  }
}
