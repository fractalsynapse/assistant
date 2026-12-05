import type { IncomingMessage, ServerResponse } from 'node:http';
import { z, type ZodType } from 'zod';
import { InvalidMcpSettings, type McpService } from '../../../plugins/mcp/src/plugin.js';
import { StateConflict, UnknownRecord, type AssistantState } from '../../../plugins/assistant-server/src/state.js';
import * as contract from '../../../plugins/assistant-server/src/contracts.js';
import type { MobileVoice } from '../../../plugins/assistant-server/src/mobile-voice.js';
import type { SpokenReplies } from '../../../plugins/assistant-server/src/voice-reply.js';
import type { VoiceBroker } from '../../../plugins/assistant-server/src/voice-broker.js';
import { assets } from './web.js';
import { body, command, cookie, cookieName, HttpFailure, json, type RequestContext, type Route } from './http.js';
import { IdentityCapacity, type SharedIdentity } from '../../../plugins/identity/src/plugin.js';
import { identityCookieNames, identityRoutes } from './identity-routes.js';

function deviceVoice<T, R>(state: AssistantState, path: string, schema: ZodType<T>, output: ZodType<R>,
                             run: (device: string, input: T, signal: AbortSignal) => Promise<unknown>,
                             limit = 16_384, timeout = 40_000): Route {
  return { method: 'POST', path, access: 'device', status: 200, schema, output,
    async handle({ request, response, sessionId, sessionToken }) {
      const input = schema.safeParse(await body(request, limit));
      if (!input.success) throw new HttpFailure(400, 'Invalid voice request');
      const lifetime = new AbortController();
      const stop = () => lifetime.abort();
      const verify = () => { if (state.session(sessionToken) !== sessionId) stop(); };
      const unsubscribe = state.onChange(verify);
      response.once('close', stop);
      try {
        verify();
        if (lifetime.signal.aborted) throw new HttpFailure(401, 'Sign in to Assistant');
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(timeout)]);
        const result = await run(sessionId, input.data, signal);
        if (!response.destroyed) {
          verify();
          if (lifetime.signal.aborted) throw new HttpFailure(401, 'Sign in to Assistant');
          json(response, 200, result);
        }
      } finally {
        response.off('close', stop);
        unsubscribe();
      }
    },
  };
}

function events(state: AssistantState, { request, response, url, sessionToken }: RequestContext): void {
  const value = request.headers['last-event-id'] ?? url.searchParams.get('after') ?? '0';
  if (typeof value !== 'string' || !/^\d{1,16}$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new HttpFailure(400, 'Invalid event cursor');
  }
  let sent = Number(value);
  response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'x-accel-buffering': 'no' });
  response.write(': ready\n\n');
  const publish = () => {
    if (response.writableEnded || response.destroyed) return;
    if (!state.session(sessionToken)) {
      response.end('event: revoked\ndata: {}\n\n');
      return;
    }
    const latest = state.cursor;
    if (latest === sent) return;
    sent = latest;
    if (!response.write('id: ' + latest + '\nevent: changed\ndata: {}\n\n')) response.end();
  };
  const unsubscribe = state.onChange(publish);
  const heartbeat = setInterval(() => {
    publish();
    if (!response.writableEnded && !response.write(': keep-alive\n\n')) response.end();
  }, 15_000);
  heartbeat.unref();
  response.once('close', () => { clearInterval(heartbeat); unsubscribe(); });
  publish();
}

function openApi(routes: readonly Route[], browserCookie?: string): unknown {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of routes) {
    const response = route.output ? { 'application/json': { schema: z.toJSONSchema(route.output) } } :
      route.path === '/v1/events' ? { 'text/event-stream': {} } : undefined;
    (paths[route.path] ??= {})[route.method.toLowerCase()] = {
      ...(route.schema ? { requestBody: { required: true, content: { 'application/json': { schema: z.toJSONSchema(route.schema) } } } } : {}),
      responses: { [route.status]: { description: 'Success', ...(response ? { content: response } : {}) } },
      security: route.access === 'public' ? [] : [{ [route.access]: [] }, ...(route.access === 'device' && browserCookie ? [{ browser: [] }] : [])],
    };
  }
  return { openapi: '3.1.0', info: { title: 'Assistant server', version: '1' }, paths, components: { securitySchemes: {
    device: { type: 'apiKey', in: 'cookie', name: cookieName },
    ...(browserCookie ? { browser: { type: 'apiKey', in: 'cookie', name: browserCookie } } : {}), provider: { type: 'http', scheme: 'bearer' },
  } } };
}

