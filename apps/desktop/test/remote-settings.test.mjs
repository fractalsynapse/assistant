import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Context } from 'cordis';
import { watchPlugin } from '../dist/plugins/watch/src/plugin.js';
import { SettingsStore } from '../dist/plugins/desktop/src/settings.js';
import { serveSettings } from '../dist/plugins/desktop/src/settings-server.js';

test('Cordis watch service is configured through the protected settings gateway', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-remote-settings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = new Context();
  const secrets = new Map();
  const path = join(dir, 'watch.sqlite');
  const credential = 'fixture-not-for-settings-storage';
  const id = '719893e0-90f6-4d69-af00-04281832eba9';
  let reads = 0;
  await root.use(watchPlugin, {
    path,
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
  const watch = root.desktopWatches;
  t.after(() => root.fiber.dispose());
  const settings = await SettingsStore.open(join(dir, 'settings.json'));
  const page = await serveSettings(settings, {
    status: () => ({ account: 'signed-in', microphone: 'Off', voice: 'Idle' }),
    change() {}, signIn: async () => {}, signOut: async () => {}, remote: watch,
  });
  t.after(() => page.close());
  const url = new URL(page.url);
  const authorization = 'Bearer ' + url.hash.slice(1);
  const request = (route, body, origin = url.origin) => fetch(url.origin + route, {
    method: 'POST', headers: { authorization, origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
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
