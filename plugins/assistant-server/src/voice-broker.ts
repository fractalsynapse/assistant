import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Context } from 'cordis';
import type { VoiceOffer } from './contracts.js';
import type { AssistantState } from './state.js';
import { StateConflict, UnknownRecord } from './work-queue.js';
import { VoiceMemory } from '../../voice/src/voice-memory.js';
import { VoiceSummarizer } from '../../voice/src/voice-summary.js';
import { VoiceTextModel } from '../../voice/src/voice-text-model.js';
import { delegateVoiceText } from './voice-delegation.js';
import { OpenAiLiveAdapter, type LiveAdapter, type LiveInput } from './live.js';

const inputWindowMs = 2200;
const maximumSessionMs = 45_000;

type Outcome = 'conversation' | 'queued' | 'answered' | 'empty';
interface VoiceSession {
  owner: string;
  offer: VoiceOffer;
  lifetime: AbortController;
  timer: ReturnType<typeof setTimeout>;
  connection?: LiveInput;
  finish?: Promise<{ outcome: Outcome }>;
  remember?: boolean;
}

export class VoiceBroker {
  readonly #sessions = new Map<string, VoiceSession>();

  constructor(
    private readonly state: AssistantState,
    private readonly adapter: LiveAdapter,
    private readonly memory?: VoiceMemory,
    private readonly observe: (mode: VoiceOffer['mode'], outcome: Outcome) => void = () => {},
  ) {}

  async open(owner: string, offer: VoiceOffer) {
    this.#scope(owner, offer);
    if (this.#sessions.size >= 16 || [...this.#sessions.values()].some((item) => item.owner === owner)) {
      throw new StateConflict('Wait for your current voice session or cancel it');
    }
    const id = randomUUID();
    const lifetime = new AbortController();
    const timer = setTimeout(() => this.#close(id), maximumSessionMs);
    timer.unref();
    const session: VoiceSession = { owner, offer, lifetime, timer };
    this.#sessions.set(id, session);
    try {
      const profile = this.state.profile;
      const recall = offer.mode === 'talk' && profile.memoryEnabled ? this.memory?.recall : undefined;
      const opened = await this.adapter.open(offer, profile,
        AbortSignal.any([lifetime.signal, AbortSignal.timeout(18_000)]), recall);
      session.connection = opened.connection;
      if (lifetime.signal.aborted) session.connection.close();
      lifetime.signal.throwIfAborted();
      return { id, sdp: opened.sdp };
    } catch (error) {
      this.#close(id);
      throw error;
    }
  }

  finish(owner: string, id: string) {
    const session = this.#owned(owner, id);
    return session.finish ??= this.#finish(id, session).then((result) => {
      this.observe(session.offer.mode, result.outcome);
      return result;
    });
  }

  speak(owner: string, id: string): void {
    const session = this.#owned(owner, id);
    if (session.offer.mode !== 'announce') throw new StateConflict('No pending announcement for this voice session');
    const notice = this.#scope(owner, session.offer);
    if (notice) session.connection?.announce(notice);
  }

  cancel(owner: string, id: string): void {
    if (this.#sessions.get(id)?.owner === owner) this.#close(id);
  }

  revoke(owner: string): void {
    for (const [id, session] of this.#sessions) if (session.owner === owner) this.#close(id);
  }

  clearMemory(): void { this.memory?.clear(); }

  close(): void { for (const id of this.#sessions.keys()) this.#close(id); }

  #scope(owner: string, offer: VoiceOffer): string | undefined {
    if (offer.mode === 'answer' && offer.question && !offer.notice) {
      this.state.checkQuestion(offer.question);
      return;
    }
    if (offer.mode === 'talk' && !offer.question && !offer.notice) return;
    if (offer.mode === 'announce' && offer.notice && !offer.question) {
      const target = this.state.speechTarget(offer.notice.taskId);
      if (target && target !== owner) throw new StateConflict('The task speaks on another device');
      const task = this.state.assignedTask(offer.notice.taskId);
      const text = task?.question?.text ?? task?.result;
      if (task?.revision === offer.notice.revision && text) {
        return task.question ? 'Codex needs your input. ' + text + ' You can answer from the shared task inbox.'
          : 'Codex task update. ' + text;
      }
    }
    throw new StateConflict('The task or voice request changed');
  }

  #owned(owner: string, id: string): VoiceSession {
    const session = this.#sessions.get(id);
    if (!session || session.owner !== owner) throw new UnknownRecord('Voice session not found');
    return session;
  }

  async #finish(id: string, session: VoiceSession): Promise<{ outcome: Outcome }> {
    await delay(inputWindowMs, undefined, { signal: session.lifetime.signal });
    const text = session.connection?.text;
    if (!text) return { outcome: 'empty' };
    if (session.offer.question) {
      this.state.answer({ ...session.offer.question, id, text: text.slice(0, 1500) });
      return { outcome: 'answered' };
    }
    const task = session.offer.mode === 'talk' ? delegateVoiceText(text) : undefined;
    if (!task) {
      session.remember = session.offer.mode === 'talk';
      return { outcome: 'conversation' };
    }
    this.state.submit({ id, text: task });
    return { outcome: 'queued' };
  }

  #close(id: string): void {
    const session = this.#sessions.get(id);
    if (!session) return;
    this.#sessions.delete(id);
    clearTimeout(session.timer);
    session.lifetime.abort();
    const connection = session.connection;
    if (session.remember && connection?.text && connection.reply && this.state.profile.memoryEnabled) {
      void this.memory?.remember({ user: connection.text, assistant: connection.reply, interrupted: false }).catch(() => {});
    }
    connection?.close();
  }
}

declare module 'cordis' {
  interface Context { readonly voiceBroker: VoiceBroker; readonly assistantVoiceMemory: VoiceMemory; }
}

export function voiceBrokerPlugin(context: Context, options: { state: AssistantState; key: string; memoryPath: string; diagnostics?: boolean }): void {
  const summarizer = new VoiceSummarizer(new VoiceTextModel(options.key));
  const memory = new VoiceMemory(options.memoryPath, (exchange) => summarizer.summarize(exchange));
  const broker = new VoiceBroker(options.state, new OpenAiLiveAdapter(options.key), memory, (mode, outcome) => {
    if (options.diagnostics) console.log('Live voice ' + mode + ' outcome ' + outcome);
  });
  context.provide('voiceBroker', broker);
  context.provide('assistantVoiceMemory', memory);
  context.effect(() => async () => { broker.close(); await memory.close(); });
}
