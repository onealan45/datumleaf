import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let target = repository;
let apply = false;
for (let index = 2; index < process.argv.length; index++) {
  if (process.argv[index] === '--apply') apply = true;
  else if (process.argv[index] === '--check') apply = false;
  else if (process.argv[index] === '--root' && process.argv[index + 1]) target = resolve(process.argv[++index]);
  else throw new Error('Usage: node scripts/apply-replicad-native-lifetime.mjs [--check|--apply] [--root PATH]');
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const metadata = JSON.parse(await readFile(resolve(repository, 'patches/replicad-native-lifetime.json'), 'utf8'));
const patch = resolve(repository, metadata.patch);
assert.equal(digest(await readFile(patch)), metadata.patchSha256, 'Vendor patch bytes changed.');
const modulePath = resolve(target, metadata.module);
const before = digest(await readFile(modulePath));
if (before === metadata.patchedSha256) {
  console.log(JSON.stringify({ ok: true, status: 'already-applied', sha256: before }));
} else {
  assert.equal(before, metadata.baseSha256, 'Unrecognized vendor input; no file was modified.');
  assert(apply, 'Recognized unpatched input. Use --apply to apply the checksum-locked patch.');
  execFileSync('git', ['apply', '--check', patch], { cwd: target, stdio: 'pipe' });
  execFileSync('git', ['apply', patch], { cwd: target, stdio: 'pipe' });
  const after = digest(await readFile(modulePath));
  assert.equal(after, metadata.patchedSha256, 'Applied vendor output differs from its recorded checksum.');
  console.log(JSON.stringify({ ok: true, status: 'applied', sha256: after }));
}
