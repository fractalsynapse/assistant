import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { acquireWorkerLease } from '@fractalsynapse/agent/sqlite';
import { channelOptions, WorkstationChannel } from '../../../plugins/workstation/src/release-channel.js';
import { ProviderSupervisor } from '../../../plugins/workstation/src/supervisor.js';

async function main(): Promise<void> {
  process.umask(0o077);
  const { values } = parseArgs({ options: { config: { type: 'string' }, initial: { type: 'string' } } });
  if (!values.config || !values.initial) throw new Error('Provide --config and --initial with the installed provider paths');
  const config: { state?: string; update?: unknown } = JSON.parse(await readFile(values.config, 'utf8'));
  if (!config.state) throw new Error('Configure the workstation state directory');
  const release = acquireWorkerLease(join(config.state, 'supervisor-lock.sqlite'));
  const stop = new AbortController();
  const interrupt = () => stop.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    const channel = new WorkstationChannel(channelOptions.parse(config.update));
    const supervisor = new ProviderSupervisor(channel, values.initial, values.config, (message) => console.log(message));
    await supervisor.run(stop.signal);
  } finally {
    release();
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

void main().catch((error: unknown) => {
  console.error('Assistant provider supervisor: ' + (error instanceof Error ? error.message : 'Startup failed'));
  process.exitCode = 1;
});
