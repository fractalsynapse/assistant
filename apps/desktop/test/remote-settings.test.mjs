import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Context } from 'cordis';
import { mcpPlugin } from '../dist/plugins/mcp/src/plugin.js';
import { watchPlugin } from '../dist/plugins/watch/src/plugin.js';
import { SettingsStore } from '../dist/plugins/desktop/src/settings.js';
import { serveSettings } from '../dist/plugins/desktop/src/settings-server.js';
import { VoiceController } from '../dist/plugins/desktop/src/voice-controller.js';

async function gateway(t, dir, options) {
  const root = new Context();
  if (options.mcpOptions) {
    await root.use(mcpPlugin, { path: join(dir, 'mcp.sqlite'), ...options.mcpOptions });
  }
  const mcp = options.mcpOptions && root.desktopMcp;
  await root.use(watchPlugin, { path: join(dir, 'watch.sqlite'), ...options, mcp });
  const watch = root.desktopWatches;
  let closed = false;
  const settings = await SettingsStore.open(join(dir, 'settings.json'));
  const page = await serveSettings(settings, {
    status: () => ({ account: 'signed-in', microphone: 'Off', voice: 'Idle' }),
    change() {}, signIn: async () => {}, signOut: async () => {}, remote: watch, mcp,
  });
  const url = new URL(page.url);
  const authorization = 'Bearer ' + url.hash.slice(1);
  const request = (route, body, origin = url.origin) => fetch(url.origin + route, {
    method: 'POST', headers: { authorization, origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const close = async () => {
    if (closed) return;
    closed = true;
    await page.close();
    await root.fiber.dispose();
  };
  t.after(close);
  return { watch, mcp, request, close };
}

test('Cordis watch service is configured through the protected settings gateway', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-remote-settings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const secrets = new Map();
  const path = join(dir, 'watch.sqlite');
  const credential = 'fixture-not-for-settings-storage';
  const id = '719893e0-90f6-4d69-af00-04281832eba9';
  let reads = 0;
  const { watch, request } = await gateway(t, dir, {
    vault: {
      async get(key) { return secrets.get(key); },
      async set(key, value) { secrets.set(key, value); },
      async clear(key) { secrets.delete(key); },
    },
    http: async (_url, { headers }) => {
      reads++;
      assert.equal(headers.authorization, 'Bearer ' + credential);
      return Response.json([{ id, site: 'https://spoke.example', status: 'closed' }]);
    },
  });
  const input = { kind: 'platfolio', origin: 'https://hub.example', scope: 'https://spoke.example', credential };
  assert.equal((await request('/api/connections', input, 'https://foreign.example')).status, 403);
  const configured = await request('/api/connections', input);
  assert.equal(configured.status, 200);
  const { remote } = await configured.json();
  const connection = remote.connections[0].id;
  assert.ok(!JSON.stringify(remote).includes(credential));
  assert.equal((await request('/api/watches', { connection, task: '../wrong' })).status, 400);
  assert.equal((await request('/api/watches', { connection, task: id })).status, 200);
  assert.equal(reads, 0);
  await watch.resume();
  assert.equal(watch.notice.kind, 'completed');
  assert.equal(watch.list()[0].status, 'completed');
  assert.ok(!((await readFile(path)).includes(credential)));
  assert.equal((await request('/api/disconnect', { connection })).status, 200);
  assert.equal(secrets.size, 0);
  assert.equal(watch.notice, undefined);
});

test('an operator MCP service provides an exact revocable watch through ordinary settings', { timeout: 6000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-operator-mcp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const secrets = new Map();
  const receipt = '719893e0-90f6-4d69-af00-04281832eba9';
  const wrongReceipt = '719893e0-90f6-4d69-af00-04281832eba8';
  const readStarted = Promise.withResolvers();
  const feeds = [];
  let workflowReads = 0;
  let reviewReady = false;
  const operatorOrigin = 'https://operator.example';
  const paths = new Map([
    [operatorOrigin + '/api/projects/example/mcp', { token: 'operator-token', name: 'arcnexus-operator' }],
    ['https://sibling.example/projects/sibling/mcp', { token: 'sibling-token', name: 'arcnexus-operator' }],
    ['https://unrelated.example/api/projects/custom/mcp', { token: 'unrelated-token', name: 'plain-mcp-server' }],
    ['https://guide.example/mcp', { token: 'guide-token', name: 'guide' }],
  ]);
  let interruptRead = false;
  const mcpOptions = {
    vault: {
      async get(key) { return secrets.get(key); },
      async set(key, value) { secrets.set(key, value); },
      async clear(key) { secrets.delete(key); },
    },
    async http(input, options) {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname.endsWith('/commands/' + receipt)) {
        assert.equal(url.href, operatorOrigin + '/api/projects/example/commands/' + receipt);
        assert.equal(options.redirect, 'error');
        assert.equal(new Headers(options.headers).get('authorization'), 'Bearer operator-token');
        assert.ok(workflowReads);
        let respond;
        const feed = new ReadableStream({ start(controller) { respond = controller; } });
        feeds.push({ signal: options.signal, hint: () => respond.enqueue(new TextEncoder().encode(
          'event: receipt\ndata: ' + JSON.stringify({ id: receipt }) + '\n\n',
        )) });
        return new Response(feed, { headers: { 'content-type': 'text/event-stream' } });
      }
      const fixture = paths.get(url.href);
      assert.ok(fixture);
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + fixture.token);
      if (options.method === 'GET') return new Response(null, { status: 405 });
      const req = JSON.parse(options.body);
      const send = (result) => Response.json({ jsonrpc: '2.0', id: req.id, result });
      if (req.method === 'initialize') return send({
        protocolVersion: req.params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: fixture.name, version: '1' },
      });
      if (req.method === 'notifications/initialized') return new Response(null, { status: 202 });
      assert.equal(fixture.name, 'arcnexus-operator');
      assert.equal(req.method, 'tools/call');
      assert.equal(req.params.name, 'read_workflow');
      if (req.params.arguments.id !== receipt) return send({ isError: true, content: [] });
      if (interruptRead && fixture.token === 'operator-token') {
        readStarted.resolve(options.signal);
        await new Promise((_, reject) => {
          if (options.signal.aborted) reject(options.signal.reason);
          else options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
        });
      }
      if (fixture.token === 'operator-token') workflowReads++;
      const gate = { id: 'review', question: 'Review the objective',
        review: { id: 'objective', revision: 'version-1', drafts: [] } };
      return send({ content: [], structuredContent: { id: receipt, request: { command: 'task_run' },
        ...(reviewReady && fixture.token === 'operator-token' ? { state: 'waiting', gate } : { state: 'running' }),
      } });
    },
  };

  let current = await gateway(t, dir, { mcpOptions });
  async function post(route, body, status = 200) {
    const response = await current.request(route, body);
    assert.equal(response.status, status);
    const payload = await response.json();
    for (const { token } of paths.values()) assert.ok(!JSON.stringify(payload).includes(token));
    return payload;
  }
  async function add(url) {
    return post('/api/mcp-services', { url, token: paths.get(url).token, instructions: 'Fixture service' });
  }

  for (const url of paths.keys()) await add(url);
  const [operator, sibling, unrelated] = current.watch.status().connections;
  assert.equal(current.watch.status().connections.length, 3);
  assert.equal(operator.scope, 'example');
  assert.equal(operator.mcp, true);
  assert.equal(secrets.size, 4);
  await assert.rejects(
    current.mcp.getAtOrigin(operator.id, new URL('https://foreign.example/api/projects/example/commands/' + receipt),
      { signal: AbortSignal.timeout(1000) }),
    /outside its configured origin/,
  );
  await post('/api/watches', { connection: unrelated.id, task: receipt }, 400);
  await post('/api/watches', { connection: operator.id, task: wrongReceipt }, 400);
  assert.equal(current.watch.list().length, 0);
  assert.equal(feeds.length, 0);
  await post('/api/watches', { connection: operator.id, task: receipt });
  await post('/api/watches', { connection: sibling.id, task: receipt });
  await current.close();
  current = await gateway(t, dir, { mcpOptions });
  await current.watch.resume();
  assert.deepEqual(current.watch.list().map(({ identity, status }) => [identity.connection, status]),
    [[operator.id, 'running'], [sibling.id, 'running']]);
  const review = Promise.withResolvers();
  const detach = current.watch.onChange(() => {
    if (current.watch.notice?.kind === 'review') review.resolve(current.watch.notice);
  });
  t.after(detach);
  const initialReads = workflowReads;
  reviewReady = true;
  feeds.at(-1).hint();
  const notice = await review.promise;
  assert.equal(workflowReads, initialReads + 1);
  assert.equal(current.watch.acknowledge(notice.key), true);
  assert.equal(await current.watch.reviewLink(notice.reviewToken),
    operatorOrigin + '/plan/?project=example&receipt=' + receipt);

  interruptRead = true;
  const refreshing = current.watch.resume();
  const signal = await readStarted.promise;
  await post('/api/mcp-services/remove', { id: operator.id });
  await refreshing;
  assert.equal(signal.aborted, true);
  assert.equal(feeds.at(-1).signal.aborted, true);
  assert.equal(secrets.has(operator.id), false);
  assert.deepEqual(current.watch.list().map(({ status }) => status), ['unavailable', 'running']);
  assert.equal(current.watch.status().connections.some(({ id }) => id === operator.id), false);
  interruptRead = false;
  const restored = await add(operatorOrigin + '/api/projects/example/mcp');
  const replacement = restored.mcp.find(({ url }) => url === operatorOrigin + '/api/projects/example/mcp');
  assert.notEqual(replacement.id, operator.id);
  assert.equal(current.watch.list().some(({ identity }) => identity.connection === replacement.id), false);
});

