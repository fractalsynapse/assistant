import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import codex from '../../../plugins/desktop/src/codex-asset.json' with { type: 'json' };

const verifier = fileURLToPath(new URL('../../../scripts/verify-desktop.mjs', import.meta.url));
const run = promisify(execFile);

test('release staging and download verification require the exact accepted executable', async (context) => {
  const folder = await mkdtemp(join(tmpdir(), 'assistant-stage-release-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const tools = join(folder, 'bin');
  await mkdir(tools);
  const source = join(folder, 'test executable');
  const candidate = Buffer.from('Reviewed desktop fixture');
  await writeFile(source, candidate);
  const digest = createHash('sha256').update(candidate).digest('hex');
  const marker = join(folder, 'verified-path');
  const success = JSON.stringify({ embedded: true, account: 'Signed out', appServer: codex.tag.slice(6) });
  await writeFile(join(tools, 'docker'), `#!/bin/sh
for argument in "$@"; do
  case "$argument" in type=bind,source=*,target=/assistant,readonly)
    origin=\${argument#type=bind,source=}
    origin=\${origin%,target=/assistant,readonly}
    printf '%s' "$origin" > "$MARKER"
    ;;
  esac
done
[ "$FAIL_SMOKE" = yes ] && exit 1
printf '%s\\n' '${success}'
`, { mode: 0o700 });

  const stage = join(folder, 'new assets');
  const verify = (arguments_, failSmoke = 'no') =>
    run(process.execPath, [verifier, ...arguments_], {
      env: { ...process.env, PATH: tools, MARKER: marker, FAIL_SMOKE: failSmoke },
    });
  const missing = { code: 'ENOENT' };

  await assert.rejects(verify(['--sha256', '0'.repeat(64), '--stage', stage, source]), /digest mismatch/i);
  await assert.rejects(stat(stage), missing);
  await assert.rejects(stat(marker), missing);

  await assert.rejects(verify(['--stage', stage, source]), /requires --sha256/);
  await assert.rejects(stat(stage), missing);
  await assert.rejects(stat(marker), missing);

  await assert.rejects(verify(['--sha256', digest, '--stage', stage, source], 'yes'));
  await assert.rejects(stat(stage), missing);
  const binary = join(stage, 'assistant-linux-x64');
  assert.equal(await readFile(marker, 'utf8'), binary);

  await verify(['--sha256', digest, '--stage', stage, source]);
  const manifest = join(stage, 'SHA256SUMS');
  assert.equal(await readFile(manifest, 'utf8'), digest + '  assistant-linux-x64\n');
  assert.deepEqual(await readFile(binary), candidate);
  assert.equal((await stat(binary)).mode & 0o777, 0o755);

  await assert.rejects(verify(['--sha256', digest, '--stage', stage, source]), /EEXIST/);
  assert.equal(await readFile(manifest, 'utf8'), digest + '  assistant-linux-x64\n');
  await verify(['--sha256', digest, binary]);

  const download = join(folder, 'copied download');
  await mkdir(download);
  const downloadedBinary = join(download, 'assistant-linux-x64');
  const downloadedManifest = join(download, 'SHA256SUMS');
  const accepted = digest + '  assistant-linux-x64\n';
  await writeFile(downloadedBinary, candidate, { mode: 0o644 });
  await writeFile(downloadedManifest, accepted);
  await rm(marker);
  await assert.rejects(verify(['--downloaded', download]), /requires --sha256/);
  await verify(['--downloaded', '--sha256', digest, download]);
  const launchedCopy = await readFile(marker, 'utf8');
  assert.notEqual(launchedCopy, downloadedBinary);
  await assert.rejects(stat(launchedCopy), missing);
  assert.deepEqual(await readFile(downloadedBinary), candidate);
  assert.equal((await stat(downloadedBinary)).mode & 0o777, 0o644);
  assert.equal(await readFile(downloadedManifest, 'utf8'), accepted);

  await rm(marker);
  await writeFile(downloadedManifest, digest + '  unrelated-file\n');
  await assert.rejects(verify(['--downloaded', '--sha256', digest, download]), /release checksum/i);
  await assert.rejects(stat(marker), missing);
  await writeFile(downloadedManifest, accepted + digest + '  unrelated-file\n');
  await assert.rejects(verify(['--downloaded', '--sha256', digest, download]), /release checksum/i);
  await assert.rejects(stat(marker), missing);
  await writeFile(downloadedManifest, accepted);
  await writeFile(downloadedBinary, 'Replaced download');
  await assert.rejects(verify(['--downloaded', '--sha256', digest, download]), /digest mismatch/i);
  await assert.rejects(stat(marker), missing);
});
