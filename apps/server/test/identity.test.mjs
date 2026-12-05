import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AssistantState } from '../dist/plugins/assistant-server/src/state.js';
import { SharedIdentity } from '../dist/plugins/identity/src/plugin.js';
import { assistantGateway } from '../dist/apps/server/src/gateway.js';

test('Keycloak owner sessions share existing work and individually revoke enrolled devices', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'assistant-identity-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const owner = 'test-owner-passcode';
  const options = { path: join(directory, 'state.sqlite'), owner, provider: 'test-provider-key' };
  const legacy = new AssistantState(options);
  const old = legacy.signIn(owner, 'Older phone');
  legacy.submit({ id: 'existing-task', text: 'Preserve the inbox' });
  legacy.close();

  const identityBinding = { issuer: 'https://identity.example/realms/pilot', subject: 'owner-id' };
  const state = new AssistantState({ ...options, identity: identityBinding });
  assert.equal(state.session(old), undefined);
  assert.equal(state.signIn(owner, 'Passcode'), undefined);
  const adapter = {
    async authorization(state) { return { url: 'https://identity.example/login?state=' + state, verify: 'verifier' }; },
    async subject(callback, verification) {
      assert.equal(verification, 'verifier');
      return callback.searchParams.get('code');
    },
  };
  const identity = new SharedIdentity(adapter, identityBinding.subject);
  let origin;
  const server = createServer(assistantGateway(state, { list: () => [] }, () => origin,
    undefined, undefined, undefined, identity)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  t.after(() => { server.closeAllConnections(); server.close(); state.close(); });
  const call = (path, input, cookie) => fetch(origin + path, { redirect: 'manual',
    headers: { origin, ...(cookie ? { cookie } : {}), ...(input ? { 'content-type': 'application/json' } : {}) },
    ...(input ? { method: 'POST', body: JSON.stringify(input) } : {}) });
  assert.equal((await call('/v1/sessions', { device: 'Passcode', passcode: owner })).status, 404);
  assert.deepEqual(await (await call('/v1/auth')).json(), { mode: 'keycloak' });
  const start = async () => {
    const response = await call('/v1/auth/start');
    assert.equal(response.status, 303);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const state = new URL(response.headers.get('location')).searchParams.get('state');
    return { cookie, callback: '/v1/auth/callback?state=' + state + '&code=' };
  };
  const denied = await start();
  assert.equal((await call(denied.callback + 'other-user', undefined, denied.cookie)).status, 403);
  const flow = await start();
  assert.equal((await call(flow.callback + 'owner-id')).status, 403);
  const browser = await call(flow.callback + 'owner-id', undefined, flow.cookie);
  assert.equal(browser.status, 303);
  const session = browser.headers.getSetCookie().find((item) => /^__Host-assistant-web-[a-f0-9]{16}=/.test(item));
  assert.ok(session, 'The test browser must leave the desktop device cookie slot alone');
  assert.match(session, /HttpOnly; Secure; SameSite=Strict; Max-Age=2592000/);
  const web = '__Host-assistant=' + 'a'.repeat(43) + '; ' + session.split(';')[0];
  assert.equal((await call(flow.callback + 'owner-id', undefined, flow.cookie)).status, 403);
  const paired = await (await call('/v1/pair/start', { device: 'S21 Ultra' })).json();
  const key = { id: paired.id, proof: paired.proof };
  const approve = { id: paired.id, code: paired.code };
  assert.equal((await call('/v1/pair/approve', approve)).status, 401);
  assert.equal((await call('/v1/pair/redeem', key)).status, 202);
  assert.equal((await call('/v1/pair/approve', { ...approve, code: paired.code === '123456' ? '654321' : '123456' }, web)).status, 403);
  assert.equal((await call('/v1/pair/approve', approve, web)).status, 204);
  assert.equal((await call('/v1/pair/redeem', { ...key, proof: 'a'.repeat(43) })).status, 403);
  const native = await call('/v1/pair/redeem', key);
  assert.equal(native.status, 201);
  const phone = native.headers.get('set-cookie').split(';')[0];
  assert.match(phone, /^__Host-assistant=/);
  assert.equal((await call('/v1/pair/redeem', key)).status, 403);
  const phoneView = await (await call('/v1/snapshot', undefined, phone)).json();
  const webView = await (await call('/v1/snapshot', undefined, web)).json();
  assert.deepEqual(phoneView.tasks, webView.tasks);
  assert.equal(phoneView.tasks[0].title, 'Preserve the inbox');
  assert.equal(webView.devices.find((item) => item.id === phoneView.sessionId).name, 'S21 Ultra');
  assert.equal((await call('/v1/devices/revoke', { id: phoneView.sessionId }, web)).status, 204);
  assert.equal((await call('/v1/snapshot', undefined, phone)).status, 401);
  assert.equal((await call('/v1/snapshot', undefined, web)).status, 200);
  assert.throws(() => new AssistantState(options), /already bound/);
  assert.throws(() => new AssistantState({ ...options, identity: { ...identityBinding, subject: 'other' } }), /already bound/);
  const reopened = new AssistantState({ ...options, identity: identityBinding });
  try { assert.equal(reopened.session(session.split(/[=;]/)[1]), webView.sessionId); }
  finally { reopened.close(); }
});

test('enrollment expires and repeated wrong codes close the pending request', async () => {
  let now = 0;
  const identity = new SharedIdentity({
    async authorization(state) { return { url: 'https://identity.example/login?state=' + state, verify: 'verifier' }; },
    async subject() { return 'owner-id'; },
  }, 'owner-id', () => now);
  const challenge = identity.pair('Wrong code test');
  const wrong = challenge.code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) assert.equal(identity.approve(challenge.id, wrong), false);
  assert.equal(identity.approve(challenge.id, challenge.code), false);
  assert.equal(identity.redeem(challenge.id, challenge.proof), undefined);
  const expired = identity.pair('Expired');
  const login = await identity.start();
  now += 5 * 60 * 1000;
  assert.equal(identity.approve(expired.id, expired.code), false);
  assert.equal(identity.redeem(expired.id, expired.proof), undefined);
  assert.equal(await identity.finish(new URL(login.url), login.state), undefined);
});
