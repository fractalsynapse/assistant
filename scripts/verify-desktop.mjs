import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import upstream from '../plugins/desktop/src/codex-asset.json' with { type: 'json' };
import { sha256 } from './desktop-digest.mjs';

const run = promisify(execFile);
const baseImage = 'debian:13-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0';
const executable = 'assistant-linux-x64';
const { values, positionals: [path, ...extra] } = parseArgs({
  allowPositionals: true,
  options: { sha256: { type: 'string' }, stage: { type: 'string' }, downloaded: { type: 'boolean' } },
});
if (!path || extra.length) {
  throw new Error([
    'Usage: npm run verify:desktop -- [--sha256 DIGEST] [--stage DIRECTORY] EXECUTABLE',
    '       npm run verify:desktop -- --downloaded --sha256 DIGEST DIRECTORY',
  ].join('\n'));
}
const expected = values.sha256?.toLowerCase();
if (expected !== undefined && !/^[a-f0-9]{64}$/.test(expected)) throw new Error('Expected a SHA-256 digest');
if (values.stage !== undefined && !expected) throw new Error('Release staging requires --sha256');
if (values.stage === '') throw new Error('Choose a new directory for the release assets');
if (values.downloaded && !expected) throw new Error('Download verification requires --sha256');
if (values.downloaded && values.stage !== undefined) throw new Error('Choose either --downloaded or --stage');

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

function checksumLine(digest) {
  return digest + '  ' + executable + '\n';
}

async function verifyCopy(artifact, directory) {
  const destination = join(directory, executable);
  await copyFile(artifact, destination, constants.COPYFILE_EXCL);
  await chmod(destination, 0o755);
  return verifyDesktop(destination);
}

async function stageDesktop(artifact, directory) {
  await mkdir(directory, { mode: 0o700 });
  try {
    const result = await verifyCopy(artifact, directory);
    await writeFile(join(directory, 'SHA256SUMS'), checksumLine(result.digest), { flag: 'wx' });
    return result;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

async function verifyDownload(directory) {
  const manifest = await readFile(join(directory, 'SHA256SUMS'), 'utf8');
  if (manifest !== checksumLine(expected)) throw new Error('Release checksum does not match the accepted desktop asset');
  const copy = await mkdtemp(join(tmpdir(), 'assistant-verify-download-'));
  try {
    return await verifyCopy(join(directory, executable), copy);
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}

async function verifyPath(path) {
  const artifact = resolve(path);
  if (values.downloaded) return verifyDownload(artifact);
  if (!(await stat(artifact)).isFile()) throw new Error('Choose a Linux executable file');
  return values.stage ? stageDesktop(artifact, resolve(values.stage)) : verifyDesktop(artifact);
}

const { digest, appServer } = await verifyPath(path);
console.log('Verified desktop SHA-256 ' + digest);
console.log(appServer);
