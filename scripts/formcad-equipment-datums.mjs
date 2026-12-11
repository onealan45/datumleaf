import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FORMCAD_EQUIPMENT_FAMILIES, createEquipmentProject,
  createAutomationProject, updateEquipmentParameters,
} from '../src/static/formcad-equipment.js';
import { resolveStudioV5Datums } from '../src/static/studio-v5-modeling.js';
import { prepareStudioV5Project, parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { canonicalStudioV5Project, studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = resolve(root, process.argv[2] || 'reports/equipment-datums/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sourcePaths = ['scripts/formcad-equipment-datums.mjs', 'src/static/formcad-equipment.js',
  'src/static/studio-v5-modeling.js', 'src/static/studio-v5-assembly.js', 'src/static/studio-kernel.worker.js'];
const report = {
  schema: 'datumleaf.equipment-datums/v1', ok: false,
  scope: 'Eight-family installation origins after specification edits; actual rail/carriage datum-driven placement after a height change. No vendor or Windows certification.',
  environment: { platform: process.platform, node: process.version },
  sources: await Promise.all(sourcePaths.map(async path => ({ path, sha256: digest(await readFile(resolve(root, path))) }))),
  checks: {},
};
const near = (actual, expected, label, tolerance = 1e-5) =>
  assert(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance, `${label}: ${actual} differs from ${expected}`);
const reopen = project => {
  const canonical = JSON.stringify(canonicalStudioV5Project(project));
  const reopened = parseStudioV5Project(canonical);
  assert.equal(JSON.stringify(canonicalStudioV5Project(reopened)), canonical);
  return reopened;
};
function frames(project, partId) {
  const part = project.partDefinitions.find(entry => entry.id === partId);
  const resolver = resolveStudioV5Datums(project, partId);
  return new Map(part.referenceGeometry.map(datum => [datum.name, { id: datum.id, frame: resolver.resolve(datum.id) }]));
}
function assertInstallationOrigin(resolved, familyId) {
  for (const [axis, direction] of [['x', [1, 0, 0]], ['y', [0, 1, 0]], ['z', [0, 0, 1]]]) {
    const axisFrame = resolved.get('axis-' + axis)?.frame;
    const planeFrame = resolved.get('plane-' + axis)?.frame;
    assert.equal(axisFrame?.kind, 'axis', familyId + ': missing installation axis');
    assert.equal(planeFrame?.kind, 'plane', familyId + ': missing installation plane');
    assert.deepEqual(axisFrame.origin, [0, 0, 0], familyId + ': installation axis moved from the authored origin');
    assert.deepEqual(planeFrame.origin, [0, 0, 0], familyId + ': installation plane moved from the authored origin');
    assert.deepEqual(axisFrame.direction, direction, familyId + ': installation axis changed direction');
    assert.deepEqual(planeFrame.normal, direction, familyId + ': installation plane changed normal');
  }
}

let kernel;
try {
  assert.equal(FORMCAD_EQUIPMENT_FAMILIES.length, 8);
  report.checks.familyInstallationOrigins = [];
  for (const family of FORMCAD_EQUIPMENT_FAMILIES) {
    const original = createEquipmentProject(family.id);
    const partId = original.partDefinitions[0].id;
    const originalHash = studioV5CanonicalHash(original);
    const before = frames(original, partId);
    const edited = reopen(updateEquipmentParameters(original, partId, family.exampleEdit));
    const after = frames(edited, partId);
    assert.equal(studioV5CanonicalHash(original), originalHash, family.id + ': edit mutated original document');
    assert.deepEqual([...after].map(([name, { id }]) => [name, id]), [...before].map(([name, { id }]) => [name, id]));
    assertInstallationOrigin(before, family.id);
    assertInstallationOrigin(after, family.id);
    report.checks.familyInstallationOrigins.push({ familyId: family.id, edit: family.exampleEdit,
      datumCount: after.size, originAxesAndPlanesVerified: 6,
      stableReferenceIds: true, canonicalReopen: true, immutableEdit: true });
  }

  // Keep the existing product's rail, carriage and both actual mates. Remove
  // unrelated equipment so this oracle exercises mounting updates with only
  // two exact solids, independently of the larger example's volume tests.
  const full = createAutomationProject();
  const motion = full.assemblyDefinitions.find(assembly => assembly.id === 'assembly-automation-motion');
  const required = new Set(motion.mates.flatMap(mate => mate.occurrenceIds));
  const assembly = { ...motion, occurrences: motion.occurrences.filter(occurrence => required.has(occurrence.id)) };
  const partIds = new Set(assembly.occurrences.map(occurrence => occurrence.definition.partId));
  const initial = prepareStudioV5Project({ ...full,
    partDefinitions: full.partDefinitions.filter(part => partIds.has(part.id)), assemblyDefinitions: [assembly],
    partConfigurationSets: full.partConfigurationSets.filter(set => partIds.has(set.partId)),
    rootDocument: { kind: 'assembly', assemblyId: assembly.id }, metadata: {},
  });
  assert.equal(initial.partDefinitions.length, 2);
  assert.equal(assembly.occurrences.length, 2);
  assert.equal(assembly.mates.length, 2);
  const rail = initial.partDefinitions.find(part => part.extensions?.formcadEquipment?.familyId === 'linear-rail');
  const edited = reopen(updateEquipmentParameters(initial, rail.id, { height: 20 }));
  assert.deepEqual(edited.assemblyDefinitions[0].mates, initial.assemblyDefinitions[0].mates);
  assert.deepEqual(edited.assemblyDefinitions[0].occurrences, initial.assemblyDefinitions[0].occurrences,
    'The solver must follow the datum update without rewriting authored occurrence placements.');
  const beforeFrames = frames(initial, rail.id), afterFrames = frames(edited, rail.id);
  for (const name of ['axis-y-top', 'plane-y-top', 'pair-axis-y', 'pair-plane-y']) {
    assert.equal(beforeFrames.get(name).id, afterFrames.get(name).id);
    near(beforeFrames.get(name).frame.origin[2], 15, name + ': initial height');
    near(afterFrames.get(name).frame.origin[2], 20, name + ': edited height');
  }

  kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') });
  await kernel.waitForKernel();
  let revision = 0;
  async function rebuild(project, height) {
    const result = await kernel.request({ kind: 'rebuild', requestId: 'equipment-datums-' + ++revision,
      projectId: project.projectId, revision, document: project }, 60000);
    assert.equal(result.kind, 'rebuild-result');
    assert.equal(result.effectiveDocumentHash, studioV5CanonicalHash(project));
    assert.deepEqual(result.errors, []);
    assert.equal(result.bodies.length, 2);
    for (const body of result.bodies) {
      assert(!body.error && !body.lastValid);
      assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1);
    }
    const railBody = result.bodies.find(body => body.occurrenceInstance.definition.partId === rail.id);
    const carriage = result.bodies.find(body => body.occurrenceInstance.definition.partId === 'part-automation-carriage');
    near(railBody.geometry.bounds[0][2], 750, 'fixed rail base');
    near(railBody.geometry.bounds[1][2], 750 + height, 'exact rail top');
    near(carriage.geometry.bounds[0][2], 750 + height, 'exact mounted carriage bottom');
    near(carriage.geometry.bounds[1][2], 770 + height, 'exact mounted carriage top');
    // The render scene uses Y-up; the exact modeling coordinates above use Z-up.
    near(carriage.renderTransform[13], 750 + height, 'rendered carriage mounting height');
    const mountingContactErrorMm = Math.abs(railBody.geometry.bounds[1][2] - carriage.geometry.bounds[0][2]);
    near(mountingContactErrorMm, 0, 'rail/carriage mounting contact');
    return { railBounds: railBody.geometry.bounds, carriageBounds: carriage.geometry.bounds,
      carriageRenderTransform: carriage.renderTransform, mountingContactErrorMm,
      validConnectedSolids: 2, effectiveDocumentHash: result.effectiveDocumentHash };
  }
  const before = await rebuild(initial, 15), after = await rebuild(edited, 20);
  const actualCarriageShiftMm = after.carriageBounds[0][2] - before.carriageBounds[0][2];
  near(actualCarriageShiftMm, 5, 'carriage follows the rail height change');
  report.checks.nativeRailMounting = { before, after, railHeightBeforeMm: 15, railHeightAfterMm: 20,
    datumZBeforeMm: 15, datumZAfterMm: 20, movingDatumIdsRetained: true,
    expectedCarriageShiftMm: 5, actualCarriageShiftMm,
    originalMateCount: 2, originalMatesUnchanged: true, authoredPlacementsUnchanged: true };
  report.ok = true;
} catch (error) {
  report.failure = String(error.stack || error);
  process.exitCode = 1;
} finally {
  await kernel?.dispose();
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ...report, reportPath }, null, 2));
}
