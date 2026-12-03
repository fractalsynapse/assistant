import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isRecord } from '../../codex/src/protocol.js';
import { defaultShortcut, shortcutBinding } from './shortcut-binding.js';

export const voices = ['default', 'marin', 'cedar', 'alloy', 'sage', 'verse'] as const;

export interface DesktopSettings {
  shortcut: string;
  voice: typeof voices[number];
  persona: string;
  paused: boolean;
  greeting: boolean;
  watchMinutes: number;
}

const defaults: DesktopSettings = {
  shortcut: defaultShortcut, voice: 'default', persona: 'Brief, clear and calm.', paused: false, greeting: true, watchMinutes: 5,
};

export class SettingsStore {
  #writes = Promise.resolve();

  private constructor(private readonly path: string, private saved: DesktopSettings) {}

  static async open(path: string): Promise<SettingsStore> {
    try {
      const saved: unknown = JSON.parse(await readFile(path, 'utf8'));
      if (isRecord(saved)) delete saved.button;
      return new SettingsStore(path, parseSettings(saved));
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
  const { shortcut, voice, persona, paused, greeting, watchMinutes } = { ...defaults, ...input };
  const binding = shortcutBinding(shortcut);
  if (!binding ||
      typeof voice !== 'string' || !voices.some((name) => name === voice) ||
      typeof persona !== 'string' || persona.length > 500 ||
      typeof paused !== 'boolean' || typeof greeting !== 'boolean' || typeof watchMinutes !== 'number' ||
      !Number.isInteger(watchMinutes) || watchMinutes < 1 || watchMinutes > 60) {
    throw new InvalidDesktopSettings('Choose a supported shortcut, voice and persona');
  }
  return { shortcut: binding.display, voice: voice as DesktopSettings['voice'], persona, paused, greeting, watchMinutes };
}
