import { spawn } from 'node:child_process';
import { once } from 'node:events';
import type { AppServer } from '@fractalsynapse/agent/codex';
import { isRecord } from '../../codex/src/protocol.js';

export async function openBrowser(url: string): Promise<void> {
  const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
  await once(child, 'spawn');
  child.unref();
}

export class DesktopAccount {
  #status = 'Checking';
  #managed = false;
  #revision = 0;
  #reading: Promise<void> | undefined;
  #signingOut = false;
  readonly #stop: () => void;
  readonly #disconnect = () => this.#update('Unavailable', false);

  constructor(private readonly server: AppServer, private readonly change: () => void) {
    this.#stop = server.onNotification(({ method }) => {
      if (!this.#signingOut && (method === 'account/updated' || method === 'account/login/completed')) {
        void this.refresh().catch(() => this.#update('Unavailable', false));
      }
    });
    server.signal.addEventListener('abort', this.#disconnect, { once: true });
  }

  get status(): string {
    return this.#status;
  }

  get managed(): boolean {
    return this.#managed;
  }

  refresh(): Promise<void> {
    if (this.#reading) return this.#reading;
    const revision = ++this.#revision;
    const reading = this.server.request('account/read', { refreshToken: false }, AbortSignal.timeout(6000))
      .then((value) => {
        const managed = isRecord(value) && isRecord(value.account) && value.account.type === 'chatgpt';
        if (revision === this.#revision) this.#update(managed ? 'Signed in' : 'Signed out', managed);
      });
    this.#reading = reading;
    const clear = () => { if (this.#reading === reading) this.#reading = undefined; };
    void reading.then(clear, clear);
    return reading;
  }

  async signIn(): Promise<void> {
    if (this.#status === 'Starting sign-in' || this.#status === 'Finish sign-in in your browser') return;
    this.#update('Starting sign-in', this.#managed);
    try {
      const response = await this.server.request('account/login/start', { type: 'chatgpt' }, AbortSignal.timeout(8000));
      if (!isRecord(response) || response.type !== 'chatgpt' || typeof response.authUrl !== 'string') {
        throw new Error('App Server returned no browser sign-in URL');
      }
      const url = new URL(response.authUrl);
      if (url.protocol !== 'https:' || (url.hostname !== 'auth.openai.com' && !url.hostname.endsWith('.openai.com'))) {
        throw new Error('Invalid ChatGPT sign-in URL');
      }
      await openBrowser(url.href);
      this.#update('Finish sign-in in your browser', this.#managed);
    } catch (error) {
      this.#update('Sign-in unavailable', false);
      throw error;
    }
  }

  async signOut(): Promise<void> {
    if (this.#signingOut) return;
    ++this.#revision;
    this.#reading = undefined;
    this.#signingOut = true;
    this.#update('Signing out', false);
    try {
      await this.server.request('account/logout', {}, AbortSignal.timeout(6000));
    } finally {
      this.#signingOut = false;
    }
    await this.refresh();
  }

  close(): void {
    this.#stop();
    this.server.signal.removeEventListener('abort', this.#disconnect);
  }

  #update(status: string, managed: boolean): void {
    this.#status = status;
    this.#managed = managed;
    this.change();
  }
}
