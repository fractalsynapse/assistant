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

test('speaker preserves short bursts under backpressure and clears the bounded queue on interruption', async () => {
  const audio = new URL('../dist/plugins/desktop/src/audio.js', import.meta.url).href;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', `
    import childProcess from 'node:child_process';
    import { EventEmitter } from 'node:events';
    import { syncBuiltinESMExports } from 'node:module';
    import { Writable } from 'node:stream';
    import { setImmediate as tick } from 'node:timers/promises';

    const children = [];
    childProcess.spawn = () => {
      const playback = new EventEmitter();
      playback.frames = [];
      playback.stdin = new Writable({
        highWaterMark: 1,
        write(buffer, _encoding, done) {
          playback.frames.push(...Array.from({ length: buffer.length / 3840 }, (_, i) => buffer[i * 3840]));
          playback.resume = done;
        },
      });
      playback.kill = () => {};
      children.push(playback);
      queueMicrotask(() => playback.emit('spawn'));
      return playback;
    };
    syncBuiltinESMExports();
    const { PipeWireAudio } = await import(${JSON.stringify(audio)});
    const speaker = new PipeWireAudio((error) => { throw error; });
    const feed = (first, last) => {
      for (let value = first; value <= last; value++) speaker.play(Buffer.alloc(3840, value));
    };
    const drain = async (playback) => {
      while (playback.resume) {
        const write = playback.resume;
        playback.resume = undefined;
        write();
        await tick();
      }
    };

    try {
      feed(1, 8);
      await drain(children[0]);
      console.log(children[0].frames.join(','));
      feed(9, 38);
      await drain(children[0]);
      console.log(children[0].frames.slice(8).join(','));
      feed(39, 45);
      speaker.interrupt();
      await drain(children[0]);
      feed(46, 50);
      await drain(children[1]);
      console.log(children[1].frames.join(','));
    } finally {
      speaker.interrupt();
    }
  `], { timeout: 3000 });
  assert.equal(stdout, [
    '1,2,3,4,5,6,7,8',
    [9, ...Array.from({ length: 25 }, (_, index) => index + 14)].join(','),
    '46,47,48,49,50',
    '',
  ].join('\n'));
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
