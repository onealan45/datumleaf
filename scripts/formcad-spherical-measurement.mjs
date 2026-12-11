import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createStudioV5Measurement } from '../src/static/studio-v5-inspection.js';
import { canonicalStudioV5Project, createStudioV5AssemblyFromPart, prepareStudioV5RuntimeProject, studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { studioV5TranslationMatrix } from '../src/static/studio-v5-assembly.js';
import { encodeStudioProjectFile, decodeStudioProjectFile } from '../src/static/studio-project-file.js';

const root = resolve(import.meta.dirname, '..');
const output = resolve(root, process.argv[2] || 'reports/spherical-measurement/report.json');
await mkdir(dirname(output), { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fixturePath = 'tests/fixtures/measurement-sphere.brep';
const fixture = await readFile(resolve(root, fixturePath));
const radius = 12.3456789;
const report = { schema: 'datumleaf.spherical-measurement/v1', ok: false, radiusMm: radius,
  fixture: { path: fixturePath, sha256: hash(fixture) },
  verifier: { path: 'scripts/formcad-spherical-measurement.mjs', sha256: hash(await readFile(import.meta.filename)) },
  kernelSha256: hash(await readFile(resolve(root, 'src/static/studio-kernel.worker.js'))), checks: {} };
let kernel, sequence = 0;
const close = (actual, expected, label) => assert(Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-7,
  `${label}: ${actual} != ${expected}`);
async function boot() { kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel(); }
async function request(project, kind, extra = {}) {
  const result = await kernel.request({ kind, requestId: 'sphere-' + ++sequence, projectId: project.projectId,
    revision: sequence, document: canonicalStudioV5Project(project), ...extra }, 120000);
  assert.deepEqual(result.errors || [], []);
  return result;
}
async function authorMeasurements(project, label) {
  const built = await request(project, 'rebuild');
  assert.equal(built.bodies.length, 1);
  const body = built.bodies[0];
  assert(!body.error && !body.lastValid && body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1);
  close(body.geometry.volume, 4 * Math.PI * radius ** 3 / 3, label + ' exact analytic volume');
  const face = body.mesh.topologyFaces.find(entry => entry.name && entry.sig.topologyKind === 'spherical-face');
  assert(face, 'The current sphere must expose a persistent spherical face.');
  const reference = { bodyId: body.bodyId, name: face.name, topologyKind: 'face',
    // Deliberately wrong hints must never become reported measurements.
    signature: { ...structuredClone(face.sig), r: 999, c: [999, 998, 997] } };
  for (const kind of ['radius', 'diameter']) project = createStudioV5Measurement(project,
    { id: label + '-' + kind, name: label + ' ' + kind, kind, definition: { bodyIds: [body.bodyId], references: [reference] } });
  return { project, bodyId: body.bodyId, faceName: face.name, exactVolumeMm3: body.geometry.volume };
}
async function inspect(project, label) {
  const result = await request(project, 'inspect-v5', { mode: 'measurements' });
  const values = Object.fromEntries(result.inspection.measurementResults.map(entry => {
    assert.equal(entry.valid, true, JSON.stringify(entry));
    assert.equal(entry.unit, 'mm');
    close(entry.value, radius * (entry.kind === 'diameter' ? 2 : 1), label + ' ' + entry.kind);
    return [entry.kind, entry.value];
  }));
  assert.deepEqual(Object.keys(values).sort(), ['diameter', 'radius']);
  return values;
}
try {
  await boot();
  const imported = await kernel.request({ kind: 'import-brep-v5', requestId: 'sphere-import', projectId: 'sphere-import',
    revision: ++sequence, filename: 'measurement-sphere.brep', units: 'mm', blob: new Blob([fixture]) }, 120000);
  assert(imported.manifest.exactGeometry && imported.manifest.bodyCount === 1);
  const importedProject = canonicalStudioV5Project(prepareStudioV5RuntimeProject(imported.project));
  const authored = await authorMeasurements(importedProject, 'part');
  report.checks.part = { bodyId: authored.bodyId, faceName: authored.faceName, exactVolumeMm3: authored.exactVolumeMm3,
    values: await inspect(authored.project, 'part'), forgedSignatureIgnored: true };
  const saved = await encodeStudioProjectFile(authored.project);
  assert.deepEqual(saved.warnings, []);
  const savePath = resolve(dirname(output), 'spherical-measurements.mcad');
  await writeFile(savePath, saved.bytes);
  await kernel.dispose(); kernel = null;
  const loaded = await decodeStudioProjectFile(await readFile(savePath));
  assert.deepEqual(loaded.warnings, []);
  assert.equal(studioV5CanonicalHash(loaded.document), studioV5CanonicalHash(authored.project));
  await boot();
  report.checks.freshPart = { fileSha256: hash(saved.bytes), values: await inspect(loaded.document, 'fresh part') };
  let assembly = canonicalStudioV5Project(createStudioV5AssemblyFromPart(importedProject,
    { id: 'sphere-assembly', occurrenceId: 'sphere-occurrence', name: 'Placed sphere' }));
  assembly.assemblyDefinitions[0].occurrences[0].baseTransform = studioV5TranslationMatrix([31.234567, -8, 17]);
  const placed = await authorMeasurements(assembly, 'assembly');
  report.checks.placedAssembly = { bodyId: placed.bodyId, faceName: placed.faceName,
    values: await inspect(placed.project, 'placed assembly'), forgedSignatureIgnored: true };
  report.ok = true;
} catch (error) { report.error = { message: String(error), stack: error.stack }; process.exitCode = 1; }
finally { await kernel?.dispose(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: output, checks: report.checks, error: report.error }));