export function assistantGateway(state: AssistantState, mcp: McpService, origin: () => string, voice?: VoiceBroker, spoken?: SpokenReplies, mobile?: MobileVoice, identity?: SharedIdentity) {
  const routes: Route[] = [
    ...identityRoutes(state, identity),
    ...(!identity ? [command('POST', '/v1/sessions', 'public', contract.signIn, ({ passcode, device }, { response }) => {
      const token = state.signIn(passcode, device);
      if (!token) throw new HttpFailure(401, 'The owner passcode was not accepted');
      response.setHeader('set-cookie', cookieName + '=' + token + '; Path=/; HttpOnly; Secure; SameSite=Strict');
    }, 201)] : []),
    { method: 'GET', path: '/v1/snapshot', access: 'device', status: 200, output: contract.snapshotSchema,
      handle({ response, sessionId }) {
        const snapshot = state.snapshot(sessionId, mcp.list().map(({ id, url, instructions }) =>
          ({ id, url, instructions, ...state.connectionStatus(id) })));
        json(response, 200, { ...snapshot, voiceAvailable: Boolean(spoken), mobileVoice: Boolean(mobile),
          speechTargets: state.speechTargets(), assignedTaskIds: snapshot.tasks
          .filter((task) => state.assignedTask(task.id)).map(({ id }) => id) });
      } },
    command('PUT', '/v1/settings', 'device', contract.settings, (profile) => {
      state.update(profile);
      if (!profile.memoryEnabled) {
        voice?.clearMemory();
        mobile?.clearMemory();
      }
    }),
    command('POST', '/v1/devices/revoke', 'device', contract.selection, ({ id }) => { state.revoke(id); voice?.revoke(id); mobile?.revoke(id); }),
    command('POST', '/v1/mcp', 'device', contract.connection, async (input) => {
      await mcp.add(input);
      state.connectionChanged();
    }),
    command('POST', '/v1/mcp/check', 'device', contract.selection, async ({ id }) => {
      if (!mcp.list().some((service) => service.id === id && !service.unavailable)) throw new UnknownRecord('Connection not found');
      let count: number | null = null;
      try { count = await mcp.use(id, AbortSignal.timeout(5000), async (client, signal) =>
        (await client.listTools(undefined, { signal })).tools.length); }
      catch { /* The shared view records an unavailable endpoint. */ }
      if (mcp.list().some((service) => service.id === id && !service.unavailable)) state.connectionChanged(id, count);
    }),
    command('POST', '/v1/mcp/remove', 'device', contract.selection, async ({ id }) => {
      await mcp.remove({ id });
      state.connectionChanged(id);
    }),
    { method: 'GET', path: '/v1/events', access: 'device', status: 200, handle: (context) => events(state, context) },
    command('POST', '/v1/providers/revoke', 'device', contract.selection, ({ id }) => state.revokeProvider(id)),
    command('POST', '/v1/tasks', 'device', contract.submission, (input) => state.submit(input)),
    command('POST', '/v1/tasks/answer', 'device', contract.answer, (input) => state.answer(input)),
    { method: 'GET', path: '/v1/provider/work', access: 'provider', status: 200, output: contract.work,
      handle({ response }) { json(response, 200, state.work()); } },
    command('POST', '/v1/provider/register', 'provider', contract.registration, (input) => state.register(input)),
    command('POST', '/v1/provider/events', 'provider', contract.providerEvent, (input) => state.receive(input)),
    { method: 'GET', path: '/v1/openapi.json', access: 'device', status: 200,
      handle({ response, url }) { json(response, 200, openApi(routes, identity ? identityCookieNames(url.origin).session : undefined)); } },
  ];
  if (voice) {
    routes.push(
      { method: 'POST', path: '/v1/voice/open', access: 'device', status: 200,
        schema: contract.voiceOffer, output: contract.voiceAnswer,
        async handle({ request, response, sessionId, sessionToken }) {
          const offer = contract.voiceOffer.safeParse(await body(request));
          if (!offer.success) throw new HttpFailure(400, 'Invalid voice offer');
          const opened = await voice.open(sessionId, offer.data);
          if (state.session(sessionToken) !== sessionId) {
            voice.cancel(sessionId, opened.id);
            throw new HttpFailure(401, 'Sign in to Assistant');
          }
          json(response, 200, { id: opened.id, sdp: opened.sdp });
        } },
      { method: 'POST', path: '/v1/voice/finish', access: 'device', status: 200,
        schema: contract.selection, output: contract.voiceOutcome,
        async handle({ request, response, sessionId }) {
          const selected = contract.selection.safeParse(await body(request));
          if (!selected.success) throw new HttpFailure(400, 'Invalid voice session');
          json(response, 200, await voice.finish(sessionId, selected.data.id));
        } },
      command('POST', '/v1/voice/speak', 'device', contract.selection, ({ id }, { sessionId }) => voice.speak(sessionId, id)),
      command('POST', '/v1/voice/cancel', 'device', contract.selection, ({ id }, { sessionId }) => voice.cancel(sessionId, id)),
    );
  }
  if (spoken) routes.push(deviceVoice(state, '/v1/voice/reply', contract.spokenReply, contract.voiceOutcome,
    (device, input, signal) => spoken.send(input, signal, mobile ? device : undefined), 324_000, 20_000));
  if (mobile) routes.push(
    deviceVoice(state, '/v1/voice/talk', contract.recordedVoice, contract.mobileTurn,
      (device, input, signal) => mobile.talk(device, input, signal), 324_000),
    deviceVoice(state, '/v1/voice/notice', contract.voiceNotice, contract.renderedSpeech,
      (device, input, signal) => mobile.notice(device, input, signal)),
  );
  const index = new Map(routes.map((route) => [route.method + ' ' + route.path, route]));
  return (request: IncomingMessage, response: ServerResponse): void => {
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('content-security-policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    void dispatch().catch((error: unknown) => {
      if (response.headersSent) { response.end(); return; }
      const status = error instanceof HttpFailure ? error.status : error instanceof IdentityCapacity ? 429 : error instanceof StateConflict ? 409 :
        error instanceof UnknownRecord ? 404 : error instanceof InvalidMcpSettings ? 400 : 500;
      json(response, status, { error: status === 500 || !(error instanceof Error) ? 'Assistant request failed' : error.message });
    });

    async function dispatch(): Promise<void> {
      const base = origin();
      const url = new URL(request.url ?? '/', base);
      if (request.method === 'GET' && url.pathname === '/healthz') { json(response, 200, { status: 'ready' }); return; }
      if (url.origin !== base || request.headers.host !== new URL(base).host) throw new HttpFailure(403, 'Choose the configured Assistant URL');
      const asset = request.method === 'GET' ? assets.get(url.pathname) : undefined;
      if (asset) { response.writeHead(200, { 'content-type': asset.type }).end(asset.text); return; }
      const route = index.get(request.method + ' ' + url.pathname);
      if (!route) throw new HttpFailure(404, 'Assistant endpoint not found');
      const browserToken = identity ? cookie(request, identityCookieNames(base).session) : undefined;
      const sessionToken = browserToken ?? cookie(request);
      const sessionId = state.session(sessionToken);
      if (route.access === 'device' && !sessionId) throw new HttpFailure(401, 'Sign in to Assistant');
      if (route.access === 'provider') {
        const token = /^Bearer (\S{1,256})$/.exec(request.headers.authorization ?? '')?.[1];
        if (!token || !state.allowsProvider(token)) throw new HttpFailure(401, 'Provider authorization is required');
      } else if (request.method !== 'GET' && request.headers.origin !== base) throw new HttpFailure(403, 'Assistant origin required');
      await route.handle({ request, response, url, sessionId: sessionId ?? '', sessionToken });
    }
  };
}
