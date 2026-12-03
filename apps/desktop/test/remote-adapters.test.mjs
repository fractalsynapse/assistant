import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ArcNexusWatch } from '../dist/plugins/watch/src/arcnexus.js';
import { PlatfolioWatch } from '../dist/plugins/watch/src/platfolio.js';

const id = '719893e0-90f6-4d69-af00-04281832eba9';
const signal = new AbortController().signal;

test('ArcNexus uses scoped MCP and distinguishes a native review from a question', async () => {
  const endpoint = 'https://mcp.arc.example/projects/blue/mcp';
  let receipt = { id, request: { command: 'task_run' }, state: 'waiting',
    gate: { id: 'ask-1', question: 'Which region?' } };
  const calls = [];
  const connector = new ArcNexusWatch('https://mcp.arc.example', 'blue', async () => 'test-operator', {
    fetch: async (url, init) => {
      assert.equal(String(url), endpoint);
      assert.equal(init.redirect, 'error');
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-operator');
      if (init.method === 'GET') return new Response(null, { status: 405 });
      const request = JSON.parse(init.body);
      switch (request.method) {
        case 'initialize': return Response.json({ jsonrpc: '2.0', id: request.id, result: {
          protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' },
        } });
        case 'notifications/initialized': return new Response(null, { status: 202 });
        case 'tools/call':
          calls.push(request.params);
          return Response.json({ jsonrpc: '2.0', id: request.id, result: { content: [], structuredContent: receipt } });
        default: assert.fail(request.method);
      }
    },
  });
  const question = await connector.read(id, signal);
  assert.equal(question.state, 'waiting');
  assert.deepEqual(question.request, { kind: 'question', id: 'ask-1', text: 'Which region?' });
  receipt = { ...receipt, gate: { ...receipt.gate, review: { kind: 'architecture', id: 'proposal-2', baseline: 'revision-3' } } };
  assert.deepEqual((await connector.read(id, signal)).request, {
    kind: 'review', id: 'ask-1', text: 'Which region?', review: { id: 'proposal-2', baseline: 'revision-3' },
  });
  assert.deepEqual(calls, Array(2).fill({ name: 'read_workflow', arguments: { id } }));
  receipt = { ...receipt, state: 'queued', gate: { id: 'ask-1', question: 'Which region?' } };
  await connector.answer(id, 'ask-1', 'west', signal);
  assert.deepEqual(calls[2], { name: 'answer_workflow', arguments: { id, gate: 'ask-1', answer: 'west' } });
  receipt = { ...receipt, id: 'another-receipt' };
  await assert.rejects(connector.read(id, signal), /exact receipt/);
});

test('ArcNexus receipt feed validates scope and exact receipt hints', async () => {
  let hints = 0;
  const connector = new ArcNexusWatch('https://mcp.arc.example', 'blue', async () => 'test-operator', {
    feedOrigin: 'https://api.arc.example',
    async fetch(url, init) {
      assert.equal(String(url), 'https://api.arc.example/projects/blue/commands/' + id);
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.authorization, 'Bearer test-operator');
      assert.equal(init.headers.accept, 'text/event-stream');
      const chunks = ['event: receipt\ndata: {"id":"wrong"}\n\n', 'event: receipt\r\ndata: ',
        JSON.stringify({ id }), '\r\n\r\nevent: unrelated\ndata: ' + JSON.stringify({ id }) + '\n\n'];
      return new Response(new ReadableStream({ start(controller) {
        chunks.forEach((chunk) => controller.enqueue(new TextEncoder().encode(chunk)));
        controller.close();
      } }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
    },
  });
  await connector.follow(id, () => { hints++; }, signal);
  assert.equal(hints, 1);
});

test('Platfolio reads only the reporter conversation on the configured site', async () => {
  const site = 'https://spoke.example';
  let active = { id, type: 'issue', site, status: 'needs-clarification', history: [
    { by: 'maintainer', id: 'prior', status: 'needs-clarification', message: 'Old' },
    { by: 'submitter', id: 'submitted', message: 'My answer' },
    { by: 'maintainer', id: 'current', status: 'needs-clarification', message: 'Where?' },
  ] };
  let expired = false;
  const connector = new PlatfolioWatch('https://hub.example', site, async () => 'test-reporter',
    async (url, init) => {
      assert.equal(String(url), 'https://hub.example/api/v1/support/reports');
      assert.equal(init.method, 'GET');
      assert.equal(init.redirect, 'error');
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-reporter');
      return expired ? new Response(null, { status: 401 }) : Response.json([active]);
    });
  assert.deepEqual((await connector.read(id, signal)).request, { kind: 'question', id: 'current', text: 'Where?' });
  active = { ...active, site: 'https://other-spoke.example' };
  await assert.rejects(connector.read(id, signal), /exact report/);
  expired = true;
  await assert.rejects(connector.read(id, signal), /401/);
  assert.throws(() => new PlatfolioWatch('http://hub.example', site, async () => ''), /HTTPS/);
});
