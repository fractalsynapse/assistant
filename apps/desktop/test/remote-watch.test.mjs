import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { WatchMonitor } from '../dist/plugins/watch/src/monitor.js';
import { WatchStore } from '../dist/plugins/watch/src/store.js';
import { watchKey } from '../dist/plugins/watch/src/contracts.js';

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

test('watching current resolves one scope and stores only its exact selected receipt', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-current-watch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'watches.sqlite');
  const probes = [];
  const watched = [];
  let selected = arc.id;
  let hold = false;
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  const adapters = new Map([
    [arc.connection, {
      source: 'ArcNexus', scope: arc.scope,
      async current() { probes.push(arc.scope); return selected; },
      async read(id) { watched.push(id); return { label: 'Build', state: 'running' }; },
    }],
    ['operator-b', {
      source: 'ArcNexus', scope: 'project-b',
      async current(signal) {
        probes.push('project-b');
        if (hold) {
          started.resolve(signal);
          return pending.promise;
        }
      },
      async read() { assert.fail('An unselected scope was watched'); },
    }],
  ]);
  const monitor = new WatchMonitor(new WatchStore(path), adapters);
  t.after(() => monitor.close());
  await monitor.resume();
  assert.deepEqual(await monitor.watchCurrent('ArcNexus'), { outcome: 'ambiguous' });
  const duplicate = adapters.get(arc.connection);
  adapters.set('another-operator-a', duplicate);
  assert.deepEqual(await monitor.watchCurrent('ArcNexus', arc.scope), { outcome: 'ambiguous' });
  adapters.delete('another-operator-a');
  assert.deepEqual(await monitor.watchCurrent('ArcNexus', 'incorrect'), { outcome: 'no-connection' });
  assert.deepEqual(probes, []);
  assert.deepEqual(await monitor.watchCurrent('ArcNexus', 'project-b'), { outcome: 'no-workflow' });
  assert.deepEqual(await monitor.watchCurrent('ArcNexus', 'PROJECT-A'), { outcome: 'added', scope: arc.scope });
  assert.deepEqual(await monitor.watchCurrent('ArcNexus', arc.scope), { outcome: 'already-watching', scope: arc.scope });
  assert.deepEqual(monitor.list().map(({ identity }) => identity), [arc]);
  hold = true;
  const lookup = monitor.watchCurrent('ArcNexus', 'project-b');
  const signal = await started.promise;
  monitor.pause();
  assert.equal(signal.aborted, true);
  pending.resolve('other-receipt');
  assert.deepEqual(await lookup, { outcome: 'unavailable' });
  monitor.close();

  selected = 'new-current';
  const restored = new WatchMonitor(new WatchStore(path), adapters);
  t.after(() => restored.close());
  await restored.resume();
  assert.deepEqual(restored.list().map(({ identity }) => identity), [arc]);
  assert.ok(watched.length > 0 && watched.every((id) => id === arc.id));
  assert.deepEqual(probes, ['project-b', arc.scope, arc.scope, 'project-b']);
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
  assert.equal(monitor.list()[0].status, 'paused');
  assert.equal(old.signal.aborted, true);
  const pausedAt = count;
  await delay(25);
  assert.equal(count, pausedAt);
  block = false;
  await monitor.resume();
  old.resolve({ label: 'Wrong', state: 'failed' });
  assert.equal(monitor.list()[0].label, 'Build');
  assert.equal(monitor.list()[0].status, 'running');
  assert.equal(monitor.notice, undefined);
});

test('receipt hints reconcile on their own and reconnect after the feed drops', async (t) => {
  const sessions = [];
  let state = { label: 'Build', state: 'running' };
  let arcReads = 0;
  let platReads = 0;
  const adapters = new Map([
    [arc.connection, { source: 'ArcNexus', scope: arc.scope,
      async read() { arcReads++; return state; },
      follow(id, hint, signal) {
        assert.equal(id, arc.id);
        return new Promise((close) => {
          signal.addEventListener('abort', close, { once: true });
          sessions.push({ hint, close, signal });
        });
      },
    }],
    [plat.connection, { source: 'Platfolio', scope: plat.scope,
      async read() { platReads++; return { label: 'Support', state: 'running' }; },
    }],
  ]);
  const monitor = new WatchMonitor(new WatchStore(':memory:'), adapters, { cadenceMs: 60_000, reconnectMs: 5 });
  t.after(() => monitor.close());
  monitor.add(arc);
  monitor.add(plat);
  await monitor.resume();
  assert.equal(sessions.length, 1);
  state = { label: 'Build', state: 'waiting', request: { id: 'gate', kind: 'question', text: 'Which region?' } };
  sessions[0].hint();
  await waitFor(() => monitor.notice?.kind === 'question');
  sessions[0].close();
  await waitFor(() => sessions.length === 2);
  assert.ok(arcReads >= 3);
  assert.equal(platReads, 1);
  state = { label: 'Build', state: 'completed' };
  sessions[1].hint();
  await waitFor(() => sessions[1].signal.aborted);
  assert.equal(monitor.notice?.kind, 'completed');
  await delay(25);
  assert.equal(sessions.length, 2);
});

