import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { ShortcutGate } from '../dist/plugins/desktop/src/shortcut.js';
import { VoiceController } from '../dist/plugins/desktop/src/voice-controller.js';

function pcmFrame(sample) {
  const frame = Buffer.alloc(1920);
  for (let index = 0; index < 960; index++) frame.writeInt16LE(Math.round(sample(index)), index * 2);
  return frame;
}

const speechFrame = () => pcmFrame((index) => 6000 * Math.sin(2 * Math.PI * 900 * index / 48000));

test('the shortcut gate deduplicates activations and releases capture when the session is lost', () => {
  const held = [];
  const gate = new ShortcutGate((state) => held.push(state));
  gate.receive(false);
  gate.receive(true);
  gate.receive(true);
  gate.cancel();
  gate.receive(false);
  gate.receive(true);
  gate.receive(false);
  assert.deepEqual(held, [true, false, true, false]);
});

test('a missing shortcut release cancels capture and blocks repeated activations', async () => {
  const calls = [];
  const gate = new ShortcutGate((held, close) => calls.push([held, close]), 10);
  gate.receive(true);
  await delay(30);
  gate.receive(true);
  assert.deepEqual(calls, [[true, undefined], [false, 'timeout']]);
  gate.receive(false);
  gate.receive(true);
  gate.receive(false);
  assert.deepEqual(calls.slice(2), [[true, undefined], [false, 'released']]);
});

test('an interrupted capture closes the microphone and never dispatches the partial command', async () => {
  const commands = [];
  let captureClosed = false;
  const controller = new VoiceController({ list: () => [], start: (text) => commands.push(text) }, {
    prepare: async () => {}, hold() {}, interrupt() {}, close: async () => {},
  }, { capture: () => () => { captureClosed = true; } }, {
    enabled: () => true, microphone() {}, failure: (error) => { throw error; },
  });
  controller.press();
  controller.transcript('start a task to say ready', 'final');
  controller.release();
  controller.cancelCapture();
  await delay(800);
  assert.equal(captureClosed, true);
  assert.deepEqual(commands, []);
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
    microphone: () => {},
    failure: (error) => { throw error; },
  });
  controller.taskChanged();
  assert.match(spoken[0], /Which color/);
  controller.press();
  pcm(speechFrame());
  assert.equal(interrupts, 1);
  tasks.question = { ...question, token: 'replacement' };
  controller.transcript('green', 'final');
  controller.release();
  assert.equal(stops, 1);
  await delay(850);
  assert.deepEqual(answers, [{ token: 'exact-question', answer: 'green' }]);
  assert.match(spoken[1], /no longer current/);
  assert.deepEqual(holds, [true, false]);
  await controller.pause();
});

test('holding the shortcut stays quiet and speech can still interrupt playback', async () => {
  let capture;
  let interruptions = 0;
  const spoken = [];
  const quiet = [];
  const sent = [];
  const controller = new VoiceController({ list: () => [] }, {
    prepare: async () => {}, hold() {}, feed(frame) { sent.push(frame); },
    speak: async (text, current) => { if (current()) spoken.push(text); },
    interrupt() { interruptions++; }, close: async () => {},
  }, { capture(receive) { capture = receive; return () => {}; } }, {
    enabled: () => true, microphone() {}, failure: (error) => { throw error; },
  });
  controller.press();
  assert.deepEqual(spoken, []);
  for (let frameNumber = 0; frameNumber < 18; frameNumber++) {
    const frame = pcmFrame((index) => {
      const time = (frameNumber * 960 + index) / 48000;
      return 1350 * Math.sin(2 * Math.PI * 77 * time) + 600 * Math.sin(2 * Math.PI * 154 * time);
    });
    quiet.push(frame);
    capture(frame);
  }
  assert.equal(interruptions, 0);
  assert.deepEqual(sent, []);
  const speech = speechFrame();
  capture(speech);
  assert.deepEqual(sent, [...quiet.slice(-12), speech]);
  assert.equal(interruptions, 1);
  const pause = Buffer.alloc(1920);
  capture(pause);
  assert.equal(sent.at(-1), pause);
  await controller.pause();
});

