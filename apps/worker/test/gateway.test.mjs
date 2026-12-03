import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const run = promisify(execFile);
const entry = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const fixture = fileURLToPath(new URL('../../../packages/agent/test/fixtures/app-server.mjs', import.meta.url));

async function profile(context, overrides = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'assistant-worker-profile-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, 'profile.json');
  await writeFile(path, JSON.stringify({
    version: 1,
    scope: 'team-a',
    stateDir: join(folder, 'data'),
    intervalMs: 500,
    agent: {
      id: 'review', revision: '1', source: 'sqlite-inbox',
      instructions: 'Review project inputs', capabilities: [],
    },
    codex: { executable: process.execPath, args: [fixture], auth: 'chatgpt' },
    ...overrides,
  }));
  const cli = (...args) => run(process.execPath, [entry, path, ...args], { env: {}, timeout: 6000 });
  return Object.assign(cli, { folder, path });
}

test('two worker profiles process isolated batches and retain their receipts after restart', async (context) => {
  const a = await profile(context);
  const b = await profile(context, {
    scope: 'team-b',
    agent: {
      id: 'archive', revision: '1', source: 'sqlite-inbox',
      instructions: 'Archive project inputs', capabilities: [],
    },
  });
  await a('enqueue', 'same-key', '"first input"');
  await b('enqueue', 'same-key', '"second input"');
  await Promise.all([a('once'), b('once')]);
  const [aResult, bResult] = await Promise.all([a('status'), b('status')]);
  const [first] = JSON.parse(aResult.stdout);
  const [second] = JSON.parse(bResult.stdout);
  assert.equal(first.state, 'committed');
  assert.equal(second.state, 'committed');
  assert.equal(first.result, 'first input');
  assert.equal(second.result, 'second input');
  assert.notEqual(first.id, second.id);
  await a('once');
  assert.deepEqual(JSON.parse((await a('status')).stdout), [first]);
});

test('the worker retains and resumes a pending input request', async (context) => {
  const worker = await profile(context);
  await worker('enqueue', 'choice', '"ask"');
  await worker('once');
  const [waiting] = JSON.parse((await worker('status')).stdout);
  assert.equal(waiting.state, 'waiting');
  await assert.rejects(worker('answer', waiting.id, 'stale-id', 'green'), /No matching open request/);
  await worker('answer', waiting.id, waiting.request.id, 'green');
  await worker('once');
  const [result] = JSON.parse((await worker('status')).stdout);
  assert.equal(result.state, 'committed');
  assert.equal(result.result, 'green');
});

test('runtime configuration is rejected before work is admitted', async (context) => {
  const worker = await profile(context, { version: 2 });
  await assert.rejects(worker('once'), /Invalid worker profile version/);
});

test('device login follows its exact managed sign-in request', async (context) => {
  const worker = await profile(context);
  const { stdout } = await worker('login');
  assert.match(stdout, /https:\/\/example.test\/verify/);
  assert.match(stdout, /Managed ChatGPT sign-in verified/);
});

test('a stalled App Server turn releases the worker on SIGTERM', { timeout: 9000 }, async (context) => {
  const worker = await profile(context);
  await worker('enqueue', 'stalled', '"stall"');
  const child = spawn(process.execPath, [entry, worker.path, 'serve'], { env: {}, stdio: 'ignore' });
  context.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const exited = once(child, 'exit');
  const marker = join(worker.folder, 'data', 'codex', 'test-turn-stalled');
  let stalled = false;
  for (let i = 0; i < 40 && !stalled; i++) {
    stalled = await access(marker).then(() => true, () => false);
    if (!stalled) await delay(50);
  }
  assert.equal(stalled, true);
  child.kill('SIGTERM');
  assert.deepEqual(await exited, [0, null]);
  const [outcome] = JSON.parse((await worker('status')).stdout);
  assert.equal(outcome.state, 'queued');
});
