import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { z, type ZodType } from 'zod';
import type { AssistantState } from '../../../plugins/assistant-server/src/state.js';
import * as contract from '../../../plugins/identity/src/contracts.js';
import type { SharedIdentity } from '../../../plugins/identity/src/plugin.js';
import { body, command, cookie, cookieName, HttpFailure, json, type RequestContext, type Route } from './http.js';

const attributes = '; Path=/; HttpOnly; Secure; SameSite=';
const sessionCookie = (name: string, token: string) => name + '=' + token + attributes + 'Strict; Max-Age=' + contract.deviceSessionSeconds;
const browserCookie = (name: string, value: string, age: number) => name + '=' + value + attributes + 'Lax; Max-Age=' + age;

export function identityCookieNames(origin: string) {
  const suffix = createHash('sha256').update(origin).digest('hex').slice(0, 16);
  return { session: '__Host-assistant-web-' + suffix, authorization: '__Host-assistant-authorization-' + suffix };
}

function browserName(agent = ''): string {
  const browser = [['Edg/', 'Edge'], ['Firefox/', 'Firefox'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari']]
    .find(([marker]) => marker && agent.includes(marker))?.[1] ?? 'Web browser';
  const platform = [['Android', 'Android'], ['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Windows', 'Windows'],
    ['Macintosh', 'macOS'], ['Linux', 'Linux']].find(([marker]) => marker && agent.includes(marker))?.[1];
  return platform ? browser + ' · ' + platform : browser;
}

function redirect(response: ServerResponse, location: string): void {
  response.writeHead(303, { location }).end();
}

function get(path: string, status: number, handle: Route['handle'], access: Route['access'] = 'public', output?: ZodType): Route {
  return { method: 'GET', path, access, status, handle, ...(output ? { output } : {}) };
}

async function read<T>(context: RequestContext, schema: ZodType<T>): Promise<T> {
  const input = schema.safeParse(await body(context.request));
  if (!input.success) throw new HttpFailure(400, 'Invalid device enrollment fields');
  return input.data;
}

export function identityRoutes(state: AssistantState, identity?: SharedIdentity): Route[] {
  const info = get('/v1/auth', 200, ({ response }) => json(response, 200, { mode: identity ? 'keycloak' : 'passcode' }),
    'public', z.object({ mode: z.enum(['keycloak', 'passcode']) }));
  if (!identity) return [info];
  return [info,
    get('/v1/auth/start', 303, async ({ response, url, sessionId }) => {
      const value = url.searchParams.get('device');
      const device = value && contract.pairId.safeParse(value).success ? value : undefined;
      if (value && (!device || !identity.name(device))) throw new HttpFailure(404, 'Device enrollment expired');
      if (sessionId) { redirect(response, device ? '/connect?device=' + device : '/'); return; }
      const start = await identity.start(device);
      response.setHeader('set-cookie', browserCookie(identityCookieNames(url.origin).authorization, start.state, 300));
      redirect(response, start.url);
    }),
    get('/v1/auth/callback', 303, async ({ request, response, url }) => {
      const names = identityCookieNames(url.origin);
      const result = await identity.finish(url, cookie(request, names.authorization));
      const noAuthorization = browserCookie(names.authorization, '', 0);
      response.setHeader('set-cookie', noAuthorization);
      if (!result) throw new HttpFailure(403, 'This sign-in does not match the configured Assistant account or has expired');
      response.setHeader('set-cookie', [noAuthorization, sessionCookie(names.session, state.enroll(browserName(request.headers['user-agent'])))]);
      redirect(response, result.device ? '/connect?device=' + result.device : '/');
    }),
    { method: 'POST', path: '/v1/pair/start', access: 'public', status: 201, schema: contract.pairStart,
      output: contract.pairChallenge, async handle(context) {
        const { device } = await read(context, contract.pairStart);
        json(context.response, 201, identity.pair(device));
      } },
    get('/v1/pair/device', 200, ({ url, response }) => {
      const id = url.searchParams.get('id') ?? '';
      const device = contract.pairId.safeParse(id).success ? identity.name(id) : undefined;
      if (!device) throw new HttpFailure(404, 'Device enrollment expired');
      json(response, 200, { device });
    }, 'device', contract.pairStart),
    command('POST', '/v1/pair/approve', 'device', contract.pairApprove, ({ id, code }) => {
      if (!identity.approve(id, code)) throw new HttpFailure(403, 'The code is incorrect or the enrollment is no longer available');
    }),
    { method: 'POST', path: '/v1/pair/redeem', access: 'public', status: 201, schema: contract.pairRedeem,
      async handle(context) {
        const { id, proof } = await read(context, contract.pairRedeem);
        const result = identity.redeem(id, proof);
        if (!result) throw new HttpFailure(403, 'Device enrollment expired');
        if (!result.device) { context.response.writeHead(202).end(); return; }
        context.response.setHeader('set-cookie', sessionCookie(cookieName, state.enroll(result.device)));
        context.response.writeHead(201).end();
      } },
  ];
}
