import { openScopedAppServer } from '@fractalsynapse/agent/cordis';
import type { AppServerOptions } from '@fractalsynapse/agent/codex';
import type { Context } from 'cordis';
import { DesktopAccount } from '../../desktop/src/account.js';
import { LocalTaskStore } from '../../desktop/src/task-store.js';
import { LocalTasks, type DesktopTaskProfile } from '../../desktop/src/tasks.js';
import { signInWithDevice } from '../../codex/src/device-login.js';
import type { AssistantClient } from '../../assistant-server/src/client.js';
import { WorkstationProvider } from './provider.js';

interface WorkstationOptions {
  codex: AppServerOptions;
  workspace: string;
  store: string;
  profile: DesktopTaskProfile;
  client: AssistantClient;
  name: string;
  version: string;
  status: (message: string) => void;
  idle?: (signal: AbortSignal) => Promise<boolean>;
}

declare module 'cordis' {
  interface Context {
    readonly workstation: {
      account: DesktopAccount;
      run(signal: AbortSignal): Promise<boolean>;
      deviceLogin(display: (url: string, code: string) => void, signal: AbortSignal): Promise<void>;
    };
  }
}

export async function workstationPlugin(context: Context, options: WorkstationOptions): Promise<void> {
  let tasks: LocalTasks | undefined;
  const server = await openScopedAppServer(context, {
    ...options.codex, experimentalApi: true,
    onRequest: (request, signal) => {
      if (!tasks) throw new Error('Workstation is starting');
      return tasks.request(request, signal);
    },
  }, AbortSignal.timeout(8000));
  const changed = new AbortController();
  let started = false;
  let principal: string | undefined;
  const account = new DesktopAccount(server, () => {
    if (!started && account.managed) {
      principal = account.principal;
      started = true;
    } else if (started && (!account.managed || principal !== account.principal)) changed.abort();
  });
  const store = new LocalTaskStore(options.store);
  const local = new LocalTasks(server, store, options.workspace, () => {}, { profile: options.profile });
  tasks = local;
  context.effect(() => async () => {
    account.close();
    await local.close();
    store.close();
  });
  const provider = new WorkstationProvider(options.client, local, { name: options.name, version: options.version },
    () => account.managed, options.status, options.idle);
  await account.refresh();
  context.provide('workstation', {
    account,
    run: (signal) => {
      principal = account.principal;
      started = account.managed;
      return provider.run(AbortSignal.any([signal, server.signal, changed.signal]));
    },
    deviceLogin: (display, signal) => signInWithDevice(server, display, signal),
  });
}
