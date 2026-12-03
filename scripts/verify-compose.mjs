import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = join(root, 'packages/agent/test/fixtures/app-server.mjs');
const imageProbe = join(root, 'scripts/fixtures/worker-image-probe.mjs');
const image = process.argv[2] ?? 'assistant-worker:local';
const directory = await mkdtemp(join(tmpdir(), 'assistant-compose-'));
const projects = [];

function docker(...args) {
  return run('docker', args, {
    cwd: root, env: { ...process.env, ASSISTANT_WORKER_IMAGE: image }, timeout: 60000,
  });
}

async function project(name, instructions) {
  const definition = {
    version: 1, scope: name, stateDir: '/data', intervalMs: 100,
    agent: { id: name, revision: '1', source: 'sqlite-inbox', instructions, capabilities: [] },
    codex: { auth: 'chatgpt', executable: '/usr/local/bin/node', args: ['/fixture.mjs'] },
  };
  const overlay = join(directory, name + '.json');
  await writeFile(overlay, JSON.stringify({ services: { worker: {
    network_mode: 'none',
    environment: { ASSISTANT_WORKER_PROFILE_JSON: JSON.stringify(definition) },
    volumes: [{ type: 'bind', source: fixture, target: '/fixture.mjs', read_only: true }],
  } } }));
  const scoped = basename(directory).toLowerCase() + '-' + name;
  const compose = (...args) => docker('compose', '-p', scoped, '-f', 'compose.yaml', '-f', overlay, ...args);
  projects.push(compose);
  await compose('config', '--quiet');
  const stdin = (...args) => compose('run', '--rm', '--no-deps', '--pull', 'never', 'worker', '--profile-env', ...args);
  const status = async () => JSON.parse((await stdin('status')).stdout);
  return { compose, stdin, status };
}

async function reach(read, predicate) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const value = await read();
    if (predicate(value)) return value;
    await delay(250);
  }
  throw new Error('Worker did not reach its expected state');
}

async function start(service, expectedImage) {
  await service.compose('up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '30');
  const { stdout } = await service.compose('ps', '-q', 'worker');
  const inspection = await docker('inspect', '--format', '{{.Image}}', stdout.trim());
  assert.equal(inspection.stdout.trim(), expectedImage);
}

try {
  const expectedImage = (await docker('image', 'inspect', '--format', '{{.Id}}', image)).stdout.trim();
  const probe = await docker('run', '--rm', '--network', 'none', '--volume',
    imageProbe + ':/opt/assistant/worker-image-probe.mjs:ro', '--entrypoint', 'node', image, '/opt/assistant/worker-image-probe.mjs');
  process.stdout.write(probe.stdout);
  const [a, b] = await Promise.all([project('profile-a', 'Summarize on arrival'), project('profile-b', 'Request more input')]);
  await Promise.all([a.stdin('enqueue', 'same-key', '"isolated result"'), b.stdin('enqueue', 'same-key', '"ask"')]);
  await Promise.all([start(a, expectedImage), start(b, expectedImage)]);
  const [committed] = await reach(a.status, (runs) => runs[0]?.state === 'committed');
  const [waiting] = await reach(b.status, (runs) => runs[0]?.state === 'waiting');
  assert.equal(committed.result, 'isolated result');
  assert.notEqual(committed.id, waiting.id);
  await assert.rejects(b.stdin('once'), (error) => /already owned/.test(error.stderr));
  await b.compose('stop', 'worker');
  assert.deepEqual(await b.status(), [waiting]);
  await b.stdin('answer', waiting.id, waiting.request.id, 'green');
  await start(b, expectedImage);
  const [answered] = await reach(b.status, (runs) => runs[0]?.state === 'committed');
  assert.equal(answered.id, waiting.id);
  assert.equal(answered.result, 'green');
  assert.deepEqual(await a.status(), [committed]);
  console.log('Compose verified two profiles and exact input recovery on ' + expectedImage);
} finally {
  await Promise.all(projects.map((compose) => compose('down', '--volumes', '--remove-orphans')));
  await rm(directory, { recursive: true, force: true });
}
