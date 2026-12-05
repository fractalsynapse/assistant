import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Context } from 'cordis';

export interface IdentityAdapter {
  authorization(state: string): Promise<{ url: string; verify: string }>;
  subject(callback: URL, verify: string, state: string): Promise<string | undefined>;
}

type SignIn = { verify: string; expires: number; device: string | undefined };
type Enrollment = { device: string; expires: number; proof: Buffer; code: string; tries: number; approved: boolean };
const lifetime = 5 * 60 * 1000;
const limit = 128;
const hash = (value: string) => createHash('sha256').update(value).digest();

export class IdentityCapacity extends Error {}

/** Pairs the verified owner to individual device sessions. */
export class SharedIdentity {
  readonly #signIns = new Map<string, SignIn>();
  readonly #enrollments = new Map<string, Enrollment>();

  constructor(private readonly adapter: IdentityAdapter, private readonly owner: string,
              private readonly now: () => number = Date.now) {}

  async start(device?: string) {
    this.#reserve(this.#signIns);
    const state = randomBytes(32).toString('base64url');
    const expires = this.now() + lifetime;
    const authorization = await this.adapter.authorization(state);
    this.#reserve(this.#signIns);
    this.#signIns.set(state, { verify: authorization.verify, expires, device });
    return { state, url: authorization.url };
  }

  async finish(callback: URL, cookie: string | undefined): Promise<{ device: string | undefined } | undefined> {
    const states = callback.searchParams.getAll('state');
    if (!cookie || states.length !== 1 || cookie !== states[0]) return;
    const signIn = this.#signIns.get(cookie);
    this.#signIns.delete(cookie);
    if (!signIn || signIn.expires <= this.now()) return;
    if (await this.adapter.subject(callback, signIn.verify, cookie) === this.owner) return { device: signIn.device };
  }

  pair(device: string) {
    this.#reserve(this.#enrollments);
    const id = randomUUID();
    const proof = randomBytes(32).toString('base64url');
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    this.#enrollments.set(id, { device, proof: hash(proof), code, tries: 0, approved: false, expires: this.now() + lifetime });
    return { id, code, proof };
  }

  name(id: string): string | undefined { return this.#enrollment(id)?.device; }

  approve(id: string, code: string): boolean {
    const enrollment = this.#enrollment(id);
    if (!enrollment || enrollment.approved) return false;
    enrollment.tries++;
    if (!timingSafeEqual(hash(code), hash(enrollment.code))) {
      if (enrollment.tries >= 5) this.#enrollments.delete(id);
      return false;
    }
    enrollment.approved = true;
    return true;
  }

  redeem(id: string, proof: string): { device?: string } | undefined {
    const enrollment = this.#enrollment(id);
    if (!enrollment || !timingSafeEqual(hash(proof), enrollment.proof)) return;
    if (!enrollment.approved) return {};
    this.#enrollments.delete(id);
    return { device: enrollment.device };
  }

  #enrollment(id: string): Enrollment | undefined {
    const record = this.#enrollments.get(id);
    if (record && record.expires > this.now()) return record;
    this.#enrollments.delete(id);
  }

  #reserve<T extends { expires: number }>(records: Map<string, T>): void {
    for (const [key, record] of records) if (record.expires <= this.now()) records.delete(key);
    if (records.size >= limit) throw new IdentityCapacity('Too many sign-in attempts. Try again in five minutes.');
  }
}

declare module 'cordis' { interface Context { readonly sharedIdentity: SharedIdentity } }

export function identityPlugin(context: Context, options: { adapter: IdentityAdapter; subject: string }): void {
  context.provide('sharedIdentity', new SharedIdentity(options.adapter, options.subject));
}
