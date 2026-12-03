import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Context } from 'cordis';
import { codexRuntimePlugin } from '@fractalsynapse/agent/cordis';

test('the Codex runtime composes the real App Server protocol and isolates work invocations', async (context) => {
  const root = new Context();
  const fiber = root.use(codexRuntimePlugin, {
    executable: process.execPath,
    args: [fileURLToPath(new URL('./fixtures/app-server.mjs', import.meta.url))],
    environment: {},
    clientInfo: { name: 'worker_runtime_test', version: '0.0.0' },
  });
  context.after(() => fiber.dispose());
  await fiber;
  const calls = [];
  const start = (data, reply) => root.assistantCodexRuntime.run({
    runId: data,
    instructions: 'Review the work',
    batch: { inputs: [{ key: data, version: 'v1' }], data },
    reply,
    capabilities: [{ name: 'lookup', description: 'Read a value', inputSchema: { type: 'object' } }],
    async invoke(tool, params) {
      assert.equal(tool, 'lookup');
      assert.deepEqual(params, { key: 'one' });
      calls.push(data);
      return data;
    },
    signal: new AbortController().signal,
  });
  const [ready, waiting] = await Promise.all([start('done'), start('ask')]);
  assert.deepEqual(ready, { kind: 'ready', result: '"done"' });
  assert.deepEqual(waiting, { kind: 'waiting', question: 'Choose a color', choices: ['green'] });
  assert.deepEqual(calls.sort(), ['ask', 'done']);
  assert.equal((await start('ask', { requestId: 'question-id', value: 'green' })).kind, 'ready');
});
