import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { isRecord } from '../../codex/src/protocol.js';
import { shortcutBinding } from './shortcut-binding.js';
import { ensureShortcutIdentity, shortcutAppId } from './shortcut-identity.js';
import { shortcutPortalProgram } from './shortcut-portal.js';

export class ShortcutGate {
  #pressed = false;
  #hold: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly change: (held: boolean, close?: 'released' | 'cancelled' | 'timeout') => void,
    private readonly maximumHoldMs = 15_000,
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

  constructor(private readonly gate: ShortcutGate, private readonly status: (message: string) => void) {}

  async register(value: string): Promise<void> {
    const generation = ++this.#generation;
    await this.#stop?.();
    if (generation !== this.#generation) return;
    const binding = shortcutBinding(value);
    if (!binding) throw new Error('Invalid global shortcut');
    this.status('Registering desktop shortcut');
    await ensureShortcutIdentity();
    if (generation !== this.#generation) return;
    const id = 'assistant_ptt_' + createHash('sha256').update(binding.trigger).digest('hex').slice(0, 12);
    const child = spawn('gjs', ['-c', shortcutPortalProgram, shortcutAppId, id, binding.trigger], { stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = createInterface({ input: child.stdout });
    let finalStatus = false;
    let granted: string | undefined;
    let pressed = false;
    let verifiedRelease = false;
    const closed = new Promise<void>((resolve) => child.once('close', () => {
      if (generation === this.#generation) {
        this.gate.cancel();
        if (!finalStatus) this.status('Keyboard shortcut unavailable');
      }
      resolve();
    }));
    this.#stop = async () => {
      this.gate.cancel();
      lines.close();
      child.kill();
      await closed;
    };
    child.once('error', () => {
      if (generation === this.#generation) this.status('Desktop shortcut portal unavailable');
      finalStatus = true;
    });
    lines.on('line', (line) => {
      if (generation !== this.#generation) return;
      try {
        const event: unknown = JSON.parse(line);
        if (!isRecord(event)) return;
        if (typeof event.binding === 'string') {
          granted = event.binding;
          this.status(granted + ' · press and release once to enable voice');
        }
        if (typeof event.held === 'boolean' && granted) {
          if (verifiedRelease) this.gate.receive(event.held);
          else if (event.held) pressed = true;
          else if (pressed) {
            verifiedRelease = true;
            this.status(granted);
          }
        }
        if (typeof event.status === 'string') {
          this.status(event.status);
          finalStatus = event.status.startsWith('Shortcut ');
        }
      } catch {
        this.gate.cancel();
      }
    });
  }

  async close(): Promise<void> {
    ++this.#generation;
    await this.#stop?.();
    this.#stop = undefined;
  }
}