test('disconnect cancels a guarded reply and retries keyring cleanup after restart', { timeout: 6000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-disconnect-settings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const first = 'https://support-a.example';
  const second = 'https://support-b.example';
  const id = '719893e0-90f6-4d69-af00-04281832eba9';
  const gate = 'a99d8385-fc9f-4b04-b6a8-50d21d6204f7';
  const secrets = new Map();
  const keyRead = Promise.withResolvers();
  const release = Promise.withResolvers();
  let source;
  let readsBeforeHold = Infinity;
  let locked = true;
  let posts = 0;
  let sibling = 'received';
  const legacyConnection = 'existing-reporter';
  const old = new DatabaseSync(join(dir, 'watch.sqlite'));
  old.exec(`
    CREATE TABLE desktop_watch_connections (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, origin TEXT NOT NULL, scope TEXT NOT NULL,
      feed_origin TEXT, web_origin TEXT
    ) STRICT;
  `);
  old.prepare('INSERT INTO desktop_watch_connections (id, kind, origin, scope) VALUES (?, ?, ?, ?)')
    .run(legacyConnection, 'platfolio', second, second);
  old.close();
  secrets.set(legacyConnection, 'fixture-b');
  const options = {
    vault: {
      async get(key, signal) {
        const value = secrets.get(key);
        if (key === source && --readsBeforeHold === 0) {
          keyRead.resolve(signal);
          await release.promise;
        }
        return value;
      },
      async set(key, value) { secrets.set(key, value); },
      async clear(key) {
        if (locked && key === source) throw new Error('Keyring locked');
        secrets.delete(key);
      },
    },
    async http(url, { method, headers }) {
      if (method === 'POST') {
        posts++;
        return Response.json(null, { status: 400 });
      }
      assert.match(headers.authorization, /^Bearer fixture-(a|b)$/);
      const history = [{ id: gate, by: 'maintainer', status: 'needs-clarification', message: 'Which region?' }];
      return Response.json([url.origin === first ? { id, site: first, status: 'needs-clarification', history } :
        { id, site: second, status: sibling }], {
        headers: { 'x-platfolio-support-reply-guard': 'question-id-v1' },
      });
    },
  };
  const current = await gateway(t, dir, options);
  const add = async (site, credential) => {
    const added = await current.request('/api/connections', { kind: 'platfolio', origin: site, scope: site, credential });
    assert.equal(added.status, 200);
    const { remote } = await added.json();
    const connection = remote.connections.find(({ scope }) => scope === site).id;
    assert.equal((await current.request('/api/watches', { connection, task: id })).status, 200);
    return connection;
  };
  source = await add(first, 'fixture-a');
  const other = legacyConnection;
  assert.equal((await current.request('/api/watches', { connection: other, task: id })).status, 200);
  await current.watch.resume();
  const { token } = current.watch.reply;
  readsBeforeHold = 2;
  const replying = current.watch.answer(token, 'green');
  let pendingSignal;
  try {
    pendingSignal = await keyRead.promise;
    assert.equal((await current.request('/api/disconnect', { connection: source })).status, 503);
  } finally {
    release.resolve();
  }
  assert.equal(await replying, 'uncertain');
  assert.equal(posts, 0);
  assert.equal(pendingSignal.aborted, true);
  assert.equal(secrets.get(source), 'fixture-a');
  assert.equal(current.watch.reply, undefined);
  await current.close();

  const restarted = await gateway(t, dir, options);
  await restarted.watch.resume();
  assert.equal(restarted.watch.status().connections.find(({ id }) => id === source)?.unavailable, true);
  assert.equal((await restarted.request('/api/watches', { connection: source, task: id })).status, 400);
  sibling = 'closed';
  await restarted.watch.resume();
  assert.equal(restarted.watch.list().find(({ identity }) => identity.connection === other)?.status, 'completed');
  locked = false;
  assert.equal((await restarted.request('/api/disconnect', { connection: source })).status, 200);
  assert.deepEqual(restarted.watch.status().connections.map(({ id }) => id), [other]);
  assert.deepEqual([...secrets.keys()], [other]);
});


