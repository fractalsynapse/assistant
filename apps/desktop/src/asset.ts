import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getRawAsset, isSea } from 'node:sea';
import upstream from '../../../plugins/desktop/src/codex-asset.json' with { type: 'json' };

export async function codexExecutable(directory: string, external?: string): Promise<string> {
  if (!isSea()) {
    if (!external) throw new Error('Development mode requires --codex /absolute/path/to/codex');
    return external;
  }
  if (external) throw new Error('The single executable uses its embedded Codex asset');
  const assets = join(directory, 'companion');
  await mkdir(assets, { recursive: true, mode: 0o700 });
  const output = join(assets, 'codex-app-server-' + upstream.sha256.slice(0, 12));
  if (await fileHash(output).catch(() => undefined) === upstream.sha256) return output;

  const content = Buffer.from(getRawAsset('codex-app-server'));
  if (createHash('sha256').update(content).digest('hex') !== upstream.sha256) throw new Error('Embedded Codex integrity check failed');
  const pending = output + '.' + randomUUID();
  try {
    await writeFile(pending, content, { mode: 0o700, flag: 'wx' });
    await rename(pending, output);
  } finally {
    await rm(pending, { force: true });
  }
  return output;
}

async function fileHash(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