test('the timeline resumes only the exact execution and ignores older cursors after restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-timeline-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'watches.sqlite');
  let execution = 'one';
  const sessions = [];
  const adapter = { source: 'ArcNexus', scope: arc.scope,
    async read() { return { label: 'Build', state: 'running', execution }; },
    timeline(id, after, observe, signal) {
      sessions.push({ id, after, observe, signal });
      return new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    },
  };
  const adapters = new Map([[arc.connection, adapter]]);
  const first = new WatchMonitor(new WatchStore(path), adapters);
  t.after(() => first.close());
  first.add(arc);
  await first.resume();
  assert.equal(sessions[0].after, undefined);
  sessions[0].observe({ sequence: '10', cursor: 'latest' });
  sessions[0].observe({ sequence: '9', cursor: 'older' });
  first.close();
  assert.equal(sessions[0].signal.aborted, true);
  const recovered = new WatchMonitor(new WatchStore(path), adapters);
  t.after(() => recovered.close());
  await recovered.resume();
  assert.equal(sessions[1].id, 'one');
  assert.equal(sessions[1].after, 'latest');
  execution = 'two';
  await recovered.reconcile();
  assert.equal(sessions[1].signal.aborted, true);
  assert.equal(sessions[2].id, 'two');
  assert.equal(sessions[2].after, undefined);
  assert.equal(recovered.notice, undefined);
});

test('a delayed reply response cannot reopen a completed timeline', async (t) => {
  const response = Promise.withResolvers();
  const submitted = Promise.withResolvers();
  const timelines = [];
  let reads = 0;
  let state = { label: 'Build', state: 'waiting', execution: 'execution',
    request: { id: 'gate', kind: 'question', text: 'Which region?' } };
  const adapter = {
    source: 'ArcNexus', scope: arc.scope,
    async read() { reads++; return state; },
    async answer() { submitted.resolve(); return response.promise; },
    timeline(id, _after, _observe, signal) {
      timelines.push({ id, signal });
      return new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    },
  };
  const monitor = new WatchMonitor(new WatchStore(':memory:'), new Map([[arc.connection, adapter]]));
  t.after(() => monitor.close());
  monitor.add(arc);
  await monitor.resume();
  const answer = monitor.answer(monitor.reply.token, 'east');
  await submitted.promise;
  state = { label: 'Completed build', state: 'completed' };
  await monitor.reconcile();
  assert.equal(timelines[0].signal.aborted, true);
  assert.equal(monitor.notice, undefined);

  response.resolve({ label: 'Build', state: 'running', execution: 'execution' });
  assert.equal(await answer, 'queued');
  assert.deepEqual(timelines.map(({ id }) => id), ['execution']);
  assert.equal(monitor.list()[0].label, 'Completed build');
  assert.equal(monitor.notice.kind, 'completed');
  assert.equal(monitor.acknowledge(monitor.notice.key), true);
  await monitor.reconcile();
  assert.equal(reads, 3);
  assert.equal(monitor.notice, undefined);
});

test('restart reports an interrupted ArcNexus reply as uncertain after a gate change', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-recover-arc-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'watch.sqlite');
  const saved = new WatchStore(path);
  saved.add(arc);
  const operation = saved.reserveReply(watchKey(arc), 'original');
  saved.close();
  const adapter = {
    source: 'ArcNexus', scope: arc.scope,
    async read() {
      return { label: 'Build', state: 'waiting', request: { id: 'replacement', kind: 'question', text: 'What next?' },
        replyReceipts: [{ request: 'replacement', operation }] };
    },
    async answer() { assert.fail('Recovery resubmitted a reply'); },
  };
  const monitor = new WatchMonitor(new WatchStore(path), new Map([[arc.connection, adapter]]));
  t.after(() => monitor.close());
  await monitor.resume();
  assert.equal(monitor.notice.kind, 'reply-uncertain-moved');
  assert.equal(monitor.acknowledge(monitor.notice.key), true);
  assert.match(monitor.notice.text, /What next/);
});

