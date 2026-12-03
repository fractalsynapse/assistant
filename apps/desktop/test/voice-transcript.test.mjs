import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VoiceController } from '../dist/plugins/desktop/src/voice-controller.js';

test('a delayed final replaces a handoff before the next hold can answer a pending question', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const commands = [];
  const answers = [];
  const controller = new VoiceController({
    question: { token: 'exact-question', text: 'Green or blue?', choices: ['green', 'blue'] },
    list: () => [],
    start(text) { commands.push(text); },
    answer(token, text) { answers.push([token, text]); return true; },
  }, {
    prepare: async () => {}, hold() {}, interrupt() {}, speak: async () => {}, close: async () => {},
  }, { capture: () => () => {} }, {
    enabled: () => true, microphone() {}, failure: (error) => { throw error; },
  });

  controller.press();
  controller.transcript('Start a task to say independent', 'delta');
  controller.release();
  await Promise.resolve();
  controller.transcript('Start a task to say independent', 'handoff');
  context.mock.timers.tick(4000);
  assert.deepEqual(commands, []);
  controller.transcript('Start a task to say independent.', 'final');
  context.mock.timers.tick(750);
  assert.deepEqual(commands, ['say independent.']);

  controller.press();
  controller.transcript('Please use green.', 'final');
  controller.release();
  await Promise.resolve();
  context.mock.timers.tick(750);
  assert.deepEqual(answers, [['exact-question', 'Please use green.']]);
  assert.equal(commands.length, 1);
});
