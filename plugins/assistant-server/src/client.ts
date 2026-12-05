export class AssistantRequestError extends Error {
  constructor(readonly status: number) { super('Assistant request returned HTTP ' + status); }
}

/** The device cookie and provider credential are selected at composition. */
export class AssistantClient {
  readonly origin: string;

  constructor(origin: string, private readonly headers: Record<string, string>) {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.href !== url.origin + '/') throw new Error('Configure an Assistant HTTPS origin');
    this.origin = url.origin;
  }

  async send(path: string, input?: unknown, signal?: AbortSignal): Promise<Response> {
    const response = await fetch(this.origin + '/v1' + path, {
      redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25_000)]) : AbortSignal.timeout(25_000),
      headers: { ...this.headers, origin: this.origin, ...(input ? { 'content-type': 'application/json' } : {}) },
      ...(input ? { method: 'POST', body: JSON.stringify(input) } : {}),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new AssistantRequestError(response.status);
    }
    return response;
  }
}
