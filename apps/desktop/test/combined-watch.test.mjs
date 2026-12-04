import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Context } from 'cordis';
import { watchPlugin } from '../dist/plugins/watch/src/plugin.js';
import { SettingsStore } from '../dist/plugins/desktop/src/settings.js';
import { serveSettings } from '../dist/plugins/desktop/src/settings-server.js';
import { VoiceController } from '../dist/plugins/desktop/src/voice-controller.js';

const receipt = '719893e0-90f6-4d69-af00-04281832eba9';
const siblingReceipt = '42ad93e0-90f6-4d69-af00-04281832eba9';
const report = '719893e0-90f6-4d69-af00-04281832eba8';
const question = '719893e0-90f6-4d69-af00-04281832eba7';
const site = 'https://spoke.example';

test('simulated ArcNexus and Platfolio work progress independently through the settings and voice gateways', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'assistant-combined-watches-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const secrets = new Map();
  const arcGate = { id: 'operator-question', question: 'Which region?' };
  let arc = { id: receipt, request: { command: 'task_run' }, state: 'waiting', gate: arcGate };
  let sibling;
  let siblingDenied = false;
  let plat = { id: report, site, status: 'received', history: [] };
  let droppedRead = false;
  let reportReads = 0;
  const writes = [];
  const path = join(dir, 'watches.sqlite');
  const fixture = {
    path,
    vault: {
      async get(key) { return secrets.get(key); },
      async set(key, value) { secrets.set(key, value); },
      async clear(key) { secrets.delete(key); },
    },
    async http(input, options) {
      const url = new URL(input instanceof Request ? input.url : input);
      const credential = new Headers(options.headers).get('authorization');
      if (url.host === 'operator.example') {
        assert.equal(url.pathname, '/projects/demo/mcp');
        assert.equal(credential, 'Bearer operator-fixture');
        if (options.method === 'GET') return new Response(null, { status: 405 });
        const req = JSON.parse(options.body);
        const send = (result) => Response.json({ jsonrpc: '2.0', id: req.id, result });
        if (req.method === 'initialize') return send({
          protocolVersion: req.params.protocolVersion, capabilities: { tools: {} },
          serverInfo: { name: 'operator-fixture', version: '1' },
        });
        if (req.method === 'notifications/initialized') return new Response(null, { status: 202 });
        assert.equal(req.method, 'tools/call');
        if (req.params.name === 'current_workflow') {
          assert.deepEqual(req.params.arguments, {});
          return send({ content: [], structuredContent: { canSubmit: true, receipt: arc } });
        }
        if (req.params.name === 'read_workflow' && req.params.arguments.id === siblingReceipt) {
          if (siblingDenied) return send({ content: [], isError: true });
          return send({ content: [], structuredContent: sibling });
        }
        assert.equal(req.params.arguments.id, receipt);
        if (req.params.name === 'answer_workflow') {
          assert.deepEqual(req.params.arguments, { id: receipt, gate: arcGate.id, answer: 'west' });
          writes.push('arc');
          arc = { ...arc, state: 'queued' };
        } else assert.equal(req.params.name, 'read_workflow');
        return send({ content: [], structuredContent: arc });
      }
      assert.equal(url.host, 'support.example');
      assert.equal(credential, 'Bearer reporter-fixture');
      if (options.method === 'GET') {
        assert.equal(url.pathname, '/api/v1/support/reports');
        reportReads++;
        if (droppedRead) {
          droppedRead = false;
          return new Response(null, { status: 503 });
        }
        return Response.json([plat], { headers: { 'x-platfolio-support-reply-guard': 'question-id-v1' } });
      }
      assert.equal(url.pathname, '/api/v1/support/reports/' + report + '/reply');
      const body = JSON.parse(options.body);
      assert.equal(body.expectedQuestionId, question);
      assert.equal(body.message, 'green');
      assert.match(body.id, /^[\da-f-]{36}$/);
      writes.push('plat');
      plat = { ...plat, status: 'closed', history: [...plat.history, {
        id: body.id, by: 'submitter', status: 'under-review', message: body.message,
      }] };
      droppedRead = true;
      throw new Error('Fixture dropped the response after committing');
    },
  };
  const root = new Context();
  await root.use(watchPlugin, fixture);
  const watch = root.desktopWatches;
  t.after(() => root.fiber.dispose());
  const settings = await SettingsStore.open(join(dir, 'settings.json'));
  const page = await serveSettings(settings, {
    status: () => ({ account: 'signed-in', microphone: 'Off', voice: 'Idle' }),
    change() {}, signIn: async () => {}, signOut: async () => {}, remote: watch,
  });
  t.after(() => page.close());
  const url = new URL(page.url);
  const post = async (route, body) => {
    const response = await fetch(url.origin + route, {
      method: 'POST', headers: { authorization: 'Bearer ' + url.hash.slice(1), origin: url.origin,
        'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    return (await response.json()).remote;
  };
  const { connections: [operator] } = await post('/api/connections', {
    kind: 'arcnexus', origin: 'https://operator.example', scope: 'demo',
    webOrigin: 'https://app.example', credential: 'operator-fixture',
  });
  const { connections: [, reporter] } = await post('/api/connections', {
    kind: 'platfolio', origin: 'https://support.example', scope: site, credential: 'reporter-fixture',
  });
  let microphone = 'Off';
  const spoken = [];
  const localWork = [];
  const opened = [];
  const controller = new VoiceController({ list: () => [], start: (text) => localWork.push(text) }, {
    prepare: async () => {}, hold() {}, interrupt() {}, close: async () => {},
    async speak(text, offered = () => true) {
      if (offered()) {
        assert.equal(microphone, 'Off');
        spoken.push(text);
      }
    },
  }, { capture: () => () => {} }, {
    enabled: () => true, microphone: (value) => { microphone = value; },
    failure: (error) => { throw error; }, openReview: async (link) => { opened.push(link); },
  }, watch);
  t.after(watch.onChange(() => controller.taskChanged()));
  const talk = async (text) => {
    controller.press();
    controller.transcript(text, 'final');
    controller.release();
    await delay(820);
  };
  await watch.resume();
  await talk('Watch my current ArcNexus workflow in project demo.');
  assert.deepEqual(watch.list().map(({ identity }) => identity), [{ connection: operator.id, scope: 'demo', id: receipt }]);
  assert.ok(spoken.some((message) => /watching.*ArcNexus.*demo/i.test(message)));
  assert.ok(spoken.some((message) => /ArcNexus.*Which region/.test(message)));
  await post('/api/watches', { connection: reporter.id, task: report });
  await talk('start a task to say ready');
  assert.deepEqual(localWork, ['say ready']);
  assert.equal(watch.reply.source, 'ArcNexus');

  controller.press();
  arc = { ...arc, gate: { ...arcGate, question: 'Which backup region?' } };
  await watch.resume();
  controller.transcript('answer west', 'final');
  controller.release();
  await delay(820);
  assert.deepEqual(writes, []);
  assert.ok(spoken.some((message) => /no longer current/.test(message)));
  assert.match(spoken.at(-1), /ArcNexus.*Which backup region/);

  const spokenBeforePause = spoken.length;
  await controller.pause();
  watch.pause();
  assert.equal(watch.reply, undefined);
  await watch.resume();
  await delay(0);
  assert.equal(spoken.length, spokenBeforePause);
  await talk('answer west');
  assert.deepEqual(writes, ['arc']);
  assert.match(spoken.at(-1), /ArcNexus queued your reply/);

  plat = { ...plat, status: 'needs-clarification', history: [
    { id: question, by: 'maintainer', status: 'needs-clarification', message: 'Which color?' },
  ] };
  await watch.resume();
  await delay(0);
  assert.match(spoken.at(-1), /Platfolio.*Which color/);
  const beforeReply = spoken.length;
  await talk('answer green');
  assert.deepEqual(writes, ['arc', 'plat']);
  assert.deepEqual(spoken.slice(beforeReply), [
    'Platfolio queued your reply.', 'Platfolio Support report 719893e0 finished.',
  ]);
  assert.deepEqual(watch.list().map(({ status }) => status), ['running', 'completed']);
  watch.pause();
  assert.deepEqual(watch.list().map(({ status }) => status), ['paused', 'completed']);
  const verifiedReportReads = reportReads;

  arc = { ...arc, state: 'waiting', gate: { id: 'review', question: 'Review the objective',
    review: { kind: 'objective', id: 'objective', revision: 'revision-1', drafts: [] } } };
  await watch.resume();
  await delay(0);
  const originalReview = watch.review.token;
  assert.match(spoken.at(-1), /ArcNexus .* has a review waiting/);
  const beforeRevision = spoken.length;
  controller.press();
  arc = { ...arc, gate: { ...arc.gate, review: { ...arc.gate.review, revision: 'revision-2' } } };
  controller.transcript('open the review', 'final');
  controller.release();
  await delay(820);
  assert.deepEqual(opened, []);
  assert.deepEqual(spoken.slice(beforeRevision), [
    'I could not open the captured review.',
    'ArcNexus Run 719893e0 has a review waiting in the platform. Say open the review to view it.',
  ]);
  assert.notEqual(watch.review.token, originalReview);
  await talk('open the review');
  const firstLink = 'https://app.example/plan/?project=demo&receipt=' + receipt;
  assert.deepEqual(opened, [firstLink]);
  const firstToken = watch.review.token;

  sibling = { ...arc, id: siblingReceipt };
  await post('/api/watches', { connection: operator.id, task: siblingReceipt });
  await delay(0);
  assert.match(spoken.at(-1), /ArcNexus Run 42ad93e0 has a review waiting/);
  await talk('open the review');
  const siblingLink = 'https://app.example/plan/?project=demo&receipt=' + siblingReceipt;
  assert.deepEqual(opened, [firstLink, siblingLink]);
  const secondToken = watch.review.token;
  assert.notEqual(secondToken, firstToken);
  assert.equal(await watch.reviewLink(firstToken), firstLink);
  assert.deepEqual(writes, ['arc', 'plat']);

  await root.fiber.dispose();
  const restored = new Context();
  await restored.use(watchPlugin, fixture);
  try {
    await restored.desktopWatches.resume();
    assert.equal(restored.desktopWatches.notice, undefined);
    assert.deepEqual(restored.desktopWatches.list().map(({ identity }) => identity.id), [receipt, report, siblingReceipt]);
    assert.equal(restored.desktopWatches.review.token, secondToken);
    assert.equal(await restored.desktopWatches.reviewLink(secondToken), siblingLink);
    siblingDenied = true;
    assert.equal(await restored.desktopWatches.reviewLink(secondToken), undefined);
    assert.equal(restored.desktopWatches.review, undefined);
    assert.equal(restored.desktopWatches.notice.kind, 'access-denied');
    assert.equal(restored.desktopWatches.list().at(-1).status, 'unavailable');
    assert.equal(restored.desktopWatches.list()[0].status, 'waiting');
    const denial = restored.desktopWatches.notice.key;
    assert.equal(restored.desktopWatches.acknowledge(denial), true);
    siblingDenied = false;
    await restored.desktopWatches.resume();
    assert.equal(restored.desktopWatches.review.token, secondToken);

    sibling = { ...sibling, state: 'finished', outcome: { kind: 'completed' } };
    assert.equal(await restored.desktopWatches.reviewLink(secondToken), undefined);
    assert.equal(restored.desktopWatches.review, undefined);
    assert.equal(restored.desktopWatches.notice.kind, 'completed');
    assert.deepEqual(restored.desktopWatches.list().map(({ status }) => status), ['waiting', 'completed', 'completed']);
    assert.deepEqual(writes, ['arc', 'plat']);
    assert.equal(reportReads, verifiedReportReads);
  } finally {
    await restored.fiber.dispose();
  }
});
