import { setTimeout as delay } from 'node:timers/promises';
import Opus from 'opusscript';
import { MediaStreamTrack, RTCPeerConnection, RtpHeader, RtpPacket, type RTCDataChannel } from 'werift';
import type { AudioDevice } from './audio.js';

const silence = Buffer.from([0xf8, 0xff, 0xfe]);
const frameSamples = 960;

export class VoicePeer {
  readonly #peer = new RTCPeerConnection({ iceServers: [], iceUseIpv6: false });
  readonly #track = new MediaStreamTrack({ kind: 'audio' });
  readonly #channel: RTCDataChannel;
  readonly #encoder: Opus;
  readonly #decoder: Opus;
  readonly #input: Buffer[] = [];
  #interval: ReturnType<typeof setInterval> | undefined;
  #closed = false;
  #playbackAllowed = false;
  #sequence = 0;
  #timestamp = 0;

  constructor(private readonly audio: AudioDevice, private readonly fault: (error: Error) => void) {
    // The bundled executable uses the self-contained codec instead of a separate WASM file.
    this.#encoder = new Opus(48000, 1, Opus.Application.VOIP, { wasm: false });
    this.#decoder = new Opus(48000, 2, Opus.Application.AUDIO, { wasm: false });
    this.#peer.addTrack(this.#track);
    this.#channel = this.#peer.createDataChannel('oai-events');
    this.#peer.onTrack.subscribe((track) => track.onReceiveRtp.subscribe((packet) => {
      if (this.#closed || !this.#playbackAllowed) return;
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
    this.#interval = setInterval(() => this.#send(), 20);
    this.#interval.unref();
  }

  startCapture(): void {
    this.#input.length = 0;
  }

  feed(frame: Buffer): void {
    if (this.#closed || frame.length !== frameSamples * 2) return;
    if (this.#input.length >= 60) this.#input.shift();
    this.#input.push(frame);
  }

  allowPlayback(): void {
    this.audio.interrupt();
    this.#playbackAllowed = true;
  }

  interrupt(): void {
    this.#playbackAllowed = false;
    this.audio.interrupt();
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#interval);
    this.#input.length = 0;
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
      const frame = this.#input.shift();
      const payload = frame ? this.#encoder.encode(frame, frameSamples) : silence;
      this.#sequence = (this.#sequence + 1) & 0xffff;
      this.#timestamp = (this.#timestamp + frameSamples) >>> 0;
      this.#track.writeRtp(new RtpPacket(new RtpHeader({
        sequenceNumber: this.#sequence, timestamp: this.#timestamp, ssrc: 1,
      }), payload));
    } catch (error) {
      this.fault(error instanceof Error ? error : new Error('Voice capture failed'));
    }
  }
}
