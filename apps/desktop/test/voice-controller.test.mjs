import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { MouseGate } from '../dist/plugins/desktop/src/mouse.js';
import { VoiceController } from '../dist/plugins/desktop/src/voice-controller.js';

function record(type, code, value) {
  const data = Buffer.alloc(24);
  data.writeUInt16LE(type, 16);
  data.writeUInt16LE(code, 18);
  data.writeInt32LE(value, 20);
  return data;
}

test('side-button codes are gated and lost mouse events release capture', () => {
  const held = [];
  const gate = new MouseGate(() => 'side', (state) => held.push(state));
  gate.receive(record(1, 0x110, 1));
  gate.receive(record(1, 0x111, 1));
  const down = record(1, 0x113, 1);
  gate.receive(down.subarray(0, 9));
  gate.receive(down.subarray(9));
  gate.receive(record(0, 3, 0));
  gate.receive(down);
  gate.receive(record(0, 0, 0));
  gate.receive(down);
  gate.receive(record(1, 0x113, 0));
  assert.deepEqual(held, [true, false, true, false]);
});

test('speech interrupts playback and a reply binds to the question heard at press time', async () => {
  const answers = [];
  const question = { token: 'exact-question', taskId: 'one', text: 'Which color?', choices: ['green'] };
  const tasks = {
    question,
    list: () => [],
    answer(token, answer) { answers.push({ token, answer }); return token === this.question.token; },
    start() { return 'new'; },
  };
  const holds = [];
  const spoken = [];
  let pcm;
  let stops = 0;
  let interrupts = 0;
  const controller = new VoiceController(tasks, {
    prepare: async () => {},
    hold(value) { holds.push(value); },
    feed() {},
    speak: async (text, current) => { if (!current || current()) spoken.push(text); },
    interrupt() { interrupts++; },
    close: async () => {},
  }, {
    capture(receive) { pcm = receive; return () => { stops++; }; },
    play() {},
    interrupt() {},
  }, {
    enabled: () => true,
    greeting: () => false,
    microphone: () => {},
    failure: (error) => { throw error; },
  });
  controller.taskChanged();
  assert.match(spoken[0], /Which color/);
  controller.press();
  pcm(Buffer.from([0, 10, 0, 10, 0, 10, 0, 10, 0, 10, 0, 10, 0, 10, 0, 10]));
  assert.equal(interrupts, 1);
  tasks.question = { ...question, token: 'replacement' };
  controller.transcript('green', true);
  controller.release();
  assert.equal(stops, 1);
  await delay(850);
  assert.deepEqual(answers, [{ token: 'exact-question', answer: 'green' }]);
  assert.match(spoken[1], /no longer current/);
  assert.deepEqual(holds, [true, false]);
  await controller.pause();
});

test('a remote action is announced once with capture closed', async () => {
  let notice;
  const spoken = [];
  const watches = {
    get notice() { return notice; },
    list: () => [],
    acknowledge(key) { assert.equal(key, notice.key); notice = undefined; return true; },
  };
  const controller = new VoiceController({ list: () => [] }, {
    speak: async (text, current) => { if (current()) spoken.push(text); },
  }, { capture() { assert.fail('A watch opened the microphone'); } }, {
    enabled: () => true,
    failure: (error) => { throw error; },
  }, watches);
  controller.taskChanged();
  assert.deepEqual(spoken, []);
  notice = { key: 'event', source: 'Platfolio', label: 'Support report ab12', kind: 'question' };
  controller.taskChanged();
  await delay(0);
  controller.taskChanged();
  assert.deepEqual(spoken, ['Platfolio Support report ab12 needs your input. Open the platform to reply.']);
});

test('a spoken remote reply names its intent and retains the offered gate at button press', async () => {
  const spoken = [];
  const answers = [];
  const reply = { token: 'watch:one', source: 'ArcNexus', text: 'Which region?' };
  let notice = { key: 'event', source: 'ArcNexus', label: 'Run ab12', kind: 'question', text: reply.text, replyToken: reply.token };
  const watches = {
    reply,
    get notice() { return notice; },
    list: () => [],
    acknowledge() { notice = undefined; return true; },
    async answer(token, text) { answers.push([token, text]); return 'queued'; },
  };
  const controller = new VoiceController({ list: () => [] }, {
    prepare: async () => {}, hold() {},
    speak: async (text, current) => { if (!current || current()) spoken.push(text); },
  }, { capture: () => () => {} }, {
    enabled: () => true, greeting: () => false, microphone() {}, failure: (error) => { throw error; },
  }, watches);
  controller.taskChanged();
  await delay(0);
  assert.match(spoken[0], /Which region/);
  controller.press();
  controller.transcript('answer west', true);
  controller.release();
  await delay(800);
  assert.deepEqual(answers, [['watch:one', 'west']]);
  assert.match(spoken[1], /queued your reply/);

  controller.press();
  watches.reply = { ...reply, token: 'watch:replacement' };
  controller.transcript('answer east', true);
  controller.release();
  await delay(800);
  assert.equal(answers.length, 1);
  assert.match(spoken[2], /no longer current/);
});

test('an explicit handoff opens the exact review captured by the side-button gesture', async () => {
  const opened = [];
  const watches = {
    review: { token: 'review:one', source: 'ArcNexus' },
    list: () => [],
    async reviewLink(token) {
      if (token === this.review.token) return 'https://app.arc.example/architect/?project=blue&receipt=' + token.split(':')[1];
    },
  };
  const controller = new VoiceController({ list: () => [] }, {
    prepare: async () => {}, hold() {}, speak: async () => {},
  }, { capture: () => () => {} }, {
    enabled: () => true, greeting: () => false, microphone() {}, failure: (error) => { throw error; },
    async openReview(url) { opened.push(url); },
  }, watches);
  controller.press();
  controller.transcript('open the review', true);
  watches.review = { token: 'review:new', source: 'ArcNexus' };
  controller.release();
  await delay(800);
  assert.deepEqual(opened, []);
  controller.press();
  controller.transcript('open the review', true);
  controller.release();
  await delay(800);
  assert.deepEqual(opened, ['https://app.arc.example/architect/?project=blue&receipt=new']);
});
