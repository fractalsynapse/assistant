import { spawn } from 'node:child_process';

const secretService = `
const { Gio, Secret } = imports.gi;
const [action, location, id] = ARGV;
// Match credentials previously written through the generic Secret Service schema.
const schema = new Secret.Schema('com.fractalsynapse.Assistant', Secret.SchemaFlags.DONT_MATCH_NAME, {
  'assistant-state': Secret.SchemaAttributeType.STRING,
  'assistant-connection': Secret.SchemaAttributeType.STRING,
});
const attributes = { 'assistant-state': location, 'assistant-connection': id };
if (action === 'store') {
  const stdin = new Gio.UnixInputStream({ fd: 0, close_fd: false });
  const stream = new Gio.DataInputStream({ base_stream: stdin });
  const [credential] = stream.read_line_utf8(null);
  if (!credential || !Secret.password_store_sync(schema, attributes, Secret.COLLECTION_DEFAULT,
      'Assistant service connection', credential, null)) imports.system.exit(1);
} else if (action === 'lookup') {
  const credential = Secret.password_lookup_sync(schema, attributes, null);
  if (credential) print(credential);
} else if (action === 'clear') {
  Secret.password_clear_sync(schema, attributes, null);
} else {
  imports.system.exit(1);
}
`;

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
    return new Promise((resolve, reject) => {
      const failure = () => reject(new Error('The user session Secret Service is unavailable'));
      const process = spawn('gjs', ['-c', secretService, action, this.#location, id], {
        stdio: ['pipe', 'pipe', 'ignore'], signal,
      });
      let output = '';
      process.stdout.setEncoding('utf8');
      process.stdout.on('data', (text: string) => {
        output += text;
        if (output.length > 4097) process.kill();
      });
      process.stdin.on('error', failure);
      process.on('error', failure);
      process.on('close', (code) => {
        if (code !== 0 || output.length > 4097) failure();
        else resolve(output.trim() || undefined);
      });
      process.stdin.end(input);
    });
  }
}