test('a terminal legacy watch recovers a pending reply on startup without routine polling', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-recover-legacy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'watches.sqlite');
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE desktop_watch_replies (
      watch TEXT NOT NULL, gate TEXT NOT NULL, outcome TEXT NOT NULL,
      PRIMARY KEY (watch, gate)
    ) STRICT;
  `);
  legacy.prepare("INSERT INTO desktop_watch_replies VALUES (?, ?, 'pending')").run(watchKey(arc), 'legacy-question');
  legacy.close();
  const store = new WatchStore(path);
  store.add(arc);
  store.finish(watchKey(arc), 'Build', 'completed');
  let reads = 0;
  const adapter = {
    source: 'ArcNexus', scope: arc.scope,
    async read() { reads++; return { label: 'Build', state: 'completed' }; },
  };
  const monitor = new WatchMonitor(store, new Map([[arc.connection, adapter]]));
  t.after(() => monitor.close());
  await monitor.resume();
  assert.equal(monitor.notice.kind, 'reply-uncertain-moved');
  assert.equal(monitor.acknowledge(monitor.notice.key), true);
  assert.equal(monitor.notice.kind, 'completed');
  await monitor.reconcile();
  assert.equal(reads, 1);
});

test('ordinary replies revalidate the exact gate and survive an ambiguous response without replay', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-watch-replies-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'watch.sqlite');
  const gate = (id, kind = 'question') => ({ label: 'Run', state: 'waiting', request: { id, kind, text: 'Which region?' } });
  let state = gate('first');
  const writes = [];
  const connector = { source: 'ArcNexus', scope: arc.scope, async read() { return state; },
    async answer(id, request, text) {
      writes.push({ id, request, text });
      if (request === 'lost') throw new Error('Response lost');
      state = { label: 'Run', state: 'running' };
      if (request === 'accepted-but-lost') throw new Error('Response lost after acceptance');
      return state;
    },
  };
  const adapters = new Map([[arc.connection, connector]]);
  const monitor = new WatchMonitor(new WatchStore(path), adapters);
  t.after(() => monitor.close());
  monitor.add(arc);
  await monitor.resume();
  const old = monitor.reply.token;
  state = { ...state, request: { ...state.request, text: 'Which backup region?' } };
  await monitor.reconcile();
  const edited = monitor.reply.token;
  assert.notEqual(edited, old);
  assert.equal(await monitor.answer(old, 'green'), 'stale');
  state = gate('review', 'review');
  assert.equal(await monitor.answer(edited, 'green'), 'stale');
  assert.equal(monitor.reply, undefined);
  assert.deepEqual(writes, []);

  state = gate('ordinary');
  await monitor.reconcile();
  const exact = monitor.reply.token;
  assert.equal(await monitor.answer(exact, 'green'), 'queued');
  assert.deepEqual(writes, [{ id: arc.id, request: 'ordinary', text: 'green' }]);
  assert.equal(monitor.reply, undefined);

  state = gate('lost');
  await monitor.reconcile();
  const lost = monitor.reply.token;
  assert.equal(await monitor.answer(lost, 'west'), 'uncertain-open');
  monitor.close();

  const resumed = new WatchMonitor(new WatchStore(path), adapters);
  t.after(() => resumed.close());
  await resumed.resume();
  assert.equal(await resumed.answer(lost, 'west'), 'uncertain-open');
  assert.equal(writes.length, 2);

  state = gate('accepted-but-lost');
  await resumed.reconcile();
  const accepted = resumed.reply.token;
  assert.equal(await resumed.answer(accepted, 'west'), 'uncertain-moved');
  assert.equal(await resumed.answer(accepted, 'west'), 'stale');
  assert.equal(writes.length, 3);
});

test('only the latest offered exact question stays selected across restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-watch-offer-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'watch.sqlite');
  const question = (id, text) => ({ label: id, state: 'waiting', request: { id, kind: 'question', text } });
  const first = question('first', 'Which region?');
  let arcState = first;
  const adapter = (scope, read) => ({ source: scope, scope, async read() { return read(); }, answer: assert.fail });
  const adapters = new Map([
    [arc.connection, adapter(arc.scope, () => arcState)],
    [plat.connection, adapter(plat.scope, () => question('second', 'Which color?'))],
  ]);
  function open() {
    const monitor = new WatchMonitor(new WatchStore(path), adapters);
    t.after(() => monitor.close());
    return monitor;
  }

  const monitor = open();
  monitor.add(arc);
  monitor.add(plat);
  await monitor.resume();
  const oldOffer = monitor.reply.token;
  assert.equal(monitor.acknowledge(oldOffer), true);
  arcState = { label: 'First', state: 'running' };
  await monitor.reconcile();
  const lastOffer = monitor.reply.token;
  assert.equal(monitor.acknowledge(lastOffer), true);
  arcState = first;
  await monitor.reconcile();
  assert.equal(monitor.reply.token, oldOffer);
  assert.equal(monitor.acknowledge(lastOffer), false);
  monitor.close();

  const restored = open();
  await restored.resume();
  assert.equal(restored.reply.offered, false);
  assert.equal(restored.notice, undefined);
  assert.equal(restored.acknowledge(oldOffer), true);
  restored.close();

  const repeated = open();
  await repeated.resume();
  assert.equal(repeated.reply.token, oldOffer);
  assert.equal(repeated.reply.offered, true);
  arcState = question('first', 'Which backup region?');
  await repeated.reconcile();
  assert.equal(repeated.reply.offered, false);
  assert.notEqual(repeated.reply.token, oldOffer);
});

async function waitFor(condition) {
  let deadline = Date.now() + 1000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, 'watch did not poll in time');
    await delay(5);
  }
}
