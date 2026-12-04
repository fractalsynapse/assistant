import { mkdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { getAsset, isSea } from 'node:sea';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { acquireWorkerLease } from '@fractalsynapse/agent/sqlite';
import { Context } from 'cordis';
import { desktopPlugin } from '../../../plugins/desktop/src/plugin.js';
import { SettingsStore } from '../../../plugins/desktop/src/settings.js';
import { mcpPlugin } from '../../../plugins/mcp/src/plugin.js';
import { watchPlugin } from '../../../plugins/watch/src/plugin.js';
import { desktopAssets } from './asset.js';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'state-dir': { type: 'string' }, workspace: { type: 'string' },
      codex: { type: 'string' }, 'codex-cli': { type: 'boolean' }, 'codex-home': { type: 'string' },
      'no-open': { type: 'boolean' }, 'gpt-live': { type: 'boolean' }, doctor: { type: 'boolean' }, announce: { type: 'string' },
      notices: { type: 'boolean' }, help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log('Assistant [--workspace DIR] [--state-dir DIR] [--no-open]');
    console.log('Runtime check: --doctor. Development: --codex FILE [--codex-cli] [--codex-home DIR] [--gpt-live]');
    return;
  }
  if (values.notices) {
    if (!isSea()) throw new Error('Notices are bundled by the single-file build');
    process.stdout.write(getAsset('notices', 'utf8'));
    return;
  }
  const liveApiKey = values['gpt-live'] ? process.env.OPENAI_API_KEY?.trim() : undefined;
  if (values['gpt-live'] && !liveApiKey) throw new Error('GPT-Live requires OPENAI_API_KEY');
  if (liveApiKey) delete process.env.OPENAI_API_KEY;
  const directory = resolve(values['state-dir'] ?? join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'assistant'));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const permissions = await stat(directory);
  if ((permissions.mode & 0o077) !== 0 || permissions.uid !== process.getuid?.()) {
    throw new Error('Assistant state directory must be private to the current user');
  }
  if (values.codex && !isAbsolute(values.codex)) throw new Error('--codex must be an absolute path');
  if (isSea() && values['codex-cli']) throw new Error('The embedded binary uses the standalone App Server protocol');
  const release = acquireWorkerLease(join(directory, 'desktop-lock.sqlite'));
  const root = new Context();
  const stop = new AbortController();
  const interrupt = () => stop.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    const { executable, taskProfile } = await desktopAssets(directory, values.codex);
    const codexHome = resolve(values['codex-home'] ?? join(directory, 'codex'));
    await mkdir(codexHome, { recursive: true, mode: 0o700 });
    const workspace = resolve(values.workspace ?? process.cwd());
    const settings = await SettingsStore.open(join(directory, 'settings.json'));
    const report = (error: Error) => console.error('Assistant:', error.message);
    await root.use(mcpPlugin, { path: join(directory, 'mcp.sqlite') });
    await root.use(watchPlugin, {
      path: join(directory, 'watches.sqlite'), cadenceMs: () => settings.current.watchMinutes * 60_000,
      mcp: root.desktopMcp,
      failed: () => report(new Error('Watch reconciliation failed')),
    });
    await root.use(desktopPlugin, {
      stateDirectory: directory, workspace, settings, taskProfile, liveApiKey,
      registerShortcut: !values.doctor && !values.announce,
      codex: {
        executable, args: values['codex-cli'] ? ['app-server'] : [], cwd: workspace,
        environment: { HOME: homedir(), CODEX_HOME: codexHome, PATH: process.env.PATH ?? '/usr/bin:/bin' },
        clientInfo: { name: 'assistant_desktop', version: '0.0.0' },
      },
      report,
    });
    const desktop = root.desktopAssistant;
    if (values.doctor) {
      console.log(JSON.stringify({ appServer: desktop.appServer(), account: desktop.account(), embedded: isSea() }));
      return;
    }
    console.log('Settings ' + desktop.settingsUrl);
    if (!values['no-open']) await desktop.openSettings().catch(() => undefined);
    if (values.announce) await desktop.announce(values.announce);
    while (!stop.signal.aborted) {
      await delay(60_000, undefined, { signal: stop.signal }).catch((error) => {
        if (!stop.signal.aborted) throw error;
      });
    }
  } finally {
    try {
      await root.fiber.dispose();
    } finally {
      release();
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
    }
  }
}

void main().catch((error: unknown) => {
  console.error('Assistant:', error instanceof Error ? error.message : 'Desktop startup failed');
  process.exitCode = 1;
});
