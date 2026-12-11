import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';
import { createExternalHoleProject, applyExternalOperations as apply, externalHoleIds as ids } from '../tests/fixtures/external-hole-project.mjs';
import { canonicalStudioV5Project, createStudioV5RuntimePartProject, studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { solveStudioV5Assembly } from '../src/static/studio-v5-assembly.js';
import { equipmentAnalyticVolume } from '../src/static/formcad-equipment.js';
import { FORMCAD_SURFACE_SCHEMA, appendFormcadSurfaceFeature } from '../src/static/formcad-surfaces.js';

const root = resolve(import.meta.dirname, '..'), output = resolve(root, 'reports/part-hydration');
await mkdir(output, { recursive: true });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const close = (actual, expected, label, tolerance = 1e-6) => assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
const report = { schema: 'datumleaf.part-hydration/v1', ok: false, checks: {}, errors: [],
  environment: { platform: process.platform, node: process.version }, sources: [] };
for (const path of ['scripts/formcad-part-hydration.mjs', 'tests/fixtures/representative-scale.mjs', 'tests/fixtures/external-hole-project.mjs',
  'src/static/studio-kernel.worker.js', 'src/static/formcad-surfaces.js', 'src/static/studio-external-sketch.js', 'src/static/studio-part-configurations.js',
  'src/static/vendor/replicad.module.js', 'src/static/vendor/replicad_single.wasm']) {
  report.sources.push({ path, sha256: digest(await readFile(resolve(root, path))) });
}
let kernel, sequence = 0;
async function fresh() { await kernel?.dispose(); kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel(); }
const request = (kind, project, options = {}) => kernel.request({ kind, requestId: 'part-hydration-' + ++sequence,
  projectId: project.projectId, revision: sequence, document: project, ...options });
const leaves = project => solveStudioV5Assembly(project, project.rootDocument.assemblyId, { enumerateOnly: true }).leafOccurrences;
function selection(project, partId = project.partDefinitions[0].id, occurrencePath = null) {
  const part = project.partDefinitions.find(entry => entry.id === partId);
  return { partId, sourceBodyId: part.bodies[0].id, occurrencePath: occurrencePath || (project.rootDocument.kind === 'part' ? [] : leaves(project).find(leaf => leaf.definition.partId === partId).occurrencePath) };
}
async function hydrate(project, chosen = selection(project)) {
  const before = JSON.stringify(project), start = performance.now();
  const result = await request('hydrate-part-v5', project, { selection: chosen, documentHash: studioV5CanonicalHash(project), includeExactBrep: true });
  assert.equal(JSON.stringify(project), before, 'The authored project must not mutate.');
  assert.equal(result.documentHash, studioV5CanonicalHash(project));
  assert.equal(result.status, 'exact'); assert.equal(result.scope.exactGeometry, true);
  assert.equal(result.scope.documentHash, result.documentHash);
  assert.deepEqual(result.evaluation.evaluatedPartIds, [chosen.partId]);
  assert(result.scope.localBodies.length > 0 && result.bodies.length > 0);
  for (const body of result.bodies) assert(body.geometry?.valid && body.geometry.brepValid && !body.error && !body.lastValid);
  assert(result.bodies.filter(body => body.mesh).every(body => typeof body.exactBrep === 'string' && body.exactBrep.length > 0));
  const names = new Set(project.partDefinitions.find(part => part.id === chosen.partId).features.map(feature => feature.id));
  assert(result.evaluation.evaluatedFeatureIds.every(id => names.has(id)), 'Only selected-part native features may evaluate.');
  return { result, elapsedMs: performance.now() - start };
}
const localVolume = result => result.scope.localBodies.reduce((sum, body) => sum + body.geometry.volume, 0);
try {
  await fresh();
  const large = createRepresentativeScaleProject(100, 1000);
  const start = await hydrate(large.project);
  close(localVolume(start.result), large.manifest.definitions[0].expectedVolumeMm3, 'Selected extrusion volume');
  assert.equal(start.result.bodies.length, 10);
  assert.equal(start.result.bodies.filter(body => body.mesh).length, 1);
  const memory = (await request('memory-stats', large.project)).memory;
  assert.equal(memory.retainedShapeEntries, 0); assert.equal(memory.retainedHydratedVariants, 1); assert.equal(memory.retainedHydratedBodies, 1);
  report.checks.singleDefinitionFromHundred = { authoredDefinitions: 100, authoredOccurrences: 1000, evaluatedFeatures: start.result.evaluation.evaluatedFeatureIds,
    evaluatedPartIds: start.result.evaluation.evaluatedPartIds, exactOccurrenceBodies: 10, exactMeshTemplates: 1, expectedVolumeMm3: large.manifest.definitions[0].expectedVolumeMm3,
    actualVolumeMm3: localVolume(start.result), elapsedMs: start.elapsedMs, memory, performanceCertification: false };

  const small = createRepresentativeScaleProject(5, 10), chosen = selection(small.project);
  await request('release', small.project);
  const scoped = (await hydrate(small.project, chosen)).result;
  const full = await request('rebuild', small.project, { includeExactBrep: true });
  assert.deepEqual(full.errors, []);
  for (const body of scoped.bodies) {
    const oracle = full.bodies.find(entry => entry.bodyId === body.bodyId);
    assert(oracle); assert.deepEqual(body.geometry, oracle.geometry); assert.deepEqual(body.renderTransform, oracle.renderTransform);
    if (body.mesh) { assert.equal(body.exactBrep, oracle.exactBrep); assert.deepEqual(body.mesh, oracle.mesh); }
  }
  assert.equal((await request('memory-stats', small.project)).memory.retainedHydratedVariants, 0);
  report.checks.fullBuildOracle = { identicalExactBrep: true, identicalMeshAndTopology: true, identicalCanonicalPlacement: true,
    independentVolumeOracles: full.bodies.map(body => {
      const expected = small.manifest.definitions.find(entry => entry.partId === body.occurrenceInstance.definition.partId).expectedVolumeMm3;
      close(body.geometry.volume, expected, body.bodyId, 1e-5); return { bodyId: body.bodyId, expected, actual: body.geometry.volume };
    }), scopedCacheClearedByFullBuild: true };

  await request('release', small.project);
  const poison = structuredClone(small.project);
  poison.partDefinitions[1].parameters.find(parameter => parameter.name === 'hole_dia').value = 1000;
  const accepted = canonicalStudioV5Project(poison);
  const unaffected = (await hydrate(accepted, chosen)).result;
  close(localVolume(unaffected), small.manifest.definitions[0].expectedVolumeMm3, 'Unrelated failed definition must not evaluate');
  const poisonedFull = await request('rebuild', accepted);
  const rejectedOtherBodies = poisonedFull.bodies.filter(body => body.sourceBodyId === poison.partDefinitions[1].bodies[0].id);
  assert.equal(rejectedOtherBodies.length, 2);
  assert(rejectedOtherBodies.every(body => body.error && !body.mesh && !body.geometry && !body.lastValid));
  assert(poisonedFull.errors.some(error => error.featureId === poison.partDefinitions[1].features[1].id));
  report.checks.unrelatedDefinitionIsNotEvaluated = { selectedNativePartValid: true, fullNativeBuildDetectsOtherPartFailure: true,
    otherPartId: poison.partDefinitions[1].id, errors: poisonedFull.errors };

  await request('release', small.project);
  const configured = structuredClone(small.project), part = configured.partDefinitions[0];
  configured.partConfigurationSets = [{ partId: part.id, activeConfigurationId: 'long', configurations: [
    { id: 'long', name: 'Long', parameterOverrides: { length: 240 }, featureSuppressionOverrides: {} },
  ] }];
  const baseLeaf = configured.assemblyDefinitions[0].occurrences[0];
  const override = structuredClone(baseLeaf); override.id = 'different-length'; override.name = 'Different occurrence length'; override.parameterOverrides = { length: 360 };
  override.baseTransform[13] += 1000; configured.assemblyDefinitions[0].occurrences.push(override);
  const variants = canonicalStudioV5Project(configured);
  const active = (await hydrate(variants, selection(variants, part.id))).result;
  close(localVolume(active), equipmentAnalyticVolume('aluminum-extrusion', { length: 240 }), 'Active part configuration');
  assert.equal(active.bodies.length, 2);
  const overridePath = leaves(variants).find(leaf => leaf.occurrencePath.at(-1) === override.id).occurrencePath;
  const overridden = (await hydrate(variants, selection(variants, part.id, overridePath))).result;
  close(localVolume(overridden), equipmentAnalyticVolume('aluminum-extrusion', { length: 360 }), 'Occurrence override above active configuration');
  assert.equal(overridden.bodies.length, 2); assert.notEqual(overridden.scope.variantKey, active.scope.variantKey);
  assert.equal((await request('memory-stats', variants)).memory.retainedHydratedVariants, 1);
  report.checks.configurationAndOccurrenceVariant = { activeVolumeMm3: localVolume(active), overrideVolumeMm3: localVolume(overridden),
    variantsRemainSeparate: true, retainedVariantsAfterReplacement: 1, canonicalHashUnchanged: true };

  const partRoot = canonicalStudioV5Project({ ...variants, rootDocument: { kind: 'part', partId: part.id } });
  const rootPart = (await hydrate(partRoot, selection(partRoot, part.id))).result;
  close(localVolume(rootPart), equipmentAnalyticVolume('aluminum-extrusion', { length: 240 }), 'Root part active configuration');
  assert.equal(rootPart.bodies.length, 1);
  report.checks.rootPartConfiguration = { activeVolumeMm3: localVolume(rootPart), localOccurrencePath: rootPart.scope.occurrencePaths };

  const mixedBase = createStudioV5RuntimePartProject({ projectId: 'mixed-scoped-solids-surfaces', name: 'Solid and open surface', features: [
    { id: 'mixed-solid', type: 'extrude', h: 4, sketch: { shapes: [{ kind: 'rect', x: 0, y: 0, w: 10, h: 20 }] } },
  ] });
  const mixed = canonicalStudioV5Project(appendFormcadSurfaceFeature(mixedBase, {
    partId: mixedBase.partDefinitions[0].id, featureId: 'mixed-surface', bodyId: 'mixed-surface-body', name: 'Open plane', operation: 'plane',
    surface: { schema: FORMCAD_SURFACE_SCHEMA, section: { profile: { kind: 'rectangle', width: 100, height: 60 },
      origin: [0, 0, 50], normal: [0, 0, 1], xDirection: [1, 0, 0] } },
  }));
  const mixedResult = (await hydrate(mixed)).result;
  assert.equal(mixedResult.scope.localBodies.length, 2);
  const surface = mixedResult.scope.localBodies.find(body => body.geometry.kind === 'surface');
  const solid = mixedResult.scope.localBodies.find(body => body.geometry.kind !== 'surface');
  assert(surface && solid); assert.equal(surface.geometry.volume, null);
  close(surface.geometry.surfaceArea, 6000, 'Open surface area'); close(solid.geometry.volume, 800, 'Mixed part solid volume');
  report.checks.mixedSolidAndOpenSurface = { solidVolumeMm3: solid.geometry.volume, surfaceVolume: surface.geometry.volume,
    surfaceAreaMm2: surface.geometry.surfaceArea, separatePhysicalQuantities: true };

  let linked = apply(createExternalHoleProject(), [{ kind: 'assembly.context.exit', input: {} }]);
  const linkedSelection = selection(linked, ids.targetPart, [ids.targetOccurrence]);
  const beforeLinked = (await hydrate(linked, linkedSelection)).result;
  close(localVolume(beforeLinked), (120 * 80 - 2 * Math.PI * 3 ** 2) * 6, 'F09 linked-hole volume');
  const saved = JSON.stringify(linked); await writeFile(resolve(output, 'linked-before-reopen.mcad'), saved);
  await fresh(); linked = parseStudioV5Project(saved);
  linked = apply(linked, [{ kind: 'document.activate', input: { definition: { kind: 'part', partId: ids.sourcePart } } },
    { kind: 'parameter.update', input: { parameterName: 'rail_hole_x', value: 30 } },
    { kind: 'parameter.update', input: { parameterName: 'rail_hole_radius', value: 4 } },
    { kind: 'document.activate', input: { definition: { kind: 'assembly', assemblyId: ids.assembly } } }]);
  const changedLinked = (await hydrate(linked, linkedSelection)).result;
  close(localVolume(changedLinked), (120 * 80 - 2 * Math.PI * 4 ** 2) * 6, 'F09 source edit after fresh worker reopen');
  assert.notEqual(changedLinked.bodies[0].exactBrep, beforeLinked.bodies[0].exactBrep);
  const bracketCenterX = (120 * 80 * 60 - Math.PI * 4 ** 2 * (50 + 80)) / (120 * 80 - 2 * Math.PI * 4 ** 2);
  close(changedLinked.scope.localBodies[0].geometry.centerOfMass[0], bracketCenterX, 'Source hole center propagates into exact centroid', 1e-7);
  report.checks.externalReferenceAfterFreshReopen = { sourcePartNotBuilt: !changedLinked.evaluation.evaluatedPartIds.includes(ids.sourcePart),
    fullCanonicalSourceResolved: true, initialVolume: localVolume(beforeLinked), changedVolume: localVolume(changedLinked), changedCenterX: bracketCenterX,
    sourceFileSha256: digest(saved), beforeExactSha256: digest(beforeLinked.bodies[0].exactBrep), afterExactSha256: digest(changedLinked.bodies[0].exactBrep) };

  const nested = apply(createExternalHoleProject({ nested: true }), [{ kind: 'assembly.context.exit', input: {} }]);
  const nestedResult = (await hydrate(nested, selection(nested, ids.targetPart, [ids.targetOccurrence]))).result;
  close(localVolume(nestedResult), (160 * 160 - 2 * Math.PI * 3 ** 2) * 6, 'Nested rotated F09 placement');
  const nestedFull = await request('rebuild', nested, { includeExactBrep: true });
  assert.deepEqual(nestedFull.errors, []);
  const fullBracket = nestedFull.bodies.find(body => body.occurrenceInstance.definition.partId === ids.targetPart);
  assert.equal(nestedResult.bodies[0].exactBrep, fullBracket.exactBrep);
  assert.deepEqual(nestedResult.bodies[0].renderTransform, fullBracket.renderTransform);
  report.checks.nestedExternalPlacement = { independentVolumeMm3: localVolume(nestedResult), exactBrepAndPlacementMatchFull: true };

  const withMate = structuredClone(small.project), assembly = withMate.assemblyDefinitions[0];
  const occurrenceIds = assembly.occurrences.slice(0, 2).map(entry => entry.id);
  assembly.mates.push({ id: 'requires-complete-assembly', name: 'Actual assembly dependency', kind: 'distance', value: 1000, suppressed: false, occurrenceIds,
    references: occurrenceIds.map(id => ({ ownerKind: 'occurrence', ownerId: id, occurrencePath: [id], semanticPath: { role: 'component-origin-plane' }, signature: { role: 'plane', normal: [1, 0, 0] } })) });
  const mated = canonicalStudioV5Project(withMate);
  const closure = await request('hydrate-part-v5', mated, { selection: selection(mated), documentHash: studioV5CanonicalHash(mated) });
  assert.equal(closure.status, 'requires-full'); assert.equal(closure.exactGeometry, false); assert.deepEqual(closure.bodies, []); assert.deepEqual(closure.evaluation.evaluatedPartIds, []);
  report.checks.unsupportedClosure = { actualMateDependency: true, nativePartNotEvaluated: true, explicitFullUpgrade: true, reason: closure.reason };

  const failures = [], rejectionDetails = [];
  async function reject(name, project, chosen, code, extra = {}) {
    await assert.rejects(request('hydrate-part-v5', project, { selection: chosen, documentHash: extra.documentHash || studioV5CanonicalHash(project), ...extra }), error => {
      assert.equal(error.code, code, name + ' must reject for the intended reason.');
      rejectionDetails.push({ name, code: error.code, message: error.message, details: error.details });
      return true;
    }); failures.push(name);
  }
  await reject('selected native part failure cannot publish last-valid geometry', accepted, selection(accepted, accepted.partDefinitions[1].id), 'PART_HYDRATION_FAILED');
  await reject('stale document hash', small.project, chosen, 'REVISION_CONFLICT', { documentHash: '0'.repeat(64) });
  await reject('missing occurrence', small.project, { ...chosen, occurrencePath: ['missing'] }, 'PART_HYDRATION_SELECTION_INVALID');
  await reject('wrong part for occurrence', small.project, { ...selection(small.project, small.project.partDefinitions[1].id), occurrencePath: chosen.occurrencePath }, 'PART_HYDRATION_SELECTION_INVALID');
  await reject('missing source body', small.project, { ...chosen, sourceBodyId: 'missing-body' }, 'PART_HYDRATION_SELECTION_INVALID');
  const suppressed = structuredClone(small.project); suppressed.assemblyDefinitions[0].occurrences[0].suppressed = true;
  await reject('suppressed occurrence', canonicalStudioV5Project(suppressed), chosen, 'PART_HYDRATION_SELECTION_INVALID');
  const missingSource = structuredClone(linked); missingSource.partDefinitions.find(part => part.id === ids.sourcePart).features.find(feature => feature.id === ids.sourceFeature).suppressed = true;
  // The starting representation is canonical. Hash the exact edited document
  // bytes: invoking canonicalization itself would already reject the invalid
  // dependency on the host, before the production worker sees this fixture.
  assert.equal(digest(JSON.stringify(linked)), studioV5CanonicalHash(linked));
  const suppressedDocumentHash = digest(JSON.stringify(missingSource));
  assert.notEqual(suppressedDocumentHash, studioV5CanonicalHash(linked));
  await reject('suppressed external source feature', missingSource, linkedSelection, 'EXTERNAL_REFERENCE_SUPPRESSED', { documentHash: suppressedDocumentHash });
  await request('release', small.project);
  const released = (await request('memory-stats', small.project)).memory;
  assert.equal(released.retainedHydratedVariants, 0); assert.equal(released.retainedHydratedBodies, 0); assert.equal(released.retainedShapeEntries, 0);
  report.checks.failureBoundaries = { rejected: failures, rejectionDetails, suppressedDocumentHash, retainedAfterRelease: released, lastValidGeometryNeverAccepted: true };
  report.ok = true;
} catch (error) { report.errors.push({ message: String(error?.message || error), stack: error?.stack }); process.exitCode = 1; }
finally { await kernel?.dispose(); await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), errors: report.errors, report: resolve(output, 'report.json') }));
