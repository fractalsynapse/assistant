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
  canAnswer?: boolean;
  review?: { kind: 'architecture' | 'objective'; id: string; baseline: string };
}

export interface WatchReplyReceipt {
  request: string;
  operation: string;
}

export type WatchReplyRecovery = 'queued' | 'uncertain-open' | 'uncertain-moved';

export interface WatchSnapshot {
  label: string;
  state: 'running' | 'waiting' | WatchOutcome;
  request?: WatchRequest;
  execution?: string;
  replyReceipts?: readonly WatchReplyReceipt[];
}

export interface TimelinePoint { cursor: string; sequence: string }

export interface WatchAdapter {
  readonly source: string;
  readonly scope: string;
  read(id: string, signal: AbortSignal): Promise<WatchSnapshot>;
  current?(signal: AbortSignal): Promise<string | undefined>;
  follow?(id: string, hint: () => void, signal: AbortSignal): Promise<void>;
  timeline?(execution: string, cursor: string | undefined, receive: (point: TimelinePoint) => void, signal: AbortSignal): Promise<void>;
  answer?(id: string, request: string, text: string, signal: AbortSignal, operation: string): Promise<WatchSnapshot>;
  resolveReview?(id: string, request: WatchRequest, signal: AbortSignal): Promise<{ url: string } | { snapshot: WatchSnapshot }>;
}

export interface WatchReplyOffer {
  token: string;
  text: string;
  source: string;
  offered: boolean;
}

export interface WatchStatus {
  identity: WatchIdentity;
  source: string;
  label: string;
  status: WatchSnapshot['state'] | 'paused' | 'unavailable';
}

export interface WatchNotice {
  key: string;
  source: string;
  label: string;
  kind: WatchRequest['kind'] | WatchOutcome | 'access-denied' | `reply-${WatchReplyRecovery}`;
  text?: string;
  replyToken?: string;
  reviewToken?: string;
}

export type WatchCurrentResult =
  | { outcome: 'added' | 'already-watching'; scope: string }
  | { outcome: 'ambiguous' | 'no-connection' | 'no-workflow' | 'unavailable' };

export type WatchReplyResult = 'queued' | 'stale' | 'unavailable' | 'uncertain' | 'uncertain-open' | 'uncertain-moved';

export function watchKey({ connection, scope, id }: WatchIdentity): string {
  return JSON.stringify([connection, scope, id]);
}
