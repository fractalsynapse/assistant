import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const run = promisify(execFile);
export const root = fileURLToPath(new URL('..', import.meta.url));
export const packageName = '@fractalsynapse/agent';

export async function packCandidate(directory) {
  const { stdout } = await run('npm', ['pack', '--workspace', packageName, '--pack-destination', directory, '--json'], { cwd: root });
  const tarball = join(directory, JSON.parse(stdout)[0].filename);
  console.log('Consumer tarball SHA-256 ' + createHash('sha256').update(await readFile(tarball)).digest('hex'));
  return tarball;
}
