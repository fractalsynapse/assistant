import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const entry = fileURLToPath(new URL('../dist/apps/desktop/src/main.js', import.meta.url));
const fixture = fileURLToPath(new URL('../../../packages/agent/test/fixtures/app-server.mjs', import.meta.url));
const mouse = process.env.ASSISTANT_TEST_MOUSE;

test('desktop doctor assembles App Server, settings and input and releases its process', async (context) => {
  const folder = await mkdtemp(join(tmpdir(), 'assistant-desktop-gateway-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const fakeCodex = join(folder, 'app-server');
  await writeFile(fakeCodex, '#!/bin/sh\nexec "' + process.execPath + '" "' + fixture + '"\n', { mode: 0o700 });
  const result = await run(process.execPath, [
    entry, '--state-dir', folder, '--codex', fakeCodex, '--mouse', mouse ?? '/dev/null', '--doctor',
  ], { timeout: 4500 });
  assert.deepEqual(JSON.parse(result.stdout), { appServer: 'fixture/0', account: 'Signed in', embedded: false });
});
