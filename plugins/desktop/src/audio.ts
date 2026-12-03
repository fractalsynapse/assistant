import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import {
  voiceFrameBytes as frameSize, voiceFrameMs, voiceSampleBytes as sampleSize, voiceSampleRate as sampleRate,
} from './voice-input.js';
const outputChannels = 2;
const playbackDelayMs = 100;
const outputBytesPerMs = sampleRate * outputChannels * sampleSize / 1000;
const leadInBytes = outputBytesPerMs * playbackDelayMs;
const pendingLimit = outputBytesPerMs * 500;
const pcm = ['--raw', '--rate', String(sampleRate), '--format', 's16'];
const speechHighPass = 1 / (1 + 2 * Math.PI * 300 / sampleRate);

export interface AudioDevice {
  capture(receive: (frame: Buffer) => void, failure: (error: Error) => void): () => void;
  play(frame: Buffer): void;
  interrupt(): void;
}

/** Ignore steady low-frequency noise when deciding to interrupt playback. */
export class SpeechActivity {
  #previous: number | undefined;
  #filtered = 0;

  detect(frame: Buffer): boolean {
    let samplesAbove = 0;
    for (let index = 0; index + 1 < frame.length; index += sampleSize) {
      const value = frame.readInt16LE(index);
      this.#filtered = speechHighPass * (this.#filtered + value - (this.#previous ?? value));
      this.#previous = value;
      if (Math.abs(this.#filtered) >= 900 && ++samplesAbove >= 8) return true;
    }
    return false;
  }
}

type PlaybackProcess = ChildProcessByStdio<Writable, null, null>;

export class PipeWireAudio implements AudioDevice {
  #playback: PlaybackProcess | undefined;
  readonly #pending: Buffer[] = [];
  #pendingBytes = 0;
  #leadIn = Buffer.alloc(0);
  #playbackUnavailable = false;

  constructor(
    private readonly report: (error: Error) => void,
    private readonly playbackState: (playing: boolean) => void = () => {},
  ) {}

  capture(receive: (frame: Buffer) => void, failure: (error: Error) => void): () => void {
    const process = spawn('pw-cat', ['--record', ...pcm, '--latency', String(voiceFrameMs) + 'ms', '--channels', '1', '-'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let pending: Buffer = Buffer.alloc(0);
    let closed = false;
    const stop = () => {
      if (closed) return;
      closed = true;
      process.stdout.destroy();
      process.kill();
    };
    const lost = () => {
      if (closed) return;
      stop();
      failure(new Error('PipeWire microphone unavailable'));
    };
    process.once('error', lost);
    process.once('exit', lost);
    process.stdout.on('data', (chunk: Buffer) => {
      if (closed) return;
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= frameSize && !closed) {
        receive(pending.subarray(0, frameSize));
        pending = pending.subarray(frameSize);
      }
    });
    return stop;
  }

  play(frame: Buffer): void {
    if (this.#playbackUnavailable || !frame.length) return;
    if (this.#playback?.stdin.writableNeedDrain) {
      this.#enqueue(frame);
      return;
    }
    if (!this.#playback) {
      // Start with enough audible PCM to absorb short gaps between network packets.
      if (!this.#leadIn.length && !audible(frame, 40)) return;
      this.#leadIn = Buffer.concat([this.#leadIn, frame]);
      if (this.#leadIn.length < leadInBytes) return;
      frame = this.#leadIn;
      this.#leadIn = Buffer.alloc(0);
    }
    const playback = this.#playback ??= this.#openPlayback();
    this.#write(playback, frame);
  }

  interrupt(): void {
    const playback = this.#playback;
    this.#playback = undefined;
    this.#leadIn = Buffer.alloc(0);
    this.#pending.length = 0;
    this.#pendingBytes = 0;
    this.#playbackUnavailable = false;
    if (playback) this.playbackState(false);
    playback?.stdin.destroy();
    playback?.kill();
  }

  #enqueue(frame: Buffer): void {
    this.#pending.push(frame);
    this.#pendingBytes += frame.length;
    while (this.#pendingBytes > pendingLimit) {
      this.#pendingBytes -= this.#pending.shift()!.length;
    }
  }

  #write(playback: PlaybackProcess, frame: Buffer): void {
    if (!playback.stdin.write(frame)) playback.stdin.once('drain', () => this.#drain(playback));
  }

  #drain(playback: PlaybackProcess): void {
    while (this.#playback === playback && !playback.stdin.writableNeedDrain) {
      const frame = this.#pending.shift();
      if (!frame) return;
      this.#pendingBytes -= frame.length;
      this.#write(playback, frame);
    }
  }

  #openPlayback() {
    const child = spawn('pw-cat', [
      '--playback', ...pcm, '--latency', `${playbackDelayMs}ms`, '--channels', String(outputChannels), '-',
    ], {
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    const lost = () => {
      if (this.#playback !== child) return;
      this.interrupt();
      this.#playbackUnavailable = true;
      this.report(new Error('PipeWire speaker unavailable'));
    };
    child.once('error', lost);
    child.once('exit', lost);
    child.once('spawn', () => { if (this.#playback === child) this.playbackState(true); });
    child.stdin.on('error', lost);
    return child;
  }
}

export function audible(frame: Buffer, minimum: number): boolean {
  let samplesAbove = 0;
  for (let i = 0; i + 1 < frame.length; i += 2) {
    if (Math.abs(frame.readInt16LE(i)) >= minimum && ++samplesAbove >= 8) return true;
  }
  return false;
}
