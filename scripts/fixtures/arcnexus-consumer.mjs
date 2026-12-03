import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { Context } from 'cordis';
import { codexPlugin } from '@fractalsynapse/agent/cordis';
import { appServerHarnessPlugin } from './arcnexus-harness.mjs';

const context = new Context();
const environment = 'assigned-fixture-environment';
const cwd = '/readonly/workspace';
const url = 'http://127.0.0.1:1/exact-scope';
const calls = [];

try {
  await context.plugin(codexPlugin, {
    executable: process.execPath, args: [process.argv[2]], cwd: process.cwd(),
    clientInfo: { name: 'arcnexus-consumer', version: '0' },
    onRequest(message) { throw new Error('Unadmitted dynamic call ' + message.method); },
  });
  const server = context.assistantCodex;
  const port = {
    request(method, params) {
      calls.push({ method, params });
      return server.request(method, params);
    },
    subscribe(thread, receive, failed) {
      const abort = () => failed(server.signal.reason);
      server.signal.addEventListener('abort', abort, { once: true });
      const unsubscribe = server.onNotification((notice) => {
        if (notice.params?.threadId === thread) receive(notice);
      });
      return () => { unsubscribe(); server.signal.removeEventListener('abort', abort); };
    },
  };
  await context.plugin(appServerHarnessPlugin(port, environment));
  const result = await context.codexHarness.activate({
    executable: process.execPath, log: resolve('arc-observations.jsonl'), signal: AbortSignal.timeout(5000),
    view: { request: { input: '{"data":"retained evidence"}', options: {
      workingDirectory: cwd, model: 'fixture-model', modelReasoningEffort: 'medium', webSearchMode: 'disabled',
      outputSchema: { type: 'object' },
    } } }, tools: { url },
  });
  assert.equal(result.result, 'retained evidence');
  const params = calls.find(({ method }) => method === 'thread/start').params;
  assert.deepEqual(params.environments, [{ environmentId: environment, cwd, runtimeWorkspaceRoots: [cwd] }]);
  assert.equal(params.config.mcp_servers.arcnexus.url, url);
  assert.equal(params.config.permissions[params.permissions].filesystem[cwd], 'read');
  assert.equal(params.config.permissions[params.permissions].network.enabled, false);
  assert.equal(params.approvalPolicy, 'never');
  assert.ok(calls.some(({ method }) => method === 'thread/unsubscribe'));
  console.log('ArcNexus harness activated through the installed App Server adapter with its native permissions.');
} finally {
  await context.fiber.dispose();
}
