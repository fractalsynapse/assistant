import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { AppServer } from '@fractalsynapse/agent/codex';
import { LocalTasks } from '../dist/plugins/desktop/src/tasks.js';
import { LocalTaskStore } from '../dist/plugins/desktop/src/task-store.js';

const fixture = fileURLToPath(new URL('../../../packages/agent/test/fixtures/app-server.mjs', import.meta.url));

async function until(read) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = read();
    if (result) return result;
    await delay(15);
  }
  throw new Error('The expected task state did not arrive');
}

test('a blocking question binds to an exact task while an independent turn completes', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'assistant-desktop-tasks-'));
  const store = new LocalTaskStore(join(directory, 'tasks.sqlite'));
  let tasks;
  const server = await AppServer.open({
    executable: process.execPath, args: [fixture], environment: {}, cwd: directory,
    clientInfo: { name: 'desktop_tasks_test', version: '0.0.0' },
    onRequest: (message, signal) => tasks.request(message, signal),
  });
  tasks = new LocalTasks(server, store, directory, () => {});
  context.after(async () => {
    await server.close();
    await tasks.close();
    store.close();
    await rm(directory, { force: true, recursive: true });
  });
  const held = tasks.start('ask for color');
  const question = await until(() => tasks.question);
  const other = tasks.start('complete independently');
  await until(() => tasks.list().find((entry) => entry.id === other && entry.status === 'completed'));
  assert.equal(question.taskId, held);
  assert.equal(tasks.answer('expired-token', 'green'), false);
  assert.equal(tasks.answer(question.token, 'yellow'), false);
  assert.equal(tasks.answer(question.token, 'please use green'), true);
  const finished = await until(() => tasks.list().find((entry) => entry.id === held && entry.status === 'completed'));
  assert.equal(finished.detail, 'Green');
  assert.equal(tasks.answer(question.token, 'blue'), false);
});

test('desktop tasks apply the packaged model catalog only to the read-only thread', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'assistant-task-model-'));
  context.after(() => rm(directory, { force: true, recursive: true }));
  const store = new LocalTaskStore(join(directory, 'tasks.sqlite'));
  context.after(() => store.close());
  const profile = { model: 'gpt-6.2-sol', catalog: join(directory, 'task-model.json') };
  const requests = [];
  const server = {
    signal: new AbortController().signal,
    onNotification: () => () => {},
    async request(method, params) {
      requests.push({ method, params });
      throw new Error('Stop the fixture after observing thread configuration');
    },
  };
  const tasks = new LocalTasks(server, store, directory, () => {}, { profile });
  context.after(() => tasks.close());
  const id = tasks.start('Read the marker');
  await until(() => tasks.list().find((entry) => entry.id === id && entry.status === 'failed'));
  assert.deepEqual(requests, [{ method: 'thread/start', params: {
    cwd: directory, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only',
    model: profile.model, config: { model_catalog_json: profile.catalog, web_search: 'disabled' },
  } }]);
});

test('startup interrupts abandoned local turns and preserves completed history', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'assistant-desktop-recovery-'));
  context.after(() => rm(directory, { force: true, recursive: true }));
  const path = join(directory, 'tasks.sqlite');
  const old = new LocalTaskStore(path);
  old.save({ id: 'one', label: 'Old waiting task', status: 'waiting', created: 1 });
  old.save({ id: 'two', label: 'Finished task', status: 'completed', created: 2, detail: 'done' });
  old.close();
  const current = new LocalTaskStore(path);
  context.after(() => current.close());
  current.recover();
  assert.deepEqual(current.list().map(({ id, status }) => [id, status]), [
    ['two', 'completed'], ['one', 'interrupted'],
  ]);
});

test('conversation turns resume for the same account and wait independently of background tasks', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'assistant-conversation-'));
  context.after(() => rm(directory, { force: true, recursive: true }));
  const path = join(directory, 'tasks.sqlite');
  const requests = [];
  async function open() {
    let tasks;
    const store = new LocalTaskStore(path);
    const server = await AppServer.open({
      executable: process.execPath, args: [fixture], environment: {}, cwd: directory,
      clientInfo: { name: 'desktop_conversation_test', version: '0.0.0' },
      onRequest: (message, signal) => tasks.request(message, signal),
    });
    const request = server.request.bind(server);
    server.request = (method, params, signal) => {
      if (method === 'thread/start' || method === 'thread/resume' || method === 'turn/start') {
        requests.push({ method, params });
      }
      return request(method, params, signal);
    };
    tasks = new LocalTasks(server, store, directory, () => {});
    return { tasks, async close() { await server.close(); await tasks.close(); store.close(); } };
  }
  const finish = (tasks, id) => until(() => tasks.list().find((row) => row.id === id && row.status === 'completed'));
  const first = await open();
  let original;
  const resumptions = () => requests.filter(({ method }) => method === 'thread/resume').map(({ params }) => params.threadId);
  try {
    first.tasks.setConversationOwner('account-a');
    const held = first.tasks.converse('ask for color');
    const question = await until(() => first.tasks.question);
    original = requests.find(({ method }) => method === 'turn/start').params.threadId;
    assert.equal(requests[0].params.ephemeral, false);
    const next = first.tasks.converse('continue the conversation');
    const background = first.tasks.start('an independent task');
    await finish(first.tasks, background);
    assert.deepEqual(resumptions(), []);
    assert.equal(question.taskId, held);
    assert.equal(first.tasks.answer(question.token, 'green'), true);
    await finish(first.tasks, next);
    assert.deepEqual(resumptions(), [original]);
  } finally {
    await first.close();
  }

  const restored = await open();
  try {
    restored.tasks.setConversationOwner('account-b');
    await finish(restored.tasks, restored.tasks.converse('a different account'));
    assert.deepEqual(resumptions(), [original]);
    restored.tasks.setConversationOwner('account-a');
    await finish(restored.tasks, restored.tasks.converse('resume the original conversation'));
    assert.deepEqual(resumptions(), [original, original]);
    assert.equal(restored.tasks.newConversation(), true);
    await finish(restored.tasks, restored.tasks.converse('fresh context'));
    assert.deepEqual(resumptions(), [original, original]);

    const held = restored.tasks.converse('ask for color');
    const question = await until(() => restored.tasks.question);
    const queued = restored.tasks.converse('answer on the old account');
    restored.tasks.setConversationOwner('account-b');
    assert.equal(restored.tasks.answer(question.token, 'green'), false);
    await until(() => [held, queued].every((id) => restored.tasks.list().some((row) => row.id === id && row.status === 'interrupted')));
    assert.ok(!requests.some(({ params }) => params.input?.[0]?.text === 'answer on the old account'));
  } finally {
    await restored.close();
  }
});

test('an assigned task uses its durable receipt across repeated polling and restart', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'assistant-assigned-'));
  context.after(() => rm(directory, { force: true, recursive: true }));
  const path = join(directory, 'tasks.sqlite');
  let starts = 0;
  const opened = new AbortController();
  const server = { signal: opened.signal, onNotification: () => () => {},
    async request(method) {
      if (method === 'thread/start') starts++;
      throw new Error('Fixture finishes without opening an external thread');
    },
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const store = new LocalTaskStore(path);
    const tasks = new LocalTasks(server, store, directory, () => {});
    try {
      tasks.startAssigned('assignment', 'Read the marker');
      tasks.startAssigned('assignment', 'Read the marker');
      await until(() => tasks.assigned('assignment')?.status === 'failed');
      assert.equal(starts, 1);
    } finally {
      await tasks.close();
      store.close();
    }
  }
});
