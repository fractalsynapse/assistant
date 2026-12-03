import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

const samples = 960;
const sampleSize = 2;
const frameSize = samples * sampleSize;
const sampleRate = 48_000;
const outputChannels = 2;
const playbackDelayMs = 100;
const leadInBytes = sampleRate * outputChannels * sampleSize * playbackDelayMs / 1000;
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

export class PipeWireAudio implements AudioDevice {
  #playback: ChildProcessByStdio<Writable, null, null> | undefined;
  #leadIn = Buffer.alloc(0);
  #blocked = false;
  #playbackUnavailable = false;

  constructor(
    private readonly report: (error: Error) => void,
    private readonly playbackState: (playing: boolean) => void = () => {},
  ) {}

  capture(receive: (frame: Buffer) => void, failure: (error: Error) => void): () => void {
    const process = spawn('pw-cat', ['--record', ...pcm, '--latency', '20ms', '--channels', '1', '-'], {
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
    if (this.#playbackUnavailable || this.#blocked) return;
    if (!this.#playback) {
      // Start with enough audible PCM to absorb short gaps between network packets.
      if (!this.#leadIn.length && !audible(frame, 40)) return;
      this.#leadIn = Buffer.concat([this.#leadIn, frame]);
      if (this.#leadIn.length < leadInBytes) return;
      frame = this.#leadIn;
      this.#leadIn = Buffer.alloc(0);
    }
    const playback = this.#playback ??= this.#openPlayback();
    if (!playback.stdin.write(frame)) {
      this.#blocked = true;
      playback.stdin.once('drain', () => { if (this.#playback === playback) this.#blocked = false; });
    }
  }

  interrupt(): void {
    const playback = this.#playback;
    this.#playback = undefined;
    this.#leadIn = Buffer.alloc(0);
    this.#blocked = false;
    this.#playbackUnavailable = false;
    if (playback) this.playbackState(false);
    playback?.stdin.destroy();
    playback?.kill();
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
