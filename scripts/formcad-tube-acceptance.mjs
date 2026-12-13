import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import * as runtime from '../src/static/studio-v5-runtime-document.js';
import { parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { studioStructuralProfile } from '../src/static/studio-structural-members.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, process.argv[2] || 'reports/prd-tube/report.json');
await mkdir(dirname(output), { recursive: true });
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 'datumleaf.prd-hollow-tube/v1', ok: false,
  verifier: { path: 'scripts/formcad-tube-acceptance.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) },
  profile: { outerMm: [40, 40], wallMm: 2, voidMm: [36, 36], areaMm2: 304, cornerPolicy: 'sharp nominal corners; no manufacturer certification' }, checks: {} };
let kernel, revision = 0;
const near = (actual, expected) => assert(Math.abs(actual - expected) < 2e-5, `${actual} differs from ${expected}`);
function apply(project, operations) {
  const before = JSON.stringify(project);
  const result = applyCadTransaction(project, { transactionId: `tube-${++revision}`, label: 'Tube acceptance', expectedRevision: 0, atomic: true, operations });
  assert.equal(JSON.stringify(project), before); return runtime.canonicalStudioV5Project(result.project);
}
async function exact(project, expected, label) {
  const result = await kernel.request({ kind: 'rebuild', requestId: `tube-${++revision}`, projectId: project.projectId, revision,
    document: project, includeExactBrep: true }, 180_000);
  assert.deepEqual(result.errors, []); assert.equal(result.bodies.length, expected.length);
  report.checks[label] = expected.map(({ id, volume, minZ, maxZ }) => {
    const body = result.bodies.find((entry) => entry.bodyId === id); assert(body && !body.lastValid && !body.error);
    assert(body.geometry.valid && body.geometry.brepValid); assert.equal(body.geometry.solidCount, 1); near(body.geometry.volume, volume);
    body.geometry.bounds.flat().forEach((value, index) => near(value, [-20, -20, minZ, 20, 20, maxZ][index]));
    const counts = body.mesh.topologyCounts; assert.equal(counts.faces, counts.namedFaces); assert.equal(counts.edges, counts.namedEdges); assert.equal(counts.vertices, counts.namedVertices);
    assert.deepEqual(body.mesh.topologyDiagnostics, []);
    return { id, volume: body.geometry.volume, bounds: body.geometry.bounds, counts, brepSha256: sha256(body.exactBrep) };
  });
  return result;
}
async function exportStep(project, filename) {
  const result = await kernel.request({ kind: 'export-step', requestId: `tube-step-${++revision}`, projectId: project.projectId, revision, document: project }, 180_000);
  assert.deepEqual(result.errors, []); assert(result.blob instanceof Blob);
  const bytes = Buffer.from(await result.blob.arrayBuffer()); await writeFile(resolve(dirname(output), filename), bytes); return bytes;
}
const tubeExpected = (minZ, maxZ) => ({ id: 'body-tube', volume: 304 * (maxZ - minZ), minZ, maxZ });
try {
  const profile = studioStructuralProfile('rectangular-tube', 'rect-tube-40x40x2'); assert.equal(profile.area, 40 * 40 - 36 * 36);
  assert.equal(profile.holes.length, 1); assert(profile.holes[0].flat().every((value) => Math.abs(value) === 18));
  let project = runtime.createStudioV5RuntimePartProject({ projectId: 'prd-hollow-tube', name: 'Hollow structural tube', units: 'mm', parameters: [{ name: 'length', value: 120 }], features: [] });
  project = apply(project, [
    { kind: 'sketch.path.create', input: { id: 'tube-path', name: 'Tube skeleton', curveKind: 'polyline', points: [[0, 0, 0], [0, 0, 'length']] } },
    { kind: 'structural.member.create', input: { id: 'tube', name: 'Hollow 40 × 40 × 2 tube', pathSketchId: 'tube-path', familyId: 'rectangular-tube', presetId: 'rect-tube-40x40x2' } },
  ]);
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const original = await exact(project, [tubeExpected(0, 120)], 'original'); assert.equal(original.bodies[0].geometry.faceCount, 10);
  await exportStep(project, 'tube-original.step');
  project = apply(project, [{ kind: 'parameter.update', input: { parameterName: 'length', value: 180 } }]);
  const resized = await exact(project, [tubeExpected(0, 180)], 'resized');
  assert.deepEqual(resized.bodies[0].mesh.topologyFaces.map((face) => face.name).sort(), original.bodies[0].mesh.topologyFaces.map((face) => face.name).sort());
  const treated = apply(project, [
    { kind: 'structural.treatment.create', input: { id: 'trim-start', kind: 'trim-extend', memberId: 'tube', end: 'start', mode: 'trim', distance: 10 } },
    { kind: 'structural.treatment.create', input: { id: 'extend-end', kind: 'trim-extend', memberId: 'tube', end: 'end', mode: 'extend', distance: 15 } },
  ]);
  const treatedExact = await exact(treated, [tubeExpected(10, 195)], 'trimAndHollowExtension');
  const step = await exportStep(treated, 'tube-treated.step');
  const capped = apply(project, [{ kind: 'structural.treatment.create', input: { id: 'tube-cap', kind: 'end-cap', memberId: 'tube', end: 'end', thickness: 3 } }]);
  await exact(capped, [tubeExpected(0, 180), { id: 'body-tube-cap', volume: 40 * 40 * 3, minZ: 180, maxZ: 183 }], 'solidClosurePlate');
  await exportStep(capped, 'tube-capped.step');
  const part = runtime.studioV5RootPart(project), sketch = part.sketches.find((entry) => entry.id === 'tube-profile-sketch');
  assert.equal(sketch.entities.length, 2);
  const tampered = structuredClone(project); runtime.studioV5RootPart(tampered).sketches.find((entry) => entry.id === sketch.id).entities[1].points[0][0] += 1;
  assert.throws(() => runtime.canonicalStudioV5Project(tampered), /profile sketch no longer matches/u);
  const missing = structuredClone(project); runtime.studioV5RootPart(missing).sketches.find((entry) => entry.id === sketch.id).entities.pop();
  assert.throws(() => runtime.canonicalStudioV5Project(missing), /profile sketch no longer matches/u);
  assert.throws(() => runtime.createStudioV5SweepFeature(project, { id: 'false-solid', profileSketchId: sketch.id, pathSketchId: 'tube-path' }), /inner loops/u);
  assert.throws(() => runtime.createStudioV5LoftFeature(project, { id: 'false-loft', name: 'False loft', sections: [sketch.id, sketch.id] }), /inner loops/u);
  report.checks.refusals = { changedVoid: true, missingVoid: true, unsupportedSweep: true, unsupportedLoft: true };
  const saved = JSON.stringify(runtime.canonicalStudioV5Project(treated)); await writeFile(resolve(dirname(output), 'tube-treated.mcad'), saved + '\n');
  const reopened = parseStudioV5Project(saved); assert.equal(JSON.stringify(reopened), saved);
  await kernel.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const fresh = await exact(reopened, [tubeExpected(10, 195)], 'freshWorkerReopen'); assert.equal(fresh.bodies[0].exactBrep, treatedExact.bodies[0].exactBrep);
  const imported = await kernel.request({ kind: 'import-step-v5', requestId: `tube-read-${++revision}`, projectId: 'tube-step-readback', revision,
    blob: new Blob([step], { type: 'model/step' }), filename: 'tube-treated.step' }, 180_000);
  assert.equal(imported.kind, 'import-result'); assert.equal(imported.manifest.exactGeometry, true);
  const readback = await kernel.request({ kind: 'rebuild', requestId: `tube-read-rebuild-${++revision}`, projectId: imported.project.projectId,
    revision, document: imported.project }, 180_000);
  assert.deepEqual(readback.errors, []); assert.equal(readback.bodies.length, 1); assert(readback.bodies[0].geometry.valid && readback.bodies[0].geometry.brepValid);
  near(readback.bodies[0].geometry.volume, 304 * 185); report.checks.stepReadback = { volume: readback.bodies[0].geometry.volume, sha256: sha256(step) };
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
finally { await kernel?.dispose(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: output, checks: Object.keys(report.checks), failure: report.failure }, null, 2));
if (!report.ok) process.exitCode = 1;
