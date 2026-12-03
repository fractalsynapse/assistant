import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { access, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const bundle = await readFile('/etc/ssl/certs/ca-certificates.crt', 'utf8');
const root = bundle.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)?.[0];
assert.ok(root, 'The worker image must include its OS CA trust bundle');
assert.ok(new X509Certificate(root).ca);

assert.deepEqual(await readdir('/data'), [], 'The image must not carry worker state');
await assert.rejects(access(join(homedir(), '.codex', 'auth.json')), { code: 'ENOENT' });
await assert.rejects(access('/etc/assistant/profile.json'), { code: 'ENOENT' });

const manifest = JSON.parse(await readFile('/opt/assistant/packages/agent/package.json', 'utf8'));
const { AppServer } = await import(manifest.name + '/codex');
const { appServerOptions } = await import('/opt/assistant/apps/worker/dist/auth.js');
const { readProfile } = await import('/opt/assistant/apps/worker/dist/profile.js');
const stateDir = await mkdtemp(join('/data', 'app-server-'));
const path = join(stateDir, 'fixture-profile.json');
const profile = {
  version: 1, scope: 'image-probe', stateDir,
  agent: { id: 'lookup', revision: '1', instructions: 'Read the current batch.', source: 'sqlite-inbox', capabilities: ['lookup'] },
  codex: { auth: 'chatgpt' },
};
async function options(codex = profile.codex, capabilities = profile.agent.capabilities) {
  await writeFile(path, JSON.stringify({ ...profile, codex, agent: { ...profile.agent, capabilities } }));
  return appServerOptions(await readProfile(path));
}

const expectedCatalogPath = '/opt/assistant/task-models.json';
const { models } = JSON.parse(await readFile(expectedCatalogPath, 'utf8'));
assert.equal(models.length, 1);
assert.equal(models[0].tool_mode, 'direct');
const managedLookup = await options();
assert.deepEqual(managedLookup.args, [
  '-c', 'model=' + JSON.stringify(models[0].slug),
  '-c', 'model_catalog_json=' + JSON.stringify(expectedCatalogPath),
  '-c', 'web_search="disabled"',
]);
assert.deepEqual((await options(profile.codex, [])).args, []);
assert.deepEqual((await options({ ...profile.codex, args: [] })).args, []);
const custom = { ...profile.codex, executable: '/usr/local/bin/node', args: ['/fixture.mjs'] };
const override = await options(custom);
assert.equal(override.executable, custom.executable);
assert.deepEqual(override.args, custom.args);
assert.deepEqual((await options({ ...profile.codex, executable: custom.executable })).args, []);

const signal = AbortSignal.timeout(10000);
const server = await AppServer.open(managedLookup, signal);
try {
  assert.match(server.initialization.userAgent, /assistant_hosted_worker/);
  const result = await server.request('account/read', { refreshToken: false }, signal);
  assert.equal(result.account, null);
  console.log('Worker image started its embedded Codex with OS trust, the bundled direct-tool profile, and no active sign-in.');
} finally {
  await server.close();
}
