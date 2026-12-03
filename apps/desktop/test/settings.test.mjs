import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { SettingsStore } from '../dist/plugins/desktop/src/settings.js';
import { serveSettings } from '../dist/plugins/desktop/src/settings-server.js';
import { DesktopAccount } from '../dist/plugins/desktop/src/account.js';
import { ensureShortcutIdentity, shortcutAppId } from '../dist/plugins/desktop/src/shortcut-identity.js';

test('the shortcut portal has a desktop identity and preserves an existing registration', async (context) => {
  const folder = await mkdtemp(join(tmpdir(), 'assistant-shortcut-identity-'));
  context.after(() => rm(folder, { force: true, recursive: true }));
  await ensureShortcutIdentity(folder);
  const file = join(folder, 'applications', shortcutAppId + '.desktop');
  assert.match(await readFile(file, 'utf8'), /^\[Desktop Entry\]\nType=Application\nName=Assistant\nNoDisplay=true\nExec=/);
  await writeFile(file, 'existing registration');
  await ensureShortcutIdentity(folder);
  assert.equal(await readFile(file, 'utf8'), 'existing registration');
});

test('a registered shortcut sends its first press and release without a calibration tap', async (context) => {
  const folder = await mkdtemp(join(tmpdir(), 'assistant-shortcut-events-'));
  context.after(() => rm(folder, { force: true, recursive: true }));
  await writeFile(join(folder, 'gjs'), `#!/bin/sh
printf '%s\\n' '{"binding":"Press F12"}' '{"held":true}' '{"held":true}' '{"held":false}'
`, { mode: 0o700 });
  const shortcut = new URL('../dist/plugins/desktop/src/shortcut.js', import.meta.url).href;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', `
    import { DesktopShortcut, ShortcutGate } from ${JSON.stringify(shortcut)};
    const changes = new ShortcutGate((held, reason) => console.log(held ? 'pressed' : reason));
    await new DesktopShortcut(changes, () => {}).register('F12');
  `], { env: { ...process.env, PATH: folder, XDG_DATA_HOME: folder }, timeout: 3000 });
  assert.equal(stdout, 'pressed\nreleased\n');
});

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

test('the settings account follows sign-in completion even when an older read is pending', async (context) => {
  const folder = await mkdtemp(join(tmpdir(), 'assistant-login-refresh-'));
  context.after(() => rm(folder, { force: true, recursive: true }));
  const oldRead = Promise.withResolvers();
  let notify;
  let reads = 0;
  const url = 'https://auth.openai.com/authorize?state=refresh-fixture';
  const desktop = new DesktopAccount({
    signal: new AbortController().signal,
    onNotification(listener) { notify = listener; return () => {}; },
    async request(method) {
      if (method === 'account/login/start') return { type: 'chatgpt', loginId: 'current-login', authUrl: url };
      assert.equal(method, 'account/read');
      if (++reads === 1) return oldRead.promise;
      return { account: { type: 'chatgpt' } };
    },
  }, () => {}, async () => {});
  context.after(() => desktop.close());
  const settings = await serveSettings(await SettingsStore.open(join(folder, 'settings.json')), {
    status: () => ({ account: desktop.status, loginUrl: desktop.loginUrl }),
    change() {}, signIn: () => desktop.signIn(), signOut: () => desktop.signOut(),
  });
  context.after(() => settings.close());
  const { origin, hash } = new URL(settings.url);
  const headers = { origin, authorization: 'Bearer ' + hash.slice(1) };
  const browser = await fetch(origin + '/api/sign-in', { method: 'POST', headers });
  assert.deepEqual((await browser.json()).status, { account: 'Finish sign-in in your browser', loginUrl: url });
  const stale = desktop.refresh();
  notify({ method: 'account/login/completed', params: { loginId: 'current-login', success: true } });
  const accountStatus = async () => (await (await fetch(origin + '/api/settings', { headers })).json()).status;
  assert.deepEqual(await accountStatus(), { account: 'Signed in' });
  oldRead.resolve({ account: null });
  await stale;
  assert.deepEqual(await accountStatus(), { account: 'Signed in' });
  assert.equal(reads, 2);
  assert.equal(desktop.managed, true);
});

test('startup waits for the newest account read when its first snapshot is superseded', async (context) => {
  const oldRead = Promise.withResolvers();
  const currentRead = Promise.withResolvers();
  let notify;
  let reads = 0;
  const desktop = new DesktopAccount({
    signal: new AbortController().signal,
    onNotification(listener) { notify = listener; return () => {}; },
    async request(method) {
      assert.equal(method, 'account/read');
      return (++reads === 1 ? oldRead : currentRead).promise;
    },
  }, () => {});
  context.after(() => desktop.close());
  let finished = false;
  const startup = desktop.refresh().then(() => { finished = true; });
  notify({ method: 'account/updated', params: { authMode: 'chatgpt' } });
  oldRead.resolve({ account: null });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(finished, false);
  assert.equal(reads, 2);
  currentRead.resolve({ account: { type: 'chatgpt' } });
  await startup;
  assert.equal(desktop.status, 'Signed in');
});

test('sign-out waits for credential cleanup and restores verified status after failure', async (context) => {
  const home = await mkdtemp(join(tmpdir(), 'assistant-logout-settings-'));
  context.after(() => rm(home, { force: true, recursive: true }));
  const notifications = [];
  let account = { type: 'chatgpt' };
  let failedRead = true;
  let startLogout = Promise.withResolvers();
  let logout = Promise.withResolvers();
  const server = {
    signal: new AbortController().signal,
    onNotification(fn) { notifications.push(fn); return () => {}; },
    async request(method) {
      if (method === 'account/read') {
        if (failedRead) throw new Error('Account unavailable');
        return { account };
      }
      assert.equal(method, 'account/logout');
      startLogout.resolve();
      return logout.promise;
    },
  };
  const desktop = new DesktopAccount(server, () => {});
  context.after(() => desktop.close());
  await assert.rejects(desktop.refresh());
  assert.equal(desktop.status, 'Unavailable');
  failedRead = false;
  await desktop.refresh();
  assert.equal(desktop.managed, true);
  const store = await SettingsStore.open(join(home, 'settings.json'));
  const local = await serveSettings(store, {
    status: () => ({ account: desktop.status }),
    change() {}, signIn: () => desktop.signIn(), signOut: () => desktop.signOut(),
  });
  context.after(() => local.close());
  const { origin, hash } = new URL(local.url);
  const headers = { origin, authorization: 'Bearer ' + hash.slice(1) };
  const signOut = () => fetch(origin + '/api/sign-out', { method: 'POST', headers });

  let result = signOut();
  await startLogout.promise;
  assert.equal(desktop.status, 'Signing out');
  assert.equal(desktop.managed, false);
  const overlapping = await fetch(origin + '/api/sign-in', { method: 'POST', headers });
  assert.equal(overlapping.status, 503);
  logout.reject(new Error('Could not remove credential'));
  assert.equal((await result).status, 503);
  assert.equal(desktop.status, 'Signed in');
  assert.equal(desktop.managed, true);

  startLogout = Promise.withResolvers();
  logout = Promise.withResolvers();
  result = signOut();
  await startLogout.promise;
  account = null;
  notifications[0]({ method: 'account/updated' });
  assert.equal(desktop.status, 'Signing out');
  logout.resolve({});
  const response = await result;
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status.account, 'Signed out');
  assert.equal(desktop.managed, false);
});

test('local settings need their browser credential and same-origin writes', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'assistant-desktop-settings-'));
  context.after(() => rm(directory, { force: true, recursive: true }));
  const file = join(directory, 'settings.json');
  assert.equal((await SettingsStore.open(file)).current.shortcut, 'F12');
  await writeFile(file, JSON.stringify({ button: 'back', greeting: true, persona: 'Brief' }), { mode: 0o600 });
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
  const markup = await page.text();
  assert(!markup.includes(url.hash.slice(1)));
  assert.match(markup, /id="shortcut"[^>]+placeholder="F12"/);
  assert(!markup.includes('id="greeting"'));
  assert.equal((await fetch(url.origin + '/api/settings')).status, 401);
  const load = await fetch(url.origin + '/api/settings', { headers: { authorization } });
  const loaded = (await load.json()).settings;
  assert.equal(loaded.shortcut, 'F12');
  assert.equal(loaded.persona, 'Brief');
  assert(!Object.hasOwn(loaded, 'greeting'));

  const update = (origin, settings) => fetch(url.origin + '/api/settings', {
    method: 'PUT',
    headers: { authorization, origin, 'content-type': 'application/json' },
    body: JSON.stringify(settings),
  });
  assert.equal((await update('https://example.test', { ...store.current, paused: true })).status, 403);
  assert.equal((await update(url.origin, { ...store.current, shortcut: 'Ctrl+' })).status, 400);
  assert.equal((await update(url.origin, { ...store.current, paused: true, shortcut: 'Alt+Ctrl+F9' })).status, 200);
  assert.equal((await SettingsStore.open(file)).current.paused, true);
  assert.equal((await SettingsStore.open(file)).current.shortcut, 'Ctrl+Alt+F9');
  assert.equal((await update(url.origin, { ...store.current, shortcut: 'f9' })).status, 200);
  assert.equal((await SettingsStore.open(file)).current.shortcut, 'F9');
  const login = await fetch(url.origin + '/api/sign-in', {
    method: 'POST', headers: { authorization, origin: url.origin },
  });
  assert.equal(login.status, 200);
  assert.equal(signinCalls, 1);
});
