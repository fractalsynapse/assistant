import type { AppServer } from './app-server.js';
import { isRecord } from './protocol.js';

/** Start device sign-in and await the exact completion emitted by App Server. */
export async function signInWithDevice(
  server: Pick<AppServer, 'signal' | 'onNotification' | 'request'>,
  display: (verificationUrl: string, userCode: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const lifetime = AbortSignal.any([signal, server.signal]);
  const early = new Map<string, boolean>();
  let loginId: string | undefined;
  let settle!: (success: boolean) => void;
  let fail!: (reason: unknown) => void;
  const completion = new Promise<boolean>((resolve, reject) => { settle = resolve; fail = reject; });
  void completion.catch(() => undefined);
  const onAbort = () => fail(lifetime.reason);
  const unsubscribe = server.onNotification(({ method, params }) => {
    if (method !== 'account/login/completed' || !isRecord(params) ||
        typeof params.loginId !== 'string' || typeof params.success !== 'boolean') return;
    if (!loginId) early.set(params.loginId, params.success);
    else if (params.loginId === loginId) settle(params.success);
  });
  lifetime.addEventListener('abort', onAbort, { once: true });
  try {
    const start = await server.request('account/login/start', { type: 'chatgptDeviceCode' }, lifetime);
    if (!isRecord(start) || start.type !== 'chatgptDeviceCode' || typeof start.loginId !== 'string' ||
        typeof start.verificationUrl !== 'string' || typeof start.userCode !== 'string') {
      throw new Error('Invalid App Server device sign-in response');
    }
    loginId = start.loginId;
    const url = new URL(start.verificationUrl);
    if (url.protocol !== 'https:') throw new Error('Invalid device verification URL');
    display(url.href, start.userCode);
    const queued = early.get(loginId);
    if (queued !== undefined) settle(queued);
    if (!await completion) throw new Error('Device sign-in did not complete');
  } finally {
    lifetime.removeEventListener('abort', onAbort);
    unsubscribe();
  }
}
