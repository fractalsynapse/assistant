import type { AppServer, AppServerMessage } from '@fractalsynapse/agent/codex';
import { isRecord } from '../../codex/src/protocol.js';
import type { AudioDevice } from './audio.js';
import type { DesktopSettings } from './settings.js';
import { VoiceInput } from './voice-input.js';
import type { ResumeOffer } from '../../voice/src/voice-memory.js';
import { VoicePeer } from './webrtc.js';

export interface VoiceLink {
  readonly handlesConversation?: boolean;
  readonly resumeOffer?: ResumeOffer | undefined;
  rememberConversation?(text: string): void;
  newConversation?(): Promise<void>;
  offeredResume?(id: number): void;
  prepare(): Promise<void>;
  hold(held: boolean): Promise<void> | void;
  feed(frame: Buffer): void;
  speak(text: string, current?: () => boolean): Promise<void>;
  interrupt(): void;
  close(): Promise<void>;
}

export type VoiceTranscriptKind = 'delta' | 'final' | 'handoff' | 'delegation';

export class RealtimeVoice implements VoiceLink {
  #opening: Promise<void> | undefined;
  #closing: Promise<void> | undefined;
  #start: AbortController | undefined;
  #peer: VoicePeer | undefined;
  #threadId: string | undefined;
  #idle: ReturnType<typeof setTimeout> | undefined;
  #held = false;
  readonly #input = new VoiceInput();
  #failure: Error | undefined;
  readonly #unsubscribe: () => void;

  constructor(
    private readonly server: AppServer,
    private readonly audio: AudioDevice,
    private readonly settings: () => Readonly<DesktopSettings>,
    private readonly transcript: (text: string, kind: VoiceTranscriptKind) => void,
    private readonly state: (state: string) => void,
  ) {
    this.#unsubscribe = server.onNotification((message) => this.#observe(message));
  }

