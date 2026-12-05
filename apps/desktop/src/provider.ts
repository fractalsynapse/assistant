import { readFile, mkdir, stat, realpath } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { getAsset, isSea } from 'node:sea';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { Context } from 'cordis';
import { acquireWorkerLease } from '@fractalsynapse/agent/sqlite';
import { AssistantClient } from '../../../plugins/assistant-server/src/client.js';
import pinned from '../../../plugins/desktop/src/codex-asset.json' with { type: 'json' };
import { desktopAssets } from './asset.js';
import { channelOptions, providerProtocol, switchProviderExit, WorkstationChannel } from '../../../plugins/workstation/src/release-channel.js';
import { workstationPlugin } from '../../../plugins/workstation/src/plugin.js';

async function main(): Promise<void> {
  process.umask(0o077);
  const { values } = parseArgs({ options: {
    config: { type: 'string' }, 'browser-login': { type: 'boolean' },
    'device-login': { type: 'boolean' }, supervised: { type: 'boolean' }, 'release-sequence': { type: 'string' }, logout: { type: 'boolean' }, doctor: { type: 'boolean' }, notices: { type: 'boolean' },
  } });
  if (values.notices && isSea()) { process.stdout.write(getAsset('notices', 'utf8')); return; }
  if (!values.config) throw new Error('Use --config with the private workstation configuration file');
  const config: Record<string, unknown> = JSON.parse(await readFile(values.config, 'utf8'));
  const required = (name: string): string => {
    const value = config[name];
    if (typeof value !== 'string' || !value.trim()) throw new Error('Configure ' + name);
    return value;
  };
  const privateDirectory = required('state');
  await mkdir(privateDirectory, { recursive: true, mode: 0o700 });
  const permissions = await stat(privateDirectory);
  if ((permissions.mode & 0o077) || permissions.uid !== process.getuid?.()) throw new Error('Use a private workstation state directory');
  const release = acquireWorkerLease(join(privateDirectory, 'workstation-lock.sqlite'));
  const root = new Context();
  const stop = new AbortController();
  const interrupt = () => stop.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    const workspace = await realpath(required('workspace'));
    const codexHome = join(privateDirectory, 'codex');
    await mkdir(codexHome, { recursive: true, mode: 0o700 });
    const secret = (await readFile(required('providerFile'), 'utf8')).trim();
    if (secret.length < 24 || secret.length > 256) throw new Error('Invalid workstation pairing credential');
    const client = new AssistantClient(required('origin'), { authorization: 'Bearer ' + secret });
    const asset = await desktopAssets(privateDirectory, isSea() ? undefined : required('codex'));
    const channel = values.supervised && config.update ? new WorkstationChannel(channelOptions.parse(config.update)) : undefined;
    const sequence = Number(values['release-sequence'] ?? 0);
    if (!Number.isSafeInteger(sequence) || sequence < 0) throw new Error('Invalid workstation release sequence');
    let nextUpdate = 0;
    await root.use(workstationPlugin, {
      workspace, client, store: join(privateDirectory, 'tasks.sqlite'), name: hostname().slice(0, 80), version: providerProtocol + '.' + sequence,
      status: (message) => console.log(message),
      ...(channel ? { idle: async (signal: AbortSignal) => {
        if (Date.now() < nextUpdate) return false;
        nextUpdate = Date.now() + 300_000;
        const next = await channel.candidate(AbortSignal.any([signal, AbortSignal.timeout(5000)]))
          .catch(() => { console.error('Workstation update check failed'); return undefined; });
        return Boolean(next && next.sequence > sequence);
      } } : {}),
      profile: asset.taskProfile ?? { model: pinned.taskModel, catalog: required('catalog') },
      codex: { executable: asset.executable, args: [], cwd: workspace,
        environment: { HOME: homedir(), CODEX_HOME: codexHome, PATH: process.env.PATH ?? '/usr/bin:/bin' },
        clientInfo: { name: 'assistant_workstation', version: '0.0.0' } },
    });
    const { account, run, deviceLogin } = root.workstation;
    const login = AbortSignal.any([stop.signal, AbortSignal.timeout(300_000)]);
    if (values.logout) await account.signOut();
    if (values['device-login']) {
      await deviceLogin((url, code) => console.log('Open ' + url + ' and enter ' + code), login);
      await account.refresh();
    }
    if (values['browser-login'] && !account.managed) {
      await account.signIn();
      console.log('Complete sign-in in your browser.');
      while (!account.managed) {
        login.throwIfAborted();
        await delay(900, undefined, { signal: login });
        await account.refresh();
      }
    }
    if (values.doctor || values.logout || values['browser-login'] || values['device-login']) {
      console.log(account.status);
      return;
    }
    const switching = await run(stop.signal);
    if (switching) { process.exitCode = switchProviderExit; return; }
    if (!stop.signal.aborted) throw new Error('Workstation account or App Server changed');
  } finally {
    try { await root.fiber.dispose(); }
    finally {
      release();
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
    }
  }
}

void main().catch((error: unknown) => {
  console.error('Assistant provider: ' + (error instanceof Error ? error.message : 'Startup failed'));
  process.exitCode = 1;
});
