import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { AssistantClient, AssistantRequestError } from '../../assistant-server/src/client.js';
import { work, type Registration, type Work } from '../../assistant-server/src/contracts.js';
import type { LocalTasks } from '../../desktop/src/tasks.js';

export class WorkstationProvider {
  constructor(
    private readonly client: AssistantClient,
    private readonly tasks: LocalTasks,
    private readonly registration: Registration,
    private readonly available: () => boolean,
    private readonly status: (message: string) => void,
    private readonly idle?: (signal: AbortSignal) => Promise<boolean>,
  ) {}

  async run(signal: AbortSignal): Promise<boolean> {
    let registered = false;
    let previous = '';
    const show = (message: string) => {
      if (message !== previous) this.status(message);
      previous = message;
    };
    while (!signal.aborted) {
      try {
        if (!this.available()) throw new Error('Managed ChatGPT sign-in is required');
        if (!registered) {
          await this.client.send('/provider/register', this.registration, signal);
          registered = true;
        }
        const entries = work.parse(await (await this.client.send('/provider/work', undefined, signal)).json());
        for (const entry of entries) await this.#reconcile(entry, signal);
        show('Workstation connected');
        if (!entries.length && !this.tasks.busy &&
            await this.idle?.(signal)) return true;
      } catch (error) {
        if (error instanceof AssistantRequestError && error.status === 401) throw new Error('Workstation pairing was rejected');
        if (error instanceof AssistantRequestError && error.status === 409) registered = false;
        if (!signal.aborted) show(this.available() ? 'Workstation reconnecting' : 'Workstation needs ChatGPT sign-in');
      }
      await delay(850, undefined, { signal }).catch(() => {});
    }
    return false;
  }

  async #reconcile(entry: Work, signal: AbortSignal): Promise<void> {
    const { task, text, answer } = entry;
    let local = this.tasks.assigned(task.id);
    if (!local && task.status === 'queued') {
      signal.throwIfAborted();
      this.tasks.startAssigned(task.id, text);
      local = this.tasks.assigned(task.id);
    }
    const before = this.tasks.questionFor(task.id);
    const matches = before && answer && before.token.replace('/', '_') === answer.questionId;
    const rejected = Boolean(matches && !this.tasks.answerAssigned(task.id, before.token, answer.text));
    const pending = this.tasks.questionFor(task.id);
    if (pending?.token !== before?.token) local = this.tasks.assigned(task.id);
    const question = pending && {
      id: pending.token.replace('/', '_'),
      text: (pending.text + (pending.choices.length ? ' Options: ' + pending.choices.join(', ') + '.' : '')).slice(0, 1000),
    };
    const status = question ? 'waiting' : local?.status === 'waiting' ? 'running' : local?.status ?? 'interrupted';
    const previousError = question && task.question?.id === question.id ? task.result : undefined;
    const result = rejected ? 'Answer did not match the available options. Try again.' : local?.detail ?? previousError;
    if (!rejected && task.status === status && task.question?.id === question?.id && task.result === result) return;
    await this.client.send('/provider/events', { id: randomUUID(), task: {
      id: task.id, title: task.title, revision: task.revision + 1, status, question, result,
    } }, signal);
  }
}
