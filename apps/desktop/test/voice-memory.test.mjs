import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { VoiceMemory } from '../dist/plugins/desktop/src/voice-memory.js';

test('a private voice profile restores summaries and offers an interrupted topic once', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'voice-memory-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'voice-memory.sqlite');
  const summarize = async (exchange) => {
    assert.equal(exchange.user, 'Explain why the ocean has tides in four sentences.');
    assert.equal(exchange.assistant, 'The Moon pulls on the oceans.');
    return { summary: 'Discussed how the Moon affects tides.', topic: 'why the ocean has tides' };
  };
  const memory = new VoiceMemory(path, summarize);
  await memory.remember({ user: 'Explain why the ocean has tides in four sentences.',
    assistant: 'The Moon pulls on the oceans.', interrupted: true });
  await memory.close();

  const reopened = new VoiceMemory(path, summarize);
  const offer = reopened.offer;
  assert.equal(offer?.topic, 'why the ocean has tides');
  assert.match(reopened.recall, /Discussed how the Moon affects tides/);
  assert.doesNotMatch(reopened.recall, /in four sentences|pulls on the oceans/);
  reopened.offered(offer.id);
  await reopened.close();

  const final = new VoiceMemory(path, summarize);
  assert.equal(final.offer, undefined);
  assert.match(final.recall, /why the ocean has tides/);
  final.clear();
  assert.equal(final.recall, '');
  await final.close();
});

test('clearing memory invalidates a summary still being generated', async () => {
  let complete;
  const memory = new VoiceMemory(':memory:', () => new Promise((resolve) => { complete = resolve; }));
  const pending = memory.remember({ user: 'Old question', assistant: '', interrupted: true });
  memory.clear();
  complete({ summary: 'Earlier conversation.', topic: 'the old question' });
  await pending;
  assert.equal(memory.recall, '');
  assert.equal(memory.offer, undefined);
  await memory.close();
});
