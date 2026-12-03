import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Context } from 'cordis';
import { AgentJournal, AgentRunner, CapabilityRegistry } from '@fractalsynapse/agent';
import { runnerPlugin } from '@fractalsynapse/agent/cordis';
import { SqliteJournalStorage } from '@fractalsynapse/agent/sqlite';

const definition = {
  id: 'review',
  revision: '1',
  source: 'inbox',
  instructions: 'Review scoped work',
  capabilities: [],
};
const batch = (key, version = '1') => ({ inputs: [{ key, version }], data: key });

async function openStorage(context) {
  const directory = await mkdtemp(join(tmpdir(), 'assistant-journal-test-'));
  const path = join(directory, 'journal.sqlite');
  const opened = new Set();
  context.after(async () => {
    for (const store of opened) store.close();
    await rm(directory, { force: true, recursive: true });
  });
  return () => {
    const store = new SqliteJournalStorage(path);
    opened.add(store);
    return store;
  };
}

function options(store, overrides = {}) {
  return {
    scope: 'project-a',
    definition,
    journal: new AgentJournal(store),
    capabilities: new CapabilityRegistry([]),
    source: {
      name: 'inbox',
      scan: async () => [batch('one')],
      commit: async () => 'committed',
    },
    runtime: { run: async () => ({ kind: 'ready', result: { accepted: true } }) },
    ...overrides,
  };
}

test('a Cordis composition verifies capabilities before committing one versioned batch', async (context) => {
  const storage = (await openStorage(context))();
  const calls = [];
  const commits = [];
  const capability = {
    name: 'lookup',
    description: 'Read one record',
    inputSchema: { type: 'string' },
    parse(input) {
      if (typeof input !== 'string') throw new Error('Expected a key');
      return input;
    },
    authorize: ({ scope }, input) => scope === 'project-a' && input === 'one',
    invoke(_context, value) {
      calls.push(value);
      return 'available';
    },
    parseResult(value) {
      assert.equal(typeof value, 'string');
      return value;
    },
  };
  const source = {
    name: 'inbox',
    scan: async () => [batch('one')],
    commit: async (work) => {
      commits.push(work);
      return 'committed';
    },
  };
  const setup = options(storage, {
    source,
    definition: { ...definition, capabilities: ['lookup'] },
    capabilities: new CapabilityRegistry([capability]),
    runtime: {
      async run(work) {
        assert.deepEqual(work.capabilities.map(({ name }) => name), ['lookup']);
        await assert.rejects(work.invoke('unregistered', 'one'), /unavailable/);
        await assert.rejects(work.invoke('lookup', 42), /Expected a key/);
        await assert.rejects(work.invoke('lookup', 'elsewhere'), /denied/);
        return { kind: 'ready', result: await work.invoke('lookup', 'one') };
      },
    },
  });
  const root = new Context();
  const fiber = root.use(runnerPlugin, setup);
  context.after(() => fiber.dispose());
  await fiber;
  const runner = root.assistantRunner;
  const [run] = await runner.runOnce();
  assert.equal(run.state, 'committed');
  assert.deepEqual(calls, ['one']);
  assert.equal(commits[0].operationId, run.id);
  assert.equal(commits[0].result, 'available');
  assert.deepEqual(await runner.runOnce(), []);
  await fiber.dispose();
  await assert.rejects(runner.runOnce(), /stopped/);
});

test('an overlapping claim is excluded and its stale result causes no write', async (context) => {
  const open = await openStorage(context);
  let release;
  let started;
  const gate = new Promise((resolve) => { release = resolve; });
  const ready = new Promise((resolve) => { started = resolve; });
  let sourceVersion = '1';
  const writes = [];
  const source = {
    name: 'inbox',
    scan: async () => [batch('one', sourceVersion)],
    async commit({ batch: saved, result }) {
      if (saved.inputs[0].version !== sourceVersion) return 'stale';
      writes.push(result);
      return 'committed';
    },
  };
  const runtime = { async run() {
    started();
    await gate;
    return { kind: 'ready', result: 'result' };
  } };
  const a = new AgentRunner(options(open(), { source, runtime }));
  const b = new AgentRunner(options(open(), { source }));
  const first = a.runOnce();
  await ready;
  try {
    sourceVersion = '2';
    assert.deepEqual(await b.runOnce(), []);
  } finally {
    release();
  }
  assert.equal((await first)[0].state, 'stale');
  assert.deepEqual(writes, []);
  assert.equal((await b.runOnce())[0].state, 'committed');
  assert.equal(writes.length, 1);
});

