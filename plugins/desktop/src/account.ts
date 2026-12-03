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
  #principal: string | undefined;
  #revision = 0;
  #reading: Promise<void> | undefined;
  #signingOut = false;
  #loginUrl: string | undefined;
  readonly #stop: () => void;
  readonly #disconnect = () => {
    ++this.#revision;
    this.#update('Unavailable', false);
  };

  constructor(private readonly server: AppServer, private readonly change: () => void, private readonly launch = openBrowser) {
    this.#stop = server.onNotification(({ method, params }) => {
      if (!this.#signingOut && (method === 'account/updated' || method === 'account/login/completed')) {
        if (method === 'account/login/completed' && isRecord(params) && params.success === false) this.#loginUrl = undefined;
        // The notification can supersede an account snapshot still in flight.
        this.#reading = undefined;
        void this.refresh().catch(() => {});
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

  get principal(): string | undefined { return this.#principal; }

  get loginUrl(): string | undefined { return this.#loginUrl; }

  refresh(): Promise<void> {
    if (this.#reading) return this.#reading;
    const revision = ++this.#revision;
    const reading: Promise<void> = this.server.request('account/read', { refreshToken: false }, AbortSignal.timeout(6000))
      .then((value) => {
        if (revision !== this.#revision) return followLatest();
        const managed = isRecord(value) && isRecord(value.account) && value.account.type === 'chatgpt';
        this.#principal = managed && typeof value.userId === 'string' && value.userId ? value.userId : undefined;
        if (managed) this.#loginUrl = undefined;
        this.#update(managed ? 'Signed in' : this.#loginUrl ? 'Finish sign-in in your browser' : 'Signed out', managed);
      }, (error: unknown) => {
        if (revision !== this.#revision) return followLatest();
        this.#update('Unavailable', false);
        throw error;
      });
    this.#reading = reading;
    const followLatest = (): Promise<void> | undefined => this.#reading === reading ? undefined : this.#reading;
    const clear = () => { if (this.#reading === reading) this.#reading = undefined; };
    void reading.then(clear, clear);
    return reading;
  }

  async signIn(): Promise<void> {
    if (this.#signingOut) throw new Error('Sign-out is in progress');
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
      this.#loginUrl = url.href;
      this.#update('Finish sign-in in your browser', this.#managed);
      void this.launch(url.href).catch(() => {});
    } catch (error) {
      this.#update('Sign-in unavailable', false);
      throw error;
    }
  }

  async signOut(): Promise<void> {
    if (this.#signingOut) throw new Error('Sign-out is in progress');
    ++this.#revision;
    this.#reading = undefined;
    this.#loginUrl = undefined;
    this.#signingOut = true;
    this.#update('Signing out', false);
    try {
      // App Server can spend ten seconds revoking the token before local cleanup.
      await this.server.request('account/logout', {}, AbortSignal.timeout(20_000));
      this.#update('Signed out', false);
    } catch (error) {
      await this.refresh().catch(() => {});
      throw error;
    } finally {
      this.#signingOut = false;
    }
  }

  close(): void {
    this.#stop();
    this.server.signal.removeEventListener('abort', this.#disconnect);
  }

  #update(status: string, managed: boolean): void {
    if (!managed) this.#principal = undefined;
    this.#status = status;
    this.#managed = managed;
    this.change();
  }
}
