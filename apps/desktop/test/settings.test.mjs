import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SettingsStore } from '../dist/plugins/desktop/src/settings.js';
import { serveSettings } from '../dist/plugins/desktop/src/settings-server.js';
import { DesktopAccount } from '../dist/plugins/desktop/src/account.js';

test('managed sign-in exposes its pending link when the browser launch fails', async () => {
  const url = 'https://auth.openai.com/authorize?state=login-fixture';
  let account = null;
  const server = { signal: new AbortController().signal, onNotification: () => () => {},
    async request(method) {
      if (method === 'account/login/start') return { type: 'chatgpt', authUrl: url, loginId: 'login-fixture' };
      return { account };
    },
  };
  const desktop = new DesktopAccount(server, () => {}, async () => { throw new Error('browser unavailable'); });
  await desktop.signIn();
  assert.equal(desktop.status, 'Finish sign-in in your browser');
  assert.equal(desktop.loginUrl, url);
  assert.equal(desktop.managed, false);
  account = { type: 'chatgpt' };
  await desktop.refresh();
  assert.equal(desktop.status, 'Signed in');
  assert.equal(desktop.loginUrl, undefined);
  desktop.close();
});

test('local settings need their browser credential and same-origin writes', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'assistant-desktop-settings-'));
  context.after(() => rm(directory, { force: true, recursive: true }));
  const file = join(directory, 'settings.json');
  const store = await SettingsStore.open(file);
  let signinCalls = 0;
  const local = await serveSettings(store, {
    status: () => ({ account: 'signed-out', microphone: 'off', voice: 'idle' }),
    change: () => {},
    signIn: async () => { signinCalls++; },
    signOut: async () => {},
  });
  context.after(() => local.close());
  const url = new URL(local.url);
  const authorization = 'Bearer ' + url.hash.slice(1);
  assert.equal(url.hostname, '127.0.0.1');
  const page = await fetch(url.origin);
  assert.equal(page.status, 200);
  assert(!((await page.text()).includes(url.hash.slice(1))));
  assert.equal((await fetch(url.origin + '/api/settings')).status, 401);
  const load = await fetch(url.origin + '/api/settings', { headers: { authorization } });
  assert.equal((await load.json()).settings.button, 'side');

  const update = (origin, settings) => fetch(url.origin + '/api/settings', {
    method: 'PUT',
    headers: { authorization, origin, 'content-type': 'application/json' },
    body: JSON.stringify(settings),
  });
  assert.equal((await update('https://example.test', { ...store.current, paused: true })).status, 403);
  assert.equal((await update(url.origin, { ...store.current, button: 'left' })).status, 400);
  assert.equal((await update(url.origin, { ...store.current, paused: true, button: 'back' })).status, 200);
  assert.equal((await SettingsStore.open(file)).current.paused, true);
  assert.equal((await SettingsStore.open(file)).current.button, 'back');
  const login = await fetch(url.origin + '/api/sign-in', {
    method: 'POST', headers: { authorization, origin: url.origin },
  });
  assert.equal(login.status, 200);
  assert.equal(signinCalls, 1);
});
