import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export async function sha256(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
