import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const entry = fileURLToPath(new URL('../dist/apps/desktop/src/main.js', import.meta.url));
const fixture = fileURLToPath(new URL('../../../packages/agent/test/fixtures/app-server.mjs', import.meta.url));

async function desktopFixture(context) {
  const folder = await mkdtemp(join(tmpdir(), 'assistant-desktop-gateway-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const fakeCodex = join(folder, 'app-server');
  await writeFile(fakeCodex, '#!/bin/sh\nexec "' + process.execPath + '" "' + fixture + '"\n', { mode: 0o700 });
  return { folder, args: [entry, '--state-dir', folder, '--codex', fakeCodex] };
}

test('desktop doctor assembles App Server, settings and input and releases its process', async (context) => {
  const { args } = await desktopFixture(context);
  const result = await run(process.execPath, [...args, '--doctor'], { timeout: 4500 });
  assert.deepEqual(JSON.parse(result.stdout), { appServer: 'fixture/0', account: 'Signed in', embedded: false });
});

test('saving an unchanged shortcut re-registers a closed desktop session', { timeout: 6000 }, async (context) => {
  const { folder, args } = await desktopFixture(context);
  await writeFile(join(folder, 'gjs'), `#!/bin/sh
seen="\${ASSISTANT_SHORTCUT_FIXTURE_DIR}/registered"
printf '%s\\n' '{"binding":"Press F12"}'
if test -e "$seen"; then exec /bin/sleep 30; fi
: > "$seen"
printf '%s\\n' '{"status":"Shortcut session closed"}'
`, { mode: 0o700 });
  const desktop = spawn(process.execPath, [...args, '--no-open'], {
    env: { ...process.env, PATH: folder + ':' + process.env.PATH, XDG_DATA_HOME: folder,
      ASSISTANT_SHORTCUT_FIXTURE_DIR: folder }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const ended = once(desktop, 'exit');
  const output = createInterface({ input: desktop.stdout });
  try {
    const [url] = await once(output, 'line', { signal: AbortSignal.timeout(2500) });
    assert.match(url, /^Settings http:\/\/127\.0\.0\.1:/);
    const { origin, hash } = new URL(url.slice('Settings '.length));
    const request = async (settings) => {
      const response = await fetch(origin + '/api/settings', {
        headers: { origin, authorization: 'Bearer ' + hash.slice(1), 'content-type': 'application/json' },
        method: settings ? 'PUT' : 'GET', body: settings && JSON.stringify(settings),
      });
      assert.equal(response.status, 200);
      return response.json();
    };
    const waitForShortcut = async (status) => {
      const end = Date.now() + 1800;
      while (Date.now() < end) {
        const state = await request();
        if (state.status.shortcut === status) return state;
        await delay(25);
      }
      assert.fail('The shortcut never reported ' + status);
    };
    const lost = await waitForShortcut('Shortcut session closed');
    assert.equal(lost.settings.shortcut, 'F12');
    await request(lost.settings);
    const restored = await waitForShortcut('Press F12');
    assert.equal(restored.status.microphone, 'Off');
  } finally {
    output.close();
    desktop.kill();
    await ended;
  }
});
