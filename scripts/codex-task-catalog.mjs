import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import upstream from '../plugins/desktop/src/codex-asset.json' with { type: 'json' };

export async function writeTaskCatalog(path) {
  const source = 'https://raw.githubusercontent.com/openai/codex/' + upstream.tag + '/codex-rs/models-manager/models.json';
  const response = await fetch(source, { signal: AbortSignal.timeout(90_000) });
  if (!response.ok) throw new Error('Could not retrieve the pinned Codex model catalog');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== upstream.modelCatalogSha256) {
    throw new Error('Pinned Codex model catalog digest mismatch');
  }
  const { models } = JSON.parse(bytes.toString('utf8'));
  const selected = models.find((model) => model.slug === upstream.taskModel);
  if (selected?.tool_mode !== 'code_mode_only') throw new Error('Review the pinned model before building the task catalog');
  await writeFile(path, JSON.stringify({ models: [{ ...selected, tool_mode: 'direct' }] }), { flag: 'wx' });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [output, ...extra] = process.argv.slice(2);
  if (!output || extra.length) throw new Error('Usage: node scripts/codex-task-catalog.mjs OUTPUT');
  await writeTaskCatalog(output);
}
