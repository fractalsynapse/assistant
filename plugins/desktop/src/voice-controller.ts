import type { AudioDevice } from './audio.js';
import type { McpToolScope } from '../../mcp/src/task.js';
import type { WatchCurrentResult, WatchNotice, WatchReplyOffer, WatchReplyResult, WatchStatus } from '../../watch/src/contracts.js';
import type { LocalQuestion } from './input-request.js';
import type { VoiceLink, VoiceTranscriptKind } from './realtime-voice.js';
import type { LocalTask } from './task-store.js';
import { VoiceUtterance } from './voice-utterance.js';
import type { CatalogVoiceRouter } from './catalog-voice-router.js';

interface VoiceTasks {
  readonly question: LocalQuestion | undefined;
  start(text: string, scope?: McpToolScope): string;
  converse(text: string): string;
  newConversation(): boolean;
  answer(token: string, text: string): boolean;
  list(): readonly LocalTask[];
}

interface VoiceActions {
  enabled(): boolean;
  canStartTask?(): boolean;
  microphone(state: string): void;
  failure(error: Error): void;
  openReview?(url: string): Promise<void>;
}

interface VoiceWatches {
  readonly notice: WatchNotice | undefined;
  readonly reply: WatchReplyOffer | undefined;
  readonly review: { token: string; source: string } | undefined;
  list(): readonly WatchStatus[];
  acknowledge(key: string): boolean;
  answer(token: string, text: string): Promise<WatchReplyResult>;
  reviewLink(token: string): Promise<string | undefined>;
  watchCurrent?(source: string, scope?: string): Promise<WatchCurrentResult>;
}

function transcriptKey(text: string): string {
  return text.trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ').toLowerCase();
}

function replyText(text: string): string | undefined {
  const reply = /^(?:please )?answer(?:[,:]?\s+(.+)|[?.!]*$)/is.exec(text);
  return reply ? reply[1]?.trim() ?? '' : undefined;
}

export class VoiceController {
  #input: VoiceUtterance | undefined;
  #queued: VoiceUtterance | undefined;
  #announced: string | undefined;
  #completion: LocalTask[] = [];
  #reporting = false;
  #announcementPending = false;

  constructor(
    private readonly tasks: VoiceTasks,
    private readonly voice: VoiceLink,
    private readonly audio: AudioDevice,
    private readonly state: VoiceActions,
    private readonly watches?: VoiceWatches,
    private readonly catalog?: CatalogVoiceRouter,
  ) {}