  async prepare(): Promise<void> {
    if (this.#closing) await this.#closing;
    if (this.#opening) return this.#opening;
    if (this.#threadId) return;
    const opening = this.#open();
    this.#opening = opening;
    try {
      await opening;
    } finally {
      if (this.#opening === opening) this.#opening = undefined;
    }
  }

  hold(held: boolean): Promise<void> | void {
    this.#held = held;
    this.#touch();
    if (held) this.#input.reset();
    else return this.#input.drain();
  }

  feed(frame: Buffer): void {
    if (this.#held) this.#input.feed(frame);
  }

  async speak(text: string, current: () => boolean = () => true): Promise<void> {
    await this.prepare();
    if (this.#peer?.playbackInterrupted) {
      if (!current() || this.#held) return;
      // The next announcement must not reopen the interrupted peer's output.
      await this.close();
      await this.prepare();
    }
    if (!current() || this.#held || !this.#threadId) return;
    this.#peer?.allowPlayback();
    await this.server.request('thread/realtime/appendSpeech', {
      threadId: this.#threadId,
      text: 'Relay the following message aloud, then wait. Relay questions verbatim and do not answer them. Message: ' + text,
    }, AbortSignal.timeout(7000));
    this.#touch();
  }

  interrupt(): void {
    this.#peer?.interrupt();
  }

  async close(): Promise<void> {
    if (this.#closing) return this.#closing;
    this.#held = false;
    this.#input.discard();
    const closing = this.#close();
    this.#closing = closing;
    try {
      await closing;
    } finally {
      this.#closing = undefined;
    }
  }

  async dispose(): Promise<void> {
    this.#unsubscribe();
    await this.close();
  }

  async #open(): Promise<void> {
    const start = new AbortController();
    this.#start = start;
    this.#failure = undefined;
    const signal = AbortSignal.any([this.server.signal, start.signal, AbortSignal.timeout(18000)]);
    this.state('Connecting');
    try {
      const failed = () => { void this.close().catch(() => this.state('Unavailable')); };
      const peer = new VoicePeer(this.audio, failed, this.#input);
      this.#peer = peer;
      const offer = await peer.offer(signal);
      const opened = await this.server.request('thread/start', {
        ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only', environments: [],
        developerInstructions: 'Speak only the supplied announcements. Use no tools or delegation.',
      }, signal);
      if (!isRecord(opened) || !isRecord(opened.thread) || typeof opened.thread.id !== 'string') {
        throw new Error('Invalid voice thread');
      }
      const threadId = opened.thread.id;
      this.#threadId = threadId;
      const answer = waitForSdp(this.server, threadId, signal);
      const settings = this.settings();
      const [sdp] = await Promise.all([answer, this.server.request('thread/realtime/start', {
        version: 'v3', threadId, outputModality: 'audio',
        ...(settings.voice === 'default' ? {} : { voice: settings.voice }),
        transport: { type: 'webrtc', sdp: offer },
        includeStartupContext: false, clientManagedHandoffs: true, delegationAckFiller: false,
        prompt: 'You are the spoken interface for independent Codex tasks. The local client handles user transcripts. ' +
          'Stay quiet unless the controller requests an announcement. Relay questions verbatim and wait for the human. ' +
          'Voice persona: ' + settings.persona,
      }, signal)]);
      await peer.connect(sdp, signal);
      this.state('Ready');
      this.#touch();
    } catch (error) {
      start.abort();
      await this.#release();
      this.state('Unavailable');
      throw this.#failure ?? error;
    } finally {
      this.#start = undefined;
    }
  }

  #observe({ method, params }: AppServerMessage) {
    if (this.#closing || !this.#threadId || !isRecord(params) || params.threadId !== this.#threadId) return;
    if (method === 'thread/realtime/error') {
      this.#failure = voiceFailure(params.message);
      this.#start?.abort(this.#failure);
      void this.close().catch(() => this.state('Unavailable'));
      return;
    }
    if (method === 'thread/realtime/closed') {
      this.#failure ??= new Error('Codex closed the voice session');
      void this.close().catch(() => this.state('Unavailable'));
      return;
    }
    if (method === 'thread/realtime/transcript/done' && params.role === 'user' && typeof params.text === 'string') {
      this.transcript(params.text, 'final');
    } else if (method === 'thread/realtime/transcript/delta' && params.role === 'user' && typeof params.delta === 'string') {
      this.transcript(params.delta, 'delta');
    } else if (method === 'thread/realtime/itemAdded' && isRecord(params.item) &&
        params.item.type === 'handoff_request' && typeof params.item.input_transcript === 'string') {
      this.transcript(params.item.input_transcript, 'handoff');
    }
    if (method.startsWith('thread/realtime/transcript/')) this.#touch();
  }

  #touch(): void {
    clearTimeout(this.#idle);
    if (!this.#held && this.#threadId) {
      this.#idle = setTimeout(() => void this.close().catch(() => this.state('Unavailable')), 30_000);
      this.#idle.unref();
    }
  }

  async #close(): Promise<void> {
    this.#start?.abort();
    await this.#opening?.catch(() => undefined);
    await this.#release();
    this.state(this.#failure ? 'Unavailable' : 'Idle');
  }

  async #release(): Promise<void> {
    clearTimeout(this.#idle);
    const threadId = this.#threadId;
    const peer = this.#peer;
    this.#threadId = undefined;
    this.#peer = undefined;
    await Promise.allSettled([
      peer?.close(),
      threadId ? this.server.request('thread/realtime/stop', { threadId }, AbortSignal.timeout(1500)) : undefined,
    ]);
  }
}

function waitForSdp(server: AppServer, threadId: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const finish = (error?: Error, sdp?: string) => {
      unsubscribe();
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(sdp!);
    };
    const abort = () => finish(new Error('Voice negotiation stopped', { cause: signal.reason }));
    const unsubscribe = server.onNotification(({ method, params }) => {
      if (!isRecord(params) || params.threadId !== threadId) return;
      if (method === 'thread/realtime/sdp' && typeof params.sdp === 'string') finish(undefined, params.sdp);
      if (method === 'thread/realtime/error' || method === 'thread/realtime/closed') {
        finish(voiceFailure(params.message));
      }
    });
    signal.addEventListener('abort', abort, { once: true });
  });
}

function voiceFailure(message: unknown): Error {
  const status = typeof message === 'string' ? /(?:unexpected status|HTTP error:)\s+(\d{3})\b/.exec(message)?.[1] : undefined;
  return new Error(status ? 'Codex voice negotiation failed with HTTP ' + status : 'App Server rejected voice negotiation');
}
