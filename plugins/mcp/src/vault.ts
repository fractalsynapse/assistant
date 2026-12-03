import { spawn } from 'node:child_process';

export interface CredentialVault {
  get(id: string, signal: AbortSignal): Promise<string | undefined>;
  set(id: string, credential: string): Promise<void>;
  clear(id: string): Promise<void>;
}

export class SecretServiceVault implements CredentialVault {
  #location: string;

  constructor(location: string) {
    this.#location = location;
  }

  get(id: string, signal: AbortSignal): Promise<string | undefined> {
    return this.#run('lookup', id, signal);
  }

  async set(id: string, credential: string): Promise<void> {
    await this.#run('store', id, AbortSignal.timeout(5000), credential);
  }

  async clear(id: string): Promise<void> {
    await this.#run('clear', id, AbortSignal.timeout(5000));
  }

  #run(action: 'lookup' | 'store' | 'clear', id: string, signal: AbortSignal, input?: string): Promise<string | undefined> {
    const properties = ['assistant-state', this.#location, 'assistant-connection', id];
    const args = action === 'store' ? ['store', '--label=Assistant service connection', ...properties] : [action, ...properties];
    return new Promise((resolve, reject) => {
      const failure = () => reject(new Error('The user session Secret Service is unavailable'));
      const process = spawn('secret-tool', args, { stdio: ['pipe', 'pipe', 'ignore'], signal });
      let output = '';
      process.stdout.setEncoding('utf8');
      process.stdout.on('data', (text: string) => {
        output += text;
        if (output.length > 4096) process.kill();
      });
      process.stdin.on('error', failure);
      process.on('error', failure);
      process.on('close', (code) => {
        if (code === 1 && action !== 'store') resolve(undefined);
        else if (code !== 0 || output.length > 4096) failure();
        else resolve(output.trim() || undefined);
      });
      process.stdin.end(input);
    });
  }
}
