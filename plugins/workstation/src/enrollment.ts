import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { AssistantClient } from '../../assistant-server/src/client.js';
import { credentials, pairChallenge } from '../../identity/src/contracts.js';

export interface EnrollmentDetails { code: string; url: string }

export async function enrollWorkstation(options: {
  origin: string;
  name: string;
  sessionFile: string;
  openBrowser(url: string): Promise<void>;
  report(details: EnrollmentDetails): void;
}): Promise<void> {
  const client = new AssistantClient(options.origin, {});
  const response = await client.send('/pair/start', { device: options.name });
  const { id, code, proof } = pairChallenge.parse(await response.json());
  const url = client.origin + '/connect?device=' + id;
  options.report({ code, url });
  await options.openBrowser(url);
  const expires = Date.now() + 5 * 60 * 1000;
  while (Date.now() < expires) {
    const result = await client.send('/pair/redeem', { id, proof });
    if (result.status === 201) {
      const cookie = result.headers.get('set-cookie')?.match(/^__Host-assistant=([^;]+)/)?.[1];
      const token = credentials.parse(cookie);
      await mkdir(dirname(options.sessionFile), { recursive: true, mode: 0o700 });
      await writeFile(options.sessionFile, token + '\n', { flag: 'wx', mode: 0o600 });
      return;
    }
    if (result.status !== 202) throw new Error('Unexpected Assistant enrollment response');
    await setTimeout(2000);
  }
  throw new Error('Device enrollment expired. Start again from Ubuntu.');
}
