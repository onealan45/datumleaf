// Run after downloading the seven jobs from a single workflow run to reports/ci.
// Preserve the independent hardware review as a separate release requirement.
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { checkRelease } from './formcad-release-evidence.mjs';

const root = process.cwd();
const base = 'reports/ci';
const linux = base + '/browser/reports';
const transfer = 'windows-cross-machine-portability';
const hardware = 'windows-representative-scale';
const matrix = JSON.parse(await readFile('tests/formcad-acceptance.json', 'utf8'));
const nativeSources = new Map([
  ['independent-step-cad', 'offline-browser'],
  ['independent-iges-cad', 'offline-iges'],
  ['independent-planar-face-cad', 'offline-planar-face'],
  ['independent-step-xcaf-cad', 'offline-step-xcaf'],
  ['independent-project-units-cad', 'project-units-ui'],
]);

function evidenceFor(id) {
  if (id === transfer) return {
    path: base + '/transfer/report.json', sourceReport: base + '/chrome/reports/offline-chrome.json',
  };
  if (nativeSources.has(id)) {
    const source = linux + '/' + nativeSources.get(id);
    return {
      path: id === 'independent-step-cad' ? linux + '/independent-cad/report.json' : source + '/native-readback.json',
      sourceReport: source + '/report.json',
    };
  }
  const match = /^(?:windows-)?(chrome|edge|linux)-offline(?:-(.+))?$/.exec(id);
  assert(match, 'Unmapped external check: ' + id);
  const [, job, kind] = match;
  const name = ({ 'bom-ui': 'bom', 'drawing-output': 'output' })[kind] ?? kind;
  if (job === 'linux') return { path: linux + '/offline-' + name + '/report.json' };
  const channel = job === 'edge' ? 'msedge' : 'chrome';
  const directory = base + '/' + job + '/reports/';
  if (!name) return { path: directory + 'offline-' + channel + '.json' };
  const prefix = name.startsWith('equipment-') ? 'g7-' : '';
  return { path: directory + prefix + name + '-' + channel + '/report.json' };
}

const reports = {};
for (const { id } of matrix.externalGates) if (id !== hardware) reports[id] = evidenceFor(id);
const regressions = [];
for (const job of ['kernel', 'browser']) {
  const directory = base + '/' + job + '/reports/formcad';
  const runs = (await readdir(directory, { withFileTypes: true })).filter(item => item.isDirectory());
  assert.equal(runs.length, 1, 'Expected exactly one regression run for ' + job);
  regressions.push(directory + '/' + runs[0].name + '/report.json');
}
const out = 'reports/ci-review';
await mkdir(out, { recursive: true });
const save = (file, value) => writeFile(out + '/' + file, JSON.stringify(value, null, 2) + '\n');
await save('inventory.json', { schema: 'formcad.external-evidence/v1', reports });
const audit = await checkRelease(root, regressions, out + '/inventory.json');
await save('release-check.json', audit);
const failed = audit.externalEvidence.results.filter(gate => gate.status !== 'verified' && gate.gateId !== hardware);
console.log(JSON.stringify({ artifact: audit.artifact.sha256, regressions: audit.regressions,
  verifiedExternal: audit.externalEvidence.results.filter(gate => gate.status === 'verified').length,
  hardwareReview: 'separate', fullReleaseAccepted: audit.ok, reasons: audit.reasons }, null, 2));
if (!audit.buildAndRegressionsPassed || failed.length) process.exitCode = 1;
