import { isRecord } from '../../codex/src/protocol.js';
import { requireServiceAccess, ServiceAccessDenied } from '../../mcp/src/http-access.js';
import type { WatchAdapter, WatchReplyReceipt, WatchSnapshot } from './contracts.js';
import { authorization, exactId, readSignal, requiredText, trustedOrigin, type Credential } from './remote-http.js';

export class PlatfolioWatch implements WatchAdapter {
  readonly source = 'Platfolio';
  readonly scope: string;
  readonly #endpoint: URL;
  #guarded = false;

  constructor(origin: string, site: string, private readonly credential: Credential, private readonly http = fetch) {
    this.#endpoint = new URL('/api/v1/support/reports', trustedOrigin(origin));
    this.scope = trustedOrigin(site).origin;
  }

  async read(id: string, cancellation: AbortSignal): Promise<WatchSnapshot> {
    exactId(id);
    return snapshot(await this.#report(id, cancellation), id, this.#guarded);
  }

  async answer(id: string, gate: string, text: string, cancellation: AbortSignal, operation: string): Promise<WatchSnapshot> {
    if (!this.#guarded) throw new Error('Platfolio has not advertised the exact-question guard');
    const url = new URL(this.#endpoint.href + '/' + exactId(id) + '/reply');
    const input = { expectedQuestionId: exactId(gate), id: exactId(operation), message: text };
    const signal = readSignal(cancellation);
    const bearer = await authorization(this.credential, signal);
    try {
      const response = await this.http(url, {
        method: 'POST', signal, redirect: 'error', body: JSON.stringify(input),
        headers: { authorization: bearer, 'content-type': 'application/json', accept: 'application/json' },
      });
      if (response.ok) {
        const body: unknown = await response.json();
        if (isRecord(body) && body.id === id && body.site === this.scope && recorded(body, gate, operation, text)) {
          return snapshot(body, id, true);
        }
      } else await response.body?.cancel();
    } catch {
      // The server may have committed the reply before its response was lost.
    }
    const latest = await this.#report(id, cancellation);
    if (!recorded(latest, gate, operation, text)) throw new Error('Platfolio reply receipt unavailable');
    return snapshot(latest, id, this.#guarded);
  }

  async #report(id: string, cancellation: AbortSignal): Promise<Record<string, unknown>> {
    const signal = readSignal(cancellation);
    const response = await requireServiceAccess(await this.http(this.#endpoint, {
      method: 'GET', signal, redirect: 'error',
      headers: { authorization: await authorization(this.credential, signal), accept: 'application/json' },
    }));
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Platfolio report unavailable (' + response.status + ')');
    }
    const body: unknown = await response.json();
    if (!Array.isArray(body)) throw new Error('Invalid Platfolio reporter list');
    const report = body.find((item: unknown) => isRecord(item) && item.id === id && item.site === this.scope);
    if (!isRecord(report)) throw new ServiceAccessDenied('Expected exact report in the configured site');
    this.#guarded = response.headers.get('x-platfolio-support-reply-guard') === 'question-id-v1';
    return report;
  }
}

function snapshot(report: Record<string, unknown>, id: string, canAnswer: boolean): WatchSnapshot {
  const label = 'Support report ' + id.split('-')[0];
  const replyReceipts = recordedReplies(report).map(({ request, operation }) => ({ request, operation }));
  const details = { label, ...(replyReceipts.length ? { replyReceipts } : {}) };
  switch (report.status) {
    case 'received':
    case 'under-review':
    case 'proposed': return { ...details, state: 'running' };
    case 'closed': return { ...details, state: 'completed' };
    case 'needs-clarification': {
      const entries = history(report);
      const entry = clarificationBefore(entries, entries.length);
      if (!entry) throw new Error('Platfolio clarification is unavailable');
      return { ...details, state: 'waiting', request: { id: entry.id, kind: 'question', text: entry.message, canAnswer } };
    }
    default: throw new Error('Unsupported Platfolio support status');
  }
}

function recorded(report: Record<string, unknown>, gate: string, operation: string, text: string): boolean {
  return recordedReplies(report).some((reply) => reply.operation === operation && reply.request === gate && reply.text === text);
}

function recordedReplies(report: Record<string, unknown>): (WatchReplyReceipt & { text: string })[] {
  const replies: (WatchReplyReceipt & { text: string })[] = [];
  let request: string | undefined;
  for (const entry of history(report)) {
    if (!isRecord(entry) || entry.status === undefined) continue;
    if (request && entry.by === 'submitter' && entry.status === 'under-review' &&
        requiredText(entry.id) && requiredText(entry.message)) {
      replies.push({ request, operation: entry.id, text: entry.message });
    }
    request = clarification(entry)?.id;
  }
  return replies;
}

function history(report: Record<string, unknown>): readonly unknown[] {
  return Array.isArray(report.history) ? report.history : [];
}

function clarificationBefore(entries: readonly unknown[], before: number) {
  const transition = entries.slice(0, before).reverse().find((entry) => isRecord(entry) && entry.status !== undefined);
  return clarification(transition);
}

function clarification(entry: unknown) {
  if (isRecord(entry) && entry.by === 'maintainer' && entry.status === 'needs-clarification' &&
      requiredText(entry.id) && requiredText(entry.message)) {
    return { id: entry.id, message: entry.message };
  }
}
