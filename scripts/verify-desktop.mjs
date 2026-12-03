import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import upstream from '../plugins/desktop/src/codex-asset.json' with { type: 'json' };

const run = promisify(execFile);
const baseImage = 'debian:13-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0';
const [path, ...extra] = process.argv.slice(2);
if (!path || extra.length) throw new Error('Usage: npm run verify:desktop -- /path/to/assistant-linux-x64');
const artifact = resolve(path);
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
const hash = createHash('sha256');
for await (const bytes of createReadStream(artifact)) hash.update(bytes);
console.log('Verified desktop SHA-256 ' + hash.digest('hex'));
console.log(status.appServer);