for (const [title, scenario] of [
  ['an accepted Platfolio reply interrupted by shutdown is confirmed once after restart', 'interrupted'],
  ['a terminal Platfolio report confirms its uncertain reply once after restart', 'terminal'],
  ['a background refresh retains an exact Platfolio receipt during submission', 'observed'],
]) {
  test(title, { timeout: 6000 }, (t) => verifyReplyRecovery(t, scenario));
}

async function verifyReplyRecovery(t, scenario) {
  const terminal = scenario !== 'interrupted';
  const observed = scenario === 'observed';
  const dir = await mkdtemp(join(tmpdir(), 'assistant-recover-reply-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const secrets = new Map();
  const posted = Promise.withResolvers();
  let rejectWrite;
  let failedReads = 0;
  let reads = 0;
  let showReceipt = true;
  const id = '719893e0-90f6-4d69-af00-04281832eba9';
  const gate = 'a99d8385-fc9f-4b04-b6a8-50d21d6204f7';
  const site = 'https://support.example';
  const answer = 'This is a private reply fixture.';
  const history = [{ id: gate, by: 'maintainer', status: 'needs-clarification', message: 'What happened?' }];
  const report = { id, site, status: 'needs-clarification', history };
  let writes = 0;
  const options = {
    vault: {
      async get(key) { return secrets.get(key); },
      async set(key, value) { secrets.set(key, value); },
      async clear(key) { secrets.delete(key); },
    },
    async http(url, { method, headers, body, signal }) {
      assert.equal(url.origin, site);
      assert.equal(headers.authorization, 'Bearer reporter-fixture');
      if (method === 'GET') {
        reads++;
        if (failedReads > 0) {
          failedReads--;
          return new Response(null, { status: 503 });
        }
        const snapshot = showReceipt ? report : { ...report, history: history.slice(0, 1) };
        return Response.json([snapshot], { headers: { 'x-platfolio-support-reply-guard': 'question-id-v1' } });
      }
      assert.equal(url.pathname, '/api/v1/support/reports/' + id + '/reply');
      assert.equal(++writes, 1);
      const reply = JSON.parse(body);
      assert.equal(reply.expectedQuestionId, gate);
      assert.equal(reply.message, answer);
      history.push({ id: reply.id, by: 'submitter', status: 'under-review', message: answer });
      report.status = 'under-review';
      return new Promise((_, reject) => {
        rejectWrite = reject;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        posted.resolve();
      });
    },
  };
  const first = await gateway(t, dir, options);
  const connected = await first.request('/api/connections', { kind: 'platfolio', origin: site, scope: site, credential: 'reporter-fixture' });
  const { remote: { connections: [{ id: connection }] } } = await connected.json();
  assert.equal((await first.request('/api/watches', { connection, task: id })).status, 200);
  await first.watch.resume();
  const submitting = first.watch.answer(first.watch.reply.token, answer);
  await posted.promise;
  if (terminal) report.status = 'closed';
  showReceipt = scenario !== 'terminal';
  await first.watch.resume();
  const noticeWhileSubmitting = first.watch.notice;
  if (terminal) {
    assert.equal(first.watch.list()[0].status, 'completed');
    failedReads = 2;
    rejectWrite(new Error('Response lost after acceptance'));
    assert.equal(await submitting, observed ? 'queued' : 'uncertain');
    assert.equal(failedReads, observed ? 1 : 0);
  }
  assert.equal(noticeWhileSubmitting, undefined);
  if (observed) {
    assert.equal(first.watch.notice.kind, 'completed');
    assert.equal(first.watch.acknowledge(first.watch.notice.key), true);
  }
  await first.close();
  assert.equal(await submitting, observed ? 'queued' : 'uncertain');
  showReceipt = true;

  const restarted = await gateway(t, dir, options);
  const voiced = [];
  const controller = new VoiceController({ list: () => [] }, {
    async speak(text, current) { if (current()) voiced.push(text); },
  }, { capture() { assert.fail('Recovery opened the microphone'); } }, {
    enabled: () => true, microphone() {}, failure: (error) => { throw error; },
  }, restarted.watch);
  t.after(restarted.watch.onChange(() => controller.taskChanged()));
  await restarted.watch.resume();
  await new Promise(setImmediate);
  const confirmation = ['Platfolio Support report 719893e0 queued your reply.'];
  if (scenario === 'terminal') confirmation.push('Platfolio Support report 719893e0 finished.');
  assert.deepEqual(voiced, observed ? [] : confirmation);
  assert.equal(restarted.watch.notice, undefined);
  const readsAfterConfirmation = reads;
  await restarted.close();

  const afterSpoken = await gateway(t, dir, options);
  await afterSpoken.watch.resume();
  assert.equal(afterSpoken.watch.notice, undefined);
  if (terminal) assert.equal(reads, readsAfterConfirmation);
  assert.equal(writes, 1);
  assert.ok(!(await readFile(join(dir, 'watch.sqlite'))).includes(answer));
}

test('a denied watch alerts once across restart and another watch keeps working', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-watch-access-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const secrets = new Map();
  const sites = ['https://support-a.example', 'https://support-b.example'];
  const id = '719893e0-90f6-4d69-af00-04281832eba9';
  let refused = 0;
  let sibling = 'received';
  const options = {
    vault: {
      async get(key) { return secrets.get(key); },
      async set(key, value) { secrets.set(key, value); },
      async clear(key) { secrets.delete(key); },
    },
    async http(url, init) {
      assert.equal(init.method, 'GET');
      const first = url.origin === sites[0];
      if (first && refused === 'missing') return Response.json([]);
      if (first && refused === 'malformed') return Response.json({ reports: [] });
      if (first && refused) return new Response(null, { status: refused });
      const history = [{ id, by: 'maintainer', status: 'needs-clarification', message: 'Which color?' }];
      return Response.json([{ id, site: url.origin, status: first ? 'needs-clarification' : sibling, history }], {
        headers: { 'x-platfolio-support-reply-guard': 'question-id-v1' },
      });
    },
  };
  const current = await gateway(t, dir, options);
  for (const site of sites) {
    const added = await current.request('/api/connections', { kind: 'platfolio', origin: site, scope: site, credential: 'fixture' });
    const { remote } = await added.json();
    const connection = remote.connections.find(({ origin }) => site === origin).id;
    assert.equal((await current.request('/api/watches', { connection, task: id })).status, 200);
  }
  await current.watch.resume();
  const question = current.watch.notice;
  assert.equal(question.kind, 'question');
  assert.equal(current.watch.acknowledge(question.key), true);
  assert.ok(current.watch.reply);

  refused = 503;
  await current.watch.resume();
  assert.equal(current.watch.notice, undefined);
  refused = 'malformed';
  await current.watch.resume();
  assert.equal(current.watch.notice, undefined);
  refused = 'missing';
  sibling = 'closed';
  await current.watch.resume();
  const denied = current.watch.notice;
  assert.equal(denied.kind, 'access-denied');
  assert.match(denied.label, /Support report/);
  assert.equal(current.watch.reply, undefined);
  assert.deepEqual(current.watch.list().map(({ status }) => status), ['unavailable', 'completed']);
  assert.equal(current.watch.acknowledge(denied.key), true);
  assert.equal(current.watch.notice.kind, 'completed');
  assert.equal(current.watch.acknowledge(current.watch.notice.key), true);
  await current.close();

  const restored = await gateway(t, dir, options);
  await restored.watch.resume();
  assert.equal(restored.watch.notice, undefined);
  refused = 0;
  await restored.watch.resume();
  assert.ok(restored.watch.reply);
  assert.equal(restored.watch.notice, undefined);
  refused = 403;
  await restored.watch.resume();
  assert.equal(restored.watch.notice.kind, 'access-denied');
  assert.notEqual(restored.watch.notice.key, denied.key);
});