test('a silent tap does not block the next hold while voice connects', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const connection = Promise.withResolvers();
  const commands = [];
  let capture;
  const controller = new VoiceController({ list: () => [], start: (text) => commands.push(text) }, {
    prepare: () => connection.promise, hold() {}, feed() {}, interrupt() {},
    speak: async () => {}, close: async () => {},
  }, { capture(receive) { capture = receive; return () => { capture = undefined; }; } }, {
    enabled: () => true, microphone() {}, failure: (error) => { throw error; },
  });
  const gate = new ShortcutGate((held) => held ? controller.press() : controller.release());
  gate.receive(true);
  capture(Buffer.alloc(1920));
  gate.receive(false);
  assert.equal(capture, undefined);

  gate.receive(true);
  assert.equal(typeof capture, 'function');
  capture(speechFrame());
  controller.transcript('Start a task to say ready', 'final');
  gate.receive(false);
  assert.equal(capture, undefined);
  assert.deepEqual(commands, []);

  connection.resolve();
  await Promise.resolve();
  context.mock.timers.tick(750);
  assert.deepEqual(commands, ['say ready']);
  await controller.pause();
});

test('an exact voice handoff dispatches user words once and a conflicting handoff cannot dispatch', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const commands = [];
  let closes = 0;
  const controller = new VoiceController({ list: () => [], start: (text) => commands.push(text) }, {
    prepare: async () => {}, hold() {}, interrupt() {}, speak: async () => {}, close: async () => { closes++; },
  }, { capture: () => () => {} }, {
    enabled: () => true, microphone() {}, failure: (error) => { throw error; },
  });
  for (const [handoff, final, expected] of [
    [undefined, undefined, []],
    ['Start a task to say something else', undefined, []],
    ['start a task to say ready!', undefined, ['say ready']],
    ['Start a task to say ready', 'Start a task to say ready.', ['say ready', 'say ready.']],
  ]) {
    controller.press();
    controller.transcript('Start a task', 'delta');
    controller.transcript(' to say ready', 'delta');
    controller.release();
    if (handoff) controller.transcript(handoff, 'handoff');
    if (final) controller.transcript(final, 'final');
    await Promise.resolve();
    context.mock.timers.tick(5501);
    await Promise.resolve();
    assert.deepEqual(commands, expected);
  }
  assert.equal(closes, 3);
  await controller.pause();
});

for (const [scenario, prefix, fragment] of [
  ['captured speech without a transcript', '', ''],
  ['a transcript fragment alone', '', 'West'],
  ['an unfinished segment after a final', 'Start a task to say ready', 'West'],
]) {
  test(scenario + ' asks for a repeat with capture closed', async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const closing = Promise.withResolvers();
    const messages = [];
    const answers = [];
    let capturing = false;
    let capture;
    let closes = 0;
    const controller = new VoiceController({
      question: { token: 'current', text: 'Which direction?', choices: [] },
      start() { assert.fail('An unfinished request started a task'); },
      answer(token, text) { answers.push([token, text]); return true; },
    }, {
      prepare: async () => {}, hold() {}, feed() {}, interrupt() {},
      close() { closes++; return closing.promise; },
      async speak(text, current) {
        if (!current()) return;
        assert.equal(capturing, false);
        messages.push(text);
      },
    }, {
      capture(receive) { capture = receive; capturing = true; return () => { capturing = false; }; },
    }, { enabled: () => true, microphone() {}, failure: (error) => { throw error; } });

    controller.press();
    capture(speechFrame());
    if (prefix) controller.transcript(prefix, 'final');
    controller.release();
    await Promise.resolve();
    if (fragment) controller.transcript(fragment, 'delta');
    context.mock.timers.tick(750);
    assert.deepEqual(answers, []);
    assert.equal(closes, 0);
    context.mock.timers.tick(4750);
    assert.equal(closes, 1);
    controller.transcript('West, once the rollout ends', 'final');
    assert.deepEqual(messages, []);
    closing.resolve();
    await Promise.resolve();
    assert.deepEqual(messages, ['I did not catch the full request. Please repeat it.']);
    assert.deepEqual(answers, []);

    controller.press();
    controller.transcript('North', 'delta');
    controller.release();
    await Promise.resolve();
    controller.transcript('North', 'final');
    context.mock.timers.tick(750);
    assert.deepEqual(answers, [['current', 'North']]);
    assert.equal(closes, 1);
  });
}

