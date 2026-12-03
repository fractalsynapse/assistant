import { SpeechActivity, type AudioDevice } from './audio.js';
import type { WatchCurrentResult, WatchNotice, WatchReplyResult, WatchStatus } from '../../watch/src/contracts.js';
import type { LocalQuestion } from './input-request.js';
import type { VoiceLink, VoiceTranscriptKind } from './realtime-voice.js';
import type { LocalTask } from './task-store.js';
import { voiceFrameMs } from './voice-input.js';

const speechLeadFrames = 240 / voiceFrameMs;

interface VoiceTasks {
  readonly question: LocalQuestion | undefined;
  start(text: string): string;
  converse(text: string): string;
  newConversation(): boolean;
  answer(token: string, text: string): boolean;
  list(): readonly LocalTask[];
}

interface VoiceActions {
  enabled(): boolean;
  microphone(state: string): void;
  failure(error: Error): void;
  openReview?(url: string): Promise<void>;
}

interface VoiceWatches {
  readonly notice: WatchNotice | undefined;
  readonly reply: { token: string; text: string; source: string } | undefined;
  readonly review: { token: string; source: string } | undefined;
  list(): readonly WatchStatus[];
  acknowledge(key: string): boolean;
  answer(token: string, text: string): Promise<WatchReplyResult>;
  reviewLink(token: string): Promise<string | undefined>;
  watchCurrent?(source: string, scope?: string): Promise<WatchCurrentResult>;
}

interface Utterance {
  token: string | undefined;
  reviewToken: string | undefined;
  parts: string[];
  partial: string;
  handoff: string | undefined;
  spoken: boolean;
  activity: SpeechActivity;
  leadIn: Buffer[];
  released: boolean;
  ready: boolean;
  drained: boolean;
  stopCapture?: () => void;
  finish?: ReturnType<typeof setTimeout>;
}

function transcriptKey(text: string): string {
  return text.trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ').toLowerCase();
}

function replyText(text: string): string | undefined {
  const reply = /^(?:please )?answer(?:[,:]?\s+(.+)|[?.!]*$)/is.exec(text);
  return reply ? reply[1]?.trim() ?? '' : undefined;
}

export class VoiceController {
  #input: Utterance | undefined;
  #announced: string | undefined;
  #remoteOffered: string | undefined;
  #completion: LocalTask[] = [];
  #reporting = false;
  #announcementPending = false;

  constructor(
    private readonly tasks: VoiceTasks,
    private readonly voice: VoiceLink,
    private readonly audio: AudioDevice,
    private readonly state: VoiceActions,
    private readonly watches?: VoiceWatches,
  ) {}

