import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { createStudioBom } from '../src/static/studio-bom.js';
import { canonicalStudioV5Project } from '../src/static/studio-v5-runtime-document.js';
import { evaluateStudioV5Expression } from '../src/static/studio-v5-modeling.js';
import { formatStudioQuantity } from '../src/static/studio-units.js';
import { createProjectUnitsFixtures, PROJECT_UNITS_ORACLE } from '../tests/fixtures/project-units.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const index = process.argv.indexOf('--report');
const reportPath = resolve(root, index < 0 ? 'reports/project-units/report.json' : process.argv[index + 1]);
await mkdir(dirname(reportPath), { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 'datumleaf.project-units/v1', ok: false,
  verifier: { path: 'scripts/formcad-project-units.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(['tests/fixtures/project-units.mjs', 'tests/fixtures/measurement-ui.mjs',
      'tests/assembly-runtime/two-part-constrained.partmode.json'].map(async path => ({ path, sha256: hash(await readFile(resolve(root, path))) }))) },
  checks: {}, exports: [] };
const near = (actual, expected, label, tolerance = 1e-6) => assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' != ' + expected);
let serial = 0, kernel;
const apply = (project, operations) => applyCadTransaction(project, { transactionId: 'units-' + ++serial, expectedRevision: 0,
  atomic: true, label: 'Project unit acceptance', operations }).project;
const request = (kind, document, options = {}) => kernel.request({ kind, requestId: 'units-' + ++serial,
  projectId: document.projectId, revision: serial, document, ...options }, 120000);
