import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Context } from 'cordis';
import { assistantStatePlugin } from '../dist/plugins/assistant-server/src/plugin.js';
import { assistantGateway } from '../dist/apps/server/src/gateway.js';
import { SpokenReplies } from '../dist/plugins/assistant-server/src/voice-reply.js';
import { mcpPlugin } from '../dist/plugins/mcp/src/plugin.js';

test('two device sessions share settings and inbox, and revocation closes a stream', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'assistant-server-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const owner = 'fixture-owner-passcode-123456';
  const provider = 'fixture-provider-secret-123456';
  const secrets = new Map();
  const credential = 'loopback-mcp-fixture-token';
  let discovered = 0;
  const mcp = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer ' + credential);
    if (req.method !== 'POST') return res.writeHead(405).end();
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const msg = JSON.parse(raw);
    if (msg.method === 'notifications/initialized') return res.writeHead(202).end();
    const result = msg.method === 'initialize' ? { protocolVersion: msg.params.protocolVersion,
      capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } } : { tools: [] };
    if (msg.method === 'tools/list') discovered++;
    res.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
  }).listen(0, '127.0.0.1');
  await once(mcp, 'listening');
  t.after(() => { mcp.closeAllConnections(); mcp.close(); });
  const root = new Context();
  await root.use(assistantStatePlugin, { path: join(directory, 'state.sqlite'), owner, provider, allowFixture: true });
  await root.use(mcpPlugin, { path: join(directory, 'mcp.sqlite'), vault: {
    async get(id) { return secrets.get(id); }, async set(id, value) { secrets.set(id, value); },
    async clear(id) { secrets.delete(id); },
  } });
  let origin;
  let transcriptions = 0;
  const spoken = new SpokenReplies(root.assistantState, async (audio, format) => {
    assert.equal(audio.length, 128);
    assert.equal(format, 'webm');
    transcriptions++;
    return 'green';
  });
  const server = createServer(assistantGateway(root.assistantState, root.desktopMcp, () => origin, undefined, spoken)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => { server.closeAllConnections(); server.close(); await root.fiber.dispose(); });
  const request = (path, method = 'GET', body, headers = {}) => fetch(origin + path, { method,
    headers: { origin, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const signIn = async (device) => {
    const signedIn = await request('/v1/sessions', 'POST', { device, passcode: owner });
    assert.equal(signedIn.status, 201);
    assert.match(signedIn.headers.get('set-cookie'), /HttpOnly.*Secure.*SameSite=Strict/);
    return { cookie: signedIn.headers.get('set-cookie').split(';')[0] };
  };
  const snapshot = async (headers) => (await request('/v1/snapshot', 'GET', undefined, headers)).json();
  for (const path of ['/v1/snapshot', '/v1/events', '/v1/openapi.json']) assert.equal((await request(path)).status, 401);
  assert.equal((await request('/v1/sessions', 'POST', { device: 'Unknown', passcode: 'wrong' })).status, 401);
  const desktop = await signIn('Desktop');
  const phone = await signIn('Phone');
  const previous = await snapshot(desktop);
  const edit = { ...previous.profile, persona: 'Shared settings proof' };
  assert.equal((await request('/v1/settings', 'PUT', edit, { ...desktop, origin: 'https://elsewhere.test' })).status, 403);
  assert.equal((await request('/v1/settings', 'PUT', { ...edit, watchMinutes: 0 }, desktop)).status, 400);
  assert.equal((await request('/v1/settings', 'PUT', edit, desktop)).status, 204);
  assert.equal((await request('/v1/settings', 'PUT', edit, phone)).status, 409);
  assert.equal((await snapshot(phone)).profile.persona, edit.persona);
  const auth = { authorization: 'Bearer ' + provider };
  const registration = { name: 'Fixture workstation', version: '1' };
  assert.equal((await request('/v1/provider/register', 'POST', registration, desktop)).status, 401);
  assert.equal((await request('/v1/provider/register', 'POST', registration, auth)).status, 204);
  const event = { id: 'fixture-event', task: { id: 'fixture-task', revision: 1, title: 'Test task', status: 'waiting',
    question: { id: 'fixture-question', text: 'Which color?' } } };
  assert.equal((await request('/v1/provider/events', 'POST', event, auth)).status, 204);
  const after = await snapshot(phone);
  assert.equal((await request('/v1/provider/events', 'POST', event, auth)).status, 204);
  assert.equal((await snapshot(phone)).cursor, after.cursor);
  assert.equal(after.tasks[0].question.id, 'fixture-question');
  const stream = await request('/v1/events?after=' + previous.cursor, 'GET', undefined, phone);
  const reader = stream.body.getReader();
  assert.match(Buffer.from((await reader.read()).value).toString(), /event: changed/);
  const add = { url: 'http://127.0.0.1:' + mcp.address().port + '/mcp', token: credential, instructions: 'fixture' };
  assert.equal((await request('/v1/mcp', 'POST', add, desktop)).status, 204);
  const id = (await snapshot(desktop)).connections[0].id;
  assert.equal((await request('/v1/mcp/check', 'POST', { id }, desktop)).status, 204);
  assert.equal(discovered, 1);
  const view = await snapshot(phone);
  assert.equal(view.connections[0].status, 'available');
  assert.ok(!JSON.stringify(view).includes(credential));
  assert.equal((await request('/v1/mcp/remove', 'POST', { id }, desktop)).status, 204);
  assert.equal(secrets.size, 0);
  assert.equal((await request('/v1/devices/revoke', 'POST', { id: view.sessionId }, desktop)).status, 204);
  while (!(await reader.read()).done) { /* Drain events that preceded revocation. */ }
  assert.equal((await request('/v1/snapshot', 'GET', undefined, phone)).status, 401);
  assert.equal((await snapshot(desktop)).tasks.length, 1);
  assert.equal((await request('/v1/tasks', 'POST', { id: 'task-1', text: 'Ask which color' }, auth)).status, 401);
  const submission = { id: 'task-1', text: 'Ask which color' };
  assert.equal((await request('/v1/tasks', 'POST', submission, desktop)).status, 204);
  assert.equal((await request('/v1/tasks', 'POST', submission, desktop)).status, 204);
  assert.equal((await request('/v1/tasks', 'POST', { ...submission, text: 'Another task' }, desktop)).status, 409);
  assert.equal((await request('/v1/provider/work', 'GET', undefined, desktop)).status, 401);
  const work = async () => (await request('/v1/provider/work', 'GET', undefined, auth)).json();
  const queued = { id: 'task-1', revision: 0, title: 'Ask which color', status: 'queued' };
  assert.deepEqual(await work(), [{ task: queued, text: submission.text }]);
  const waiting = { ...queued, revision: 1, status: 'waiting', question: { id: 'q-1', text: 'Which color?' } };
  assert.equal((await request('/v1/provider/events', 'POST', { id: 'event-1', task: waiting }, auth)).status, 204);
  const signedPhone = await signIn('Phone reconnected');
  const answer = { id: 'reply-1', taskId: 'task-1', questionId: 'q-1', revision: 1, text: 'green' };
  assert.equal((await request('/v1/tasks/answer', 'POST', answer, phone)).status, 401);
  assert.equal((await request('/v1/tasks/answer', 'POST', { ...answer, revision: 0 }, signedPhone)).status, 409);
  const results = await Promise.all([request('/v1/tasks/answer', 'POST', answer, signedPhone),
    request('/v1/tasks/answer', 'POST', { ...answer, id: 'reply-2', text: 'blue' }, desktop)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [204, 409]);
  const [assigned] = await work();
  const winner = results[0].status === 204 ? answer : { ...answer, id: 'reply-2', text: 'blue' };
  assert.deepEqual(assigned.answer, winner);
  const completion = { ...queued, revision: 2, status: 'completed', result: winner.text };
  assert.equal((await request('/v1/provider/events', 'POST', { id: 'event-2', task: completion }, auth)).status, 204);
  assert.deepEqual(await work(), []);
  assert.equal((await request('/v1/tasks/answer', 'POST', winner, desktop)).status, 204);
  assert.deepEqual((await snapshot(signedPhone)).tasks[0], completion);
  const spokenTask = { ...waiting, id: 'spoken-task' };
  assert.equal((await request('/v1/tasks', 'POST', { id: 'spoken-task', text: spokenTask.title }, desktop)).status, 204);
  assert.equal((await request('/v1/provider/events', 'POST', { id: 'event-spoken', task: spokenTask }, auth)).status, 204);
  const recording = { id: 'spoken-reply', taskId: 'spoken-task', questionId: spokenTask.question.id,
    revision: spokenTask.revision, format: 'webm', audio: Buffer.alloc(128, 1).toString('base64') };
  assert.equal((await request('/v1/voice/reply', 'POST', recording, phone)).status, 401);
  assert.equal((await request('/v1/voice/reply', 'POST', { ...recording, revision: 0 }, signedPhone)).status, 409);
  assert.equal(transcriptions, 0);
  assert.deepEqual(await (await request('/v1/voice/reply', 'POST', recording, signedPhone)).json(), { outcome: 'answered' });
  assert.deepEqual(await (await request('/v1/voice/reply', 'POST', recording, signedPhone)).json(), { outcome: 'answered' });
  assert.equal(transcriptions, 1);
  assert.equal((await work()).find((entry) => entry.task.id === 'spoken-task').answer.text, 'green');
  assert.equal((await snapshot(signedPhone)).providers[0].status, 'online');
  const providerId = (await snapshot(signedPhone)).providers[0].id;
  assert.equal((await request('/v1/providers/revoke', 'POST', { id: providerId }, auth)).status, 401);
  assert.equal((await request('/v1/providers/revoke', 'POST', { id: providerId }, desktop)).status, 204);
  assert.equal((await request('/v1/provider/work', 'GET', undefined, auth)).status, 401);
  assert.equal((await snapshot(signedPhone)).providers[0].status, 'revoked');
});
