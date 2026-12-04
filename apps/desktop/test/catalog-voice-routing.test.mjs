import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { test } from 'node:test';
import { CatalogVoiceRouter } from '../dist/plugins/desktop/src/catalog-voice-router.js';
import { VoiceController } from '../dist/plugins/desktop/src/voice-controller.js';

const target = { service: 'reviews', tool: 'list_waiting_reviews' };
const tools = [{ ...target, description: 'List reviews assigned to the current account.', instructions: 'Review queue.' }];

test('the voice gateway routes a catalog lookup without a Live delegation and confirms implied requests', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  const speech = [];
  const memory = [];
  let capture;
  let question;
  let discoveries = 0;
  const router = new CatalogVoiceRouter(async () => { discoveries++; return tools; }, async (text, catalog) => {
    assert.deepEqual(catalog, tools);
    if (text.includes('waiting')) return { kind: 'lookup', match: 0 };
    if (text.includes('failed')) return { kind: 'lookup', match: 0 };
    return { kind: 'conversation', match: -1 };
  });
  const controller = new VoiceController({
    get question() { return question; }, list: () => [],
    start(text, scope) { calls.push([text, scope]); return 'id'; },
    answer(token, text) { calls.push([token, text]); question = undefined; return true; },
  }, {
    handlesConversation: true, async prepare() {}, hold() {}, feed() {}, interrupt() {}, async close() {},
    rememberConversation: (text) => memory.push(text),
    async speak(text, current) { if (!current || current()) { assert.equal(capture, undefined); speech.push(text); } },
  }, { capture(receive) { capture = receive; return () => { capture = undefined; }; } }, {
    enabled: () => true, microphone() {}, failure(error) { assert.fail(error); },
  }, undefined, router);
  t.after(() => controller.pause());
  const frame = Buffer.alloc(1920);
  for (let i = 0; i < 960; i++) frame.writeInt16LE(Math.round(6000 * Math.sin(i / 8)), i * 2);
  async function say(text) {
    controller.press();
    capture(frame);
    controller.transcript(text, 'delta');
    controller.release();
    await Promise.resolve();
    t.mock.timers.tick(1000);
    await flush();
  }

  await say('How are you?');
  assert.deepEqual(calls, []);
  assert.deepEqual(memory, ['How are you?']);
  await say('What is waiting for my review?');
  assert.deepEqual(calls, [['What is waiting for my review?', target]]);
  await say('The build failed again.');
  assert.equal(calls.length, 1);
  assert.match(speech.at(-1), /would you like me to check/i);
  await say('Yes.');
  assert.deepEqual(calls[1], ['The build failed again.', target]);
  assert.equal(discoveries, 1);

  question = { token: 'question-token', text: 'Which color?', choices: [] };
  await say('Green.');
  assert.deepEqual(calls[2], ['question-token', 'Green.']);
  await say('The build failed again.');
  router.invalidate();
  await say('Yes.');
  assert.equal(calls.length, 3);
});

test('new input cancels stale routing decisions, and unknown catalog choices remain conversational', async () => {
  const pending = Promise.withResolvers();
  const classifyStarted = Promise.withResolvers();
  const router = new CatalogVoiceRouter(async () => tools, async () => {
    classifyStarted.resolve();
    return pending.promise;
  });
  const first = router.route('Show my waiting reviews', () => true);
  await classifyStarted.promise;
  router.cancel();
  pending.resolve({ kind: 'lookup', match: 0 });
  assert.equal((await first).kind, 'stale');
  const unknown = new CatalogVoiceRouter(async () => tools, async () => ({ kind: 'lookup', match: 12 }));
  assert.equal((await unknown.route('show reviews', () => true)).kind, 'conversation');
});