test('a restarted runner accepts only the exact input request and can continue unrelated work', async (context) => {
  const open = await openStorage(context);
  const runtime = { async run({ batch: item, reply }) {
    if (item.data === 'one' && !reply) return { kind: 'waiting', question: 'Choose a color', choices: ['green'] };
    return { kind: 'ready', result: reply?.value ?? 'unrelated' };
  } };
  const source = {
    name: 'inbox',
    scan: async () => [batch('one'), batch('two')],
    commit: async () => 'committed',
  };
  const previous = open();
  const first = new AgentRunner(options(previous, { source, runtime }));
  const [waiting, unrelated] = await first.runOnce();
  assert.equal(waiting.state, 'waiting');
  assert.equal(unrelated.state, 'committed');
  previous.close();

  const restarted = new AgentRunner(options(open(), { source, runtime }));
  const other = new AgentRunner(options(open(), { source, runtime, scope: 'project-b' }));
  await restarted.recover();
  const reply = { runId: waiting.id, requestId: waiting.request.id, value: 'green' };
  assert.equal(await other.answer(reply), false);
  assert.equal(await restarted.answer({ ...reply, requestId: 'old' }), false);
  assert.equal(await restarted.answer({ ...reply, value: 'red' }), false);
  assert.equal(await restarted.answer(reply), true);
  assert.equal(await restarted.answer(reply), false);
  const [finished] = await restarted.runOnce();
  assert.equal(finished.id, waiting.id);
  assert.equal(finished.state, 'committed');
  assert.equal(finished.result, 'green');
});

test('an ambiguous commit is replayed with its original operation ID', async (context) => {
  const open = await openStorage(context);
  const receipts = new Set();
  const attempts = [];
  let applications = 0;
  let runtimeCalls = 0;
  const source = {
    name: 'inbox',
    scan: async () => receipts.size ? [] : [batch('one')],
    async commit({ operationId }) {
      attempts.push(operationId);
      if (receipts.has(operationId)) return 'committed';
      receipts.add(operationId);
      applications++;
      throw new Error('Lost acknowledgement');
    },
  };
  const runtime = { async run() {
    runtimeCalls++;
    return { kind: 'ready', result: 'apply once' };
  } };
  const previous = open();
  const a = new AgentRunner(options(previous, { source, runtime }));
  const [prepared] = await a.runOnce();
  assert.equal(prepared.state, 'prepared');
  previous.close();
  const b = new AgentRunner(options(open(), { source, runtime }));
  await b.recover();
  const [committed] = await b.runOnce();
  assert.equal(committed.state, 'committed');
  assert.deepEqual(attempts, [prepared.id, prepared.id]);
  assert.equal(applications, 1);
  assert.equal(runtimeCalls, 1);
});

test('disposing the Cordis owner saves interrupted work for the next runner', async (context) => {
  const open = await openStorage(context);
  let started;
  const ready = new Promise((resolve) => { started = resolve; });
  const root = new Context();
  const fiber = root.use(runnerPlugin, options(open(), {
    runtime: { async run({ signal }) {
      started();
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    } },
  }));
  context.after(() => fiber.dispose());
  await fiber;
  const active = root.assistantRunner.runOnce();
  await ready;
  await fiber.dispose();
  const [interrupted] = await active;
  assert.equal(interrupted.state, 'queued');
  const subsequent = new AgentRunner(options(open()));
  const [recovered] = await subsequent.runOnce();
  assert.equal(recovered.id, interrupted.id);
  assert.equal(recovered.state, 'committed');
});
