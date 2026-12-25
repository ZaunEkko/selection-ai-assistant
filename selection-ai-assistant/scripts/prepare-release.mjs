import { readFileSync, readdirSync, mkdirSync, copyFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const config = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const cargo = readFileSync(join(root, 'src-tauri', 'Cargo.toml'), 'utf8');
const version = pkg.version;
if (!/^\d+\.\d+\.\d+$/.test(version) || config.version !== version || !cargo.includes(`version = "${version}"`)) {
  throw new Error('Version mismatch or non-stable version');
}
if (!process.argv[2]) throw new Error('Usage: node scripts/prepare-release.mjs <release-notes.md>');
const notes = readFileSync(resolve(process.argv[2]), 'utf8');
if (!notes.trim()) throw new Error('Release notes are empty');
const target = resolve(process.env.CARGO_TARGET_DIR || join(root, 'src-tauri', 'target'), 'release');
const bundle = join(target, 'bundle');
const nsis = join(bundle, 'nsis');
const msi = join(bundle, 'msi');
function one(dir, suffix) {
  const matches = readdirSync(dir).filter(name => name.endsWith(suffix) && name.includes(version));
  if (matches.length !== 1) throw new Error(`Expected exactly one versioned ${suffix} in ${dir}`);
  return join(dir, matches[0]);
}
const native = [
  { kind: 'nsis', file: one(nsis, '_x64-setup.exe'), name: `Selection-AI-Assistant_${version}_x64-setup.exe` },
  { kind: 'msi', file: one(msi, '_x64_en-US.msi'), name: `Selection-AI-Assistant_${version}_x64_en-US.msi` },
];
const portable = join(target, 'selection-ai-assistant.exe');
if (!existsSync(portable)) throw new Error('Standalone executable missing');
for (const item of native) {
  if (!existsSync(item.file + '.sig')) throw new Error(`Missing signature: ${item.file}`);
}
execFileSync('cargo', ['run', '--locked', '--manifest-path', join(root, 'src-tauri', 'Cargo.toml'), '--example', 'verify_updater', '--',
  version, ...native.flatMap(item => [item.file, item.file + '.sig'])], { stdio: 'inherit' });

const out = join(root, 'release-assets', `v${version}`);
mkdirSync(join(root, 'release-assets'), { recursive: true });
mkdirSync(out); // Refuse to mix with stale output.
const base = `https://github.com/ZaunEkko/selection-ai-assistant/releases/download/v${version}/`;
const platforms = {};
for (const item of native) {
  copyFileSync(item.file, join(out, item.name));
  copyFileSync(item.file + '.sig', join(out, item.name + '.sig'));
  platforms[`windows-x86_64-${item.kind}`] = {
    url: base + item.name,
    signature: readFileSync(item.file + '.sig', 'utf8').trim(),
  };
}
platforms['windows-x86_64'] = platforms['windows-x86_64-nsis'];
copyFileSync(portable, join(out, `Selection-AI-Assistant_${version}_x64.exe`));
writeFileSync(join(out, 'latest.json'), JSON.stringify({
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms,
}, null, 2) + '\n');
const hashes = readdirSync(out).sort().map(name =>
  createHash('sha256').update(readFileSync(join(out, name))).digest('hex') + '  ' + name);
writeFileSync(join(out, 'SHA256SUMS.txt'), hashes.join('\n') + '\n');
console.log(`Prepared verified, version-bound release assets: ${out}`);
