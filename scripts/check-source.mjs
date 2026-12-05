import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const roots = ['apps', 'packages', 'plugins', 'scripts'];
const codeExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);
const nativeExtensions = new Set(['.java']);
const generated = new Set(['dist', 'node_modules']);
const problems = [];
let checked = 0;

async function* sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && !generated.has(entry.name)) {
      yield* sourceFiles(path);
    } else if (entry.isFile() && (codeExtensions.has(extname(path)) || nativeExtensions.has(extname(path)))) {
      yield path;
    }
  }
}

function checkImports(file, source) {
  const [layer, app] = relative(root, file).split(sep);
  for (const { fileName: imported } of ts.preProcessFile(source, true, true).importedFiles) {
    if (!imported.startsWith('.')) continue;
    const target = relative(root, resolve(dirname(file), imported)).split(sep);
    if (target[0] !== 'apps') continue;
    if (layer === 'apps' && target[1] === app) continue;
    problems.push(relative(root, file) + ' reaches across an app boundary through ' + imported);
  }
}

for (const directory of await readdir(root)) {
  if (!roots.includes(directory)) continue;
  for await (const file of sourceFiles(join(root, directory))) {
    const source = await readFile(file, 'utf8');
    const lines = source.split('\n').length - Number(source.endsWith('\n'));
    if (lines > 500) problems.push(relative(root, file) + ' has ' + lines + ' lines (limit 500)');
    if (codeExtensions.has(extname(file))) checkImports(file, source);
    checked++;
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Checked ' + checked + ' source files for line limits and app import boundaries.');
}
