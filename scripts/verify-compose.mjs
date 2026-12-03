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

function profile(name, instructions, capabilities = []) {
  return {
    version: 1, scope: name, stateDir: '/data', intervalMs: 100,
    agent: { id: name, revision: '1', source: 'sqlite-inbox', instructions, capabilities },
    codex: { auth: 'chatgpt' },
  };
}

async function project(definition, scripted = false) {
  const { scope } = definition;
  const overlay = join(directory, scope + '.json');
  if (scripted) {
    definition = {
      ...definition, codex: { ...definition.codex, executable: '/usr/local/bin/node', args: ['/fixture.mjs'] },
    };
  }
  await writeFile(overlay, JSON.stringify({ services: { worker: {
    network_mode: 'none',
    environment: { ASSISTANT_WORKER_PROFILE_JSON: JSON.stringify(definition) },
    ...(scripted ? { volumes: [{ type: 'bind', source: fixture, target: '/fixture.mjs', read_only: true }] } : {}),
  } } }));
  const scoped = basename(directory).toLowerCase() + '-' + scope;
  const compose = (...args) => docker('compose', '-p', scoped, '-f', 'compose.yaml', '-f', overlay, ...args);
  projects.push(compose);
  await compose('config', '--quiet');
  const runContainer = (options, ...args) =>
    compose('run', '--rm', '--no-deps', '--pull', 'never', ...options, 'worker', ...args);
  const stdin = (...args) => runContainer([], '--profile-env', ...args);
  const withProfile = (override, ...args) =>
    runContainer(['--env', 'ASSISTANT_WORKER_PROFILE_JSON=' + JSON.stringify(override)], '--profile-env', ...args);
  const status = async () => JSON.parse((await stdin('status')).stdout);
  const receipts = async () => JSON.parse((await runContainer(['--entrypoint', 'node'], '-e', `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync('/data/inbox.sqlite', { readOnly: true });
    const receipts = db.prepare('SELECT scope, result FROM inbox_receipts').all();
    console.log(JSON.stringify(receipts));
    db.close();
  `)).stdout);
  return { compose, stdin, withProfile, status, receipts };
}

async function verifyAdmission() {
  const definition = profile('unprovisioned', 'Leave this record unprocessed without admission');
  const worker = await project(definition);
  await worker.stdin('enqueue', 'pending', '"pending input"');
  await assert.rejects(worker.withProfile({ ...definition, version: 0 }, 'once'),
    (error) => /Invalid worker profile version/.test(error.stderr));
  const agent = { ...definition.agent, capabilities: ['unregistered'] };
  await assert.rejects(worker.withProfile({ ...definition, agent }, 'once'),
    (error) => /Invalid capability selection: unregistered/.test(error.stderr));
  await assert.rejects(worker.stdin('once'),
    (error) => /Worker needs a managed ChatGPT sign-in/.test(error.stderr));
  assert.deepEqual(await worker.status(), []);
  assert.deepEqual(await worker.receipts(), []);
}

async function reach(read, predicate) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const value = await read();
    if (predicate(value)) return value;
    await delay(250);
  }
  throw new Error('Worker did not reach its expected state');
}

async function inspect(service) {
  const { stdout } = await service.compose('ps', '-a', '-q', 'worker');
  const inspection = await docker('inspect', '--format', '{{json .}}', stdout.trim());
  return JSON.parse(inspection.stdout);
}

async function start(service, expectedImage) {
  await service.compose('up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '30');
  const value = await inspect(service);
  assert.equal(value.Image, expectedImage);
  const volume = value.Mounts.find(({ Destination }) => Destination === '/data');
  assert.equal(volume?.Type, 'volume');
  assert.ok(volume.Name);
  return volume.Name;
}

async function stop(service) {
  await service.compose('stop', 'worker');
  const { State } = await inspect(service);
  assert.equal(State.Status, 'exited');
  assert.equal(State.ExitCode, 0);
}

try {
  const expectedImage = (await docker('image', 'inspect', '--format', '{{.Id}}', image)).stdout.trim();
  const probe = await docker('run', '--rm', '--network', 'none', '--volume',
    imageProbe + ':/opt/assistant/worker-image-probe.mjs:ro', '--entrypoint', 'node', image, '/opt/assistant/worker-image-probe.mjs');
  process.stdout.write(probe.stdout);
  await verifyAdmission();
  const intake = profile('profile-a', 'Look up the versioned intake record', ['lookup']);
  const followUp = profile('profile-b', 'Request more input');
  const [a, b] = await Promise.all([project(intake, true), project(followUp, true)]);
  const result = '{"title":"isolated result"}';
  await Promise.all([a.stdin('enqueue', 'one', result), b.stdin('enqueue', 'one', '"ask"')]);
  const [volumeA, volumeB] = await Promise.all([start(a, expectedImage), start(b, expectedImage)]);
  assert.notEqual(volumeA, volumeB);
  const [committed] = await reach(a.status, (runs) => runs[0]?.state === 'committed');
  const [waiting] = await reach(b.status, (runs) => runs[0]?.state === 'waiting');
  assert.equal(committed.result, result);
  assert.notEqual(committed.id, waiting.id);
  await assert.rejects(a.stdin('answer', waiting.id, waiting.request.id, 'green'),
    (error) => /No matching open request/.test(error.stderr));
  await assert.rejects(b.stdin('once'), (error) => /already owned/.test(error.stderr));
  await stop(b);
  assert.deepEqual(await b.status(), [waiting]);
  await b.stdin('answer', waiting.id, waiting.request.id, 'green');
  assert.equal(await start(b, expectedImage), volumeB);
  const [answered] = await reach(b.status, (runs) => runs[0]?.state === 'committed');
  assert.equal(answered.id, waiting.id);
  assert.equal(answered.result, 'green');
  await stop(b);
  assert.equal(await start(b, expectedImage), volumeB);
  assert.deepEqual(await b.status(), [answered]);
  assert.deepEqual(await a.status(), [committed]);
  assert.deepEqual(await a.receipts(), [{ scope: intake.scope, result: JSON.stringify(result) }]);
  assert.deepEqual(await b.receipts(), [{ scope: followUp.scope, result: '"green"' }]);
  await Promise.all([stop(a), stop(b)]);
  console.log('Compose verified admission, profile isolation, and exact recovery on ' + expectedImage);
} finally {
  await Promise.all(projects.map((compose) => compose('down', '--volumes', '--remove-orphans')));
  await rm(directory, { recursive: true, force: true });
}
