import type { Context } from 'cordis';
import { isRecord } from '../../codex/src/protocol.js';
import type { RecordedVoice, SpokenReply } from './contracts.js';
import type { AssistantState } from './state.js';

export type Transcribe = (audio: Buffer, format: RecordedVoice['format'], signal: AbortSignal) => Promise<string>;

export async function transcript(input: RecordedVoice, transcribe: Transcribe, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const audio = Buffer.from(input.audio, 'base64');
  if (audio.length < 64) return '';
  const text = (await transcribe(audio, input.format, signal)).trim();
  signal.throwIfAborted();
  return text;
}

export class SpokenReplies {
  constructor(private readonly state: AssistantState, private readonly transcribe: Transcribe) {}

  async send(input: SpokenReply, signal: AbortSignal, device?: string) {
    if (this.state.hasAnswerReceipt(input)) return { outcome: 'answered' };
    this.state.checkQuestion(input);
    const text = await transcript(input, this.transcribe, signal);
    if (!text) return { outcome: 'empty' };
    const { id, taskId, questionId, revision } = input;
    this.state.answer({ id, taskId, questionId, revision, text: text.slice(0, 1500) }, input.playHere ? device : undefined);
    return { outcome: 'answered' };
  }
}

export function openAiTranscription(key: string): Transcribe {
  return async (audio, format, signal) => {
    const data = new FormData();
    data.set('file', new Blob([new Uint8Array(audio)], { type: 'audio/' + format }), 'reply.' + format);
    data.set('model', 'gpt-transcribe');
    const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', body: data, headers: { authorization: 'Bearer ' + key }, signal, redirect: 'error',
    });
    if (!response.ok) throw new Error('Voice transcription returned HTTP ' + response.status);
    const result: unknown = await response.json();
    if (!isRecord(result) || typeof result.text !== 'string') throw new Error('Invalid voice transcription');
    return result.text;
  };
}

declare module 'cordis' {
  interface Context { readonly spokenReplies: SpokenReplies; }
}

export function spokenRepliesPlugin(context: Context, options: { state: AssistantState; key: string }): void {
  context.provide('spokenReplies', new SpokenReplies(options.state, openAiTranscription(options.key)));
}
