import { randomUUID } from 'node:crypto';
import { isRecord } from '../../codex/src/protocol.js';

interface Question {
  id: string;
  text: string;
  choices: readonly string[];
  other: boolean;
}

type Answers = Record<string, { answers: readonly string[] }>;

export interface LocalQuestion {
  token: string;
  taskId: string;
  text: string;
  choices: readonly string[];
}

export class InputRequest {
  readonly #id = randomUUID();
  readonly #answers = Object.create(null) as Answers;
  #index = 0;

  constructor(
    readonly taskId: string,
    readonly threadId: string,
    readonly nativeId: number | string,
    private readonly questions: readonly Question[],
  ) {}

  get question(): LocalQuestion {
    const question = this.questions[this.#index]!;
    return { token: this.#id + '/' + this.#index, taskId: this.taskId, text: question.text, choices: question.choices };
  }

  answer(token: string, text: string): 'rejected' | 'pending' | { answers: Answers } {
    const question = this.questions[this.#index];
    if (!question || token !== this.question.token) return 'rejected';
    const value = matchAnswer(question, text);
    if (!value) return 'rejected';
    this.#answers[question.id] = { answers: [value] };
    this.#index++;
    return this.#index === this.questions.length ? { answers: this.#answers } : 'pending';
  }
}

export function parseQuestions(value: unknown): readonly Question[] {
  if (!Array.isArray(value) || !value.length) throw new Error('Codex supplied no questions');
  const ids = new Set<string>();
  return value.map((item: unknown) => {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id || ids.has(item.id) ||
        typeof item.question !== 'string' || !item.question.trim() || item.isSecret === true) {
      throw new Error('Codex question is unavailable to the ordinary voice input route');
    }
    ids.add(item.id);
    const choices = item.options == null ? [] : item.options;
    if (!Array.isArray(choices) || !choices.every((option: unknown) =>
      isRecord(option) && typeof option.label === 'string' && Boolean(option.label.trim()))) {
      throw new Error('Invalid Codex question options');
    }
    return {
      id: item.id, text: item.question, other: item.isOther === true,
      choices: choices.map((option: { label: string }) => option.label),
    };
  });
}

function matchAnswer(question: Question, text: string): string | undefined {
  if (!text.trim()) return;
  if (!question.choices.length) return text.trim();
  const normalized = normalize(text);
  const numbered = /^(?:option |number )?(\d+|one|two|three)$/.exec(normalized)?.[1];
  if (numbered) {
    const index = Number(numbered) || ['one', 'two', 'three'].indexOf(numbered) + 1;
    return question.choices[index - 1];
  }
  const selection = normalized.replace(/^(?:(?:i (?:choose|pick|select|want)|please use|use) )/, '');
  const matching = question.choices.filter((choice) => normalize(choice) === selection ||
    normalize(choice.replace(/\s*\(recommended\)\s*$/i, '')) === selection);
  return matching.length === 1 ? matching[0] : question.other && !matching.length ? text.trim() : undefined;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}
