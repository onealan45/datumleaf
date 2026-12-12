import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRepresentativeScaleProject, REPRESENTATIVE_SCALE_CASES } from '../tests/fixtures/representative-scale.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  if (!['--output', '--case'].includes(process.argv[index]) || !process.argv[index + 1]) throw new Error('Usage: node scripts/formcad-representative-fixtures.mjs [--output DIR] [--case all|equipment-100x1000|equipment-100x10000|equipment-1000x10000|equipment-10x100]');
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
const output = resolve(root, options.output || 'reports/representative-scale/fixtures');
const selection = REPRESENTATIVE_SCALE_CASES.filter((entry) => (options.case || 'all') === 'all' ? entry.required : entry.id === options.case);
if (!selection.length) throw new Error('Unknown fixture case.');
await mkdir(output, { recursive: true });
const generator = { path: 'tests/fixtures/representative-scale.mjs', sha256: createHash('sha256').update(await readFile(resolve(root, 'tests/fixtures/representative-scale.mjs'))).digest('hex') };
for (const entry of selection) {
  const { project, manifest } = createRepresentativeScaleProject(entry.definitions, entry.occurrences);
  const text = JSON.stringify(project) + '\n';
  const path = resolve(output, entry.id + '.mcad');
  await writeFile(path, text);
  await writeFile(resolve(output, entry.id + '.json'), JSON.stringify({ ...manifest, generator, fixture: { path, sha256: createHash('sha256').update(text).digest('hex'), bytes: Buffer.byteLength(text) } }, null, 2) + '\n');
  console.log(JSON.stringify({ case: entry.id, path, bytes: Buffer.byteLength(text), definitions: entry.definitions, occurrences: entry.occurrences, families: manifest.families.map(({ family, definitions }) => ({ family, definitions })) }));
}
