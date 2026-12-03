import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import Opus from 'opusscript';
import { MediaStreamTrack, RTCPeerConnection, RtpHeader, RtpPacket } from 'werift';
import { RealtimeVoice } from '../dist/plugins/desktop/src/realtime-voice.js';

test('playback after an interruption uses a fresh voice session', { timeout: 10000 }, async () => {
  const peers = new Map();
  const commands = [];
  const heard = [];
  const received = [];
  let notify;
  let threads = 0;
  const server = {
    signal: AbortSignal.timeout(9000),
    onNotification(observe) { notify = observe; return () => {}; },
    async request(method, params) {
      const id = params.threadId;
      if (method === 'thread/start') return { thread: { id: String(++threads) } };
      if (method === 'thread/realtime/start') {
        const peer = new RTCPeerConnection({ iceServers: [], iceUseIpv6: false });
        const sender = new MediaStreamTrack({ kind: 'audio' });
        peer.addTrack(sender);
        peers.set(id, { peer, sender, sequence: 0 });
        peer.onTrack.subscribe((track) => track.onReceiveRtp.subscribe(({ payload }) => {
          if (!payload.equals(silence)) received.push(id);
        }));
        await peer.setRemoteDescription({ type: 'offer', sdp: params.transport.sdp });
        await peer.setLocalDescription(await peer.createAnswer());
        notify({ method: 'thread/realtime/sdp', params: { threadId: id, sdp: peer.localDescription.sdp } });
      }
      commands.push([method, id]);
      return {};
    },
  };
  const silence = Buffer.from([0xf8, 0xff, 0xfe]);
  const encoder = new Opus(48000, 1, Opus.Application.VOIP, { wasm: false });
  const waveform = Buffer.alloc(1920);
  for (let sample = 0; sample < 960; sample++) {
    waveform.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * 900 * sample / 48000)), sample * 2);
  }
  const tone = encoder.encode(waveform, 960);
  encoder.delete();
  const voice = new RealtimeVoice(server, {
    play(frame) { heard.push(frame); },
    interrupt() { heard.length = 0; },
  }, () => ({ voice: 'default', persona: 'Brief' }), () => {}, () => {});
  const send = (id) => {
    const { sender, sequence } = peers.get(id);
    sender.writeRtp(new RtpPacket(new RtpHeader({ sequenceNumber: sequence, timestamp: sequence * 960, ssrc: 1 }), tone));
    peers.get(id).sequence++;
  };
  try {
    await voice.speak('Old report');
    await voice.speak('The same uninterrupted session');
    assert.equal(threads, 1);
    for (let frame = 0; frame < 4; frame++) {
      send('1');
      await delay(20);
    }
    assert.ok(heard.length, 'The first voice session reached the speaker');

    voice.hold(true);
    voice.interrupt();
    voice.feed(Buffer.alloc(1920, 12));
    await voice.hold(false);
    await delay(80);
    assert.deepEqual(received, ['1'], 'Capture still used the original session');
    assert.equal(heard.length, 0, 'Interruption discarded the queued output');

    await voice.speak('Follow-up result');
    send('1');
    await delay(60);
    assert.equal(heard.length, 0, 'Old audio stayed inaudible after the next announcement');
    assert.deepEqual(commands.slice(-3), [
      ['thread/realtime/stop', '1'],
      ['thread/realtime/start', '2'],
      ['thread/realtime/appendSpeech', '2'],
    ]);
    for (let frame = 0; frame < 4; frame++) {
      send('2');
      await delay(20);
    }
    assert.ok(heard.length, 'The fresh voice session reached the speaker');
  } finally {
    await voice.dispose();
    await Promise.all([...peers.values()].map(({ peer }) => peer.close()));
  }
});
