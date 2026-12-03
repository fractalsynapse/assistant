import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

const samples = 960;
const sampleSize = 2;
const frameSize = samples * sampleSize;
const pcm = ['--raw', '--rate', '48000', '--format', 's16', '--latency', '20ms'];

export interface AudioDevice {
  capture(receive: (frame: Buffer) => void, failure: (error: Error) => void): () => void;
  play(frame: Buffer): void;
  interrupt(): void;
}

export class PipeWireAudio implements AudioDevice {
  #playback: ChildProcessByStdio<Writable, null, null> | undefined;
  #blocked = false;
  #playbackUnavailable = false;

  constructor(
    private readonly report: (error: Error) => void,
    private readonly playbackState: (playing: boolean) => void = () => {},
  ) {}

  capture(receive: (frame: Buffer) => void, failure: (error: Error) => void): () => void {
    const process = spawn('pw-cat', ['--record', ...pcm, '--channels', '1', '-'], {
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
    // Start only once the remote side sends audible data.
    if (!this.#playback && !audible(frame, 40)) return;
    const playback = this.#playback ??= this.#openPlayback();
    if (!playback.stdin.write(frame)) {
      this.#blocked = true;
      playback.stdin.once('drain', () => { if (this.#playback === playback) this.#blocked = false; });
    }
  }

  interrupt(): void {
    const playback = this.#playback;
    this.#playback = undefined;
    this.#blocked = false;
    this.#playbackUnavailable = false;
    if (playback) this.playbackState(false);
    playback?.stdin.destroy();
    playback?.kill();
  }

  #openPlayback() {
    const child = spawn('pw-cat', ['--playback', ...pcm, '--channels', '2', '-'], {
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
