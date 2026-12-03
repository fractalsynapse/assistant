import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import upstream from '../plugins/desktop/src/codex-asset.json' with { type: 'json' };
import { sha256 } from './desktop-digest.mjs';

const run = promisify(execFile);
const baseImage = 'debian:13-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0';
const executable = 'assistant-linux-x64';
const { values, positionals: [path, ...extra] } = parseArgs({
  allowPositionals: true,
  options: { sha256: { type: 'string' }, stage: { type: 'string' } },
});
if (!path || extra.length) {
  throw new Error('Usage: npm run verify:desktop -- [--sha256 DIGEST] [--stage DIRECTORY] /path/to/assistant-linux-x64');
}
const expected = values.sha256?.toLowerCase();
if (expected !== undefined && !/^[a-f0-9]{64}$/.test(expected)) throw new Error('Expected a SHA-256 digest');
if (values.stage !== undefined && !expected) throw new Error('Release staging requires --sha256');
if (values.stage === '') throw new Error('Choose a new directory for the release assets');

const smoke = [
  '! command -v node >/dev/null',
  '! command -v codex >/dev/null',
  '/assistant --notices > /tmp/notices',
  'test -s /tmp/notices',
  "grep -Fq 'Codex LICENSE' /tmp/notices",
  "grep -Fq 'Node.js LICENSE' /tmp/notices",
  '/assistant --state-dir /tmp/assistant-state --workspace /tmp --doctor',
  'test "$(find /tmp/assistant-state/companion -type f | wc -l)" -eq 1',
  'test -f /tmp/assistant-state/desktop-task-models.json && test ! -x /tmp/assistant-state/desktop-task-models.json',
  `grep -Fq '"tool_mode":"direct"' /tmp/assistant-state/desktop-task-models.json`,
  'printf "%s  %s\\n" "$1" "$2" | sha256sum --check --status',
].join('\n');
const companion = '/tmp/assistant-state/companion/codex-app-server-' + upstream.sha256.slice(0, 12);
async function verifyDesktop(artifact) {
  const digest = await sha256(artifact);
  if (expected !== undefined && digest !== expected) throw new Error('Desktop digest mismatch');
  const { stdout } = await run('docker', [
    'run', '--rm', '--platform', 'linux/amd64', '--network', 'none', '--read-only',
    '--user', '1000:1000', '--env', 'HOME=/tmp', '--tmpfs', '/tmp:exec,mode=1777',
    '--mount', 'type=bind,source=' + artifact + ',target=/assistant,readonly',
    '--entrypoint', '/bin/sh', baseImage, '-ec', smoke, 'desktop-check', upstream.sha256, companion,
  ], { timeout: 120_000 });
  const status = JSON.parse(stdout);
  assert.equal(status.embedded, true);
  assert.equal(status.account, 'Signed out');
  assert.ok(status.appServer.includes(upstream.tag.replace('rust-v', '')));
  return { digest, appServer: status.appServer };
}

async function stageDesktop(artifact, directory) {
  await mkdir(directory, { mode: 0o700 });
  const destination = join(directory, executable);
  try {
    await copyFile(artifact, destination, constants.COPYFILE_EXCL);
    await chmod(destination, 0o755);
    const result = await verifyDesktop(destination);
    await writeFile(join(directory, 'SHA256SUMS'), result.digest + '  ' + executable + '\n', { flag: 'wx' });
    return result;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

const artifact = resolve(path);
if (!(await stat(artifact)).isFile()) throw new Error('Choose a Linux executable file');
const { digest, appServer } = values.stage
  ? await stageDesktop(artifact, resolve(values.stage))
  : await verifyDesktop(artifact);
console.log('Verified desktop SHA-256 ' + digest);
console.log(appServer);