  press(): void {
    if (!this.state.enabled() || this.#queued) return;
    if (this.#input && (!this.voice.handlesConversation || !this.#input.released)) return;
    this.catalog?.cancel();
    const input = new VoiceUtterance(this.#questionToken(), this.watches?.review?.token);
    this.state.microphone('Connecting');
    if (this.#input) this.#queued = input;
    else this.#activate(input);
    input.stopCapture = this.audio.capture((frame) => {
      if (input.released || !this.state.enabled() || (this.#input !== input && this.#queued !== input)) return;
      try {
        input.capture(frame, () => this.voice.interrupt());
      } catch (error) {
        this.#failed(input, error);
      }
    }, (error) => this.#failed(input, error));
  }

  #activate(input: VoiceUtterance): void {
    this.#input = input;
    this.voice.hold(true);
    try { input.sendTo((frame) => this.voice.feed(frame)); }
    catch (error) { this.#failed(input, error); return; }
    if (input.released) this.#drain(input);
    const connecting = this.voice.prepare();
    void connecting.then(() => {
      if (this.#input !== input) return;
      input.ready = true;
      if (input.released) this.#schedule(input);
      else this.state.microphone('Listening');
    }, (error: unknown) => this.#failed(input, error));
  }

  release(): void {
    const input = this.#queued ?? this.#input;
    if (!input || input.released) return;
    input.released = true;
    input.stopCapture?.();
    this.state.microphone('Off');
    if (this.#queued === input) {
      if (!input.spoken) this.#queued = undefined;
      return;
    }
    this.#drain(input);
  }

  #drain(input: VoiceUtterance): void {
    const pending = this.voice.hold(false);
    if (!input.spoken && !input.parts.length && !input.partial.trim() && !input.handoff) {
      // A silent hold sent no user audio. Allow the next press without a transcript wait.
      this.#clear(input);
      void pending?.catch(() => {});
      void this.#announce();
      return;
    }
    const drained = () => {
      if (this.#input !== input) return;
      input.drained = true;
      this.#schedule(input);
    };
    if (pending) void pending.then(drained, (error: unknown) => this.#failed(input, error));
    else drained();
  }

  cancelCapture(): void {
    if (this.#discardQueued()) return;
    const input = this.#input;
    if (!input) return;
    this.#clear(input);
    this.voice.interrupt();
    void this.voice.close().catch((error) => this.#error(error));
  }

  transcript(text: string, kind: VoiceTranscriptKind): void {
    const input = this.#input;
    if (!input || !this.state.enabled()) return;
    if (kind === 'delegation') {
      if (this.voice.handlesConversation && input.spoken && !input.delegated) {
        input.delegated = true;
        this.#schedule(input);
      }
      return;
    }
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
    this.catalog?.clear();
    this.#discardQueued();
    if (this.#input) this.#clear(this.#input);
    this.#announced = undefined;
    await this.voice.close();
  }

  #schedule(input: VoiceUtterance): void {
    if (!input.released || !input.ready || !input.drained) return;
    clearTimeout(input.finish);
    // A handoff can precede its final by seconds, so it uses the recovery window.
    const complete = !input.partial.trim() && !input.handoff && input.parts.length > 0;
    const direct = this.voice.handlesConversation && input.partial.trim();
    input.finish = setTimeout(() => {
      if (this.#input !== input) return;
      void this.#finish(input).catch((error) => this.#error(error)).finally(() => this.#announce());
      const queued = this.#queued;
      this.#queued = undefined;
      if (queued) this.#activate(queued);
    }, direct ? 1000 : complete ? 750 : 5500);
  }

  async #finish(input: VoiceUtterance): Promise<void> {
    this.#clear(input);
    if (this.voice.handlesConversation) {
      await this.#route([...input.parts, input.partial].join(' ').trim(), input.token, input.reviewToken, input.delegated);
      return;
    }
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

  #clear(input: VoiceUtterance): void {
    this.#input = undefined;
    clearTimeout(input.finish);
    if (!input.released) input.stopCapture?.();
    if (!this.#queued || this.#queued.released) this.state.microphone('Off');
  }

  #discardQueued(): boolean {
    const queued = this.#queued;
    if (!queued) return false;
    this.#queued = undefined;
    if (!queued.released) queued.stopCapture?.();
    this.state.microphone('Off');
    return true;
  }

  async #route(text: string, token?: string, reviewToken?: string, delegated = false): Promise<void> {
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
      this.catalog?.clear();
      if (this.voice.newConversation) {
        await this.voice.newConversation();
        return this.voice.speak('I started a new conversation.', () => this.#canAnnounce());
      }
      const started = this.tasks.newConversation();
      return this.voice.speak(started ? 'I started a new conversation.' : 'There is no saved conversation to reset.');
    }
    const task = /^(?:please )?start (?:a )?task(?: to)?[,:]?\s+(.+)$/is.exec(text)?.[1];
    if (task) return this.#startTask(task);
    if (/^(?:please )?repeat (?:the |my )?question[?.!]*$/i.test(text)) {
      const remote = this.watches?.reply;
      if (!this.#localQuestion() && remote) {
        await this.#offerRemoteQuestion(remote.token, remote.source + ' asks. ' + remote.text);
        return;
      }
      this.#announced = undefined;
      return;
    }
    if (/^(?:please )?open (?:the |my )?review[?.!]*$/i.test(text)) return this.#openReview(reviewToken);
    if (token) this.catalog?.clear();
    if (token?.startsWith('watch:')) return this.#answerRemote(token, text);
    if (token) {
      if (!this.#localQuestion() || !this.tasks.answer(token, text)) {
        this.#announced = undefined;
        await this.voice.speak('That answer did not match the question, or the question is no longer current.');
      }
      return;
    }
    if (this.#localQuestion()) {
      this.#announced = undefined;
      return;
    }
    if (replyText(text) !== undefined) return this.voice.speak('There is no current question to answer.');
    if (this.voice.handlesConversation) {
      const request = /^(?:please )?(?:ask|tell) codex(?: to)?[,:]?\s+(.+)$/is.exec(text)?.[1];
      if (request || (delegated && !this.catalog?.isConfirmation(text))) return this.#startTask(request ?? text);
      await this.#routeConversation(text);
    } else this.tasks.converse(text);
  }

  async #routeConversation(text: string): Promise<void> {
    const current = () => this.#canAnnounce() && !this.#questionToken();
    if (this.catalog?.enabled() && current()) {
      const result = await this.catalog.route(text, current);
      if (!current() || result.kind === 'stale') return;
      if (result.kind === 'lookup') return this.#startTask(result.text, result.scope);
      if (result.kind === 'speak') {
        await this.voice.speak(result.text, current);
        if (current()) result.offered?.();
        return;
      }
    }
    this.voice.rememberConversation?.(text);
  }

  async #startTask(text: string, scope?: McpToolScope): Promise<void> {
    this.catalog?.clear();
    if (this.state.canStartTask?.() === false) return this.voice.speak('Sign in to ChatGPT in settings to start a Codex task.');
    this.tasks.start(text, scope);
    await this.voice.speak('I started the task.', () => this.#canAnnounce() && !this.#localQuestion());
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
    return !this.#input && !this.#queued && this.state.enabled();
  }

  async #announceNext(): Promise<boolean> {
    const question = this.#localQuestion();
    if (question && question.token !== this.#announced) {
      const choices = question.choices.length ? ' Choices are ' + question.choices.join(', ') + '.' : '';
      let accepted = false;
      await this.voice.speak('A local task needs your input. ' + question.text + choices, () => {
        accepted = this.#canAnnounce() && this.#localQuestion()?.token === question.token;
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
    const offer = completion.status === 'completed' ? this.voice.resumeOffer : undefined;
    const followUp = offer ? ' Would you like to continue our discussion about ' + offer.topic + '?' : '';
    let accepted = false;
    await this.voice.speak('Task ' + completion.label + result + followUp, () => {
      accepted = this.#canAnnounce();
      return accepted;
    });
    if (accepted) {
      this.#completion.shift();
      if (offer) this.voice.offeredResume?.(offer.id);
    }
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
      return this.#offerRemoteQuestion(notice.replyToken, notice.source + ' ' + notice.label + ' asks. ' + notice.text);
    }
    let accepted = false;
    await this.voice.speak(notice.source + ' ' + notice.label + action, () => {
      accepted = this.#canAnnounce() && this.watches?.notice?.key === notice.key;
      return accepted;
    });
    return accepted && this.watches?.acknowledge(notice.key) === true;
  }

  #localQuestion(): LocalQuestion | undefined {
    return this.state.canStartTask?.() === false ? undefined : this.tasks.question;
  }

  #questionToken(): string | undefined {
    const current = this.watches?.reply;
    return this.#localQuestion()?.token ?? (current?.offered ? current.token : undefined);
  }

  async #offerRemoteQuestion(token: string, line: string): Promise<boolean> {
    let current = false;
    await this.voice.speak(line + ' Say answer, then your reply.', () => {
      current = this.#canAnnounce() && !this.#localQuestion() && this.watches?.reply?.token === token;
      return current;
    });
    return current && this.watches?.acknowledge(token) === true;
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

  #failed(input: VoiceUtterance, error: unknown): void {
    if (this.#queued === input) {
      this.#discardQueued();
      this.#error(error);
      return;
    }
    if (this.#input !== input) return;
    this.#discardQueued();
    this.#clear(input);
    void this.voice.close().catch((error) => this.#error(error));
    this.#error(error);
  }

  #error(error: unknown): void {
    this.state.failure(error instanceof Error ? error : new Error('Voice operation failed'));
  }
}
