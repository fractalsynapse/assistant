import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { isRecord } from '../../codex/src/protocol.js';
import { shortcutBinding } from './shortcut-binding.js';
import { ensureShortcutIdentity, shortcutAppId } from './shortcut-identity.js';
import { shortcutPortalProgram } from './shortcut-portal.js';
import { maximumVoiceHoldMs } from './voice-input.js';

export class ShortcutGate {
  #pressed = false;
  #hold: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly change: (held: boolean, close?: 'released' | 'cancelled' | 'timeout') => void,
    private readonly maximumHoldMs = maximumVoiceHoldMs,
  ) {}

  receive(held: boolean): void {
    if (held === this.#pressed) return;
    this.#pressed = held;
    if (!held) return this.#finish('released');
    this.#hold = setTimeout(() => this.#finish('timeout'), this.maximumHoldMs);
    this.#hold.unref();
    this.change(true);
  }

  cancel(): void {
    this.#pressed = false;
    this.#finish('cancelled');
  }

  #finish(reason: 'released' | 'cancelled' | 'timeout'): void {
    if (!this.#hold) return;
    clearTimeout(this.#hold);
    this.#hold = undefined;
    this.change(false, reason);
  }
}

export class DesktopShortcut {
  #generation = 0;
  #stop: (() => Promise<void>) | undefined;
  #retryable = false;

  constructor(private readonly gate: ShortcutGate, private readonly status: (message: string) => void) {}

  get retryable(): boolean { return this.#retryable; }

  async register(value: string): Promise<void> {
    const generation = ++this.#generation;
    this.#retryable = false;
    await this.#stop?.();
    if (generation !== this.#generation) return;
    this.#stop = undefined;
    try {
      await this.#bind(value, generation);
    } catch (error) {
      this.#lost(generation);
      throw error;
    }
  }

  async #bind(value: string, generation: number): Promise<void> {
    const binding = shortcutBinding(value);
    if (!binding) throw new Error('Invalid global shortcut');
    this.status('Registering desktop shortcut');
    await ensureShortcutIdentity();
    if (generation !== this.#generation) return;
    const id = 'assistant_ptt_' + createHash('sha256').update(binding.trigger).digest('hex').slice(0, 12);
    const child = spawn('gjs', ['-c', shortcutPortalProgram, shortcutAppId, id, binding.trigger], { stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = createInterface({ input: child.stdout });
    let finalStatus = false;
    let registered = false;
    const closed = new Promise<void>((resolve) => child.once('close', () => {
      this.#lost(generation, finalStatus ? undefined : 'Keyboard shortcut unavailable');
      resolve();
    }));
    this.#stop = async () => {
      this.gate.cancel();
      lines.close();
      child.kill();
      await closed;
    };
    child.once('error', () => {
      finalStatus = true;
      this.#lost(generation, 'Desktop shortcut portal unavailable');
    });
    lines.on('line', (line) => {
      if (generation !== this.#generation || finalStatus) return;
      try {
        const event: unknown = JSON.parse(line);
        if (!isRecord(event)) return;
        if (typeof event.binding === 'string') {
          registered = true;
          this.status(event.binding);
        }
        if (typeof event.held === 'boolean' && registered) this.gate.receive(event.held);
        if (typeof event.status === 'string') {
          finalStatus = event.status.startsWith('Shortcut ');
          if (finalStatus) this.#lost(generation, event.status);
          else this.status(event.status);
        }
      } catch {
        this.gate.cancel();
      }
    });
  }

  #lost(generation: number, status?: string): void {
    if (generation !== this.#generation) return;
    this.#retryable = true;
    this.gate.cancel();
    if (status) this.status(status);
  }

  async close(): Promise<void> {
    ++this.#generation;
    await this.#stop?.();
    this.#stop = undefined;
  }
}
