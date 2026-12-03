import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { packageName, packCandidate, run } from './npm-candidate.mjs';

const { values } = parseArgs({ options: { published: { type: 'string' } } });
if (values.published && !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(values.published)) {
  throw new Error('Pass an exact published version');
}
const consumer = await mkdtemp(join(tmpdir(), 'assistant-consumer-'));
try {
  const packageSpec = values.published ? packageName + '@' + values.published : await packCandidate(consumer);
  await run('npm', ['init', '-y'], { cwd: consumer });
  await run('npm', [
    'install', '--ignore-scripts', '--no-audit', '--no-fund',
    packageSpec, 'cordis@4.0.0-rc.14', 'typescript@5.9.3', '@types/node@22.20.7',
  ], { cwd: consumer });
  const installed = JSON.parse(await readFile(join(consumer, 'node_modules', packageName, 'package.json'), 'utf8'));
  if (values.published && installed.version !== values.published) throw new Error('Installed an unexpected version');
  console.log('Installed ' + installed.name + '@' + installed.version);
  await cp(new URL('./fixtures/consumer.mts', import.meta.url), join(consumer, 'consumer.mts'));
  await run(process.execPath, [
    'node_modules/typescript/bin/tsc', '--strict', '--module', 'NodeNext', '--target', 'ES2022', 'consumer.mts',
  ], { cwd: consumer });
  const result = await run(process.execPath, ['consumer.mjs'], { cwd: consumer });
  process.stdout.write(result.stdout);
} finally {
  await rm(consumer, { recursive: true, force: true });
}
