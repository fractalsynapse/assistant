import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getRawAsset, isSea } from 'node:sea';
import upstream from '../../../plugins/desktop/src/codex-asset.json' with { type: 'json' };

export async function desktopAssets(directory: string, external?: string) {
  if (!isSea()) {
    if (!external) throw new Error('Development mode requires --codex /absolute/path/to/codex');
    return { executable: external };
  }
  if (external) throw new Error('The single executable uses its embedded Codex asset');
  const assets = join(directory, 'companion');
  await mkdir(assets, { recursive: true, mode: 0o700 });
  const executable = join(assets, 'codex-app-server-' + upstream.sha256.slice(0, 12));
  if (await fileHash(executable).catch(() => undefined) !== upstream.sha256) {
    const content = Buffer.from(getRawAsset('codex-app-server'));
    if (digest(content) !== upstream.sha256) throw new Error('Embedded Codex integrity check failed');
    await writeAsset(executable, content, 0o700);
  }

  const catalog = join(directory, 'desktop-task-models.json');
  const data = Buffer.from(getRawAsset('task-models'));
  if (await fileHash(catalog).catch(() => undefined) !== digest(data)) await writeAsset(catalog, data, 0o600);
  return { executable, taskProfile: { model: upstream.taskModel, catalog } };
}

function digest(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

async function writeAsset(path: string, content: Buffer, mode: number): Promise<void> {
  const pending = path + '.' + randomUUID();
  try {
    await writeFile(pending, content, { mode, flag: 'wx' });
    await rename(pending, path);
  } finally {
    await rm(pending, { force: true });
  }
}

async function fileHash(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
