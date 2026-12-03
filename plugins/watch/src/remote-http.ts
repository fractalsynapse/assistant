export type Credential = (signal: AbortSignal) => Promise<string | undefined>;

export function trustedOrigin(value: string): URL {
  const url = new URL(value);
  const loopback = ['127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use an HTTPS service origin');
  }
  return url;
}

export async function authorization(read: Credential, signal: AbortSignal): Promise<string> {
  const credential = await read(signal);
  if (!credential || /\s/.test(credential)) throw new Error('Connection credential unavailable');
  signal.throwIfAborted();
  return 'Bearer ' + credential;
}

export function readSignal(signal: AbortSignal): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(8000)]);
}

export function requiredText(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

export function exactId(value: string): string {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error('Use the exact UUID for this task');
  }
  return value;
}
