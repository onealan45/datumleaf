import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import * as runtime from '../src/static/studio-v5-runtime-document.js';
import * as projects from '../src/static/studio-project-v5.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, process.argv[2] || 'reports/planar-face/report.json');
await mkdir(dirname(output), { recursive: true });
const digest = value => createHash('sha256').update(value).digest('hex');
const fixturePath = 'tests/fixtures/external-boss-plate.step';
const bytes = await readFile(resolve(root, fixturePath));
assert.equal(digest(bytes), 'c3db925d566ce3d8b28c70755ae731d0260478885ae933998bbd01fdea6d5027');
const report = { schema: 'datumleaf.planar-face/v1', ok: false, checks: {}, exports: [],
  verifier: { path: 'scripts/formcad-planar-face.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))),
    dependencies: [{ path: fixturePath, sha256: digest(bytes) }] },
  limitations: ['Draft rotates one supported planar face about its intersection with a neutral plane; arbitrary face rotations are not claimed.'] };
let kernel, serial = 0, target;
const near = (actual, expected, tolerance = 2e-5) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
const baseVolume = 100 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8 + 20 * 16 * 4;
function oracle(angle) {
  const tangent = Math.tan(angle * Math.PI / 180);
  const removed = 60 * 8 ** 2 * tangent / 2;
  const volume = baseVolume - removed;
  const xMoment = 60 * (50 * tangent * 8 ** 2 / 2 - tangent ** 2 * 8 ** 3 / 6);
  const zMoment = (100 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8) * 4 + 20 * 16 * 4 * 10 - 60 * tangent * 8 ** 3 / 3;
  return { volume, centerOfMass: [-xMoment / volume, 0, zMoment / volume],
    bounds: [[-50, -30, 0], [50 + Math.max(0, -8 * tangent), 30, 12]],
    normal: [Math.cos(angle * Math.PI / 180), 0, Math.sin(angle * Math.PI / 180)] };
}
function canonical(project) {
  const text = JSON.stringify(projects.prepareStudioV5Project(project));
  const reopened = projects.parseStudioV5Project(text);
  assert.equal(JSON.stringify(reopened), text); return reopened;
}
function apply(project, kind, input) {
  const unchanged = JSON.stringify(project);
  const candidate = applyCadTransaction(project, { transactionId: 'planar-' + ++serial, expectedRevision: 0, atomic: true,
    label: 'Planar face rotation', operations: [{ kind, input }] }).project;
  assert.equal(JSON.stringify(project), unchanged); return canonical(candidate);
}
async function rebuild(project) {
  return kernel.request({ kind: 'rebuild', requestId: 'planar-' + ++serial, projectId: project.projectId,
    revision: serial, document: project, includeExactBrep: true }, 120000);
}
async function exact(project, label, angle) {
  const response = await rebuild(project); assert.deepEqual(response.errors, []); assert.equal(response.bodies.length, 1);
  assert.equal(response.effectiveDocumentHash, runtime.studioV5CanonicalHash(project));
  const body = response.bodies[0], expected = oracle(angle);
  assert(body.geometry.valid && body.geometry.brepValid && !body.error && !body.lastValid);
  assert.equal(body.geometry.solidCount, 1); assert.equal(body.geometry.faceCount, 15);
  near(body.geometry.volume, expected.volume);
  body.geometry.centerOfMass.forEach((value, index) => near(value, expected.centerOfMass[index], 1e-7));
  body.geometry.bounds.flat().forEach((value, index) => near(value, expected.bounds.flat()[index]));
  if (!target) target = body.mesh.topologyFaces.find(face => face.geomType === 'PLANE' && Math.abs(face.sig?.p?.[0] - 50) < 1e-6)?.name;
  assert(target, 'The imported right planar face must have a stable identity');
  const faces = body.mesh.topologyFaces.filter(face => face.name === target); assert.equal(faces.length, 1);
  const displayNormal = expected.normal.map(value => Math.round(value * 100) / 100);
  assert(faces[0].sig.n.every((value, index) => value === displayNormal[index]),
    'Display signatures retain the documented 0.01 quantization; native readback checks the exact plane normal');
  const counts = body.mesh.topologyCounts;
  for (const kind of ['Faces', 'Edges', 'Vertices']) assert.equal(counts[kind.toLowerCase()], counts['named' + kind]);
  assert(!body.mesh.topologyDiagnostics.some(item => item.severity === 'error'));
  report.checks[label] = { angle, volume: body.geometry.volume, expectedVolume: expected.volume,
    centerOfMass: body.geometry.centerOfMass, bounds: body.geometry.bounds, displaySignatureNormal: faces[0].sig.n, topology: counts,
    brepSha256: digest(body.exactBrep), stableFace: target };
  await writeFile(resolve(dirname(output), label + '.brep'), body.exactBrep); return body;
}
async function exportStep(project, label, angle) {
  const response = await kernel.request({ kind: 'export-step', requestId: 'planar-export-' + ++serial,
    projectId: project.projectId, revision: serial, document: project,
    bodyIds: [runtime.studioV5RootPart(project).bodies[0].id] }, 120000);
  assert.deepEqual(response.errors, []); const bytes = Buffer.from(await response.blob.arrayBuffer());
  const filename = label + '.step'; await writeFile(resolve(dirname(output), filename), bytes);
  report.exports.push({ angle, filename, sha256: digest(bytes) });
}
try {
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const imported = await kernel.request({ kind: 'import-step-v5', requestId: 'import-' + ++serial,
    projectId: 'planar-face-acceptance', revision: serial, blob: new Blob([bytes]), filename: 'external-boss-plate.step' }, 120000);
  let project = canonical(imported.project);
  if (project.rootDocument.kind === 'assembly') project = apply(project, 'document.activate', { definition: { kind: 'part', partId: project.partDefinitions[0].id } });
  const base = await exact(project, 'imported', 0);
  project = apply(project, 'datum.create', { id: 'neutral-plane', name: 'Neutral plane at z0', datumKind: 'plane',
    definition: { origin: [0,0,0], normal: [0,0,1], xDirection: [1,0,0] } });
  await writeFile(resolve(dirname(output), 'planar-source.mcad'), JSON.stringify(project));
  const rotated = apply(project, 'feature.draft', { id: 'rotate-face', name: 'Rotate right plane', bodyId: base.bodyId,
    neutralPlaneDatumId: 'neutral-plane', angle: 5, faceRefs: [{ name: target }] });
  await exact(rotated, 'positiveFive', 5); await exportStep(rotated, 'positive-five', 5);
  const changed = apply(rotated, 'feature.advanced.update', { featureId: 'rotate-face', patch: { angle: 10 } });
  const changedBody = await exact(changed, 'editedTen', 10); await exportStep(changed, 'edited-ten', 10);
  const negative = apply(rotated, 'feature.advanced.update', { featureId: 'rotate-face', patch: { angle: -5 } });
  await exact(negative, 'negativeFive', -5); await exportStep(negative, 'negative-five', -5);
  const unchanged = JSON.stringify(changed);
  for (const angle of [0, 89, -89]) assert.throws(() => apply(changed, 'feature.advanced.update', { featureId: 'rotate-face', patch: { angle } }));
  assert.equal(JSON.stringify(changed), unchanged);
  const missing = apply(changed, 'feature.advanced.update', { featureId: 'rotate-face', patch: { faces: [{ name: 'missing-face' }] } });
  const failed = await rebuild(missing); assert(failed.errors.length > 0);
  assert(!failed.bodies[0]?.geometry && !failed.bodies[0]?.exactBrep, 'Unresolved rotation must not publish stale geometry');
  report.checks.refusals = { zeroAndRightAnglesRejected: true, staleFaceRejected: true, sourceUnchanged: true };
  await writeFile(resolve(dirname(output), 'planar-rotated.mcad'), JSON.stringify(changed));
  await kernel.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const reopened = await exact(canonical(JSON.parse(unchanged)), 'freshWorker', 10);
  assert.equal(reopened.exactBrep, changedBody.exactBrep); report.ok = true;
} catch (error) { report.error = { message: String(error), stack: error.stack }; }
finally { await kernel?.dispose(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), error: report.error }));
if (!report.ok) process.exitCode = 1;
