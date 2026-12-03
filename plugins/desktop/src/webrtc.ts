import { setTimeout as delay } from 'node:timers/promises';
import Opus from 'opusscript';
import { MediaStreamTrack, RTCPeerConnection, RtpHeader, RtpPacket, type RTCDataChannel } from 'werift';
import type { AudioDevice } from './audio.js';
import { voiceFrameMs, voiceFrameSamples, voiceSampleRate, type VoiceInput } from './voice-input.js';

const silence = Buffer.from([0xf8, 0xff, 0xfe]);

export class VoicePeer {
  readonly #peer = new RTCPeerConnection({ iceServers: [], iceUseIpv6: false });
  readonly #track = new MediaStreamTrack({ kind: 'audio' });
  readonly #channel: RTCDataChannel;
  readonly #encoder: Opus;
  readonly #decoder: Opus;
  #interval: ReturnType<typeof setInterval> | undefined;
  #closed = false;
  #playback: 'muted' | 'allowed' | 'interrupted' = 'muted';
  #sequence = 0;
  #timestamp = 0;

  constructor(
    private readonly audio: AudioDevice,
    private readonly fault: (error: Error) => void,
    private readonly input: VoiceInput,
  ) {
    // The bundled executable uses the self-contained codec instead of a separate WASM file.
    this.#encoder = new Opus(voiceSampleRate, 1, Opus.Application.VOIP, { wasm: false });
    this.#decoder = new Opus(voiceSampleRate, 2, Opus.Application.AUDIO, { wasm: false });
    this.#peer.addTrack(this.#track);
    this.#channel = this.#peer.createDataChannel('oai-events');
    this.#peer.onTrack.subscribe((track) => track.onReceiveRtp.subscribe((packet) => {
      if (this.#closed || this.#playback !== 'allowed') return;
      try {
        this.audio.play(this.#decoder.decode(packet.payload));
      } catch (error) {
        this.fault(error instanceof Error ? error : new Error('Voice playback failed'));
      }
    }));
    this.#peer.connectionStateChange.subscribe((state) => {
      if (!this.#closed && state === 'failed') this.fault(new Error('Voice media disconnected'));
    });
  }

  async offer(signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    await this.#peer.setLocalDescription(await this.#peer.createOffer());
    signal.throwIfAborted();
    const description = this.#peer.localDescription;
    if (!description) throw new Error('Voice media could not create an offer');
    return description.sdp;
  }

  async connect(answer: string, signal: AbortSignal): Promise<void> {
    await this.#peer.setRemoteDescription({ type: 'answer', sdp: answer });
    while (this.#peer.connectionState !== 'connected' || this.#channel.readyState !== 'open') {
      if (this.#closed || this.#peer.connectionState === 'failed') throw new Error('Voice media disconnected');
      try {
        await delay(50, undefined, { signal });
      } catch (error) {
        throw new Error('Voice negotiation stopped with media ' + this.#peer.connectionState +
          ' and events ' + this.#channel.readyState, { cause: error });
      }
    }
    signal.throwIfAborted();
    this.#interval = setInterval(() => this.#send(), voiceFrameMs);
    this.#interval.unref();
  }

  get playbackInterrupted(): boolean {
    return this.#playback === 'interrupted';
  }

  allowPlayback(): void {
    if (!this.playbackInterrupted) this.#playback = 'allowed';
  }

  interrupt(): void {
    if (this.#playback === 'allowed') this.#playback = 'interrupted';
    this.audio.interrupt();
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#interval);
    this.interrupt();
    try {
      await this.#peer.close();
    } finally {
      this.#encoder.delete();
      this.#decoder.delete();
    }
  }

  #send(): void {
    try {
      this.input.send((frame) => {
        const payload = frame ? this.#encoder.encode(frame, voiceFrameSamples) : silence;
        this.#sequence = (this.#sequence + 1) & 0xffff;
        this.#timestamp = (this.#timestamp + voiceFrameSamples) >>> 0;
        this.#track.writeRtp(new RtpPacket(new RtpHeader({
          sequenceNumber: this.#sequence, timestamp: this.#timestamp, ssrc: 1,
        }), payload));
      });
    } catch (error) {
      this.fault(error instanceof Error ? error : new Error('Voice capture failed'));
    }
  }
}
