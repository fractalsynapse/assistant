import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ArcNexusWatch } from '../dist/plugins/watch/src/arcnexus.js';
import { PlatfolioWatch } from '../dist/plugins/watch/src/platfolio.js';

const id = '719893e0-90f6-4d69-af00-04281832eba9';
const signal = new AbortController().signal;

function mcpFixture(init, tool) {
  if (init.method === 'GET') return new Response(null, { status: 405 });
  const request = JSON.parse(init.body);
  const reply = (result) => Response.json({ jsonrpc: '2.0', id: request.id, result });
  switch (request.method) {
    case 'initialize': return reply({
      protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' },
    });
    case 'notifications/initialized': return new Response(null, { status: 202 });
    case 'tools/call': return reply({ content: [], structuredContent: tool(request.params) });
    default: assert.fail(request.method);
  }
}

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
      return mcpFixture(init, (params) => { calls.push(params); return receipt; });
    },
  });
  const question = await connector.read(id, signal);
  assert.equal(question.state, 'waiting');
  assert.deepEqual(question.request, { kind: 'question', id: 'ask-1', text: 'Which region?' });
  receipt = { ...receipt, gate: { ...receipt.gate, review: { kind: 'architecture', id: 'proposal-2', baseline: 'revision-3' } } };
  assert.deepEqual((await connector.read(id, signal)).request, {
    kind: 'review', id: 'ask-1', text: 'Which region?', review: { kind: 'architecture', id: 'proposal-2', baseline: 'revision-3' },
  });
  assert.deepEqual(calls, Array(2).fill({ name: 'read_workflow', arguments: { id } }));
  receipt = { ...receipt, state: 'queued', gate: { id: 'ask-1', question: 'Which region?' } };
  await connector.answer(id, 'ask-1', 'west', signal);
  assert.deepEqual(calls[2], { name: 'answer_workflow', arguments: { id, gate: 'ask-1', answer: 'west' } });
  receipt = { ...receipt, id: 'another-receipt' };
  await assert.rejects(connector.read(id, signal), /exact receipt/);
});

test('ArcNexus current workflow resolves an active receipt and ignores retained outcomes', async () => {
  let receipt = null;
  const connector = new ArcNexusWatch('https://mcp.arc.example', 'blue', async () => 'key', {
    async fetch(_url, init) {
      return mcpFixture(init, (params) => {
        assert.deepEqual(params, { name: 'current_workflow', arguments: {} });
        return { canSubmit: true, receipt };
      });
    },
  });
  assert.equal(await connector.current(signal), undefined);
  receipt = { id, request: { command: 'task_run' }, state: 'finished', outcome: { kind: 'round', completed: true } };
  assert.equal(await connector.current(signal), undefined);
  receipt = { ...receipt, state: 'running' };
  assert.equal(await connector.current(signal), id);
  receipt = { ...receipt, id: 'not-a-receipt' };
  await assert.rejects(connector.current(signal), /exact UUID/);
});

test('ArcNexus distinguishes an MCP authorization denial from a transport failure', async () => {
  for (const status of [401, 403, 503]) {
    const connector = new ArcNexusWatch('https://mcp.arc.example', 'blue', async () => 'fixture', {
      async fetch() { return new Response(null, { status }); },
    });
    await assert.rejects(connector.read(id, signal), (error) => {
      assert.equal(error.name === 'ServiceAccessDenied', status !== 503);
      return true;
    });
  }
});

