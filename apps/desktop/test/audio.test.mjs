import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { VoicePeer } from '../dist/plugins/desktop/src/webrtc.js';

test('speaker playback prebuffers and interruption discards its queued frames', async (context) => {
  const folder = await mkdtemp(join(tmpdir(), 'assistant-speaker-'));
  context.after(() => rm(folder, { force: true, recursive: true }));
  await writeFile(join(folder, 'pw-cat'), '#!/bin/sh\n[ "$1" = --playback ] && exec /bin/cat >/dev/null\n', { mode: 0o700 });
  const audio = new URL('../dist/plugins/desktop/src/audio.js', import.meta.url).href;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', `
    import { setTimeout as delay } from 'node:timers/promises';
    import { PipeWireAudio } from ${JSON.stringify(audio)};
    let started = 0;
    const speaker = new PipeWireAudio((error) => { throw error; }, (playing) => { if (playing) started++; });
    const frame = Buffer.alloc(3840, 12);
    try {
      for (let i = 0; i < 3; i++) speaker.play(frame);
      await delay(50);
      console.log(started);
      speaker.interrupt();
      for (let i = 0; i < 4; i++) speaker.play(frame);
      await delay(50);
      console.log(started);
      speaker.play(frame);
      await delay(50);
      console.log(started);
    } finally {
      speaker.interrupt();
    }
  `], { env: { ...process.env, PATH: folder }, timeout: 3000 });
  assert.equal(stdout, '0\n0\n1\n');
});

test('a second announcement preserves playback until speech interrupts it', async () => {
  let stops = 0;
  const peer = new VoicePeer({ interrupt() { stops++; } }, (error) => { throw error; });
  try {
    peer.allowPlayback();
    peer.allowPlayback();
    assert.equal(stops, 0);
    peer.interrupt();
    assert.equal(stops, 1);
  } finally {
    await peer.close();
  }
});
