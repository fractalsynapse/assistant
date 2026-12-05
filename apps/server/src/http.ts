import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ZodType } from 'zod';

type Method = 'GET' | 'POST' | 'PUT';
type Access = 'public' | 'device' | 'provider';
export type RequestContext = { request: IncomingMessage; response: ServerResponse; url: URL; sessionId: string; sessionToken: string | undefined };
export type Route = { method: Method; path: string; access: Access; schema?: ZodType; output?: ZodType;
  status: number; handle(context: RequestContext): Promise<void> | void };

export class HttpFailure extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export const cookieName = '__Host-assistant';

export function cookie(request: IncomingMessage, name = cookieName): string | undefined {
  return request.headers.cookie?.split(';').map((item) => item.trim())
    .find((item) => item.startsWith(name + '='))?.slice(name.length + 1);
}

export async function body(request: IncomingMessage, limit = 16_384): Promise<unknown> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new HttpFailure(415, 'Use application/json');
  }
  let value = '';
  request.setEncoding('utf8');
  for await (const chunk of request) {
    value += String(chunk);
    if (Buffer.byteLength(value) > limit) throw new HttpFailure(413, 'Request is too large');
  }
  try { return JSON.parse(value) as unknown; }
  catch { throw new HttpFailure(400, 'Invalid JSON'); }
}

export function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
}

export function command<T>(method: 'POST' | 'PUT', path: string, access: Access, schema: ZodType<T>,
                    run: (input: T, context: RequestContext) => void | Promise<void>, status = 204): Route {
  return { method, path, access, schema, status, async handle(context) {
    const input = schema.safeParse(await body(context.request));
    if (!input.success) throw new HttpFailure(400, 'Invalid request fields');
    await run(input.data, context);
    context.response.writeHead(status).end();
  } };
}
