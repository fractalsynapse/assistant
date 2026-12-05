import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CredentialVault } from './vault.js';

/** Single-owner server adapter. Credentials live outside the connection database. */
export class FileMcpVault implements CredentialVault {
  constructor(private readonly directory: string) {}

  async get(id: string, signal: AbortSignal): Promise<string | undefined> {
    try { return await readFile(this.#path(id), { encoding: 'utf8', signal }); }
    catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
    }
  }

  async set(id: string, credential: string): Promise<void> {
    await mkdir(this.directory, { mode: 0o700, recursive: true });
    await writeFile(this.#path(id), credential, { flag: 'wx', mode: 0o600 });
  }

  async clear(id: string): Promise<void> { await rm(this.#path(id), { force: true }); }

  #path(id: string): string {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid MCP credential ID');
    return join(this.directory, id);
  }
}
