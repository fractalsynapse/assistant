import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isSea } from 'node:sea';
import { isRecord } from '../../codex/src/protocol.js';

export const shortcutAppId = 'com.fractalsynapse.Assistant';

/** Identify the portable application to a portal that requires a desktop entry. */
export async function ensureShortcutIdentity(dataHome = process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share')): Promise<void> {
  const applications = join(dataHome, 'applications');
  const start = isSea() || !process.argv[1] ? [process.execPath] : [process.execPath, process.argv[1]];
  const exec = start.map((arg) => '"' + arg.replaceAll('%', '%%').replace(/[\\"`$]/g, '\\$&').replaceAll('\\', '\\\\') + '"').join(' ');
  await mkdir(applications, { recursive: true });
  try {
    await writeFile(join(applications, shortcutAppId + '.desktop'),
      '[Desktop Entry]\nType=Application\nName=Assistant\nNoDisplay=true\nExec=' + exec + '\n', { flag: 'wx', mode: 0o644 });
  } catch (error) {
    if (!isRecord(error) || error.code !== 'EEXIST') throw error;
  }
}
