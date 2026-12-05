import type { Context } from 'cordis';
import type { VoiceMemory } from '../../voice/src/voice-memory.js';
import type { RecordedVoice, VoiceNotice } from './contracts.js';
import { openAiSpeech, type RenderSpeech } from './realtime-speech.js';
import type { AssistantState } from './state.js';
import { delegateVoiceText } from './voice-delegation.js';
import { openAiTranscription, transcript, type Transcribe } from './voice-reply.js';
import { StateConflict } from './work-queue.js';

export class MobileVoice {
  readonly #recent = new Map<string, string[]>();
  #memoryGeneration = 0;

  constructor(
    private readonly state: AssistantState,
    private readonly transcribe: Transcribe,
    private readonly render: RenderSpeech,
    private readonly memory?: VoiceMemory,
  ) {}

  async talk(device: string, input: RecordedVoice, signal: AbortSignal) {
    const heard = (await transcript(input, this.transcribe, signal)).slice(0, 4000);
    if (!heard) return { outcome: 'empty' };
    const task = delegateVoiceText(heard);
    if (task) {
      this.state.submit({ id: input.id, text: task }, device);
      return { outcome: 'queued', heard, text: 'Task sent to Codex.' };
    }
    const profile = this.state.profile;
    const generation = this.#memoryGeneration;
    const previous = this.#recent.get(device) ?? [];
    const recall = profile.memoryEnabled ? [this.memory?.recall, ...previous].filter(Boolean).join('\n').slice(-6000) : '';
    const reply = await this.render({ text: heard, profile, recall }, signal);
    signal.throwIfAborted();
    if (profile.memoryEnabled && this.state.profile.memoryEnabled && generation === this.#memoryGeneration && reply.text) {
      if (!this.#recent.has(device) && this.#recent.size >= 24) this.#recent.delete(this.#recent.keys().next().value!);
      this.#recent.set(device, [...(this.#recent.get(device) ?? []).slice(-3), JSON.stringify({
        user: heard.slice(0, 700), assistant: reply.text.slice(0, 1000),
      })]);
      void this.memory?.remember({ user: heard, assistant: reply.text, interrupted: false }).catch(() => {});
    }
    return { outcome: 'conversation', heard, ...reply };
  }

  async notice(device: string, notice: VoiceNotice, signal: AbortSignal) {
    const text = this.#noticeText(device, notice);
    const speech = await this.render({ text, profile: this.state.profile, repeat: true }, signal);
    signal.throwIfAborted();
    this.#noticeText(device, notice);
    return speech;
  }

  clearMemory(): void {
    ++this.#memoryGeneration;
    this.#recent.clear();
  }

  revoke(device: string): void { this.#recent.delete(device); }

  #noticeText(device: string, { taskId, revision }: VoiceNotice): string {
    const task = this.state.assignedTask(taskId);
    const text = task?.question?.text ?? task?.result;
    if (this.state.speechTarget(taskId) !== device || task?.revision !== revision || !text) {
      throw new StateConflict('This spoken update is no longer available here');
    }
    if (task.question) this.state.checkQuestion({ taskId, revision, questionId: task.question.id });
    return text;
  }
}

declare module 'cordis' {
  interface Context { readonly mobileVoice: MobileVoice; }
}

export function mobileVoicePlugin(context: Context, options: { state: AssistantState; key: string; memory: VoiceMemory }): void {
  context.provide('mobileVoice', new MobileVoice(options.state, openAiTranscription(options.key),
    openAiSpeech(options.key), options.memory));
}
