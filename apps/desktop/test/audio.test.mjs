import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RTCPeerConnection } from 'werift';
import { VoiceInput } from '../dist/plugins/desktop/src/voice-input.js';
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
  const peer = new VoicePeer({ interrupt() { stops++; } }, (error) => { throw error; }, new VoiceInput());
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

test('discarded capture does not send buffered audio on the next hold', async () => {
  const input = new VoiceInput();
  const frame = Buffer.alloc(1920);
  input.feed(frame);
  const settled = assert.rejects(input.drain(), /stopped before all audio was sent/);
  input.discard();
  await settled;
  input.reset();
  input.send((value) => assert.equal(value, undefined));
  input.feed(frame);
  input.send((value) => assert.equal(value, frame));
  assert.equal(input.drain(), undefined);
});

test('a WebRTC peer preserves captured audio queued before connection', {
  timeout: 10000,
}, async () => {
  const input = new VoiceInput();
  const errors = [];
  const sender = new VoicePeer({ interrupt() {} }, (error) => errors.push(error), input);
  const receiver = new RTCPeerConnection({ iceServers: [], iceUseIpv6: false });
  const packets = Promise.withResolvers();
  const silence = Buffer.from([0xf8, 0xff, 0xfe]);
  const tone = Buffer.alloc(1920);
  for (let sample = 0; sample < 960; sample++) {
    tone.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * 900 * sample / 48000)), sample * 2);
  }
  let frames = 0;
  let captured = 0;
  receiver.onTrack.subscribe((track) => track.onReceiveRtp.subscribe(({ payload }) => {
    if (!payload.equals(silence)) captured++;
    if (++frames === 100) packets.resolve();
  }));
  const signal = AbortSignal.timeout(8000);
  const timedOut = () => packets.reject(signal.reason);
  signal.addEventListener('abort', timedOut, { once: true });
  const reception = Promise.allSettled([packets.promise]);
  try {
    const offer = await sender.offer(signal);
    for (let frame = 0; frame < 90; frame++) input.feed(tone);
    const drained = input.drain();
    await receiver.setRemoteDescription({ type: 'offer', sdp: offer });
    await receiver.setLocalDescription(await receiver.createAnswer());
    await sender.connect(receiver.localDescription.sdp, signal);
    await drained;
    const [result] = await reception;
    assert.equal(result.status, 'fulfilled');
    assert.equal(captured, 90);
    assert.deepEqual(errors, []);
  } finally {
    signal.removeEventListener('abort', timedOut);
    await Promise.all([sender.close(), receiver.close()]);
  }
});
