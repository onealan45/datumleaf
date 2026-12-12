import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { prepareStudioV5Project } from '../src/static/studio-project-v5.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const staticDir = resolve(root, 'src/static');
const output = resolve(root, process.argv[2] || 'reports/inspection-instancing/report.json');
const digest = value => createHash('sha256').update(value).digest('hex');
const source = await readFile(resolve(staticDir, 'studio-kernel.worker.js'), 'utf8');
const fixture = await readFile(resolve(root, 'tests/fixtures/equipment-workflow/equipment-ap242-mm.step'));
const report = { schema: 'datumleaf.inspection-instancing/v1', ok: false,
  verifier: { path: 'scripts/formcad-inspection-instancing.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))) },
  sourceSha256: digest(fixture), workerSha256: digest(source),
  wasmSha256: digest(await readFile(resolve(staticDir, 'vendor/replicad_single.wasm'))),
  comparison: 'Production source-property reuse versus native integration of every placed B-rep; identical geometry and placements.',
  // Absolute tolerance covers small properties; the tensor comparison scales
  // with the full tensor norm so a near-zero product of inertia is meaningful.
  tolerances: { absolute: 2e-5, relative: 2e-10 }, checks: {} };

function close(actual, expected, label, scale = Math.max(1, Math.abs(actual), Math.abs(expected))) {
  assert(Number.isFinite(actual) && Number.isFinite(expected));
  assert(Math.abs(actual - expected) <= report.tolerances.absolute + report.tolerances.relative * scale,
    `${label}: ${actual} differs from native ${expected}`);
}
function compareValue(actual, expected, label) {
  if (expected === null) return assert.equal(actual, null, label);
  if (Array.isArray(expected)) {
    assert.equal(actual.length, expected.length, label);
    const scale = Math.max(1, ...expected.flat().map(Math.abs));
    for (let row = 0; row < expected.length; row++) {
      if (Array.isArray(expected[row])) for (let column = 0; column < expected[row].length; column++) {
        close(actual[row][column], expected[row][column], `${label}[${row},${column}]`, scale);
      } else if (expected[row] === null) assert.equal(actual[row], null, `${label}[${row}]`);
      else close(actual[row], expected[row], `${label}[${row}]`, scale);
    }
  } else close(actual, expected, label);
}
function assertPrincipalAxes(properties) {
  const tensor = properties.volumeInertiaTensorMm5;
  const scale = Math.max(1, ...tensor.flat().map(Math.abs));
  for (const [index, axis] of properties.principalAxes.entries()) {
    close(Math.hypot(...axis), 1, 'principal axis is unit length');
    for (let row = 0; row < 3; row++) close(
      tensor[row].reduce((sum, value, column) => sum + value * axis[column], 0),
      properties.principalVolumeMomentsMm5[index] * axis[row], 'native tensor eigenvector', scale);
  }
}
function placement(axis, degrees, translation) {
  const length = Math.hypot(...axis), [x, y, z] = axis.map(value => value / length);
  const angle = degrees * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return [c+x*x*t, y*x*t+z*s, z*x*t-y*s, 0,
    x*y*t-z*s, c+y*y*t, z*y*t+x*s, 0,
    x*z*t+y*s, y*z*t-x*s, c+z*z*t, 0, ...translation, 1];
}
const poses = [
  placement([0,0,1], 0, [0,0,0]),
  placement([0,0,1], 33, [100,200,-30]),
  placement([1,2,3], 71, [-1500,400,700]),
  placement([1,0,0], 180, [200,-300,500]),
  placement([1,-1,2], -45, [900,1200,-400]),
  placement([0,1,0], 2e-11, [1e-11,-1e-11,1e-11]),
  placement([0,1,0], 2e-9, [1e-9,-1e-9,1e-9]),
];
const fields = ['volumeMm3', 'surfaceAreaMm2', 'centerOfMassMm', 'inertiaReferencePointMm',
  'volumeInertiaTensorMm5', 'principalVolumeMomentsMm5', 'radiiOfGyrationMm',
  'massKg', 'massInertiaTensorKgMm2', 'principalMomentsKgMm2', 'bounds'];
let kernel, temporary;
async function inspect(directory, document, label) {
  kernel = await createHeadlessKernel({ staticDir: directory });
  try {
    await kernel.waitForKernel();
    const started = performance.now();
    const response = await kernel.request({ kind: 'inspect-v5', requestId: 'instancing-' + label,
      projectId: document.projectId, revision: 1, document, mode: 'properties' }, 120000);
    assert.deepEqual(response.errors, []); assert(response.inspection.aggregate.valid);
    report.checks[label] = { elapsedMs: performance.now() - started, bodyCount: response.inspection.bodyCount };
    return response.inspection;
  } finally { await kernel.dispose(); kernel = null; }
}
try {
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const imported = await kernel.request({ kind: 'import-step-v5', requestId: 'instancing-fixture',
    projectId: 'instancing-fixture', revision: 1, filename: 'equipment.step', blob: new Blob([fixture]) }, 120000);
  await kernel.dispose(); kernel = null;
  const document = structuredClone(imported.project);
  document.materials.push({ id: 'inspection-density', name: 'Explicit inspection test density', densityKgM3: 7800 });
  for (const [index, part] of document.partDefinitions.entries()) if (index % 2 === 0) {
    for (const body of part.bodies) body.materialId = 'inspection-density';
  }
  document.assemblyDefinitions = [{ id: 'inspection-instancing', name: 'Exact inspection frames',
    parameters: [], mates: [], occurrencePatterns: [], explodedViews: [], sectionViews: [], metadata: {}, extensions: {},
    occurrences: document.partDefinitions.flatMap((part, partIndex) => poses.map((matrix, poseIndex) => ({
      id: `inspect-${partIndex}-${poseIndex}`, name: part.name + ' pose ' + poseIndex,
      definition: { kind: 'part', partId: part.id }, baseTransform: matrix, fixed: true, suppressed: false, visible: true,
    }))),
  }];
  document.rootDocument = { kind: 'assembly', assemblyId: 'inspection-instancing' };
  const project = prepareStudioV5Project(document);
  const reused = await inspect(staticDir, project, 'production');
  // The oracle preserves the production build, B-rep placement, materials and
  // result protocol. Only mass-property evaluation returns to direct native
  // integration of every placed shape, without source reuse or tensor math.
  const block = /      let sourcePhysical = sourcePhysicalProperties\.get\(runtime\.exactShape\);[\s\S]*?      const physical = rigidPhysicalProperties\(sourcePhysical, runtime\.exactPlacement \|\| assemblyIdentityMatrix\(\)\);/g;
  assert.equal([...source.matchAll(block)].length, 1, 'The independent native oracle must replace exactly one inspection computation.');
  const oracleSource = source.replace(block, '      const physical = shapePhysicalProperties(shape, { includeInertia: true });');
  temporary = await mkdtemp(resolve(tmpdir(), 'datumleaf-inspection-oracle-'));
  await cp(staticDir, temporary, { recursive: true });
  await writeFile(resolve(temporary, 'studio-kernel.worker.js'), oracleSource);
  report.oracleWorkerSha256 = digest(oracleSource);
  const native = await inspect(temporary, project, 'native-per-instance');
  assert.equal(reused.properties.length, document.partDefinitions.length * poses.length);
  assert.equal(native.properties.length, reused.properties.length);
  for (const [index, actual] of reused.properties.entries()) {
    const expected = native.properties[index];
    assert.equal(actual.bodyId, expected.bodyId);
    assert.deepEqual(actual.health, expected.health);
    for (const field of fields) compareValue(actual[field], expected[field], actual.bodyId + '.' + field);
    assertPrincipalAxes(actual);
  }
  for (const [key, expected] of Object.entries(native.aggregate)) {
    if (typeof expected === 'number' || expected === null || Array.isArray(expected) && expected.flat().every(value => typeof value === 'number' || value === null)) {
      compareValue(reused.aggregate[key], expected, 'aggregate.' + key);
    } else assert.deepEqual(reused.aggregate[key], expected, 'aggregate.' + key);
  }
  assert(reused.properties.some(entry => entry.massKg !== null));
  assert(reused.properties.some(entry => entry.massKg === null));
  assert.equal(reused.aggregate.massKg, null, 'Missing material must not become an invented total mass.');
  report.checks.equivalence = { exactSources: document.partDefinitions.length, placementsPerSource: poses.length,
    comparedBodies: reused.properties.length, propertyFields: fields, includesMissingDensity: true,
    allPrincipalAxesSatisfyNativeTensor: true, aggregateCompared: true };
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error.stack }; process.exitCode = 1; }
finally {
  await kernel?.dispose();
  if (temporary) await rm(temporary, { recursive: true, force: true });
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ok: report.ok, report: output, checks: report.checks, failure: report.failure?.message }));
}