test('releasing capture waits for queued audio and an interrupted wait never dispatches it', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const commands = [];
  let capturing = false;
  let drain = Promise.withResolvers();
  let closed = 0;
  let capture;
  const controller = new VoiceController({ start: (text) => commands.push(text) }, {
    prepare: async () => {},
    hold(held) { if (!held) return drain.promise; },
    feed() {}, speak: async () => {}, interrupt() {},
    async close() { closed++; },
  }, {
    capture(receive) { capture = receive; capturing = true; return () => { capturing = false; }; },
  }, { enabled: () => true, microphone() {}, failure: (error) => { throw error; } });

  controller.press();
  capture(speechFrame());
  controller.release();
  assert.equal(capturing, false);
  await Promise.resolve();
  controller.transcript('Start a task to say ready', 'final');
  context.mock.timers.tick(6000);
  assert.deepEqual(commands, []);
  drain.resolve();
  await Promise.resolve();
  context.mock.timers.tick(750);
  assert.deepEqual(commands, ['say ready']);

  drain = Promise.withResolvers();
  controller.press();
  capture(speechFrame());
  controller.release();
  controller.transcript('Start a task to say done', 'final');
  controller.cancelCapture();
  assert.equal(capturing, false);
  assert.equal(closed, 1);
  drain.resolve();
  await Promise.resolve();
  context.mock.timers.tick(6000);
  assert.deepEqual(commands, ['say ready']);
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

test('the result of completed local work is spoken with the microphone closed', async () => {
  const spoken = [];
  const controller = new VoiceController({ list: () => [] }, {
    async speak(text, current) { if (current()) spoken.push(text); },
  }, { capture() { assert.fail('A completion opened the microphone'); } }, {
    enabled: () => true,
    failure: (error) => { throw error; },
  });
  controller.taskChanged({ id: 'task', label: 'Find the release guide', status: 'completed',
    detail: 'Use version two.', created: 0 });
  await delay(0);
  assert.deepEqual(spoken, ['Task Find the release guide finished. Use version two.']);
});

test('announcements drain when multiple outcomes arrive during a speech submission', async () => {
  const held = Promise.withResolvers();
  const spoken = [];
  let notice;
  const watches = {
    get notice() { return notice; },
    list: () => [],
    acknowledge(key) {
      assert.equal(key, notice.key);
      notice = undefined;
      return true;
    },
  };
  const controller = new VoiceController({ list: () => [] }, {
    async speak(text, current) {
      if (!current()) return;
      spoken.push(text);
      if (spoken.length === 1) await held.promise;
    },
  }, { capture() { assert.fail('An announcement opened the microphone'); } }, {
    enabled: () => true, failure: (error) => { throw error; },
  }, watches);
  const completed = (id, detail) => ({ id, label: id, status: 'completed', detail, created: 0 });
  controller.taskChanged(completed('Alpha', 'Ready.'));
  controller.taskChanged(completed('Beta', 'Done.'));
  notice = { key: 'terminal', kind: 'completed', source: 'ArcNexus', label: 'Run ab12' };
  controller.taskChanged();
  assert.deepEqual(spoken, ['Task Alpha finished. Ready.']);
  held.resolve();
  await delay(0);
  assert.deepEqual(spoken, [
    'Task Alpha finished. Ready.',
    'Task Beta finished. Done.',
    'ArcNexus Run ab12 finished.',
  ]);
  assert.equal(notice, undefined);
});

test('a failed speech submission keeps a local outcome for the next trigger', async () => {
  const spoken = [];
  const failures = [];
  const controller = new VoiceController({ list: () => [] }, {
    async speak(text, current) {
      if (!current()) return;
      if (!failures.length) throw new Error('Voice temporarily unavailable');
      spoken.push(text);
    },
  }, { capture() { assert.fail('An announcement opened the microphone'); } }, {
    enabled: () => true, failure: (error) => { failures.push(error.message); },
  });
  controller.taskChanged({ id: 'work', label: 'Work', status: 'completed', created: 0 });
  await delay(0);
  assert.deepEqual(failures, ['Voice temporarily unavailable']);
  assert.deepEqual(spoken, []);
  controller.taskChanged();
  await delay(0);
  assert.deepEqual(spoken, ['Task Work finished.']);
});

test('an ordinary spoken question continues the conversation without a command prefix', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const commands = [];
  const spoken = [];
  const controller = new VoiceController({
    list: () => [], converse: (text) => commands.push(text), newConversation: () => true,
    start: () => assert.fail('A conversation request started a background task'),
  }, {
    prepare: async () => {}, hold() {}, speak: async (text) => { spoken.push(text); },
  }, { capture: () => () => {} }, {
    enabled: () => true, microphone() {}, failure: (error) => { throw error; },
  });
  const talk = async (words) => {
    controller.press();
    controller.transcript(words, 'final');
    controller.release();
    await Promise.resolve();
    context.mock.timers.tick(750);
  };
  await talk('What is the capital of New York?');
  assert.deepEqual(commands, ['What is the capital of New York?']);
  await talk('Answer green.');
  assert.equal(commands.length, 1);
  await talk('New conversation.');
  assert.deepEqual(spoken, ['There is no current question to answer.', 'I started a new conversation.']);
});

