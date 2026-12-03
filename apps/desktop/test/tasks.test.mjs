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
