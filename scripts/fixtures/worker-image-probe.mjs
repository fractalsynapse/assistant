import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { access, mkdtemp, readFile, readdir } from 'node:fs/promises';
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
const home = await mkdtemp(join('/data', 'app-server-'));
const signal = AbortSignal.timeout(10000);
const server = await AppServer.open({
  executable: '/opt/assistant/codex-app-server', args: [], cwd: home,
  environment: { HOME: home, CODEX_HOME: home, PATH: '/usr/local/bin:/usr/bin:/bin' },
  clientInfo: { name: 'assistant_image_probe', version: '0' },
}, signal);
try {
  assert.match(server.initialization.userAgent, /assistant_image_probe/);
  const result = await server.request('account/read', { refreshToken: false }, signal);
  assert.equal(result.account, null);
  console.log('Worker image started its embedded Codex with OS trust and an isolated unsigned-in profile.');
} finally {
  await server.close();
}