test('a spoken remote reply names its intent and retains the offered gate at shortcut press', async () => {
  const spoken = [];
  const answers = [];
  const reply = { token: 'watch:one', source: 'ArcNexus', text: 'Which region?', offered: false };
  let notice = { key: reply.token, source: 'ArcNexus', label: 'Run ab12', kind: 'question', text: reply.text, replyToken: reply.token };
  const watches = {
    reply,
    get notice() { return notice; },
    list: () => [],
    acknowledge(token) { assert.equal(token, this.reply.token); this.reply.offered = true; notice = undefined; return true; },
    async answer(token, text) { answers.push([token, text]); return 'queued'; },
  };
  const controller = new VoiceController({ list: () => [] }, {
    prepare: async () => {}, hold() {},
    speak: async (text, current) => { if (!current || current()) spoken.push(text); },
  }, { capture: () => () => {} }, {
    enabled: () => true, microphone() {}, failure: (error) => { throw error; },
  }, watches);
  controller.taskChanged();
  await delay(0);
  assert.match(spoken[0], /Which region/);
  controller.press();
  controller.transcript('answer west', 'final');
  controller.release();
  await delay(800);
  assert.deepEqual(answers, [['watch:one', 'west']]);
  assert.match(spoken[1], /queued your reply/);

  controller.press();
  watches.reply = { ...reply, token: 'watch:replacement', offered: false };
  controller.transcript('answer east', 'final');
  controller.release();
  await delay(800);
  assert.equal(answers.length, 1);
  assert.match(spoken[2], /no longer current/);
});

test('an explicit handoff opens the exact review captured at shortcut press after a missed transcript', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const opened = [];
  const spoken = [];
  let capture;
  const watches = {
    review: { token: 'review:one', source: 'ArcNexus' },
    async reviewLink(token) {
      if (token === this.review.token) return 'https://app.arc.example/architect/?project=blue&receipt=' + token.split(':')[1];
    },
  };
  const controller = new VoiceController({ list: () => [] }, {
    prepare: async () => {}, hold() {}, feed() {}, interrupt() {}, close: async () => {},
    async speak(text, current = () => true) { if (current()) spoken.push(text); },
  }, { capture(receive) { capture = receive; return () => {}; } }, {
    enabled: () => true, microphone() {}, failure: (error) => { throw error; },
    async openReview(url) { opened.push(url); },
  }, watches);
  async function releaseAfter(milliseconds) {
    controller.release();
    await Promise.resolve();
    context.mock.timers.tick(milliseconds);
    await Promise.resolve();
  }
  controller.press();
  controller.transcript('open the review', 'final');
  watches.review = { token: 'review:new', source: 'ArcNexus' };
  await releaseAfter(750);
  assert.deepEqual(opened, []);
  controller.press();
  capture(speechFrame());
  await releaseAfter(5500);
  assert.equal(spoken.at(-1), 'I did not catch the full request. Please repeat it.');
  assert.deepEqual(opened, []);
  controller.press();
  controller.transcript('open the review', 'final');
  await releaseAfter(750);
  assert.deepEqual(opened, ['https://app.arc.example/architect/?project=blue&receipt=new']);
});
