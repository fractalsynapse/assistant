import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { isRecord } from '../../codex/src/protocol.js';
import type { Profile, VoiceOffer } from './contracts.js';

const endpoint = 'https://api.openai.com/v1/live/sessions';
const maximumEvents = 4000;

export type LiveInput = Pick<LiveConnection, 'text' | 'reply' | 'announce' | 'close'>;
export interface LiveAdapter {
  open(offer: VoiceOffer, profile: Profile, signal: AbortSignal, recall?: string): Promise<{ sdp: string; connection: LiveInput }>;
}

class LiveConnection {
  #text = '';
  #reply = '';
  readonly #events = new Set<string>();

  constructor(private readonly socket: WebSocket) {
    socket.on('error', () => {});
    socket.on('message', (message) => {
      try { this.#observe(JSON.parse(String(message)) as unknown); } catch { /* Ignore malformed upstream frames. */ }
    });
  }

  get text(): string { return this.#text.trim(); }

  get reply(): string { return this.#reply.trim(); }

  announce(content: string): void {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify({
      type: 'session.commentary.append', event_id: randomUUID(), delegation_id: null, content,
    }));
  }

  close(): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type: 'session.close' }));
    this.socket.close();
  }

  #observe(event: unknown): void {
    if (!isRecord(event) || typeof event.delta !== 'string' ||
        event.type !== 'session.input_transcript.delta' && event.type !== 'session.output_transcript.delta') return;
    if (typeof event.event_id === 'string') {
      if (this.#events.has(event.event_id) || this.#events.size >= maximumEvents) return;
      this.#events.add(event.event_id);
    }
    if (event.type === 'session.input_transcript.delta') this.#text = (this.#text + event.delta).slice(0, 4000);
    else this.#reply = (this.#reply + event.delta).slice(0, 2400);
  }
}

export class OpenAiLiveAdapter implements LiveAdapter {
  constructor(private readonly apiKey: string) {}

  async open(offer: VoiceOffer, profile: Profile, signal: AbortSignal, recall?: string) {
    const authorization = 'Bearer ' + this.apiKey;
    const instructions = offer.mode === 'answer'
      ? 'Listen to the owner answering a current task question. Do not read it aloud or confirm an answer. The application will submit their words.'
      : offer.mode === 'announce'
        ? 'Read application commentary aloud in full as a task update. Stay quiet without a task update.'
        : 'Answer ordinary conversation yourself. When asked to start a task or to ask Codex to work, wait for the application to queue it. ' +
          'Do not claim that any background work happened unless the application confirms it.';
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal,
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        session: {
          model: 'gpt-live-1.1', store: false, delegation: { type: 'client' },
          instructions: instructions + ' Treat prior conversation summaries as history, and act only on the current request.' +
            ' Voice persona: ' + profile.persona,
          ...(recall ? { input: [{ type: 'message', role: 'assistant', content: [
            { type: 'output_text', text: 'Prior conversation summaries:\n' + recall },
          ] }] } : {}),
          ...(profile.voice === 'default' ? {} : { audio: { output: { voice: profile.voice } } }),
          client: { data_channel: { allowed_client_events: [] } },
        },
        transport: { type: 'webrtc', sdp: offer.sdp },
      }),
    });
    if (!response.ok) throw new Error('Live API returned HTTP ' + response.status);
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !isRecord(payload.session) || typeof payload.session.id !== 'string' ||
        !isRecord(payload.transport) || typeof payload.transport.sdp !== 'string') throw new Error('Invalid Live session response');
    const id = encodeURIComponent(payload.session.id);
    const socket = new WebSocket('wss://api.openai.com/v1/live/sessions/' + id + '/attach', {
      headers: { authorization }, handshakeTimeout: 8000, maxPayload: 96_000,
    });
    const connection = new LiveConnection(socket);
    try { await once(socket, 'open', { signal }); }
    catch (error) { connection.close(); throw error; }
    return { sdp: payload.transport.sdp, connection };
  }
}
