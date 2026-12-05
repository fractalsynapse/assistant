import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { WorkstationChannel } from '../dist/plugins/workstation/src/release-channel.js';
import { ProviderSupervisor } from '../dist/plugins/workstation/src/supervisor.js';
import { WorkstationProvider } from '../dist/plugins/workstation/src/provider.js';

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'workstation-release-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const trustKeyFile = join(directory, 'trust.pem');
  await writeFile(trustKeyFile, publicKey.export({ type: 'spki', format: 'pem' }));
  const manifest = join(directory, 'channel.json');
  const channel = new WorkstationChannel({ manifest: pathToFileURL(manifest).href, trustKeyFile, directory });
  async function publish(artifact, fields = {}, signer = privateKey) {
    await writeFile(join(directory, 'candidate'), artifact);
    const payload = JSON.stringify({ sequence: 2, provider: 'worked-example', codex: 'pinned', platform: process.platform,
      arch: process.arch, protocol: [2, 2], artifact: 'candidate',
      sha256: createHash('sha256').update(artifact).digest('hex'), ...fields });
    await writeFile(manifest, JSON.stringify({ payload, signature: sign(null, Buffer.from(payload), signer).toString('base64') }));
  }
  return { directory, channel, publish };
}

test('update channel requires a signed compatible manifest and exact artifact bytes', async (t) => {
  const { channel, publish } = await setup(t);
  const signal = AbortSignal.timeout(5000);
  await publish('invalid', {}, generateKeyPairSync('ed25519').privateKey);
  await assert.rejects(channel.candidate(signal), /signature is invalid/);
  await publish('incompatible', { protocol: [3, 4] });
  await assert.rejects(channel.candidate(signal), /Incompatible/);
  await publish('tampered', { sha256: '0'.repeat(64) });
  await assert.rejects(channel.stage(await channel.candidate(signal), signal), /digest is invalid/);
  assert.deepEqual(await channel.select(), { active: 0, rejected: 0 });
});

for (const healthy of [true, false]) {
  test(healthy ? 'supervisor promotes a signed provider that connects' : 'supervisor rolls back a nonconnecting provider', async (t) => {
    const { directory, channel, publish } = await setup(t);
    const initial = join(directory, 'initial');
    await writeFile(initial, '#!/usr/bin/env node\nconsole.log("Workstation connected"); process.exit(75);', { mode: 0o700 });
    await publish(healthy ? '#!/usr/bin/env node\nconsole.log("Workstation connected"); setInterval(() => {}, 500);'
      : '#!/usr/bin/env node\nprocess.exit(1);');
    const stop = new AbortController();
    let initialConnections = 0;
    const supervisor = new ProviderSupervisor(channel, initial, directory, (message) => {
      if (message === 'Workstation connected') initialConnections++;
      if (message === 'Workstation update accepted' || !healthy && initialConnections === 2) stop.abort();
    }, 2000);
    await supervisor.run(AbortSignal.any([stop.signal, AbortSignal.timeout(12000)]));
    assert.equal(stop.signal.aborted, true);
    assert.deepEqual(await channel.select(), healthy ? { active: 2, rejected: 0 } : { active: 0, rejected: 2 });
  });
}

test('provider defers an available update while a Codex turn waits for user input', async () => {
  const stop = new AbortController();
  let checks = 0;
  let polls = 0;
  const question = { token: 'fixture/0', taskId: 'task', text: 'Continue?', choices: [] };
  const pending = { task: { id: 'task', status: 'waiting', revision: 1, title: 'Ask',
    question: { id: 'fixture_0', text: 'Continue?' } }, text: 'Ask' };
  const client = {
    async send(path) {
      if (path !== '/provider/work') return new Response(null, { status: 204 });
      polls++;
      return Response.json(polls === 1 ? [pending] : []);
    },
  };
  const tasks = { get busy() { return polls === 1; }, assigned: () => polls === 1 ? { id: 'task', status: 'waiting' } : undefined,
    questionFor: () => polls === 1 ? question : undefined };
  const provider = new WorkstationProvider(client, tasks, { name: 'Fixture', version: '2' }, () => true, () => {},
    async () => { checks++; return true; });
  assert.equal(await provider.run(AbortSignal.any([stop.signal, AbortSignal.timeout(6000)])), true);
  assert.equal(polls, 2);
  assert.equal(checks, 1);
});
