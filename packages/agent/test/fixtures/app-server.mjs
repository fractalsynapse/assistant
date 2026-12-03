import { createInterface } from 'node:readline';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lines = createInterface({ input: process.stdin });
let initialized = false;
let first;
let question;
let interruptions = 0;
let threadCount = 0;
let accountReported = false;
const workerTurns = new Map();

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

function reply(request, result) {
  send({ id: request.id, result });
}

for await (const line of lines) {
  const request = JSON.parse(line);
  switch (request.method) {
    case 'initialize':
      reply(request, { userAgent: 'fixture/0' });
      break;
    case 'initialized':
      initialized = true;
      break;
    case 'pair':
      if (!first) {
        first = request;
        break;
      }
      reply(request, request.params.value);
      reply(first, first.params.value);
      first = undefined;
      break;
    case 'question':
      question = request;
      send({ method: 'fixture/notice', params: { threadId: 'A' } });
      send({ id: 'server-request', method: 'fixture/question', params: { request: 'A' } });
      break;
    case 'ready':
      reply(request, initialized);
      break;
    case 'account/read':
      if (!accountReported) {
        accountReported = true;
        send({ method: 'account/updated', params: { authMode: 'chatgpt' } });
      }
      reply(request, { account: { type: 'chatgpt' } });
      break;
    case 'account/login/start':
      send({ method: 'account/login/completed', params: { loginId: 'other-login', success: false } });
      send({ method: 'account/login/completed', params: { loginId: 'worker-login', success: true } });
      reply(request, {
        type: 'chatgptDeviceCode', loginId: 'worker-login',
        verificationUrl: 'https://example.test/verify', userCode: 'SAMPLE',
      });
      break;
    case 'thread/start':
      reply(request, { thread: { id: 'worker-' + ++threadCount }, model: 'fixture-model' });
      break;
    case 'thread/resume':
      reply(request, { thread: { id: request.params.threadId, turns: [] }, model: 'fixture-model' });
      break;
    case 'thread/unsubscribe':
      reply(request, {});
      break;
    case 'disconnect':
      process.exit(0);
      break;
    case 'turn/start': {
      const { threadId, input } = request.params;
      const id = 'turn-' + threadId;
      if (request.params.outputSchema) {
        const data = JSON.parse(input[0].text);
        if (data.data === 'stall') {
          writeFileSync(join(process.env.CODEX_HOME, 'test-turn-stalled'), '');
          break;
        }
        workerTurns.set(threadId, { threadId, id, input: data });
        reply(request, { turn: { id } });
        send({
          id: 'lookup-' + threadId,
          method: 'item/tool/call',
          params: { threadId, turnId: id, tool: 'lookup', arguments: { key: 'one' } },
        });
        break;
      }
      const notice = (turnId, delta) => send({
        method: 'item/agentMessage/delta', params: { threadId, turnId, delta },
      });
      notice('older-turn', 'incorrect');
      notice(id, threadId);
      if (input[0]?.text === 'ask for color') {
        const nativeRequest = { threadId, id };
        workerTurns.set(threadId, nativeRequest);
        send({
          id: 'color-' + threadId,
          method: 'item/tool/requestUserInput',
          params: {
            threadId, turnId: id, itemId: 'color', isBlocking: true,
            questions: [{ id: 'color', question: 'Which color?', options: [{ label: 'Blue' }, { label: 'Green' }] }],
          },
        });
        reply(request, { turn: { id } });
        break;
      }
      if (input[0]?.text !== 'hold') {
        send({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed' } } });
      }
      reply(request, { turn: { id } });
      break;
    }
    case 'turn/interrupt': {
      const { threadId, turnId } = request.params;
      interruptions++;
      reply(request, {});
      send({
        method: 'turn/completed',
        params: { threadId, turn: { id: turnId, status: 'interrupted' } },
      });
      break;
    }
    case 'interruptions':
      reply(request, interruptions);
      break;
    case undefined:
      if (request.id === 'server-request') reply(question, request.result ?? request.error);
      if (typeof request.id === 'string' && request.id.startsWith('color-')) {
        const threadId = request.id.slice('color-'.length);
        const work = workerTurns.get(threadId);
        const answer = request.result?.answers?.color?.answers?.[0];
        send({
          method: 'item/completed', params: { threadId, turnId: work.id, item: {
            type: 'agentMessage', text: String(answer),
          } },
        });
        send({ method: 'turn/completed', params: { threadId, turn: { id: work.id, status: 'completed' } } });
        workerTurns.delete(threadId);
      }
      if (typeof request.id === 'string' && request.id.startsWith('lookup-')) {
        const work = workerTurns.get(request.id.slice('lookup-'.length));
        const { threadId, id, input } = work;
        const result = request.result?.success ? request.result.contentItems[0]?.text : undefined;
        const waiting = input.data === 'ask' && !input.reply;
        const answer = {
          kind: waiting ? 'waiting' : 'ready',
          result: result ?? input.reply?.value ?? String(input.data),
          question: waiting ? 'Choose a color' : '',
          choices: waiting ? ['green'] : [],
        };
        send({
          method: 'item/completed', params: { threadId, turnId: id, item: {
            id: 'answer-' + threadId, type: 'agentMessage', phase: 'final_answer', text: JSON.stringify(answer),
          } },
        });
        send({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed' } } });
        workerTurns.delete(threadId);
      }
      break;
  }
}
