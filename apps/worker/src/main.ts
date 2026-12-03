import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Context } from 'cordis';
import { AgentJournal, CapabilityRegistry, type JsonValue } from '@fractalsynapse/agent';
import { codexRuntimePlugin, runnerPlugin } from '@fractalsynapse/agent/cordis';
import { acquireWorkerLease, SqliteInbox, SqliteJournalStorage } from '@fractalsynapse/agent/sqlite';
import { appServerOptions, login, verifyAccount } from './auth.js';
import { serveHealth } from './health.js';
import { readProfile, type WorkerProfile } from './profile.js';

async function main([path, action = 'serve', ...args]: string[]): Promise<void> {
  if (!path || !['serve', 'once', 'login', 'enqueue', 'status', 'answer'].includes(action)) {
    throw new Error('Usage: assistant-worker PROFILE [serve|once|login|enqueue KEY JSON|status|answer RUN REQUEST REPLY]');
  }
  const profile = await readProfile(path);
  await mkdir(profile.stateDir, { recursive: true, mode: 0o700 });
  if (action === 'login') return withWorkerLease(profile, (signal) => login(profile, signal));
  if (action === 'enqueue') {
    const [key, data] = args;
    if (!key || data === undefined) throw new Error('Expected inbox key and JSON data');
    const inbox = new SqliteInbox(join(profile.stateDir, 'inbox.sqlite'), profile.scope);
    try {
      console.log(JSON.stringify({ version: inbox.put(key, JSON.parse(data) as JsonValue) }));
    } finally {
      inbox.close();
    }
    return;
  }
  const storage = new SqliteJournalStorage(join(profile.stateDir, 'journal.sqlite'));
  const journal = new AgentJournal(storage);
  try {
    if (action === 'status') console.log(JSON.stringify(await journal.list(profile.scope, profile.agent)));
    else if (action === 'answer') await saveAnswer(profile, journal, args);
    else await withWorkerLease(profile, async (signal) => {
      const inbox = new SqliteInbox(join(profile.stateDir, 'inbox.sqlite'), profile.scope);
      try {
        await runWorker(profile, journal, inbox, signal, action === 'once');
      } finally {
        inbox.close();
      }
    });
  } finally {
    storage.close();
  }
}

async function saveAnswer(profile: WorkerProfile, journal: AgentJournal, [runId, requestId, value]: string[]) {
  if (!runId || !requestId || !value) throw new Error('Expected run ID, request ID, and answer');
  if (!await journal.answer(profile.scope, profile.agent, runId, { requestId, value })) {
    throw new Error('No matching open request accepts that answer');
  }
}

async function withWorkerLease(profile: WorkerProfile, run: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const release = acquireWorkerLease(join(profile.stateDir, 'worker-lock.sqlite'));
  const stop = new AbortController();
  const handleStop = () => stop.abort();
  process.once('SIGINT', handleStop);
  process.once('SIGTERM', handleStop);
  try {
    await run(stop.signal);
  } finally {
    release();
    process.off('SIGINT', handleStop);
    process.off('SIGTERM', handleStop);
  }
}

async function runWorker(
  profile: WorkerProfile, journal: AgentJournal, inbox: SqliteInbox, signal: AbortSignal, once: boolean,
) {
  const capabilities = new CapabilityRegistry([inbox.lookupCapability()]);
  capabilities.bind(profile.agent.capabilities);
  const context = new Context();
  try {
    await context.use(codexRuntimePlugin, {
      ...await appServerOptions(profile),
      startupSignal: signal,
    });
    const server = context.assistantCodex;
    await verifyAccount(server, signal);
    await context.use(runnerPlugin, {
      scope: profile.scope, definition: profile.agent, journal, capabilities,
      source: inbox, runtime: context.assistantCodexRuntime,
    });
    const runner = context.assistantRunner;
    await runner.recover();
    const stopHealth = await serveHealth(once ? undefined : process.env.PORT, () => !signal.aborted && !server.signal.aborted);
    let shutdown: ReturnType<typeof setTimeout> | undefined;
    const interruptStalledServer = () => {
      shutdown = setTimeout(() => void server.close(), 3000);
      shutdown.unref();
    };
    signal.addEventListener('abort', interruptStalledServer, { once: true });
    try {
      while (!signal.aborted) {
        server.signal.throwIfAborted();
        await runner.runOnce(signal);
        if (once) break;
        await delay(profile.intervalMs, undefined, { signal }).catch((error) => {
          if (!signal.aborted) throw error;
        });
      }
    } finally {
      signal.removeEventListener('abort', interruptStalledServer);
      clearTimeout(shutdown);
      await stopHealth();
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    await context.fiber.dispose();
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Worker failed');
  process.exitCode = 1;
}
