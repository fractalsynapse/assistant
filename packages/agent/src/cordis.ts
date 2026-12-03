import type { Context } from 'cordis';
import { AppServer, type AppServerOptions } from '../../../plugins/codex/src/index.js';
import { CodexAgentRuntime, CodexToolRouter } from '../../../plugins/codex/src/agent-runtime.js';
export { runnerPlugin } from '../../../plugins/runner/src/plugin.js';

declare module 'cordis' {
  interface Context {
    readonly assistantCodex: AppServer;
    readonly assistantCodexRuntime: CodexAgentRuntime;
  }
}

export async function codexPlugin(context: Context, options: AppServerOptions): Promise<void> {
  context.provide('assistantCodex', await openScopedAppServer(context, options));
}

export async function openScopedAppServer(context: Context, options: AppServerOptions, signal?: AbortSignal): Promise<AppServer> {
  const startup = new AbortController();
  const opening = AppServer.open(options, signal ? AbortSignal.any([startup.signal, signal]) : startup.signal);
  context.effect(() => () => {
    startup.abort(new Error('App Server plugin disposed'));
    return opening.then((server) => server.close(), () => undefined);
  });
  return opening;
}

export async function codexRuntimePlugin(
  context: Context,
  { startupSignal, ...options }: Omit<AppServerOptions, 'onRequest'> & { startupSignal?: AbortSignal },
): Promise<void> {
  const router = new CodexToolRouter();
  const server = await openScopedAppServer(context, {
    ...options,
    experimentalApi: true,
    onRequest: (message) => router.request(message),
  }, startupSignal);
  context.provide('assistantCodex', server);
  context.provide('assistantCodexRuntime', new CodexAgentRuntime(server, router));
}
