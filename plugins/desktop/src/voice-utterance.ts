import { SpeechActivity } from './audio.js';
import { VoiceInput, voiceFrameMs } from './voice-input.js';

const leadFrames = 240 / voiceFrameMs;

/** One physical hold, including capture before a previous transcript settles. */
export class VoiceUtterance {
  readonly parts: string[] = [];
  partial = '';
  handoff: string | undefined;
  delegated = false;
  spoken = false;
  released = false;
  ready = false;
  drained = false;
  stopCapture?: () => void;
  finish?: ReturnType<typeof setTimeout>;
  readonly #activity = new SpeechActivity();
  readonly #leadIn: Buffer[] = [];
  readonly #pending = new VoiceInput();
  #sink: ((frame: Buffer) => void) | undefined;

  constructor(readonly token?: string, readonly reviewToken?: string) {}

  capture(frame: Buffer, interrupt: () => void): void {
    if (!this.spoken) {
      if (!this.#activity.detect(frame)) {
        this.#leadIn.push(frame);
        if (this.#leadIn.length > leadFrames) this.#leadIn.shift();
        return;
      }
      this.spoken = true;
      interrupt();
      for (const buffered of this.#leadIn) this.#send(buffered);
      this.#leadIn.length = 0;
    }
    this.#send(frame);
  }

  sendTo(sink: (frame: Buffer) => void): void {
    this.#sink = sink;
    this.#pending.flush(sink);
  }

  #send(frame: Buffer): void {
    if (this.#sink) return this.#sink(frame);
    this.#pending.feed(frame);
  }
}
