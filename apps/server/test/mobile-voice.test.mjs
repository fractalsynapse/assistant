import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AssistantState, StateConflict } from '../dist/plugins/assistant-server/src/state.js';
import { MobileVoice } from '../dist/plugins/assistant-server/src/mobile-voice.js';
import { SpokenReplies } from '../dist/plugins/assistant-server/src/voice-reply.js';

const recording = { id: 'clip', format: 'mp4', audio: Buffer.alloc(80).toString('base64') };

function fixture(t) {
  const state = new AssistantState({ path: ':memory:', owner: 'owner-passcode', provider: 'provider' });
  t.after(() => state.close());
  state.register({ name: 'fixture', version: '1' });
  const phone = state.session(state.signIn('owner-passcode', 'phone'));
  const desktop = state.session(state.signIn('owner-passcode', 'desktop'));
  const contexts = [];
  let heard = '';
  const transcribe = async () => heard;
  const render = async (request) => {
    contexts.push(request);
    return { text: request.repeat ? request.text : 'Fixture reply', audio: 'wav' };
  };
  return { state, mobile: new MobileVoice(state, transcribe, render), replies: new SpokenReplies(state, transcribe),
    phone, desktop, contexts, hear(value) { heard = value; } };
}

test('ordinary mobile turns retain context, while explicit delegation queues phone-routed work', async (t) => {
  const setup = fixture(t);
  const { state, mobile, phone, contexts } = setup;
  setup.hear('Call the experiment Harbor.');
  assert.equal((await mobile.talk(phone, recording, new AbortController().signal)).outcome, 'conversation');
  setup.hear('What is the experiment called?');
  await mobile.talk(phone, { ...recording, id: 'follow-up' }, new AbortController().signal);
  assert.match(contexts.at(-1).recall, /Harbor/);
  assert.deepEqual(state.work(), []);
  setup.hear('Ask Codex to say ready.');
  const input = { ...recording, id: 'mobile-task' };
  assert.equal((await mobile.talk(phone, input, new AbortController().signal)).outcome, 'queued');
  await mobile.talk(phone, input, new AbortController().signal);
  assert.equal(state.work().length, 1);
  assert.equal(state.work()[0].text, 'say ready.');
  assert.equal(state.speechTarget('mobile-task'), phone);
});

test('an exact native answer takes over spoken updates without moving an already accepted answer', async (t) => {
  const setup = fixture(t);
  const { state, mobile, replies, phone, desktop } = setup;
  state.submit({ id: 'colors', text: 'Choose a color' });
  state.receive({ id: 'waiting', task: { id: 'colors', title: 'Choose a color', revision: 1,
    status: 'waiting', question: { id: 'color', text: 'Which color?' } } });
  const input = { ...recording, playHere: true, taskId: 'colors', questionId: 'color', revision: 1 };
  setup.hear('green');
  await assert.rejects(replies.send({ ...input, revision: 0 }, new AbortController().signal, phone), StateConflict);
  assert.equal(state.speechTarget('colors'), undefined);
  await replies.send(input, new AbortController().signal, phone);
  await replies.send(input, new AbortController().signal, desktop);
  assert.equal(state.speechTarget('colors'), phone);
  state.receive({ id: 'running', task: { id: 'colors', title: 'Choose a color', revision: 2, status: 'running' } });
  state.receive({ id: 'completed', task: { id: 'colors', title: 'Choose a color', revision: 3, status: 'completed', result: 'You chose green.' } });
  const notice = { taskId: 'colors', revision: 3 };
  await assert.rejects(mobile.notice(desktop, notice, new AbortController().signal), StateConflict);
  await assert.rejects(mobile.notice(phone, { ...notice, revision: 2 }, new AbortController().signal), StateConflict);
  assert.equal((await mobile.notice(phone, notice, new AbortController().signal)).text, 'You chose green.');
  state.revoke(phone);
  assert.equal(state.speechTarget('colors'), undefined);
});

test('a routed notice is private to the paired device at both voice gateways', async (t) => {
  const { createServer } = await import('node:http');
  const { once } = await import('node:events');
  const { assistantGateway } = await import('../dist/apps/server/src/gateway.js');
  const { VoiceBroker } = await import('../dist/plugins/assistant-server/src/voice-broker.js');
  const setup = fixture(t);
  const { state, mobile, replies } = setup;
  let connected = 0;
  const live = new VoiceBroker(state, { async open() {
    connected++;
    return { sdp: 'fixture-answer', connection: { close() {} } };
  } });
  let origin;
  const server = createServer(assistantGateway(state, { list: () => [] }, () => origin, live, replies, mobile)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  t.after(() => { server.closeAllConnections(); server.close(); live.close(); });
  const token = () => '__Host-assistant=' + state.signIn('owner-passcode', 'test device');
  const phone = token(), desktop = token();
  const request = (path, cookie, input) => fetch(origin + '/v1' + path, {
    ...(input ? { method: 'POST', body: JSON.stringify(input) } : {}),
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
  });
  setup.hear('Ask Codex to ask a question.');
  assert.equal((await request('/voice/talk', undefined, recording)).status, 401);
  assert.equal((await (await request('/voice/talk', phone, recording)).json()).outcome, 'queued');
  const notice = { taskId: recording.id, revision: 1 };
  state.receive({ id: 'question-event', task: { id: recording.id, revision: 1, title: 'ask a question.',
    status: 'waiting', question: { id: 'first', text: 'Which color?' } } });
  const view = await (await request('/snapshot', phone)).json();
  assert.equal(view.mobileVoice, true);
  assert.equal(view.speechTargets[recording.id], view.sessionId);
  assert.equal((await request('/voice/notice', desktop, notice)).status, 409);
  assert.equal((await request('/voice/open', desktop, { mode: 'announce', notice, sdp: 'fixture-offer' })).status, 409);
  assert.equal(connected, 0);
  assert.equal((await request('/voice/notice', phone, { ...notice, revision: 0 })).status, 409);
  assert.deepEqual(await (await request('/voice/notice', phone, notice)).json(), { text: 'Which color?', audio: 'wav' });
});
