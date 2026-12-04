export const voiceSampleRate = 48_000;
export const voiceFrameMs = 20;
export const voiceSampleBytes = 2;
export const voiceFrameSamples = voiceSampleRate * voiceFrameMs / 1000;
export const voiceFrameBytes = voiceFrameSamples * voiceSampleBytes;
export const maximumVoiceHoldMs = 15_000;

const maximumFrames = (maximumVoiceHoldMs + 1000) / voiceFrameMs;

/** Holds one capture until the media peer sends it in order. */
export class VoiceInput {
  readonly #frames: Buffer[] = [];
  #pending: Promise<void> | undefined;
  #settle: ((error?: Error) => void) | undefined;
  #fault: Error | undefined;

  reset(): void {
    this.discard();
    this.#fault = undefined;
  }

  discard(): void {
    this.#frames.length = 0;
    this.#fault = new Error('Voice capture stopped before all audio was sent');
    this.#finish(this.#fault);
  }

  feed(frame: Buffer): void {
    if (this.#fault || frame.length !== voiceFrameBytes) return;
    // Allow one second of headroom for a capture process delivering frames in a burst.
    if (this.#frames.length === maximumFrames) throw new Error('Voice capture exceeded the audio queue limit');
    this.#frames.push(frame);
  }

  drain(): Promise<void> | undefined {
    if (this.#fault) return Promise.reject(this.#fault);
    if (!this.#frames.length) return;
    return this.#pending ??= new Promise((resolve, reject) => {
      this.#settle = (error) => {
        if (error) reject(error);
        else resolve();
      };
    });
  }

  send(write: (frame: Buffer | undefined) => void): void {
    write(this.#frames.shift());
    if (this.#frames.length) return;
    this.#finish();
  }

  flush(write: (frame: Buffer) => void): void {
    for (const frame of this.#frames) write(frame);
    this.#frames.length = 0;
    this.#finish();
  }

  #finish(error?: Error): void {
    this.#settle?.(error);
    this.#pending = undefined;
    this.#settle = undefined;
  }
}
