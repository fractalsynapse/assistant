import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { packCandidate, root, run } from './npm-candidate.mjs';

const folder = await mkdtemp(join(tmpdir(), 'assistant-downstream-'));
try {
  const tarball = await packCandidate(folder);
  const checks = await Promise.allSettled([
    testHost(tarball, 'platfolio', 'packages/kernel/src/agent-runner.ts', 'platfolio-kernel.mjs', '4.0.0-rc.12'),
    testHost(tarball, 'arcnexus', 'packages/execution/src/app-server-harness.ts', 'arcnexus-harness.mjs', '4.0.0-rc.13'),
  ]);
  const errors = checks.flatMap((check) => check.status === 'rejected' ? [check.reason] : []);
  for (const error of errors) console.error(error.stderr ?? error.message);
  if (errors.length) process.exitCode = 1;
} finally {
  await rm(folder, { recursive: true, force: true });
}

async function testHost(tarball, host, file, output, cordis) {
  const directory = join(folder, host);
  const project = join(root, 'examples', host);
  await mkdir(directory);
  const { stdout } = await run('git', ['rev-parse', '--short', 'HEAD'], { cwd: project });
  console.log(host + ' ' + stdout.trim() + ' with Cordis ' + cordis);
  await run('npm', ['init', '-y'], { cwd: directory });
  await run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', '--strict-peer-deps',
    tarball, 'cordis@' + cordis, 'zod@4.6.7', 'typescript@5.9.3', '@types/node@22.20.7',
  ], { cwd: directory });
  const fixture = await readFile(new URL('./fixtures/consumer.mts', import.meta.url), 'utf8');
  await writeFile(join(directory, 'consumer.mts'), fixture.replace('context.use(runnerPlugin', 'context.plugin(runnerPlugin'));
  await run(process.execPath, [
    'node_modules/typescript/bin/tsc', '--strict', '--module', 'NodeNext', '--target', 'ES2022', 'consumer.mts',
  ], { cwd: directory });
  process.stdout.write((await run(process.execPath, ['consumer.mjs'], { cwd: directory, timeout: 5000 })).stdout);
  await build({
    entryPoints: [join(project, file)], outfile: join(directory, output),
    platform: 'node', format: 'esm', bundle: true, packages: 'external',
  });
  const name = host + '-consumer.mjs';
  await cp(new URL('./fixtures/' + name, import.meta.url), join(directory, name));
  const child = await run(process.execPath, [name, join(root, 'packages/agent/test/fixtures/app-server.mjs')], {
    cwd: directory, timeout: 10_000,
  });
  process.stdout.write(child.stdout);
}