async function rebuilt(project) {
  const response = await request('rebuild', project, { includeExactBrep: true }); assert.deepEqual(response.errors, []);
  return response.bodies.map(body => {
    assert(body.geometry?.valid && body.geometry?.brepValid && !body.error && !body.lastValid);
    return { bodyId: body.bodyId, geometry: body.geometry, exactBrepSha256: hash(body.exactBrep) };
  });
}
async function inspection(project, oracle) {
  const response = await request('inspect-v5', project, { mode: 'mass-health' }); assert.deepEqual(response.errors, []);
  const value = response.inspection.aggregate;
  near(value.volumeMm3, oracle.volumeMm3, 'Exact volume'); near(value.surfaceAreaMm2, oracle.surfaceAreaMm2, 'Exact surface area');
  near(value.massKg, oracle.massKg, 'Exact mass', 1e-10);
  value.centerOfMassMm.forEach((coordinate, index) => near(coordinate, oracle.centerMm[index], 'Exact center'));
  return value;
}
try {
  const fixtures = createProjectUnitsFixtures(JSON.parse(await readFile(resolve(root, 'tests/assembly-runtime/two-part-constrained.partmode.json'), 'utf8')));
  kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel();
  report.checks.canonicalExpressionUnits = { inchMm: evaluateStudioV5Expression('1 in'), mixedMm: evaluateStudioV5Expression('1 in + 2 mm') };
  near(report.checks.canonicalExpressionUnits.inchMm, 25.4, 'Inch literal canonical mm');
  near(report.checks.canonicalExpressionUnits.mixedMm, 27.4, 'Mixed unit literal canonical mm');
  for (const [scope, original] of Object.entries(fixtures)) {
    const before = JSON.stringify(original), oracle = PROJECT_UNITS_ORACLE[scope];
    const originalBodies = await rebuilt(original), originalInspection = await inspection(original, oracle);
    const inchProject = apply(original, [{ kind: 'project.setUnits', input: { units: 'in' } }]);
    const canonicalBefore = canonicalStudioV5Project(original), canonicalAfter = canonicalStudioV5Project(inchProject);
    canonicalAfter.units = canonicalBefore.units; assert.deepEqual(canonicalAfter, canonicalBefore);
    assert.equal(JSON.stringify(original), before);
    const inchBodies = await rebuilt(inchProject); assert.deepEqual(inchBodies, originalBodies);
    assert.deepEqual(await inspection(inchProject, oracle), originalInspection);
    if (scope === 'assembly') {
      const originalBom = createStudioBom(original);
      assert.equal(originalBom.flatRows.length, 2);
      assert.deepEqual(createStudioBom(inchProject), originalBom);
    }
    const formatted = { length: formatStudioQuantity(25.4, 'mm', inchProject), coordinates: formatStudioQuantity([25.4, 50.8, -12.7], 'mm', inchProject),
      area: formatStudioQuantity(25.4 ** 2, 'mm²', inchProject), volume: formatStudioQuantity(25.4 ** 3, 'mm³', inchProject),
      mass: formatStudioQuantity(oracle.massKg, 'kg', inchProject, { digits: 6 }) };
    assert.equal(formatted.length, '1.000000 in'); assert.equal(formatted.coordinates, '1.000000 × 2.000000 × -0.500000 in');
    assert.equal(formatted.area, '1.000000 in²'); assert.equal(formatted.volume, '1.000000 in³');
    assert.equal(formatted.mass, oracle.massKg.toFixed(6) + ' kg');
    const restored = apply(inchProject, [{ kind: 'project.setUnits', input: { units: 'mm' } }]);
    assert.deepEqual(canonicalStudioV5Project(restored), canonicalBefore);
    const saved = JSON.stringify(canonicalStudioV5Project(inchProject));
    await writeFile(resolve(dirname(reportPath), scope + '-inches.mcad'), saved + '\n');
    await kernel.dispose(); kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel();
    assert.deepEqual(await rebuilt(JSON.parse(saved)), originalBodies);
    const exported = await request('export-step', inchProject); assert(exported.blob && !exported.errors?.length);
    const step = Buffer.from(await exported.blob.arrayBuffer());
    assert.match(step.toString(), /SI_UNIT\(\.MILLI\.,\.METRE\.\)/);
    const stepPath = resolve(dirname(reportPath), scope + '-inches.step'); await writeFile(stepPath, step);
    if (scope === 'assembly') { assert.equal(exported.manifest.units, 'mm'); assert.equal(exported.manifest.interchange.sourceUnits, 'mm'); assert.equal(exported.manifest.interchange.displayUnits, 'in'); }
    const imported = await kernel.request({ kind: 'import-step-v5', requestId: 'units-import-' + ++serial, projectId: 'units-step-readback', revision: serial,
      blob: new Blob([step], { type: 'model/step' }), filename: scope + '-inches.step' }, 120000);
    assert.equal(imported.kind, 'import-result'); assert.equal(imported.project.units, 'mm');
    const readback = await rebuilt(imported.project);
    assert.equal(readback.length, oracle.bodies.length);
    const sorted = [...readback].sort((a, b) => a.geometry.bounds[0][0] - b.geometry.bounds[0][0]);
    sorted.forEach((body, index) => {
      near(body.geometry.volume, oracle.bodies[index].volumeMm3, 'STEP exact volume');
      body.geometry.bounds.flat().forEach((value, coordinate) => near(value, oracle.bodies[index].bounds[coordinate], 'STEP mm bounds'));
    });
    const outputEvidence = { scope, path: scope + '-inches.step', sha256: hash(step), oracle: oracle.bodies };
    report.exports.push(outputEvidence);
    report.checks[scope] = { geometryAndBrepUnchanged: true, densityAndMassUnchanged: true, canonicalOnlyUnitsChanged: true,
      physicalBodies: originalBodies, inchBodyBrepSha256: inchBodies.map(body => body.exactBrepSha256),
      bom: createStudioBom(inchProject).flatRows, formatted, freshWorkerReopen: true, exactProperties: originalInspection, step: outputEvidence };
  }
  const unchanged = JSON.stringify(fixtures.part);
  assert.throws(() => apply(fixtures.part, [{ kind: 'project.setUnits', input: { units: 'furlong' } }]), /units|schema|enum/i);
  assert.equal(JSON.stringify(fixtures.part), unchanged); report.checks.unknownUnitsRejected = true;
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error.stack }; }
finally { await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
