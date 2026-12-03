import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Context } from 'cordis';
import { watchPlugin } from '../dist/plugins/watch/src/plugin.js';
import { SettingsStore } from '../dist/plugins/desktop/src/settings.js';
import { serveSettings } from '../dist/plugins/desktop/src/settings-server.js';

async function gateway(t, dir, options) {
  const root = new Context();
  await root.use(watchPlugin, { path: join(dir, 'watch.sqlite'), ...options });
  const watch = root.desktopWatches;
  let closed = false;
  const settings = await SettingsStore.open(join(dir, 'settings.json'));
  const page = await serveSettings(settings, {
    status: () => ({ account: 'signed-in', microphone: 'Off', voice: 'Idle' }),
    change() {}, signIn: async () => {}, signOut: async () => {}, remote: watch,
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
  return { watch, request, close };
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
