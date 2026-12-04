import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import Opus from 'opusscript';
import { MediaStreamTrack, RTCPeerConnection, RtpHeader, RtpPacket } from 'werift';
import { LiveVoice } from '../dist/plugins/desktop/src/live-voice.js';
import { VoiceMemory } from '../dist/plugins/desktop/src/voice-memory.js';

test('GPT-Live uses native WebRTC, routes client delegation, and speaks a cold announcement without capture', { timeout: 12000 }, async () => {
  const remote = [];
  const heard = [];
  const commands = [];
  const incoming = [];
  const states = [];
  const memory = new VoiceMemory(':memory:', async () => ({ summary: 'The capital of New York is Albany.', topic: '' }));
  await memory.remember({ user: 'Capital of New York?', assistant: 'Albany.', interrupted: false });
  const encoder = new Opus(48000, 1, Opus.Application.VOIP, { wasm: false });
  const samples = Buffer.alloc(1920);
  const tones = [6, 9, 11, 15].map((period) => {
    for (let index = 0; index < 960; index++) {
      samples.writeInt16LE(Math.round(6000 * Math.sin(index / period)), index * 2);
    }
    return encoder.encode(samples, 960);
  });
  encoder.delete();
  const decoder = new Opus(48000, 2, Opus.Application.AUDIO, { wasm: false });
  const ordered = tones.map((tone) => decoder.decode(tone));
  decoder.delete();
  const voice = new LiveVoice('test-project-key', {
    capture() { assert.fail('An unsolicited announcement opened capture'); },
    play(frame) { heard.push(frame); }, interrupt() {},
  }, () => ({ voice: 'default', persona: 'Brief' }), (value, kind) => incoming.push([kind, value]),
  (state) => states.push(state), async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/live/sessions');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-project-key');
    const { session, transport } = JSON.parse(init.body);
    assert.equal(session.model, 'gpt-live-1.1');
    assert.equal(session.store, false);
    assert.equal(session.delegation.type, 'client');
    assert.match(session.input[0].content[0].text, /capital of New York is Albany/);
    const peer = new RTCPeerConnection({ iceServers: [], iceUseIpv6: false });
    const output = new MediaStreamTrack({ kind: 'audio' });
    const record = { peer, channel: undefined };
    remote.push(record);
    peer.addTrack(output);
    peer.onDataChannel.subscribe((channel) => {
      record.channel = channel;
      channel.stateChange.subscribe((state) => {
        if (state === 'open') channel.send(JSON.stringify({ type: 'session.started' }));
      });
      channel.onMessage.subscribe((data) => {
        const event = JSON.parse(String(data));
        commands.push(event);
        if (event.type === 'session.commentary.append') {
          channel.send(JSON.stringify({ type: 'session.commentary.appended', client_event_id: event.event_id }));
          for (const [sequence, index] of [[65534, 0], [0, 2], [65535, 1], [2, 3]]) {
            const timestamp = 960 * (index + (sequence === 2 ? 2 : 1));
            output.writeRtp(new RtpPacket(new RtpHeader({ sequenceNumber: sequence, timestamp, ssrc: 1 }), tones[index]));
          }
        }
        if (event.type === 'session.close') channel.send(JSON.stringify({ type: 'session.closed' }));
      });
    });
    await peer.setRemoteDescription({ type: 'offer', sdp: transport.sdp });
    await peer.setLocalDescription(await peer.createAnswer());
    return Response.json({ transport: { sdp: peer.localDescription.sdp } });
  }, memory);
  try {
    voice.hold(true);
    await voice.prepare();
    voice.feed(samples);
    remote[0].channel.send(JSON.stringify({ type: 'session.input_transcript.delta', delta: 'Ask Codex to check the notes' }));
    remote[0].channel.send(JSON.stringify({ type: 'session.delegation.created', delegation: { id: 'one', target: 'client' } }));
    await delay(35);
    assert.deepEqual(incoming, [['delta', 'Ask Codex to check the notes'], ['delegation', 'one']]);
    await voice.hold(false);
    await voice.close();

    await voice.speak('The task asks. Which color?');
    for (let remaining = 50; heard.length < ordered.length && remaining > 0; remaining--) await delay(20);
    assert.equal(heard.length, ordered.length, 'A missing packet did not stall the end of the announcement');
    assert.ok(heard.every((frame, index) => frame.equals(ordered[index])), 'The speaker received PCM decoded in RTP order');
    assert.equal(remote.length, 2);
    assert.deepEqual(commands.map(({ type }) => type), ['session.close', 'session.commentary.append']);
    assert.equal(commands[1].delegation_id, null);
    assert.match(commands[1].content, /Which color/);
    assert.equal(states.at(-1), 'Ready');
  } finally {
    await voice.close();
    await memory.close();
    await Promise.all(remote.map(({ peer }) => peer.close()));
  }
});
