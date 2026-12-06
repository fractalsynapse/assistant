import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const fixture = process.argv[2];
if (!fixture) throw new Error('Pass the directory from prepare-identity-test.mjs');
const { origin, password, otherPassword } = JSON.parse(await readFile(join(fixture, 'browser-test.json'), 'utf8'));
const path = await mkdtemp(join(fixture, 'browser.'));

function spki(file) {
  const key = execFileSync('openssl', ['x509', '-in', join(fixture, file), '-pubkey', '-noout']);
  const der = execFileSync('openssl', ['pkey', '-pubin', '-outform', 'DER'], { input: key });
  return execFileSync('openssl', ['dgst', '-sha256', '-binary'], { input: der }).toString('base64');
}

const chrome = spawn(process.env.ASSISTANT_TEST_CHROME ?? 'google-chrome', [
  '--headless', '--disable-dev-shm-usage', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0',
  '--host-resolver-rules=MAP assistant-keycloak.test 127.0.0.1', '--user-data-dir=' + path,
  '--ignore-certificate-errors-spki-list=' + [spki('tls.crt'), spki('keycloak/tls.crt')].join(','), 'about:blank',
], { stdio: 'ignore' });

async function until(read, description) {
  for (let i = 0; i < 120; i++) {
    const result = await read();
    if (result) return result;
    await delay(90);
  }
  throw new Error('Timed out waiting for ' + description);
}

let socket;
try {
  const [port, wsPath] = (await until(() => readFile(join(path, 'DevToolsActivePort'), 'utf8').catch(() => undefined), 'Chromium')).trim().split('\n');
  socket = new WebSocket('ws://127.0.0.1:' + port + wsPath);
  await once(socket, 'open');
  let next = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const value = JSON.parse(data);
    pending.get(value.id)?.(value);
    pending.delete(value.id);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, (reply) => reply.error ? reject(new Error(method + ' failed')) : resolve(reply.result));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  async function browser() {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    return {
      emulate: (method, params) => send('Emulation.' + method, params, sessionId),
      visit: (url) => send('Page.navigate', { url }, sessionId),
      async js(expression) {
        const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
        return exceptionDetails ? undefined : result.value;
      },
      close: () => send('Target.disposeBrowserContext', { browserContextId }),
    };
  }
  async function signIn(window, user, secret) {
    await until(() => window.js('Boolean(document.querySelector("#kc-login"))'), 'Keycloak form');
    await window.js(`document.querySelector("#username").value = ${JSON.stringify(user)};
      document.querySelector("#password").value = ${JSON.stringify(secret)};
      document.querySelector("#kc-login").click();`);
  }
  const owner = await browser();
  const unauthorized = await browser();
  await owner.visit(origin);
  await until(() => owner.js('!document.querySelector("#login")?.hidden && !document.querySelector("#keycloak")?.hidden && Boolean(document.querySelector("#keycloak"))'), 'Assistant sign-in');
  await owner.js('document.querySelector("#keycloak").click()');
  await signIn(owner, 'pilot-owner', password);
  await until(() => owner.js('document.querySelector("#tasks")?.textContent.includes("Which color")'), 'the owner inbox');
  await owner.emulate('setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  for (const [scheme, canvas] of [['light', 'rgb(244, 246, 251)'], ['dark', 'rgb(16, 24, 37)']]) {
    await owner.emulate('setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    assert.equal(await owner.js('getComputedStyle(document.body).backgroundColor'), canvas);
    assert.equal(await owner.js('document.documentElement.scrollWidth <= innerWidth'), true);
  }
  assert.equal(await owner.js(`document.fonts.ready.then(() => document.fonts.check('600 16px "Instrument Sans"'))`), true);
  assert.equal(await owner.js('document.querySelector(".wordmark img").naturalWidth'), 1536);
  await owner.visit(origin + '/#settings');
  await until(() => owner.js('!document.querySelector("#settings-pane").hidden && document.querySelector("#inbox").hidden'),
    'the shared settings deep link');
  await owner.js('document.querySelector("[data-pane=inbox]").click()');
  await until(() => owner.js('!document.querySelector("#inbox").hidden'), 'inbox navigation');
  await unauthorized.visit(origin + '/v1/auth/start');
  await signIn(unauthorized, 'other-user', otherPassword);
  await until(() => unauthorized.js('document.body.textContent.includes("does not match the configured Assistant account")'), 'non-owner rejection');
  await unauthorized.close();

  const command = (path, data) => fetch(origin + '/v1/' + path, {
    headers: { origin, 'content-type': 'application/json' }, method: 'POST', body: JSON.stringify(data),
  });
  const challenge = await (await command('pair/start', { device: 'Ubuntu test' })).json();
  await owner.visit(origin + '/connect?device=' + challenge.id);
  await until(() => owner.js('document.querySelector("#device")?.textContent === "Ubuntu test" && !document.querySelector("#confirm").hidden'), 'device confirmation without another sign-in');
  await owner.js(`document.querySelector("#confirm input").value = ${JSON.stringify(challenge.code)};
    document.querySelector("#confirm button").click();`);
  await until(() => owner.js('document.querySelector("#device")?.textContent.includes("is approved")'), 'approval');
  assert.equal(await owner.js('document.activeElement?.id === "open-assistant" && document.activeElement.classList.contains("primary-link")'), true);
  const grant = await command('pair/redeem', { id: challenge.id, proof: challenge.proof });
  assert.equal(grant.status, 201);
  const cookie = grant.headers.get('set-cookie').split(';')[0];
  const snapshot = await (await fetch(origin + '/v1/snapshot', { headers: { cookie } })).json();
  assert.equal(snapshot.tasks.find((task) => task.id === 'demo-handoff')?.question?.text, 'Which color do you prefer, green or blue?');
  await owner.visit(origin);
  await until(() => owner.js('document.querySelector("#devices")?.textContent.includes("Ubuntu test")'), 'shared device list');
  assert.equal(await owner.js(`fetch('/v1/devices/revoke', { method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({id:${JSON.stringify(snapshot.sessionId)}}) }).then((response) => response.status)`), 204);
  assert.equal((await fetch(origin + '/v1/snapshot', { headers: { cookie } })).status, 401);
  assert.equal(await owner.js('fetch("/v1/snapshot").then((response) => response.status)'), 200);
  assert.equal(await owner.js(`(async () => {
    const session = await (await fetch('/v1/snapshot')).json();
    return (await fetch('/v1/devices/revoke', { method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({id:session.sessionId}) })).status;
  })()`), 204);
  await until(() => owner.js('!document.querySelector("#login")?.hidden'), 'device signed out');
  await owner.js('document.querySelector("#keycloak").click()');
  await until(() => owner.js('document.querySelector("#tasks")?.textContent.includes("Which color") && !document.querySelector("#shared")?.hidden'),
    'realm SSO without re-entering a password');
  await owner.close();
  console.log('Real Keycloak owner sign-in, non-owner rejection, browser reuse, enrollment, shared inbox, individual revocation and branded light/dark layouts passed.');
} finally {
  socket?.close();
  chrome.kill();
}
