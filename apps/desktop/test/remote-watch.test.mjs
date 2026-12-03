import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { WatchMonitor } from '../dist/plugins/watch/src/monitor.js';
import { WatchStore } from '../dist/plugins/watch/src/store.js';

const arc = { connection: 'operator-a', scope: 'project-a', id: 'one' };
const plat = { connection: 'reporter-b', scope: 'site-b', id: 'one' };

test('scoped watches recover and deduplicate durable notices across restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-watch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reads = [];
  let arcState = { label: 'Build', state: 'running' };
  let platAvailable = false;
  const adapters = new Map([
    [arc.connection, { source: 'ArcNexus', scope: arc.scope, async read(id) {
      reads.push(['arc', id]);
      return arcState;
    } }],
    [plat.connection, { source: 'Platfolio', scope: plat.scope, async read(id) {
      reads.push(['plat', id]);
      if (!platAvailable) throw new Error('Expired');
      return { label: 'Support', state: 'running' };
    } }],
  ]);
  const path = join(dir, 'watches.sqlite');
  const initial = new WatchMonitor(new WatchStore(path), adapters);
  assert.equal(initial.add(arc), true);
  assert.equal(initial.add(arc), false);
  assert.equal(initial.add(plat), true);
  assert.throws(() => initial.add({ ...arc, scope: plat.scope }), /scope/);
  await initial.resume();
  assert.deepEqual(initial.list().map(({ status }) => status), ['running', 'unavailable']);
  assert.equal(initial.notice, undefined);
  arcState = { label: 'Build', state: 'waiting', request: { id: 'gate-1', kind: 'question', text: 'Which region?' } };
  await initial.reconcile();
  assert.equal(initial.notice.source, 'ArcNexus');
  assert.equal(initial.notice.kind, 'question');
  assert.ok(initial.acknowledge(initial.notice.key));
  await initial.close();

  const recovered = new WatchMonitor(new WatchStore(path), adapters);
  t.after(() => recovered.close());
  platAvailable = true;
  await recovered.resume();
  assert.equal(recovered.notice, undefined);
  assert.deepEqual(recovered.list().map(({ status }) => status), ['waiting', 'running']);
  arcState = { label: 'Build', state: 'completed' };
  await recovered.reconcile();
  const completion = recovered.notice;
  assert.equal(completion.kind, 'completed');
  assert.ok(recovered.acknowledge(completion.key));
  reads.length = 0;
  await recovered.reconcile();
  assert.deepEqual(reads, [['plat', 'one']]);
  assert.equal(recovered.notice, undefined);
});

test('periodic reads pause, abort stale requests and resume with a fresh read', async (t) => {
  let count = 0;
  let pending;
  let block = false;
  const adapter = {
    source: 'ArcNexus', scope: arc.scope,
    async read(_id, signal) {
      count++;
      if (block) return new Promise((resolve) => { pending = { resolve, signal }; });
      return { label: 'Build', state: 'running' };
    },
  };
  const monitor = new WatchMonitor(new WatchStore(':memory:'), new Map([[arc.connection, adapter]]), { cadenceMs: 10 });
  t.after(() => monitor.close());
  monitor.add(arc);
  await monitor.resume();
  await waitFor(() => count > 1);
  block = true;
  await waitFor(() => pending);
  const old = pending;
  monitor.pause();
  assert.equal(old.signal.aborted, true);
  const pausedAt = count;
  await delay(25);
  assert.equal(count, pausedAt);
  block = false;
  await monitor.resume();
  old.resolve({ label: 'Wrong', state: 'failed' });
  assert.equal(monitor.list()[0].label, 'Build');
  assert.equal(monitor.notice, undefined);
});

async function waitFor(condition) {
  let deadline = Date.now() + 1000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, 'watch did not poll in time');
    await delay(5);
  }
}
