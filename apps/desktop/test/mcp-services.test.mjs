import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import { Context } from 'cordis';
import { useMcpClient } from '../dist/plugins/mcp/src/client.js';
import { mcpPlugin } from '../dist/plugins/mcp/src/plugin.js';
import { SettingsStore } from '../dist/plugins/desktop/src/settings.js';
import { serveSettings } from '../dist/plugins/desktop/src/settings-server.js';
import { runDesktopTask, taskInstructions } from '../dist/plugins/desktop/src/task-execution.js';

test('settings connects and removes token-scoped MCP services, and tasks use only admitted tools', { timeout: 10000 }, async (context) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-mcp-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const credential = 'fixture-' + randomUUID();
  const restricted = 'restricted-' + randomUUID();
  const siblingToken = 'sibling-' + randomUUID();
  const callStarted = Promise.withResolvers();
  const callClosed = Promise.withResolvers();
  let hold = false;
  let exposeExtra = false;
  let siblingCalls = 0;
  let requests = 0;
  let unauthorized = 0;
  let denied = 0;
  let calls = 0;
  let endedSessions = 0;
  const sessions = new Map();
  const server = createServer(async (req, res) => {
    const sibling = req.url === '/sibling/mcp';
    assert.ok(sibling || req.url === '/example/mcp');
    requests++;
    const authorization = req.headers.authorization;
    const admitted = sibling ? [siblingToken] : [credential, restricted];
    if (!admitted.some((token) => authorization === 'Bearer ' + token)) {
      unauthorized++;
      return res.writeHead(401).end();
    }
    const session = req.headers['mcp-session-id'];
    if (sibling) assert.equal(session, undefined);
    if (req.method === 'DELETE') {
      assert.equal(sibling, false);
      assert.equal(sessions.get(session), authorization);
      sessions.delete(session);
      endedSessions++;
      return res.writeHead(204).end();
    }
    if (req.method !== 'POST') return res.writeHead(405).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    const reply = (result) => res.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }));
    if (request.method === 'initialize') {
      assert.equal(session, undefined);
      if (!sibling) {
        const id = randomUUID();
        sessions.set(id, authorization);
        res.setHeader('mcp-session-id', id);
      }
      return reply({
        protocolVersion: request.params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: 'documentation', version: '1' },
      });
    }
    if (!sibling) assert.equal(sessions.get(session), authorization);
    if (request.method === 'notifications/initialized') return res.writeHead(202).end();
    if (request.method === 'tools/list') return reply({ tools: [{
      name: 'find_guide', description: exposeExtra ? 'Find a guide. ' + authorization.slice(7) : 'Find a documentation guide.',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      annotations: { readOnlyHint: true },
    }, { name: 'change_guide', inputSchema: { type: 'object' } }, ...(exposeExtra ? [{
      name: 'list_guides', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true },
    }] : [])] });
    assert.equal(request.method, 'tools/call');
    if (authorization === 'Bearer ' + restricted) {
      denied++;
      return res.writeHead(403).end();
    }
    assert.deepEqual(request.params, { name: 'find_guide', arguments: { query: 'release' } });
    if (sibling) {
      siblingCalls++;
      return reply({ content: [{ type: 'text', text: 'The sibling guide is available.' }] });
    }
    calls++;
    if (hold) {
      res.once('close', () => callClosed.resolve(!res.writableEnded));
      callStarted.resolve();
      return;
    }
    return reply({ content: [{ type: 'text', text: 'The guide is verified. ' + credential }] });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => { server.closeAllConnections(); server.close(); });
  const url = 'http://127.0.0.1:' + server.address().port + '/example/mcp';
  const secrets = new Map();
  const vault = {
    async get(id) { return secrets.get(id); },
    async set(id, secret) { secrets.set(id, secret); },
    async clear(id) { secrets.delete(id); },
  };
  const path = join(dir, 'mcp.sqlite');
  const root = new Context();
  await root.use(mcpPlugin, { path, vault });
  const service = root.desktopMcp;
  context.after(() => root.fiber.dispose());
  const settings = await SettingsStore.open(join(dir, 'settings.json'));
  const page = await serveSettings(settings, {
    status: () => ({ account: 'signed-in', microphone: 'Off', voice: 'Idle' }),
    change() {}, signIn: async () => {}, signOut: async () => {}, mcp: service,
  });
  context.after(() => page.close());
  const address = new URL(page.url);
  const authority = 'Bearer ' + address.hash.slice(1);
  const request = (route, body, origin = address.origin) => fetch(address.origin + route, {
    method: 'POST', headers: { authorization: authority, origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const markup = await (await fetch(address.origin)).text();
  assert.match(markup, /MCP server URL/);
  assert.match(markup, /Agent instructions/);
  assert.doesNotMatch(markup, /spoke origin|ArcNexus API origin|Project ID/);
  const input = { url, token: credential, instructions: 'Use for release documentation.' };
  assert.equal((await request('/api/mcp-services', { ...input, token: '' })).status, 400);
  assert.equal((await request('/api/mcp-services', input, 'https://foreign.example')).status, 403);
  const added = await request('/api/mcp-services', input);
  assert.equal(added.status, 200);
  const configured = await added.json();
  assert.ok(!JSON.stringify(configured).includes(credential));
  const id = configured.mcp[0].id;
  assert.deepEqual(configured.mcp[0], { id, url, instructions: input.instructions });
  assert.equal((await request('/api/mcp-services', input)).status, 400);
  assert.ok(!(await readFile(path)).includes(credential));
  const reloaded = new Context();
  await reloaded.use(mcpPlugin, { path, vault });
  try { assert.deepEqual(reloaded.desktopMcp.list(), configured.mcp); }
  finally { await reloaded.fiber.dispose(); }
  const run = service.task(new AbortController().signal);
  assert.ok(run.instructions.includes(input.instructions));
  assert.ok(!run.instructions.includes(credential));
  const invoke = (tool, args) => run.invoke('assistant_mcp_call', { service: id, tool, arguments: args });
  await assert.rejects(invoke('find_guide', { query: 'release' }));
  const tools = await run.invoke('assistant_mcp_list', { service: id });
  assert.deepEqual(tools.map(({ name, readOnly }) => [name, readOnly]), [['find_guide', true], ['change_guide', false]]);
  await assert.rejects(invoke('find_guide', { query: 1 }));
  await assert.rejects(invoke('change_guide', {}));
  const result = await invoke('find_guide', { query: 'release' });
  assert.match(JSON.stringify(result), /guide is verified/);
  assert.ok(!JSON.stringify(result).includes(credential));
  assert.equal(calls, 1);
  assert.equal(endedSessions, 3);
  assert.equal(sessions.size, 0);

  const signal = new AbortController().signal;
  const task = service.task(signal);
  assert.match(taskInstructions(task), /Use for release documentation/);
  assert.doesNotMatch(taskInstructions(task), new RegExp(credential));
  const decisions = [
    { kind: 'discover', service: id },
    { kind: 'call', service: id, tool: 'find_guide', argumentsJson: '{"query":"release"}' },
    { kind: 'finish', text: 'The guide is verified.' },
  ];
  const resultFromCodex = await runDesktopTask({ async run(params, { observe }) {
    assert.equal(params.threadId, 'conversation-thread');
    assert.ok(params.outputSchema);
    assert.equal(params.collaborationMode.settings.developer_instructions, taskInstructions(task));
    const decision = decisions.shift();
    const input = params.input[0].text;
    if (decision.kind === 'call') assert.match(input, /find_guide/);
    if (decision.kind === 'finish') assert.match(input, /The guide is verified/);
    observe({ method: 'item/completed', params: { item: { type: 'agentMessage', text: JSON.stringify(decision) } } });
    return { status: 'completed' };
  } }, { threadId: 'conversation-thread', model: 'fixture', text: 'Find the release guide.', signal, mcp: task });
  assert.deepEqual(resultFromCodex, { status: 'completed', detail: 'The guide is verified.' });
  assert.equal(calls, 2);

  const priorRequests = requests;
  secrets.delete(id);
  await assert.rejects(invoke('find_guide', { query: 'release' }), /credential unavailable/);
  assert.equal(requests, priorRequests);
  secrets.set(id, 'unrecognized-token');
  await assert.rejects(invoke('find_guide', { query: 'release' }));
  assert.equal(unauthorized, 1);
  secrets.set(id, restricted);
  await assert.rejects(invoke('find_guide', { query: 'release' }));
  assert.equal(denied, 1);
  assert.equal(sessions.size, 0);
  assert.equal(calls, 2);

  secrets.set(id, credential);
  const siblingUrl = new URL('/sibling/mcp', url).href;
  const sibling = await request('/api/mcp-services', { ...input, url: siblingUrl, token: siblingToken });
  assert.equal(sibling.status, 200);
  const { mcp: [, other] } = await sibling.json();
  const siblingTask = service.task(signal);
  await siblingTask.invoke('assistant_mcp_list', { service: other.id });

  hold = true;
  const cancellation = assert.rejects(invoke('find_guide', { query: 'release' }));
  await callStarted.promise;
  assert.equal((await request('/api/mcp-services/remove', { id })).status, 200);
  await cancellation;
  assert.equal(await callClosed.promise, true);
  assert.deepEqual([...secrets.keys()], [other.id]);
  assert.deepEqual(service.list().map(({ id }) => id), [other.id]);
  assert.equal(calls, 3);
  assert.equal(sessions.size, 1);
  const surviving = await siblingTask.invoke('assistant_mcp_call', {
    service: other.id, tool: 'find_guide', arguments: { query: 'release' },
  });
  assert.match(JSON.stringify(surviving), /sibling guide is available/);
  assert.equal(siblingCalls, 1);

  const replacement = await request('/api/mcp-services', { ...input, token: restricted });
  assert.equal(replacement.status, 200);
  const { mcp: [, reconnected] } = await replacement.json();
  assert.notEqual(reconnected.id, id);
  const afterReconnect = requests;
  await assert.rejects(invoke('find_guide', { query: 'release' }), /not connected/);
  assert.equal(requests, afterReconnect);

  exposeExtra = true;
  const routing = await service.task(signal).routingCatalog();
  assert.deepEqual(routing.map(({ service, tool }) => [service, tool]), [
    [other.id, 'find_guide'], [other.id, 'list_guides'], [reconnected.id, 'find_guide'], [reconnected.id, 'list_guides'],
  ]);
  assert.doesNotMatch(JSON.stringify(routing), new RegExp([siblingToken, restricted].join('|')));
  // A service's own bearer value is redacted before its metadata leaves the desktop.
  secrets.set(reconnected.id, credential);
  const safeRouting = await service.task(signal, { service: reconnected.id, tool: 'find_guide' }).routingCatalog();
  assert.doesNotMatch(JSON.stringify(safeRouting), new RegExp(credential));
  assert.equal(service.task(signal, { service: id, tool: 'find_guide' }).hasServices, false);
  const scoped = service.task(signal, { service: reconnected.id, tool: 'find_guide' });
  await assert.rejects(scoped.invoke('assistant_mcp_list', { service: other.id }), /Select a connected/);
  const scopedTools = await scoped.invoke('assistant_mcp_list', { service: reconnected.id });
  assert.deepEqual(scopedTools.map(({ name }) => name), ['find_guide']);
  await assert.rejects(scoped.invoke('assistant_mcp_call', {
    service: reconnected.id, tool: 'list_guides', arguments: {},
  }), /read-only tool first/);

  await runDesktopTask({ async run(params) {
    assert.equal(params.threadId, 'conversation-thread');
    assert.equal(params.outputSchema, undefined);
    assert.equal(params.collaborationMode.settings.developer_instructions, taskInstructions());
    return { status: 'completed' };
  } }, { threadId: 'conversation-thread', model: 'fixture', text: 'Check the guide again.', signal });
});

test('MCP session cleanup is bounded, and revocation during cleanup withholds the result', { timeout: 5000 }, async () => {
  const url = new URL('https://mcp.example/tools');
  for (const mode of ['unsupported', 'timeout', 'revoked']) {
    const access = new AbortController();
    const deleting = Promise.withResolvers();
    let cleanupAbort;
    let deleteSent = false;
    const result = useMcpClient(url, 'Bearer fixture', access.signal, async (input, init) => {
      assert.equal(String(input), url.href);
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture');
      if (init.method === 'GET') return new Response(null, { status: 405 });
      if (init.method === 'DELETE') {
        assert.equal(new Headers(init.headers).get('mcp-session-id'), 'fixture-session');
        deleteSent = true;
        deleting.resolve();
        if (mode === 'unsupported') return new Response(null, { status: 405 });
        return new Promise((_, reject) => {
          const waiting = setTimeout(() => reject(new Error('Cleanup request never cancelled')), 3000);
          init.signal.addEventListener('abort', () => {
            clearTimeout(waiting);
            cleanupAbort = init.signal.reason;
            reject(cleanupAbort);
          }, { once: true });
        });
      }
      const request = JSON.parse(init.body);
      if (request.method === 'notifications/initialized') return new Response(null, { status: 202 });
      const initializing = request.method === 'initialize';
      if (!initializing) assert.equal(request.method, 'tools/list');
      return Response.json({ jsonrpc: '2.0', id: request.id, result: initializing ? {
        protocolVersion: request.params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: 'stateful fixture', version: '1' },
      } : { tools: [] } }, {
        headers: initializing ? { 'mcp-session-id': 'fixture-session' } : {},
      });
    }, (client) => client.listTools());
    if (mode === 'revoked') {
      const reason = new Error('Service removed');
      const rejected = assert.rejects(result, reason);
      await deleting.promise;
      access.abort(reason);
      await rejected;
      assert.equal(cleanupAbort, reason);
    } else {
      assert.deepEqual(await result, { tools: [] });
      assert.equal(deleteSent, true);
      if (mode === 'timeout') assert.equal(cleanupAbort?.name, 'TimeoutError');
    }
  }
});
