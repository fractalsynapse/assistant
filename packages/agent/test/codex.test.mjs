import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Context } from 'cordis';
import { AppServer, CodexTurns } from '@fractalsynapse/agent/codex';
import { codexPlugin } from '@fractalsynapse/agent/cordis';

const fixture = fileURLToPath(new URL('./fixtures/app-server.mjs', import.meta.url));
const clientInfo = { name: 'assistant_test', version: '0.0.0' };

function fixtureOptions(overrides = {}) {
  return {
    executable: process.execPath,
    args: [fixture],
    environment: {},
    clientInfo,
    ...overrides,
  };
}

async function connect(context, overrides) {
  const server = await AppServer.open(fixtureOptions(overrides));
  context.after(() => server.close());
  return server;
}

test('initializes before requests and correlates responses out of order', { timeout: 5000 }, async (context) => {
  const server = await connect(context);
  const first = server.request('pair', { value: 'first' });
  const second = server.request('pair', { value: 'second' });
  assert.deepEqual(await Promise.all([first, second]), ['first', 'second']);
  assert.deepEqual(server.initialization, { userAgent: 'fixture/0' });
});

test('dispatches notifications and handles an exact server request', { timeout: 5000 }, async (context) => {
  const server = await connect(context, {
    onRequest({ method, params }) {
      assert.equal(method, 'fixture/question');
      assert.deepEqual(params, { request: 'A' });
      return { choice: 'Green' };
    },
  });
  const events = [];
  const remove = server.onNotification((event) => events.push(event));
  assert.deepEqual(await server.request('question'), { choice: 'Green' });
  remove();
  assert.deepEqual(await server.request('question'), { choice: 'Green' });
  assert.deepEqual(events, [{ method: 'fixture/notice', params: { threadId: 'A' } }]);
});

test('rejects an unhandled request and keeps the connection available', { timeout: 5000 }, async (context) => {
  const server = await connect(context);
  assert.deepEqual(await server.request('question'), { code: -32601, message: 'Unsupported App Server request' });
  assert.equal(await server.request('ready'), true);
});

test('cancels an individual request and rejects others when the child exits', { timeout: 5000 }, async (context) => {
  const server = await connect(context);
  const controller = new AbortController();
  const canceled = server.request('hold', undefined, controller.signal);
  const pending = server.request('hold');
  controller.abort(new Error('Caller canceled'));
  await assert.rejects(canceled, /Caller canceled/);
  await Promise.all([
    assert.rejects(pending, /App Server disconnected/),
    assert.rejects(server.request('disconnect'), /App Server disconnected/),
  ]);
});

test('Cordis owns the child lifetime', { timeout: 5000 }, async (context) => {
  const root = new Context();
  const fiber = root.use(codexPlugin, fixtureOptions());
  context.after(() => fiber.dispose());
  await fiber;
  const server = root.assistantCodex;
  assert.equal(await server.request('ready'), true);
  await fiber.dispose();
  assert.equal(root.assistantCodex, undefined);
  await assert.rejects(server.request('ready'), /App Server closed/);
});

test('routes early events and terminal results to their exact turns', { timeout: 5000 }, async (context) => {
  const turns = new CodexTurns(await connect(context));
  const observed = { A: [], B: [] };
  const results = await Promise.all(['A', 'B'].map((threadId) => turns.run({
    threadId,
    input: [{ type: 'text', text: 'finish' }],
  }, {
    observe: (event) => observed[threadId].push(event),
  })));
  assert.deepEqual(results, [
    { id: 'turn-A', status: 'completed' },
    { id: 'turn-B', status: 'completed' },
  ]);
  for (const threadId of ['A', 'B']) {
    assert.deepEqual(observed[threadId].map(({ method }) => method), [
      'item/agentMessage/delta', 'turn/completed',
    ]);
    assert.equal(observed[threadId][0].params.delta, threadId);
  }
});

test('interrupts an active turn once before the next task can use its thread', { timeout: 5000 }, async (context) => {
  const server = await connect(context);
  const turns = new CodexTurns(server);
  const cancellation = new AbortController();
  const held = turns.run({ threadId: 'A', input: [{ type: 'text', text: 'hold' }] }, {
    signal: cancellation.signal,
    observe({ method }) {
      if (method === 'item/agentMessage/delta') cancellation.abort(new Error('Stop the task'));
    },
  });
  const rejected = assert.rejects(held, /Stop the task/);
  await assert.rejects(turns.run({ threadId: 'A', input: [] }), /already has an active turn/);
  await rejected;
  assert.equal(await server.request('interruptions'), 1);
  assert.equal((await turns.run({ threadId: 'A', input: [] })).status, 'completed');
});

test('disconnect settles an active turn after its start reply', { timeout: 5000 }, async (context) => {
  const server = await connect(context);
  const turns = new CodexTurns(server);
  const held = turns.run({ threadId: 'A', input: [{ type: 'text', text: 'hold' }] }, {
    observe({ method }) {
      if (method === 'item/agentMessage/delta') {
        void server.request('disconnect').catch(() => {});
      }
    },
  });
  await assert.rejects(held, /App Server disconnected/);
  await assert.rejects(turns.run({ threadId: 'A', input: [] }), /App Server disconnected/);
});

const installedCodex = process.env.ASSISTANT_TEST_CODEX;
test('initializes a real Codex binary with an isolated, unsigned-in home', {
  skip: !installedCodex,
  timeout: 10000,
}, async (context) => {
  const profile = await mkdtemp(join(tmpdir(), 'assistant-codex-test-'));
  context.after(() => rm(profile, { recursive: true, force: true }));
  const root = new Context();
  const fiber = root.use(codexPlugin, {
    executable: installedCodex,
    environment: { HOME: profile, CODEX_HOME: profile, PATH: '' },
    cwd: profile,
    clientInfo,
  });
  context.after(() => fiber.dispose());
  await fiber;
  assert.match(root.assistantCodex.initialization.userAgent, /assistant_test|codex/);
  const result = await root.assistantCodex.request('account/read', { refreshToken: false });
  assert.equal(result.account, null);
  await fiber.dispose();
});
