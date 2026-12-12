import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { canonicalStudioV5Project } from '../src/static/studio-v5-runtime-document.js';
import { resolveStudioExternalSketchPart } from '../src/static/studio-external-sketch.js';
import { studioV5MultiplyMatrices, studioV5RotationMatrix, studioV5TranslationMatrix, studioV5TransformPoint } from '../src/static/studio-v5-assembly.js';
import { createExternalHoleProject, applyExternalOperations as apply, externalHoleIds as ids, externalHoleLinkInput } from '../tests/fixtures/external-hole-project.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, process.argv[2] || 'reports/external-holes/kernel.json');
await mkdir(dirname(output), { recursive: true });
const digest = (value) => createHash('sha256').update(value).digest('hex');
const close = (actual, expected, label, tolerance = 1e-6) => assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
const report = { schema: 'datumleaf.external-holes/v1', ok: false, checks: {}, environment: { node: process.version, platform: process.platform }, verifier: { sha256: digest(await readFile(fileURLToPath(import.meta.url))) } };
const sourceFiles = ['studio-external-sketch-contract.js', 'studio-external-sketch.js', 'studio-project-v5.js', 'studio-v5-runtime-document.js', 'studio-kernel.worker.js'];
report.sources = Object.fromEntries(await Promise.all(sourceFiles.map(async (name) => [name, digest(await readFile(resolve(root, 'src/static', name)))])));
let kernel, revision = 0;
async function freshKernel() { await kernel?.dispose(); kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel(); }
function circles(project) {
  return resolveStudioExternalSketchPart(project, ids.targetPart).sketches.find((sketch) => sketch.id === ids.targetSketch).extensions.externalProjectionEvidence.circles;
}
function reject(project, operations, code) {
  const before = JSON.stringify(project);
  assert.throws(() => apply(project, operations), (error) => (String(error.message).includes(code) || error.details?.causeCode === code || error.code === code));
  assert.equal(JSON.stringify(project), before);
}
async function exact(project, { nested = false, radius = 3, sourceX = 20, label }) {
  const assembly = project.assemblyDefinitions.find((entry) => entry.id === ids.assembly);
  const target = assembly.occurrences.find((entry) => entry.id === ids.targetOccurrence);
  const displayed = { ...project, rootDocument: { kind: 'assembly', assemblyId: ids.assembly }, metadata: { ...project.metadata } };
  delete displayed.metadata.editContext;
  const response = await kernel.request({ kind: 'rebuild', requestId: 'external-' + ++revision, projectId: project.projectId, revision,
    document: displayed, includeExactBrep: true }, 120_000);
  assert.deepEqual(response.errors, []);
  assert.equal(response.bodies.length, 2);
  for (const body of response.bodies) assert(body.geometry.brepValid && body.geometry.valid && body.geometry.solidCount === 1 && !body.lastValid && !body.error);
  const bracket = response.bodies.find((body) => body.sourceBodyId === 'body-bracket-base');
  const projected = circles(project);
  const expectedCenters = nested ? [[95 - 50, sourceX - 60], [25, 0]] : [[sourceX + 20, 25], [80, 45]];
  projected.forEach((circle, index) => {
    circle.center.forEach((value, axis) => close(value, expectedCenters[index][axis], 'Projected coordinate', 1e-7));
    close(circle.radius, radius, 'Projected radius', 1e-9);
  });
  const plateArea = nested ? 160 * 160 : 120 * 80;
  const plateCenter = nested ? [0, 0] : [60, 40];
  const holeArea = Math.PI * radius * radius;
  const volume = (plateArea - 2 * holeArea) * 6;
  close(bracket.geometry.volume, volume, label + ' exact bracket volume');
  const center = [0, 1].map((axis) => (plateArea * plateCenter[axis] - holeArea * expectedCenters.reduce((sum, entry) => sum + entry[axis], 0)) / (plateArea - 2 * holeArea));
  const worldCenter = studioV5TransformPoint(target.baseTransform, [...center, 3]);
  bracket.geometry.centerOfMass.forEach((value, axis) => close(value, worldCenter[axis], label + ' exact centroid', 1e-7));
  const saved = canonicalStudioV5Project(project).partDefinitions.find((entry) => entry.id === ids.targetPart).sketches.find((entry) => entry.id === ids.targetSketch);
  assert.deepEqual(saved.constrained.entities, []);
  assert(!saved.extensions.externalProjectionEvidence);
  report.checks[label] = { volume: bracket.geometry.volume, centerOfMass: bracket.geometry.centerOfMass, projected, exactBrepSha256: digest(bracket.exactBrep), validBodies: 2, referencesOnlyPersisted: true };
  return response;
}

