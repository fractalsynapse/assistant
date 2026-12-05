import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AssistantState } from '../dist/plugins/assistant-server/src/state.js';
import { VoiceBroker } from '../dist/plugins/assistant-server/src/voice-broker.js';

test('device-scoped voice answers share the text precondition and carry one transcript to the provider', async (t) => {
  const state = new AssistantState({ path: ':memory:', owner: 'owner-fixture', provider: 'provider-fixture' });
  let closed = 0;
  const spoken = [];
  const broker = new VoiceBroker(state, {
    async open(offer) {
      return { sdp: offer.sdp, connection: { text: 'green', close() { closed++; }, announce(text) { spoken.push(text); } } };
    },
  });
  t.after(() => { broker.close(); state.close(); });
  state.register({ name: 'Workstation', version: '2' });
  state.submit({ id: 'colors', text: 'Ask which color' });
  state.receive({ id: 'waiting', task: {
    id: 'colors', title: 'Ask which color', status: 'waiting', revision: 1,
    question: { id: 'select', text: 'Which color?' },
  } });
  const question = { taskId: 'colors', questionId: 'select', revision: 1 };
  await assert.rejects(broker.open('phone', { sdp: 'offer', mode: 'answer', question: { ...question, revision: 0 } }), /question changed/);
  const desktop = await broker.open('desktop', { sdp: 'offer', mode: 'announce', notice: { taskId: 'colors', revision: 1 } });
  broker.speak('desktop', desktop.id);
  assert.match(spoken[0], /Which color\?/);
  const first = await broker.open('phone', { sdp: 'offer', mode: 'answer', question });
  assert.throws(() => broker.finish('desktop', first.id), /Voice session not found/);
  broker.cancel('desktop', first.id);
  assert.equal(closed, 0);
  const result = broker.finish('phone', first.id);
  assert.equal(result, broker.finish('phone', first.id));
  assert.deepEqual(await result, { outcome: 'answered' });
  assert.deepEqual(state.work()[0].answer, { ...question, id: first.id, text: 'green' });
  assert.throws(() => state.answer({ ...question, id: 'elsewhere', text: 'blue' }), /already has an answer/);
  broker.cancel('phone', first.id);
  broker.revoke('desktop');
  assert.equal(closed, 2);
});

test('explicit vocal delegation queues one text task and cancellation discards unsubmitted speech', async (t) => {
  const state = new AssistantState({ path: ':memory:', owner: 'owner-fixture', provider: 'provider-fixture' });
  const broker = new VoiceBroker(state, {
    async open() { return { sdp: 'answer', connection: { text: 'Ask Codex to say ready.', close() {} } }; },
  });
  t.after(() => { broker.close(); state.close(); });
  state.register({ name: 'Workstation', version: '2' });
  const cancelled = await broker.open('desktop', { sdp: 'offer', mode: 'talk' });
  broker.cancel('desktop', cancelled.id);
  assert.throws(() => broker.finish('desktop', cancelled.id), /Voice session not found/);
  assert.deepEqual(state.work(), []);
  const active = await broker.open('desktop', { sdp: 'offer', mode: 'talk' });
  assert.deepEqual(await broker.finish('desktop', active.id), { outcome: 'queued' });
  assert.equal(state.work()[0].task.id, active.id);
  assert.equal(state.work()[0].text, 'say ready.');
});

test('an ordinary exchange is recalled on another device when shared memory is enabled', async (t) => {
  const state = new AssistantState({ path: ':memory:', owner: 'owner-fixture', provider: 'provider-fixture' });
  let recall;
  const memories = [];
  const memory = { get recall() { return memories.at(-1)?.summary; }, async remember(exchange) {
    memories.push({ summary: exchange.user + ' ' + exchange.assistant });
  } };
  const broker = new VoiceBroker(state, {
    async open(_offer, _profile, _signal, history) {
      recall = history;
      return { sdp: 'answer', connection: { text: 'What causes tides?', reply: 'Gravity.', close() {} } };
    },
  }, memory);
  t.after(() => { broker.close(); state.close(); });
  const desktop = await broker.open('desktop', { sdp: 'offer', mode: 'talk' });
  assert.deepEqual(await broker.finish('desktop', desktop.id), { outcome: 'conversation' });
  broker.cancel('desktop', desktop.id);
  await broker.open('phone', { sdp: 'offer', mode: 'talk' });
  assert.equal(recall, 'What causes tides? Gravity.');
  state.update({ ...state.profile, memoryEnabled: false });
  await broker.open('other', { sdp: 'offer', mode: 'talk' });
  assert.equal(recall, undefined);
});