test('ArcNexus treats a tool-level receipt refusal as watch access loss', async () => {
  const connector = new ArcNexusWatch('https://mcp.arc.example', 'blue', async () => 'fixture', {
    async fetch(_url, init) {
      if (init.method === 'POST') {
        const request = JSON.parse(init.body);
        if (request.method === 'tools/call') return Response.json({
          jsonrpc: '2.0', id: request.id, result: {
            isError: true, content: [{ type: 'text', text: 'Requested project data is unavailable.' }],
          },
        });
      }
      return mcpFixture(init, () => assert.fail('Unexpected tool call'));
    },
  });
  await assert.rejects(connector.read(id, signal), { name: 'ServiceAccessDenied' });
  await assert.rejects(connector.answer(id, 'gate', 'west', signal), { name: 'Error' });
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

test('ArcNexus resumes a scoped execution cursor and falls back to the MCP timeline read', async () => {
  const execution = 'execution-one';
  const cursor = (sequence, project = 'blue') => Buffer.from(JSON.stringify({ project, execution, sequence })).toString('base64url');
  const observations = [];
  const since = ['4', '5', '6'];
  const fallbackQueries = ['5', '7'];
  const frame = (token, sequence) => `id: ${token}\nevent: observation\ndata: {"sequence":"${sequence}"}\n\n`;
  const sse = (body) => new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  const connector = new ArcNexusWatch('https://mcp.arc.example', 'blue', async () => 'key', {
    feedOrigin: 'https://api.arc.example',
    async fetch(url, init) {
      if (String(url).startsWith('https://api.arc.example')) {
        assert.equal(String(url), 'https://api.arc.example/projects/blue/executions/execution-one/events');
        const previous = since.shift();
        assert.equal(init.headers['last-event-id'], cursor(previous));
        if (previous === '4') return sse(frame(cursor('5', 'another-project'), '5') + frame(cursor('5'), '5'));
        if (previous === '5') return new Response(null, { status: 406 });
        assert.equal(previous, '6');
        return sse(frame(cursor('7'), '7') + frame(cursor('6'), '6') + 'event: gateway-unavailable\ndata: fixture\n\n');
      }
      return mcpFixture(init, (params) => {
        const sequence = fallbackQueries.shift();
        assert.deepEqual(params, { name: 'read_execution_timeline', arguments: {
          execution, after: { project: 'blue', execution, sequence },
        } });
        const next = String(Number(sequence) + 1);
        return { through: { project: 'blue', execution, sequence: next }, events: [{ sequence: next }] };
      });
    },
  });
  const receive = (point) => observations.push(point);
  for (const sequence of ['4', '5', '6']) await connector.timeline(execution, cursor(sequence), receive, signal);
  assert.deepEqual(fallbackQueries, []);
  assert.deepEqual(observations, ['5', '6', '7', '8'].map((sequence) => ({ cursor: cursor(sequence), sequence })));
});

test('ArcNexus revalidates the exact native review before opening a scoped browser URL', async () => {
  const gate = { id: 'gate-1', question: 'Review the spec', review: { kind: 'architecture', id: 'proposal-2', baseline: 'revision-3' } };
  let proposal = { id: 'proposal-2', baseline: 'revision-3' };
  const tools = [];
  const connector = new ArcNexusWatch('https://mcp.arc.example', 'blue', async () => 'key', {
    webOrigin: 'https://app.arc.example',
    async fetch(_url, init) {
      return mcpFixture(init, (params) => {
        tools.push(params);
        return params.name === 'read_workflow' ? {
          id, request: { command: 'architecture_update' }, gate, state: 'waiting', execution: 'execution-1',
        } : proposal;
      });
    },
  });
  const review = (await connector.read(id, signal)).request;
  assert.deepEqual(await connector.resolveReview(id, review, signal), {
    url: 'https://app.arc.example/architect/?project=blue&receipt=' + id,
  });
  assert.deepEqual(tools.at(-1), { name: 'read_architecture_proposal', arguments: { execution: 'execution-1', proposal: 'proposal-2' } });
  proposal = { ...proposal, baseline: 'changed' };
  await assert.rejects(connector.resolveReview(id, review, signal), /baseline/);
  gate.id = 'replacement';
  const stale = await connector.resolveReview(id, review, signal);
  assert.equal(stale.url, undefined);
  assert.equal(stale.snapshot.request.id, 'replacement');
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
  assert.deepEqual((await connector.read(id, signal)).request, { kind: 'question', id: 'current', text: 'Where?', canAnswer: false });
  active = { ...active, site: 'https://other-spoke.example' };
  await assert.rejects(connector.read(id, signal), /exact report/);
  expired = true;
  await assert.rejects(connector.read(id, signal), /401/);
  assert.throws(() => new PlatfolioWatch('http://hub.example', site, async () => ''), /HTTPS/);
});

test('Platfolio sends a guarded reply only to a compatible spoke and verifies a lost receipt', async () => {
  const site = 'https://spoke.example';
  const gate = 'fcb54f59-8e69-4ac5-8b06-c133c58edcd3';
  const operation = 'e1947f53-9197-495e-ab33-3a17df371b8c';
  const history = [{ id: gate, by: 'maintainer', status: 'needs-clarification', message: 'Which region?' }];
  let report = { id, site, status: 'needs-clarification', history };
  let guarded = false;
  let writes = 0;
  const connector = new PlatfolioWatch('https://spoke-api.example', site, async () => 'key', async (url, init) => {
    if (init.method === 'GET') return Response.json([report], {
      headers: guarded ? { 'X-Platfolio-Support-Reply-Guard': 'question-id-v1' } : {},
    });
    writes++;
    assert.equal(String(url), 'https://spoke-api.example/api/v1/support/reports/' + id + '/reply');
    assert.deepEqual(JSON.parse(init.body), { expectedQuestionId: gate, id: operation, message: 'west' });
    report = { ...report, status: 'under-review', history: [...history, {
      id: operation, by: 'submitter', status: 'under-review', message: 'west',
    }] };
    throw new Error('response lost after commit');
  });
  assert.equal((await connector.read(id, signal)).request.canAnswer, false);
  await assert.rejects(connector.answer(id, gate, 'west', signal, operation), /guard/);
  assert.equal(writes, 0);
  guarded = true;
  assert.equal((await connector.read(id, signal)).request.canAnswer, true);
  assert.equal((await connector.answer(id, gate, 'west', signal, operation)).state, 'running');
  assert.equal(writes, 1);
});