  press(): void {
    if (this.#input || !this.state.enabled()) return;
    const input: Utterance = {
      token: this.#questionToken(), reviewToken: this.watches?.review?.token,
      parts: [], partial: '', handoff: undefined,
      spoken: false, activity: new SpeechActivity(), leadIn: [], released: false, ready: false, drained: false,
    };
    this.#input = input;
    this.voice.hold(true);
    this.state.microphone('Connecting');
    input.stopCapture = this.audio.capture((frame) => {
      try {
        this.#capture(input, frame);
      } catch (error) {
        this.#failed(input, error);
      }
    }, (error) => this.#failed(input, error));
    const connecting = this.voice.prepare();
    void connecting.then(() => {
      if (this.#input !== input) return;
      input.ready = true;
      if (input.released) this.#schedule(input);
      else this.state.microphone('Listening');
    }, (error: unknown) => this.#failed(input, error));
  }

  release(): void {
    const input = this.#input;
    if (!input || input.released) return;
    input.released = true;
    input.stopCapture?.();
    const pending = this.voice.hold(false);
    if (!input.spoken && !input.parts.length && !input.partial.trim() && !input.handoff) {
      // A silent hold sent no user audio. Allow the next press without a transcript wait.
      this.#clear(input);
      void pending?.catch(() => {});
      void this.#announce();
      return;
    }
    this.state.microphone('Off');
    const drained = () => {
      if (this.#input !== input) return;
      input.drained = true;
      this.#schedule(input);
    };
    if (pending) void pending.then(drained, (error: unknown) => this.#failed(input, error));
    else drained();
  }

  cancelCapture(): void {
    const input = this.#input;
    if (!input) return;
    this.#clear(input);
    this.voice.interrupt();
    void this.voice.close().catch((error) => this.#error(error));
  }

  transcript(text: string, kind: VoiceTranscriptKind): void {
    const input = this.#input;
    if (!input || !this.state.enabled()) return;
    if (kind === 'delta') {
      if (input.handoff) input.parts.push(input.handoff);
      input.handoff = undefined;
      input.partial += text;
      if (input.partial.trim()) this.#schedule(input);
      return;
    }
    const words = text.trim();
    if (!words) return;
    if (kind === 'handoff') {
      // A model-generated handoff can rephrase the request. Route only corroborated user words.
      if (!input.partial.trim() || transcriptKey(words) !== transcriptKey(input.partial)) return;
      input.handoff = input.partial.trim();
    } else {
      input.handoff = undefined;
      input.parts.push(words);
    }
    input.partial = '';
    this.#schedule(input);
  }

  taskChanged(task?: LocalTask): void {
    if (task?.status === 'completed' || task?.status === 'failed') this.#completion.push(task);
    if (!this.#input) void this.#announce();
  }

  async pause(): Promise<void> {
    if (this.#input) this.#clear(this.#input);
    this.#announced = undefined;
    this.#remoteOffered = undefined;
    await this.voice.close();
  }

  #capture(input: Utterance, frame: Buffer): void {
    if (this.#input !== input || input.released || !this.state.enabled()) return;
    if (!input.spoken) {
      if (!input.activity.detect(frame)) {
        input.leadIn.push(frame);
        if (input.leadIn.length > speechLeadFrames) input.leadIn.shift();
        return;
      }
      input.spoken = true;
      this.voice.interrupt();
      for (const buffered of input.leadIn) this.voice.feed(buffered);
      input.leadIn.length = 0;
    }
    this.voice.feed(frame);
  }

  #schedule(input: Utterance): void {
    if (!input.released || !input.ready || !input.drained) return;
    clearTimeout(input.finish);
    // A handoff can precede its final by seconds, so it uses the recovery window.
    const complete = !input.partial.trim() && !input.handoff && input.parts.length > 0;
    input.finish = setTimeout(() => {
      if (this.#input !== input) return;
      void this.#finish(input).catch((error) => this.#error(error)).finally(() => this.#announce());
    }, complete ? 750 : 5500);
  }

  async #finish(input: Utterance): Promise<void> {
    this.#clear(input);
    const noTranscript = input.spoken && !input.parts.length && !input.handoff;
    if (input.partial.trim() || noTranscript) {
      // Retire the old thread so a late final cannot become part of the next hold.
      await this.voice.close();
      if (this.#canAnnounce()) {
        await this.voice.speak('I did not catch the full request. Please repeat it.', () => this.#canAnnounce());
      }
      return;
    }
    if (input.handoff) {
      // Stop the producer of the outstanding final before routing the fallback.
      await this.voice.close();
      input.parts.push(input.handoff);
    }
    await this.#route(input.parts.join(' '), input.token, input.reviewToken);
  }

  #clear(input: Utterance): void {
    this.#input = undefined;
    clearTimeout(input.finish);
    if (!input.released) input.stopCapture?.();
    this.state.microphone('Off');
  }

  async #route(text: string, token?: string, reviewToken?: string): Promise<void> {
    if (!text || !this.state.enabled()) return;
    if (/^(?:what(?:['’]s| is) running|list (?:my )?tasks|task status)[?.!]*$/i.test(text)) {
      const running = this.tasks.list().filter((task) => task.status === 'running' || task.status === 'waiting');
      const remote = this.watches?.list().filter((task) => task.status === 'running' || task.status === 'waiting') ?? [];
      const status = [
        ...running.map((task) => ({ label: task.label, status: task.status })),
        ...remote.map((task) => ({ label: task.source + ' ' + task.label, status: task.status })),
      ];
      return this.voice.speak(status.length ? status.map((task) =>
        task.label + (task.status === 'waiting' ? ' is waiting for you.' : ' is running.'),
      ).join(' ') : 'No tasks are running.');
    }
    const follow = /^(?:please )?watch (?:my |the )?current arc ?nexus workflow(?: in project ([a-z0-9_-][a-z0-9._-]{0,127}))?$/
      .exec(transcriptKey(text));
    if (follow) return this.#watchCurrent(follow[1]);
    if (/^(?:please )?(?:start (?:a )?)?new conversation[?.!]*$/i.test(text)) {
      const started = this.tasks.newConversation();
      return this.voice.speak(started ? 'I started a new conversation.' : 'There is no saved conversation to reset.');
    }
    const task = /^(?:please )?start (?:a )?task(?: to)?[,:]?\s+(.+)$/is.exec(text)?.[1];
    if (task) {
      this.tasks.start(task);
      return this.voice.speak('I started the task.', () => !this.tasks.question);
    }
    if (/^(?:please )?repeat (?:the |my )?question[?.!]*$/i.test(text)) {
      const remote = this.watches?.reply;
      if (!this.tasks.question && remote) {
        await this.#offerRemoteQuestion(remote.token, remote.source + ' asks. ' + remote.text);
        return;
      }
      this.#announced = undefined;
      return;
    }
    if (/^(?:please )?open (?:the |my )?review[?.!]*$/i.test(text)) return this.#openReview(reviewToken);
    if (token?.startsWith('watch:')) return this.#answerRemote(token, text);
    if (token) {
      if (!this.tasks.answer(token, text)) {
        this.#announced = undefined;
        await this.voice.speak('That answer did not match the question, or the question is no longer current.');
      }
      return;
    }
    if (this.tasks.question) {
      this.#announced = undefined;
      return;
    }
    if (replyText(text) !== undefined) return this.voice.speak('There is no current question to answer.');
    this.tasks.converse(text);
  }

  async #watchCurrent(scope?: string): Promise<void> {
    const result = await this.watches?.watchCurrent?.('ArcNexus', scope);
    if (!this.#canAnnounce()) return;
    let message: string;
    switch (result?.outcome) {
      case 'added':
        message = 'I am watching the current ArcNexus workflow in project ' + result.scope + '.';
        break;
      case 'already-watching':
        message = 'I am already watching that ArcNexus workflow.';
        break;
      case 'ambiguous':
        message = scope
          ? 'More than one ArcNexus connection matches that project. Choose the connection in settings.'
          : 'Which ArcNexus project? Say watch my current ArcNexus workflow in project, followed by its name.';
        break;
      case 'no-connection':
        message = 'No configured ArcNexus connection matches. Check your MCP services in settings.';
        break;
      case 'no-workflow':
        message = 'There is no active ArcNexus workflow in that project.';
        break;
      default:
        message = 'I could not check the current ArcNexus workflow.';
    }
    await this.voice.speak(message, () => this.#canAnnounce());
  }

  async #announce(): Promise<void> {
    this.#announcementPending = true;
    if (this.#reporting || !this.#canAnnounce()) return;
    this.#reporting = true;
    try {
      while (this.#announcementPending && this.#canAnnounce()) {
        this.#announcementPending = false;
        if (await this.#announceNext()) this.#announcementPending = true;
      }
    } catch (error) {
      this.#error(error);
    } finally {
      this.#reporting = false;
    }
  }

  #canAnnounce(): boolean {
    return !this.#input && this.state.enabled();
  }

  async #announceNext(): Promise<boolean> {
    const question = this.tasks.question;
    if (question && question.token !== this.#announced) {
      const choices = question.choices.length ? ' Choices are ' + question.choices.join(', ') + '.' : '';
      let accepted = false;
      await this.voice.speak('A local task needs your input. ' + question.text + choices, () => {
        accepted = this.#canAnnounce() && this.tasks.question?.token === question.token;
        return accepted;
      });
      if (accepted && this.state.enabled()) this.#announced = question.token;
      return accepted;
    }
    const completion = this.#completion[0];
    if (!completion) {
      const notice = this.watches?.notice;
      return notice ? this.#announceWatch(notice) : false;
    }
    const result = completion.status === 'completed'
      ? ' finished.' + (completion.detail ? ' ' + completion.detail : '')
      : ' could not finish.';
    let accepted = false;
    await this.voice.speak('Task ' + completion.label + result, () => {
      accepted = this.#canAnnounce();
      return accepted;
    });
    if (accepted) this.#completion.shift();
    return accepted;
  }

  async #announceWatch(notice: WatchNotice): Promise<boolean> {
    const action = {
      question: ' needs your input. Open the platform to reply.',
      review: ' has a review waiting in the platform.' + (notice.reviewToken ? ' Say open the review to view it.' : ''),
      completed: ' finished.',
      failed: ' could not finish.',
      'access-denied': ' could not be checked. Check the service connection and permissions in settings.',
      'reply-queued': ' queued your reply.',
      'reply-uncertain-open': ' still shows the question as open. I could not confirm your reply. Check the task in the platform.',
      'reply-uncertain-moved': ' has moved on from the question. I could not confirm your reply. Check the task in the platform.',
    }[notice.kind];
    if (notice.replyToken) {
      const accepted = await this.#offerRemoteQuestion(notice.replyToken, notice.source + ' ' + notice.label + ' asks. ' + notice.text);
      return accepted && this.watches?.acknowledge(notice.key) === true;
    }
    let accepted = false;
    await this.voice.speak(notice.source + ' ' + notice.label + action, () => {
      accepted = this.#canAnnounce() && this.watches?.notice?.key === notice.key;
      return accepted;
    });
    return accepted && this.watches?.acknowledge(notice.key) === true;
  }

  #questionToken(): string | undefined {
    const current = this.watches?.reply?.token;
    return this.tasks.question?.token ?? (current === this.#remoteOffered ? current : undefined);
  }

  async #offerRemoteQuestion(token: string, line: string): Promise<boolean> {
    let current = false;
    await this.voice.speak(line + ' Say answer, then your reply.', () => {
      current = this.#canAnnounce() && !this.tasks.question && this.watches?.reply?.token === token;
      return current;
    });
    if (current) this.#remoteOffered = token;
    return current;
  }

  async #answerRemote(token: string, text: string): Promise<void> {
    const answer = replyText(text);
    if (!answer) return this.voice.speak('Say answer, then your reply, or ask to repeat the question.');
    const source = this.watches?.reply?.source ?? 'The service';
    const result = this.#questionToken() === token ? await this.watches?.answer(token, answer) : 'stale';
    const response = {
      queued: source + ' queued your reply.',
      stale: 'That question is no longer current.',
      unavailable: 'I could not check the current question.',
      uncertain: 'I could not confirm delivery. Check the task in ' + source + '.',
      'uncertain-open': 'I could not confirm delivery. The question still appeared open in ' + source + '.',
      'uncertain-moved': 'I could not confirm delivery. ' + source + ' has moved on from that question.',
    }[result ?? 'unavailable'];
    await this.voice.speak(response, () => !this.#input && this.state.enabled());
  }

  async #openReview(token?: string): Promise<void> {
    if (!token || !this.state.openReview) return this.voice.speak('There is no review I can open.');
    try {
      const link = await this.watches?.reviewLink(token);
      if (link && this.state.enabled() && !this.#input) {
        await this.state.openReview(link);
        return this.voice.speak('I opened the review.', () => !this.#input && this.state.enabled());
      }
    } catch {
      // Leave the native page closed when the review or browser is unavailable.
    }
    if (this.state.enabled() && !this.#input) await this.voice.speak('I could not open the captured review.');
  }

  #failed(input: Utterance, error: unknown): void {
    if (this.#input !== input) return;
    this.#clear(input);
    void this.voice.close().catch((error) => this.#error(error));
    this.#error(error);
  }

  #error(error: unknown): void {
    this.state.failure(error instanceof Error ? error : new Error('Voice operation failed'));
  }
}
