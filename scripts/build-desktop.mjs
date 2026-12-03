import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, link, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { build } from 'esbuild';
import { inject } from 'postject';
import upstream from '../plugins/desktop/src/codex-asset.json' with { type: 'json' };

const root = fileURLToPath(new URL('..', import.meta.url));
const run = promisify(execFile);
const nodeVersion = 'v24.23.0';
const sentinelFuse = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const { values } = parseArgs({ options: { output: { type: 'string' }, archive: { type: 'string' } } });
if (process.platform !== 'linux' || process.arch !== 'x64' || process.version !== nodeVersion) {
  throw new Error('Build the Linux x86-64 executable with Node.js ' + nodeVersion);
}
const output = resolve(values.output ?? join(root, 'apps/desktop/dist/assistant-linux-x64'));
await mkdir(dirname(output), { recursive: true });
const work = await mkdtemp(join(dirname(output), '.assistant-sea-'));

async function fileDigest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function verify(path, digest) {
  if (await fileDigest(path) !== digest) throw new Error('Artifact digest mismatch for ' + path);
}

async function download(url, path, digest) {
  const result = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  if (!result.ok || !result.body) throw new Error('Could not retrieve ' + url);
  await pipeline(result.body, createWriteStream(path, { flags: 'wx' }));
  await verify(path, digest);
}

async function notices(inputs) {
  const notices = [];
  const names = new Set();
  for (const input of Object.keys(inputs)) {
    const modules = input.lastIndexOf('node_modules/');
    if (modules < 0) continue;
    const pieces = input.slice(modules + 'node_modules/'.length).split('/');
    const name = pieces.splice(0, pieces[0].startsWith('@') ? 2 : 1).join('/');
    const directory = resolve(root, input.slice(0, modules) + 'node_modules/' + name);
    if (names.has(directory)) continue;
    names.add(directory);
    const files = (await readdir(directory)).filter((file) => /^(licen[cs]e|notice|copying)(\..+)?$/i.test(file));
    const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    const title = manifest.name + '@' + manifest.version;
    for (const file of files.sort()) notices.push(title + '\n' + await readFile(join(directory, file), 'utf8'));
    if (!files.length && manifest.license) notices.push(title + '\nLicense: ' + manifest.license);
  }
  return notices.sort();
}

try {
  const asset = join(work, upstream.filename);
  const archive = values.archive ? resolve(values.archive) : join(work, 'codex.tar.gz');
  const codex = 'https://github.com/openai/codex/releases/download/' + upstream.tag + '/';
  const source = 'https://raw.githubusercontent.com/openai/codex/' + upstream.tag + '/';
  if (!values.archive) await download(codex + upstream.filename + '.tar.gz', archive, upstream.archiveSha256);
  else await verify(archive, upstream.archiveSha256);
  const tar = spawn('tar', ['-O', '-xzf', archive, upstream.filename], { stdio: ['ignore', 'pipe', 'inherit'] });
  const running = once(tar, 'close');
  await pipeline(tar.stdout, createWriteStream(asset, { flags: 'wx' }));
  const [exit] = await running;
  if (exit !== 0) throw new Error('Could not extract pinned Codex binary');
  await verify(asset, upstream.sha256);

  const publishedCatalog = join(work, 'upstream-models.json');
  await download(source + 'codex-rs/models-manager/models.json', publishedCatalog, upstream.modelCatalogSha256);
  const { models } = JSON.parse(await readFile(publishedCatalog, 'utf8'));
  const selected = models.find((model) => model.slug === upstream.taskModel);
  if (selected?.tool_mode !== 'code_mode_only') throw new Error('Review the pinned model before building the task catalog');
  const taskCatalog = join(work, 'task-models.json');
  await writeFile(taskCatalog, JSON.stringify({ models: [{ ...selected, tool_mode: 'direct' }] }));

  const entry = join(work, 'application.cjs');
  const bundled = await build({
    absWorkingDir: root,
    entryPoints: ['apps/desktop/src/main.ts'], outfile: entry,
    platform: 'node', target: 'node24', format: 'cjs', bundle: true, metafile: true, legalComments: 'eof',
  });
  const noticeFile = join(work, 'notices.txt');
  const releases = [
    { name: 'Codex LICENSE', url: source + 'LICENSE', sha: upstream.licenseSha256 },
    { name: 'Codex NOTICE', url: source + 'NOTICE', sha: upstream.noticeSha256 },
    {
      name: 'Node.js LICENSE',
      url: 'https://raw.githubusercontent.com/nodejs/node/' + nodeVersion + '/LICENSE',
      sha: '0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b',
    },
  ];
  const documents = await Promise.all(releases.map(async ({ name, url, sha }, index) => {
    const path = join(work, 'notice-' + index);
    await download(url, path, sha);
    return name + '\n' + await readFile(path, 'utf8');
  }));
  await writeFile(noticeFile, [...documents, ...await notices(bundled.metafile.inputs)].join('\n\n') + '\n');
  const sea = join(work, 'sea.json');
  const blob = join(work, 'assistant.blob');
  await writeFile(sea, JSON.stringify({
    // SEA stores the entry filename in the executable.
    main: basename(entry), output: basename(blob), disableExperimentalSEAWarning: true,
    assets: { 'codex-app-server': asset, 'task-models': taskCatalog, notices: noticeFile },
  }));
  await run(process.execPath, ['--experimental-sea-config', sea], { cwd: work });
  const executable = join(work, 'assistant');
  await copyFile(process.execPath, executable);
  await inject(executable, 'NODE_SEA_BLOB', await readFile(blob), { sentinelFuse });
  await link(executable, output);
  console.log(await fileDigest(output) + '  ' + output);
} finally {
  await rm(work, { recursive: true, force: true });
}
