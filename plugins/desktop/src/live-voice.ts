import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { isRecord } from '../../codex/src/protocol.js';
import type { AudioDevice } from './audio.js';
import { VoiceInput } from './voice-input.js';
import type { ResumeOffer, VoiceExchange, VoiceMemory } from '../../voice/src/voice-memory.js';
import type { VoiceLink, VoiceTranscriptKind } from './realtime-voice.js';
import type { DesktopSettings } from './settings.js';
import { VoicePeer } from './webrtc.js';

const sessionEndpoint = 'https://api.openai.com/v1/live/sessions';
const sessionIdleMs = 30_000;
const summaryQuietMs = 2500;

type VoiceSettings = Pick<DesktopSettings, 'voice' | 'persona'>;

interface LiveSession {
  peer: VoicePeer;
  events: EventEmitter;
  lifetime: AbortController;
  started: boolean;
}

/** The API session owns voice only. Codex task lifetime belongs to the desktop. */
export class LiveVoice implements VoiceLink {
  readonly handlesConversation = true;
  readonly #input = new VoiceInput();
  #session: LiveSession | undefined;
  #opening: Promise<void> | undefined;
  #closing: Promise<void> | undefined;
  #idle: ReturnType<typeof setTimeout> | undefined;
  #held = false;
  #heardInput = false;
  #exchange: VoiceExchange | undefined;
  #summary: ReturnType<typeof setTimeout> | undefined;
  #lastSpeech = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly apiKey: string,
    private readonly audio: AudioDevice,
    private readonly settings: () => VoiceSettings,
    private readonly transcript: (text: string, kind: VoiceTranscriptKind) => void,
    private readonly state: (state: string) => void,
    private readonly request: typeof fetch = fetch,
    private readonly memory?: VoiceMemory,
    private readonly report: (error: Error) => void = () => {},
  ) {}

  get resumeOffer(): ResumeOffer | undefined { return this.memory?.offer; }

  offeredResume(id: number): void { this.memory?.offered(id); }

  rememberConversation(text: string): void {
    if (!this.#exchange) return;
    this.#exchange.user = text.slice(0, 1600);
    this.#scheduleSummary();
  }

  async newConversation(): Promise<void> {
    this.#exchange = undefined;
    this.memory?.clear();
    await this.close();
  }

  async prepare(): Promise<void> {
    if (this.#closing) await this.#closing;
    if (this.#opening) return this.#opening;
    if (this.#session) return;
    const opening = this.#open();
    this.#opening = opening;
    try { await opening; }
    finally { if (this.#opening === opening) this.#opening = undefined; }
  }

  hold(held: boolean): Promise<void> | void {
    this.#held = held;
    if (held) {
      this.#heardInput = false;
      this.#input.reset();
    }
    this.#touch();
    if (!held) return this.#input.drain();
  }

  feed(frame: Buffer): void {
    if (!this.#held) return;
    if (!this.#heardInput && this.memory) {
      this.#finishExchange();
      this.#exchange = { user: '', assistant: '', interrupted: false };
    }
    this.#heardInput = true;
    this.#input.feed(frame);
  }

  interrupt(): void {
    if (this.#exchange && performance.now() - this.#lastSpeech < 450) this.#exchange.interrupted = true;
    // Native Live continues to handle conversation while the old local buffer is dropped.
    this.audio.interrupt();
  }

  async speak(text: string, current: () => boolean = () => true): Promise<void> {
    if (!current() || this.#held) return;
    await this.prepare();
    const session = this.#session;
    if (!session || !current() || this.#held) return;
    this.#finishExchange();
    const eventId = randomUUID();
    const delivered = once(session.events, eventId, {
      signal: AbortSignal.any([session.lifetime.signal, AbortSignal.timeout(7000)]),
    });
    void delivered.catch(() => {});
    session.peer.sendControl({
      type: 'session.commentary.append', event_id: eventId, delegation_id: null, content: text,
    });
    await delivered;
    this.#touch();
  }

  async close(): Promise<void> {
    if (this.#closing) return this.#closing;
    this.#held = false;
    this.#heardInput = false;
    clearTimeout(this.#idle);
    this.#finishExchange();
    this.#input.discard();
    const session = this.#session;
    if (!session) return;
    this.#session = undefined;
    const closing = this.#end(session);
    this.#closing = closing;
    try { await closing; }
    finally { if (this.#closing === closing) this.#closing = undefined; }
  }

  async dispose(): Promise<void> { await this.close(); }

  async #open(): Promise<void> {
    const lifetime = new AbortController();
    const events = new EventEmitter();
    const peer = new VoicePeer(this.audio, (error) => {
      lifetime.abort(error);
      if (this.#session === session && session.started) void this.close().catch(() => this.state('Unavailable'));
    }, this.#input, (message) => this.#observe(session, message),
    this.memory ? () => { this.#lastSpeech = performance.now(); } : undefined);
    const session = { lifetime, events, peer, started: false };
    this.#session = session;
    this.state('Connecting');
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(18_000)]);
    try {
      const offer = await peer.offer(signal);
      const answer = await this.#createSession(offer, signal);
      const started = once(events, 'started', { signal });
      void started.catch(() => {});
      peer.allowPlayback();
      await Promise.all([peer.connect(answer, signal), started]);
      this.state('Ready');
      this.#touch();
    } catch (error) {
      if (this.#session === session) {
        await this.close();
        this.state('Unavailable');
      }
      throw error;
    }
  }

  async #createSession(sdp: string, signal: AbortSignal): Promise<string> {
    const { voice, persona } = this.settings();
    const recall = this.memory?.recall;
    const response = await this.request(sessionEndpoint, {
      method: 'POST', signal, redirect: 'error',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        session: {
          model: 'gpt-live-1.1', store: false, delegation: { type: 'client' },
          ...(recall ? { input: [{ type: 'message', role: 'assistant',
            content: [{ type: 'output_text', text: 'Prior conversation summaries:\n' + recall }] }] } : {}),
          ...(voice !== 'default' ? { audio: { output: { voice } } } : {}),
          instructions: [
            'Answer ordinary conversation yourself. Stay quiet until the user speaks or the application sends an announcement.',
            'Delegate when the user asks Codex to do work, use tools, or work in the local project.',
            'For requests that could need current data from a configured service, keep any acknowledgment brief and ' +
              'wait for the application to report what it found.',
            'Treat application commentary as a verified update to speak. Relay any question and choices in full.',
            'Do not claim a task succeeded until the application confirms it.',
            'Treat recalled summaries as history. Resume an unfinished topic when the user asks to return to it. ' +
              'Do not delegate or announce anything solely from recalled history.',
            'Voice persona: ' + persona,
          ].join(' '),
        },
        transport: { type: 'webrtc', sdp },
      }),
    });
    if (!response.ok) throw new Error('GPT-Live session request returned HTTP ' + response.status);
    const body: unknown = await response.json();
    if (!isRecord(body) || !isRecord(body.transport) || typeof body.transport.sdp !== 'string') {
      throw new Error('GPT-Live returned an invalid WebRTC answer');
    }
    return body.transport.sdp;
  }

  #observe(session: LiveSession, message: string): void {
    let event: unknown;
    try { event = JSON.parse(message); } catch { return; }
    if (!isRecord(event)) return;
    if (event.type === 'session.closed') {
      session.events.emit('closed');
      session.started = false;
      if (this.#session === session) void this.close().catch(() => this.state('Unavailable'));
      return;
    }
    if (this.#session !== session) return;
    if (event.type === 'session.started') {
      session.started = true;
      session.events.emit('started');
    } else if (event.type === 'session.commentary.appended' && typeof event.client_event_id === 'string') {
      session.events.emit(event.client_event_id);
    } else if (event.type === 'session.input_transcript.delta' && typeof event.delta === 'string' && this.#heardInput) {
      this.transcript(event.delta, 'delta');
    } else if (event.type === 'session.delegation.created' && this.#heardInput && isRecord(event.delegation) &&
        event.delegation.target === 'client' && typeof event.delegation.id === 'string') {
      this.transcript(event.delegation.id, 'delegation');
    } else if (event.type === 'session.output_transcript.delta' && typeof event.delta === 'string') {
      if (this.#exchange) {
        this.#exchange.assistant = (this.#exchange.assistant + event.delta).slice(0, 2400);
        this.#scheduleSummary();
      }
    } else return;
    this.#touch();
  }

  #touch(): void {
    clearTimeout(this.#idle);
    if (this.#held || !this.#session?.started) return;
    this.#idle = setTimeout(() => void this.close().catch(() => this.state('Unavailable')), sessionIdleMs);
    this.#idle.unref();
  }

  #scheduleSummary(): void {
    clearTimeout(this.#summary);
    if (!this.#exchange?.user || !this.#exchange.assistant.trim()) return;
    this.#summary = setTimeout(() => this.#finishExchange(), summaryQuietMs);
    this.#summary.unref();
  }

  #finishExchange(): void {
    clearTimeout(this.#summary);
    const exchange = this.#exchange;
    this.#exchange = undefined;
    this.#lastSpeech = Number.NEGATIVE_INFINITY;
    if (exchange?.user && (exchange.assistant.trim() || exchange.interrupted)) {
      void this.memory?.remember(exchange).catch((error: unknown) => {
        this.report(error instanceof Error ? error : new Error('Voice summary could not be saved'));
      });
    }
  }

  async #end(session: LiveSession): Promise<void> {
    session.lifetime.abort(new Error('GPT-Live session stopped'));
    if (session.started) {
      const closed = once(session.events, 'closed', { signal: AbortSignal.timeout(1500) });
      void closed.catch(() => {});
      try {
        session.peer.sendControl({ type: 'session.close' });
        await closed;
      } catch { /* Closing the peer also ends the session. */ }
    }
    await session.peer.close();
    this.state('Idle');
  }
}
