import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AppServer } from '@fractalsynapse/agent/codex';
import { LocalTasks } from '../dist/plugins/desktop/src/tasks.js';
import { LocalTaskStore } from '../dist/plugins/desktop/src/task-store.js';
import { setImmediate as flush } from 'node:timers/promises';
import { ShortcutGate } from '../dist/plugins/desktop/src/shortcut.js';
import { VoiceController } from '../dist/plugins/desktop/src/voice-controller.js';

function speechFrame() {
  const frame = Buffer.alloc(1920);
  for (let index = 0; index < 960; index++) {
    frame.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * 900 * index / 48000)), index * 2);
  }
  return frame;
}

test('a second hold preserves speech while direct chat settles, then delegates a task and answers its question', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const commands = [];
  const spoken = [];
  const audioPerHold = [];
  const remembered = [];
  let offer = { id: 2, topic: 'why the ocean has tides' };
  let capture;
  const store = new LocalTaskStore(':memory:');
  const opened = fileURLToPath(new URL('../../../packages/agent/test/fixtures/app-server.mjs', import.meta.url));
  let tasks;
  const server = await AppServer.open({
    executable: process.execPath, args: [opened], environment: {}, cwd: process.cwd(),
    clientInfo: { name: 'desktop_live_fixture', version: '0.0.0' },
    onRequest: (message, signal) => tasks.request(message, signal),
  });
  const call = server.request.bind(server);
  server.request = (method, params, signal) => {
    if (method === 'turn/start') commands.push(params.input[0].text);
    return call(method, params, signal);
  };
  tasks = new LocalTasks(server, store, process.cwd(), (task) => controller.taskChanged(task));
  t.after(async () => {
    await controller.pause();
    await Promise.all([tasks.close(), server.close()]);
    store.close();
  });
  const controller = new VoiceController(tasks, {
    handlesConversation: true,
    get resumeOffer() { return offer; },
    offeredResume(id) { assert.equal(id, offer.id); offer = undefined; },
    rememberConversation(text) { remembered.push(text); },
    prepare: async () => {},
    hold(held) { if (held) audioPerHold.push(0); },
    feed() { audioPerHold[audioPerHold.length - 1]++; },
    interrupt() {}, close: async () => {},
    async speak(text, current) {
      if (current && !current()) return;
      assert.equal(capture, undefined);
      spoken.push(text);
    },
  }, { capture(receive) { capture = receive; return () => { capture = undefined; }; } }, {
    enabled: () => true, microphone() {}, failure(error) { assert.fail(error); },
  });
  const gate = new ShortcutGate((held) => held ? controller.press() : controller.release());
  function press() {
    gate.receive(true);
    assert.ok(capture, 'F12 opens capture immediately, even while processing the previous release');
    capture(speechFrame());
  }
  function release() {
    gate.receive(false);
    assert.equal(capture, undefined);
  }
  async function settle() {
    await Promise.resolve();
    t.mock.timers.tick(1000);
    await flush();
  }
  press();
  controller.transcript('What is the capital of New York?', 'delta');
  release();
  press();
  release();
  assert.deepEqual(audioPerHold, [1]);
  await settle();
  assert.deepEqual(commands, []);
  assert.deepEqual(audioPerHold, [1, 1]);
  controller.transcript('delegation-one', 'delegation');
  controller.transcript('delegation-one', 'delegation');
  controller.transcript('ask for color', 'delta');
  await settle();
  await observe(() => spoken.some((text) => text.includes('Which color?')));
  assert.deepEqual(commands, ['ask for color']);
  assert.equal(tasks.list()[0].status, 'waiting');
  press();
  controller.transcript('green', 'delta');
  release();
  await settle();
  await observe(() => tasks.list()[0].status === 'completed');
  await observe(() => offer === undefined);
  assert.equal(tasks.list()[0].detail, 'Green');
  assert.deepEqual(commands, ['ask for color']);
  assert.deepEqual(remembered, ['What is the capital of New York?']);
  assert.equal(spoken.filter((text) => text.includes('Would you like to continue our discussion about why the ocean has tides?')).length, 1);
});

async function observe(predicate) {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, 'The expected Codex task state never arrived');
    await flush();
  }
}
