import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const providerProtocol = 2;
export const switchProviderExit = 75;
const artifactLimit = 512 * 1024 * 1024;
const manifestLimit = 16_384;

const release = z.strictObject({
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  provider: z.string().min(1).max(80), codex: z.string().min(1).max(80),
  platform: z.literal('linux'), arch: z.literal('x64'),
  protocol: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  artifact: z.string().regex(/^[a-zA-Z0-9._-]{1,120}$/).refine((name) => name !== '.' && name !== '..'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
const envelope = z.strictObject({ payload: z.string().max(8192), signature: z.string().max(256) });
const selection = z.strictObject({ active: z.number().int().nonnegative(), rejected: z.number().int().nonnegative() });
type Release = z.infer<typeof release>;
type Selection = z.infer<typeof selection>;

export type ChannelOptions = z.infer<typeof channelOptions>;
export const channelOptions = z.strictObject({ manifest: z.string(), trustKeyFile: z.string(), directory: z.string() });

async function from(url: URL, signal: AbortSignal): Promise<Readable> {
  if (url.protocol === 'file:') return createReadStream(fileURLToPath(url), { signal });
  if (url.protocol !== 'https:') throw new Error('Release channels use HTTPS or a private file URL');
  const result = await fetch(url, { signal, redirect: 'error' });
  if (!result.ok || !result.body) throw new Error('Workstation release is unavailable');
  const reader = result.body.getReader();
  return Readable.from((async function* () {
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) return;
        yield part.value;
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  })());
}

async function readEnvelope(input: Readable): Promise<z.infer<typeof envelope>> {
  const pieces: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of input) {
    const piece = Buffer.from(chunk as Uint8Array);
    bytes += piece.length;
    if (bytes > manifestLimit) throw new Error('Workstation release manifest is too large');
    pieces.push(piece);
  }
  return envelope.parse(JSON.parse(Buffer.concat(pieces).toString('utf8')));
}

export class WorkstationChannel {
  readonly #manifest: URL;

  constructor(private readonly options: ChannelOptions) {
    this.#manifest = new URL(options.manifest);
    if (this.#manifest.username || this.#manifest.password || this.#manifest.hash) throw new Error('Invalid release channel URL');
  }

  executable(sequence: number): string { return join(this.options.directory, 'provider-' + sequence); }

  async select(): Promise<Selection> {
    try {
      return selection.parse(JSON.parse(await readFile(join(this.options.directory, 'selection.json'), 'utf8')));
    } catch (error) {
      if (typeof error === 'object' && error && 'code' in error && error.code === 'ENOENT') return { active: 0, rejected: 0 };
      throw error;
    }
  }

  async save(value: Selection): Promise<void> {
    await mkdir(this.options.directory, { mode: 0o700, recursive: true });
    const path = join(this.options.directory, 'selection.json');
    await writeFile(path + '.pending', JSON.stringify(value), { mode: 0o600 });
    await rename(path + '.pending', path);
  }

  async candidate(signal: AbortSignal): Promise<Release | undefined> {
    const { payload, signature } = await readEnvelope(await from(this.#manifest, signal));
    const key = createPublicKey(await readFile(this.options.trustKeyFile));
    if (key.asymmetricKeyType !== 'ed25519' || !verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64'))) {
      throw new Error('Workstation release signature is invalid');
    }
    const manifest = release.parse(JSON.parse(payload));
    if (manifest.platform !== process.platform || manifest.arch !== process.arch ||
        manifest.protocol[0] > providerProtocol || manifest.protocol[1] < providerProtocol) {
      throw new Error('Incompatible workstation release');
    }
    const { active, rejected } = await this.select();
    if (manifest.sequence <= Math.max(active, rejected)) return;
    return manifest;
  }

  async stage(candidate: Release, signal: AbortSignal): Promise<string> {
    await mkdir(this.options.directory, { recursive: true, mode: 0o700 });
    const target = this.executable(candidate.sequence);
    const temporary = target + '.pending';
    const artifact = new URL(candidate.artifact, this.#manifest);
    const input = await from(artifact, signal);
    let bytes = 0;
    const hash = createHash('sha256');
    const verifyArtifact = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes > artifactLimit) return done(new Error('Workstation release is too large'));
        hash.update(chunk);
        done(null, chunk);
      },
    });
    try {
      await pipeline(input, verifyArtifact, createWriteStream(temporary, { flags: 'wx', mode: 0o700 }), { signal });
      if (hash.digest('hex') !== candidate.sha256) throw new Error('Workstation release digest is invalid');
      await rename(temporary, target);
      return target;
    } finally { await rm(temporary, { force: true }); }
  }
}
