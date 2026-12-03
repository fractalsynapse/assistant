import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const consumer = await mkdtemp(join(tmpdir(), 'assistant-consumer-'));
try {
  const { stdout } = await run('npm', [
    'pack', '--workspace', '@assistant/agent', '--pack-destination', consumer, '--json',
  ], { cwd: root });
  const tarball = join(consumer, JSON.parse(stdout)[0].filename);
  const digest = createHash('sha256').update(await readFile(tarball)).digest('hex');
  console.log('Consumer tarball SHA-256 ' + digest);
  await run('npm', ['init', '-y'], { cwd: consumer });
  await run('npm', [
    'install', '--ignore-scripts', '--no-audit', '--no-fund',
    tarball, 'cordis@4.0.0-rc.14', 'typescript@5.9.3', '@types/node@22.20.7',
  ], { cwd: consumer });
  await cp(new URL('./fixtures/consumer.mts', import.meta.url), join(consumer, 'consumer.mts'));
  await run(process.execPath, [
    'node_modules/typescript/bin/tsc', '--strict', '--module', 'NodeNext', '--target', 'ES2022', 'consumer.mts',
  ], { cwd: consumer });
  const result = await run(process.execPath, ['consumer.mjs'], { cwd: consumer });
  process.stdout.write(result.stdout);
} finally {
  await rm(consumer, { recursive: true, force: true });
}