try {
  await freshKernel();
  const original = createExternalHoleProject();
  await exact(original, { label: 'initial' });
  const updated = apply(original, [{ kind: 'parameter.update', input: { parameterName: 'rail_hole_x', value: 30 } }, { kind: 'parameter.update', input: { parameterName: 'rail_hole_radius', value: 4 } }]);
  await exact(updated, { label: 'sourceDimensionUpdate', sourceX: 30, radius: 4 });
  assert.notEqual(report.checks.initial.exactBrepSha256, report.checks.sourceDimensionUpdate.exactBrepSha256);
  const saved = JSON.stringify(updated);
  await writeFile(resolve(dirname(output), 'linked-bracket.mcad'), saved + '\n');
  await freshKernel();
  const reopened = parseStudioV5Project(saved);
  await exact(reopened, { label: 'freshWorkerReopen', sourceX: 30, radius: 4 });
  const afterReopen = apply(reopened, [{ kind: 'parameter.update', input: { parameterName: 'rail_hole_x', value: 25 } }, { kind: 'parameter.update', input: { parameterName: 'rail_hole_radius', value: 3.5 } }]);
  await exact(afterReopen, { label: 'editAfterFreshReopen', sourceX: 25, radius: 3.5 });
  await exact(createExternalHoleProject({ nested: true }), { nested: true, label: 'nestedRotationAndTranslation' });

  const invalid = [];
  const attempt = (name, operations, message) => { reject(original, operations, message); invalid.push(name); };
  const sourceActive = { kind: 'document.activate', input: { definition: { kind: 'part', partId: ids.sourcePart } } };
  attempt('source feature suppression', [sourceActive, { kind: 'feature.suppress', input: { featureId: ids.sourceFeature, suppressed: true } }], 'suppressed');
  attempt('source feature deletion', [sourceActive, { kind: 'feature.delete', input: { featureId: ids.sourceFeature } }], 'no longer exists');
  attempt('missing circle entity', [{ kind: 'sketch.external.update', input: { sketchId: ids.targetSketch, patch: { source: { ...externalHoleLinkInput().source, entityIds: ['missing-circle'] } } } }], 'missing');
  attempt('direct member mutation', [{ kind: 'sketch.constrained.update', input: { sketchId: ids.targetSketch, patch: { constrained: { entities: [{ id: 'fake-point', kind: 'point', at: [0, 0], fixed: true }], constraints: [] } } } }], 'detach');
  attempt('oblique projection', [{ kind: 'sketch.external.update', input: { sketchId: ids.targetSketch, patch: { plane: 'YZ' } } }], 'parallel');
  const assemblyActive = { kind: 'assembly.context.exit', input: {} };
  attempt('source occurrence suppression', [assemblyActive, { kind: 'component.update', input: { occurrenceId: ids.sourceOccurrence, patch: { suppressed: true } } }], 'suppressed');
  attempt('target occurrence replacement', [assemblyActive, { kind: 'component.replace', input: { occurrenceId: ids.targetOccurrence, definition: { kind: 'part', partId: ids.sourcePart } } }], 'another part');
  const changedPose = apply(original, [assemblyActive, { kind: 'component.update', input: { occurrenceId: ids.sourceOccurrence, patch: { baseTransform: studioV5TranslationMatrix([110, 20, 0]) } } }]);
  close(circles(changedPose)[0].center[0], 50, 'Source placement propagates');
  const otherPose = apply(original, [assemblyActive, { kind: 'component.update', input: { occurrenceId: ids.targetOccurrence, patch: { baseTransform: studioV5TranslationMatrix([70, 10, 20]) } } }]);
  close(circles(otherPose)[0].center[0], 50, 'Target placement propagates');
  const suppressedTarget = apply(original, [assemblyActive, { kind: 'component.update', input: { occurrenceId: ids.targetOccurrence, patch: { suppressed: true } } }]);
  assert.deepEqual(circles(suppressedTarget), circles(original));
  const tilted = studioV5MultiplyMatrices(studioV5TranslationMatrix([100, 20, 0]), studioV5RotationMatrix([1, 0, 0], 30));
  attempt('oblique component pose', [assemblyActive, { kind: 'component.update', input: { occurrenceId: ids.sourceOccurrence, patch: { baseTransform: tilted } } }], 'parallel');
  let reciprocal = apply(original, [
    { kind: 'sketch.constrained.create', input: { id: 'bracket-own-holes', name: 'Bracket independent hole', plane: 'XY', constrained: {
      entities: [{ id: 'bracket-own-center', kind: 'point', at: [5, 5], fixed: true }, { id: 'bracket-own-hole', kind: 'circle', center: 'bracket-own-center', r: 1 }],
      constraints: [{ id: 'bracket-own-radius', kind: 'radius', circle: 'bracket-own-hole', value: 1 }],
    } } },
    { kind: 'feature.cut', input: { id: 'bracket-own-cut', name: 'Bracket independent cut', sketchId: 'bracket-own-holes', through: true } }, sourceActive,
  ]);
  reject(reciprocal, [{ kind: 'sketch.external.create', input: { id: 'reciprocal-link', name: 'Invalid reciprocal link', assemblyId: ids.assembly,
    source: { occurrencePath: [ids.targetOccurrence], partId: ids.targetPart, featureId: 'bracket-own-cut', sketchId: 'bracket-own-holes', entityIds: ['bracket-own-hole'] },
    targetOccurrencePath: [ids.sourceOccurrence], plane: 'XY', z: 0 } }], 'cycle');
  invalid.push('two-part dependency cycle');
  const detached = apply(original, [{ kind: 'sketch.external.detach', input: { sketchId: ids.targetSketch } }]);
  const detachedSketch = detached.partDefinitions.find((entry) => entry.id === ids.targetPart).sketches.find((entry) => entry.id === ids.targetSketch);
  assert(!detachedSketch.extensions.externalProjection);
  assert.equal(detachedSketch.constrained.entities.filter((entry) => entry.kind === 'circle').length, 2);
  const removedSource = apply(detached, [sourceActive, { kind: 'feature.delete', input: { featureId: ids.sourceFeature } }]);
  assert.deepEqual(removedSource.partDefinitions.find((entry) => entry.id === ids.targetPart).sketches.find((entry) => entry.id === ids.targetSketch), detachedSketch);
  report.checks.failureBoundaries = { beforeMutation: invalid, sourcePlacementChange: true, targetPlacementChange: true, targetSuppressionAccepted: true, detachedGeometryIndependent: true };
  report.ok = true;
} catch (error) {
  report.error = { message: String(error), stack: error.stack };
} finally {
  await kernel?.dispose();
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), output, error: report.error?.message }));
if (!report.ok) process.exitCode = 1;
