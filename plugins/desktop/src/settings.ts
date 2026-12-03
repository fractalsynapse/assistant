import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isRecord } from '../../codex/src/protocol.js';

export const mouseButtons = { middle: 0x112, side: 0x113, extra: 0x114, forward: 0x115, back: 0x116, task: 0x117 };
export const voices = ['default', 'marin', 'cedar', 'alloy', 'sage', 'verse'] as const;

export interface DesktopSettings {
  button: keyof typeof mouseButtons;
  voice: typeof voices[number];
  persona: string;
  paused: boolean;
  greeting: boolean;
  watchMinutes: number;
}

const defaults: DesktopSettings = {
  button: 'side', voice: 'default', persona: 'Brief, clear and calm.', paused: false, greeting: true, watchMinutes: 5,
};

export class SettingsStore {
  #writes = Promise.resolve();

  private constructor(private readonly path: string, private saved: DesktopSettings) {}

  static async open(path: string): Promise<SettingsStore> {
    try {
      return new SettingsStore(path, parseSettings(JSON.parse(await readFile(path, 'utf8'))));
    } catch (error) {
      if (!isRecord(error) || error.code !== 'ENOENT') throw error;
      return new SettingsStore(path, defaults);
    }
  }

  get current(): Readonly<DesktopSettings> {
    return this.saved;
  }

  async update(value: unknown): Promise<DesktopSettings> {
    const settings = parseSettings(value);
    const save = this.#writes.then(() => this.#save(settings));
    this.#writes = save.catch(() => undefined);
    await save;
    return settings;
  }

  async #save(settings: DesktopSettings): Promise<void> {
    const pending = this.path + '.' + randomUUID();
    try {
      await writeFile(pending, JSON.stringify(settings) + '\n', { mode: 0o600, flag: 'wx' });
      await rename(pending, this.path);
      this.saved = settings;
    } finally {
      await rm(pending, { force: true });
    }
  }
}

export class InvalidDesktopSettings extends Error {}

function parseSettings(input: unknown): DesktopSettings {
  if (!isRecord(input) || Object.keys(input).some((key) => !Object.hasOwn(defaults, key))) {
    throw new InvalidDesktopSettings('Invalid settings');
  }
  const { button, voice, persona, paused, greeting, watchMinutes } = { ...defaults, ...input };
  if (typeof button !== 'string' || !Object.hasOwn(mouseButtons, button) ||
      typeof voice !== 'string' || !voices.some((name) => name === voice) ||
      typeof persona !== 'string' || persona.length > 500 ||
      typeof paused !== 'boolean' || typeof greeting !== 'boolean' || typeof watchMinutes !== 'number' ||
      !Number.isInteger(watchMinutes) || watchMinutes < 1 || watchMinutes > 60) {
    throw new InvalidDesktopSettings('Choose a supported button, voice and persona');
  }
  return { button: button as DesktopSettings['button'], voice: voice as DesktopSettings['voice'], persona, paused, greeting, watchMinutes };
}
