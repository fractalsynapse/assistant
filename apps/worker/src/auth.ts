import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AppServer, signInWithDevice, type AppServerOptions } from '@fractalsynapse/agent/codex';
import { bundledCodex, type WorkerProfile } from './profile.js';

export async function appServerOptions(profile: WorkerProfile): Promise<AppServerOptions> {
  await mkdir(profile.codex.home, { recursive: true, mode: 0o700 });
  return {
    executable: profile.codex.executable,
    args: profile.codex.args ?? await bundledToolArgs(profile),
    cwd: profile.stateDir,
    environment: { HOME: profile.codex.home, CODEX_HOME: profile.codex.home, PATH: '/usr/local/bin:/usr/bin:/bin' },
    clientInfo: { name: 'assistant_hosted_worker', version: '0.0.0' },
  };
}

async function bundledToolArgs(profile: WorkerProfile): Promise<string[]> {
  if (profile.codex.executable !== bundledCodex || !profile.agent.capabilities.length) return [];
  const catalog = join(dirname(bundledCodex), 'task-models.json');
  const { models } = JSON.parse(await readFile(catalog, 'utf8')) as {
    models?: { slug?: unknown; tool_mode?: unknown }[];
  };
  const selected = models?.[0];
  if (models?.length !== 1 || typeof selected?.slug !== 'string' || selected.tool_mode !== 'direct') {
    throw new Error('Invalid bundled Codex task catalog');
  }
  return [
    '-c', 'model=' + JSON.stringify(selected.slug),
    '-c', 'model_catalog_json=' + JSON.stringify(catalog),
    '-c', 'web_search="disabled"',
  ];
}

export async function verifyAccount(server: AppServer, signal: AbortSignal): Promise<void> {
  const response = await server.request('account/read', { refreshToken: false }, signal) as {
    account?: { type?: string } | null;
  };
  if (response.account?.type !== 'chatgpt') throw new Error('Worker needs a managed ChatGPT sign-in');
}

export async function login(profile: WorkerProfile, signal: AbortSignal): Promise<void> {
  const options = await appServerOptions(profile);
  const server = await AppServer.open({ ...options, experimentalApi: true }, signal);
  try {
    await signInWithDevice(server, (url, code) => {
      console.log('Open ' + url + ' and enter ' + code);
    }, signal);
    await verifyAccount(server, signal);
    console.log('Managed ChatGPT sign-in verified');
  } finally {
    await server.close();
  }
}
