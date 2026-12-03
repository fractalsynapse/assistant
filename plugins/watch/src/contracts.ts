export interface WatchIdentity {
  connection: string;
  scope: string;
  id: string;
}

export type WatchOutcome = 'completed' | 'failed';

export interface WatchRequest {
  id: string;
  kind: 'question' | 'review';
  text: string;
  review?: { id: string; baseline: string };
}

export interface WatchSnapshot {
  label: string;
  state: 'running' | 'waiting' | WatchOutcome;
  request?: WatchRequest;
}

export interface WatchAdapter {
  readonly source: string;
  readonly scope: string;
  read(id: string, signal: AbortSignal): Promise<WatchSnapshot>;
  follow?(id: string, hint: () => void, signal: AbortSignal): Promise<void>;
  answer?(id: string, request: string, text: string, signal: AbortSignal): Promise<WatchSnapshot>;
}

export interface WatchStatus {
  identity: WatchIdentity;
  source: string;
  label: string;
  status: WatchSnapshot['state'] | 'unavailable';
}

export interface WatchNotice {
  key: string;
  source: string;
  label: string;
  kind: WatchRequest['kind'] | WatchOutcome;
  text?: string;
  replyToken?: string;
}

export type WatchReplyResult = 'queued' | 'stale' | 'unavailable' | 'uncertain' | 'uncertain-open' | 'uncertain-moved';

export function watchKey({ connection, scope, id }: WatchIdentity): string {
  return JSON.stringify([connection, scope, id]);
}
