import { setTimeout as delay } from 'node:timers/promises';
import { AssistantClient } from '../../assistant-server/src/client.js';
import { snapshotSchema, voiceAnswer, voiceOutcome, type Task, type VoiceOffer } from '../../assistant-server/src/contracts.js';
import { PipeWireAudio } from '../../desktop/src/audio.js';
import { DesktopShortcut, ShortcutGate } from '../../desktop/src/shortcut.js';
import { VoiceInput } from '../../desktop/src/voice-input.js';
import { VoicePeer } from '../../desktop/src/webrtc.js';

interface Session {
  lifetime: AbortController;
  mode: VoiceOffer['mode'];
  input: VoiceInput;
  peer: VoicePeer;
  open?: Promise<void>;
  stop?: () => void;
  id?: string;
}

export class WorkstationVoice {
  readonly #audio: PipeWireAudio;
  readonly #shortcut: DesktopShortcut;
  #active: Session | undefined;
  #previous = Promise.resolve();
  #closing = false;
  #captureEnabled = true;
  #speechEnabled = true;
  #providerOnline: boolean | undefined;

  constructor(private readonly client: AssistantClient, private readonly report: (message: string) => void,
              private readonly provider: (online: boolean) => void = () => {}) {
    this.#audio = new PipeWireAudio((error) => report(error.message));
    this.#shortcut = new DesktopShortcut(new ShortcutGate((held, reason) => {
      if (held) this.press();
      else this.release(reason === 'released');
    }), report);
  }

  async run(shortcut: string, signal: AbortSignal): Promise<void> {
    await this.#shortcut.register(shortcut);
    this.report(shortcut + " · Mic off");
    const announced = new Map<string, number>();
    let baseline = true;
    while (!signal.aborted) {
      try {
        const view = snapshotSchema.parse(await (await this.client.send('/snapshot', undefined, signal)).json());
        const online = view.providers.some((item) => item.status === 'online');
        if (this.#providerOnline !== online) this.provider(online);
        this.#providerOnline = online;
        const pending = view.tasks.filter((task) => view.assignedTaskIds.includes(task.id));
        if (!baseline && !this.#active && this.#speechEnabled && view.voiceAvailable) {
          const next = pending.find((task) => (task.question || task.result) && !view.speechTargets?.[task.id] &&
            (announced.get(task.id) ?? -1) < task.revision);
          if (next) {
            announced.set(next.id, next.revision);
            this.#announce(next);
          }
        }
        if (baseline) for (const task of pending) announced.set(task.id, task.revision);
        baseline = false;
      } catch {
        if (!signal.aborted) this.report('Shared inbox unavailable');
      }
      await delay(1000, undefined, { signal }).catch(() => {});
    }
  }

  setCapture(enabled: boolean): void {
    this.#captureEnabled = enabled;
    if (!enabled) this.release(false);
    this.report(enabled ? 'Ready · Mic off' : 'Voice paused · Mic off');
  }

  setSpeech(enabled: boolean): void {
    this.#speechEnabled = enabled;
    if (!enabled && this.#active?.mode === 'announce') void this.#end(this.#active);
  }

  press(): void {
    if (this.#closing || !this.#captureEnabled) return;
    const previous = this.#active;
    if (previous) void this.#end(previous);
    const session = this.#begin({ mode: 'talk' });
    session.stop = this.#audio.capture((frame) => {
      if (this.#active !== session) return;
      try { session.input.feed(frame); }
      catch { void this.#end(session); }
    }, (error) => {
      this.report(error.message);
      void this.#end(session);
    });
    this.report('Listening');
  }

  release(send: boolean): void {
    const session = this.#active;
    if (!session?.stop) return;
    session.stop();
    delete session.stop;
    this.report('Microphone off');
    if (send) void this.#finish(session);
    else void this.#end(session);
  }

  async close(): Promise<void> {
    this.#closing = true;
    await this.#shortcut.close();
    if (this.#active) await this.#end(this.#active);
    await this.#previous;
  }

  #begin(offer: Omit<VoiceOffer, 'sdp'>): Session {
    const input = new VoiceInput();
    const lifetime = new AbortController();
    const peer = new VoicePeer({
      capture: (read, fail) => this.#audio.capture(read, fail),
      interrupt: () => this.#audio.interrupt(),
      play: (frame) => { if (offer.mode === 'talk' || this.#speechEnabled) this.#audio.play(frame); },
    }, (error) => {
      if (lifetime.signal.aborted) return;
      this.report(error.message);
      void this.#end(session);
    }, input);
    const session: Session = { lifetime, input, peer, mode: offer.mode };
    const previous = this.#previous;
    this.#active = session;
    session.open = (async () => {
      await previous;
      const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(24_000)]);
      const sdp = await peer.offer(signal);
      // Finish reading the open response so shutdown can cancel the allocated session.
      const opened = voiceAnswer.parse(await (await this.client.send('/voice/open', { ...offer, sdp })).json());
      session.id = opened.id;
      signal.throwIfAborted();
      peer.allowPlayback();
      await peer.connect(opened.sdp, signal);
    })();
    void session.open.catch((error: unknown) => {
      if (lifetime.signal.aborted) return;
      this.report(error instanceof Error ? error.message : 'Voice connection failed');
      void this.#end(session);
    });
    return session;
  }

  async #finish(session: Session): Promise<void> {
    try {
      await session.open;
      const signal = session.lifetime.signal;
      const drained = session.input.drain();
      if (drained) await drained;
      const outcome = voiceOutcome.parse(await (await this.client.send('/voice/finish', { id: session.id }, signal)).json());
      if (outcome.outcome === 'queued') this.report('Codex task queued');
      if (outcome.outcome === 'empty') this.report('No speech was detected');
      if (outcome.outcome === 'conversation') await delay(12_000, undefined, { signal });
    } catch (error) {
      if (!session.lifetime.signal.aborted) this.report(error instanceof Error ? error.message : 'Voice request failed');
    } finally { await this.#end(session); }
  }

  #announce(task: Task): void {
    const session = this.#begin({ mode: 'announce', notice: { taskId: task.id, revision: task.revision } });
    void (async () => {
      try {
        await session.open;
        const signal = session.lifetime.signal;
        await this.client.send('/voice/speak', { id: session.id }, signal);
        await delay(14_000, undefined, { signal });
      } catch (error) {
        if (!session.lifetime.signal.aborted) this.report(error instanceof Error ? error.message : 'Announcement unavailable');
      } finally { await this.#end(session); }
    })();
  }

  #end(session: Session): Promise<void> {
    if (session.lifetime.signal.aborted) return this.#previous;
    session.stop?.();
    delete session.stop;
    session.lifetime.abort();
    session.input.discard();
    if (this.#active === session) this.#active = undefined;
    session.peer.interrupt();
    return this.#previous = (async () => {
      await Promise.allSettled([session.open, session.peer.close()]);
      if (session.id) await this.client.send('/voice/cancel', { id: session.id }).catch(() => {});
    })();
  }
}
