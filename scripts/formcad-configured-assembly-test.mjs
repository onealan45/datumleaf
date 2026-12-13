import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { canonicalStudioV5Project, createStudioV5RuntimePartProject, createStudioV5PartConfigurationSet, switchStudioV5PartConfiguration } from '../src/static/studio-v5-runtime-document.js';
import { createStandardPartProject, getStandardPartCatalogSelection } from '../src/static/studio-standard-parts.js';
import { createStudioBom, updateStudioBomDefinition } from '../src/static/studio-bom.js';
import { parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { solveStudioV5Assembly, studioV5TranslationMatrix } from '../src/static/studio-v5-assembly.js';
import { createExternalHoleProject, externalHoleIds } from '../tests/fixtures/external-hole-project.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, process.argv[2] || 'reports/configured-assembly/kernel.json');
await mkdir(dirname(output), { recursive: true });
const digest = (value) => createHash('sha256').update(value).digest('hex');
const near = (actual, expected, label) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-6, `${label}: ${actual} != ${expected}`);
const sourcePaths = ['tests/fixtures/external-hole-project.mjs', 'src/static/studio-part-configurations.js', 'src/static/studio-bom.js', 'src/static/studio-v5-assembly.js', 'src/static/studio-assembly-drawing-plan.js', 'src/static/studio-kernel.worker.js', 'src/static/studio-external-sketch.js', 'src/static/studio-external-sketch-contract.js', 'src/static/vendor/replicad_single.wasm'];
const report = { schema: 'datumleaf.configured-assembly/v1', ok: false, checks: {},
  verifier: { path: 'scripts/formcad-configured-assembly-test.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(sourcePaths.map(async (path) => ({ path, sha256: digest(await readFile(resolve(root, path))) }))) },
  environment: { platform: process.platform, node: process.version } };
const apply = (project, operations) => canonicalStudioV5Project(applyCadTransaction(project, { transactionId: 'configured-test', label: 'Configured assembly acceptance', atomic: true, expectedRevision: 0, operations }).project);
const reference = (occurrenceId, role) => ({ ownerKind: 'datum', ownerId: 'screw-head-plane', occurrencePath: [occurrenceId], semanticPath: { role }, signature: { role } });
const family = 'iso4017-hex-screw', selected = getStandardPartCatalogSelection(family, 'M6x12'), larger = getStandardPartCatalogSelection(family, 'M8x16');
const screwVolume = (diameter, length, flats, height) => Math.PI * (diameter / 2) ** 2 * length + Math.sqrt(3) / 2 * flats ** 2 * height;
let kernel, revision = 0;
async function fresh() { await kernel?.dispose(); kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel(); }
async function exact(project, expected, label) {
  const before = JSON.stringify(project);
  const result = await kernel.request({ kind: 'rebuild', requestId: 'configured-' + ++revision, projectId: project.projectId, revision, document: project }, 120_000);
  assert.equal(JSON.stringify(project), before); assert.deepEqual(result.errors, []); assert.equal(result.bodies.length, expected.length);
  return expected.map((entry) => {
    const body = result.bodies.find((body) => body.occurrenceInstance?.occurrenceId === entry.id);
    assert(body?.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.lastValid && !body.error);
    near(body.geometry.volume, entry.volume, label + ' exact volume'); near(body.geometry.bounds[0][2], entry.z[0], label + ' lower Z'); near(body.geometry.bounds[1][2], entry.z[1], label + ' upper Z');
    return { id: entry.id, volumeMm3: body.geometry.volume, bounds: body.geometry.bounds };
  });
}
try {
  let project = createStandardPartProject(family);
  const partId = project.rootDocument.partId;
  const authoredDefaults = JSON.stringify(project.partDefinitions[0].parameters);
  project = switchStudioV5PartConfiguration(project, partId, selected.configurationId).project;
  project = apply(project, [
    { kind: 'datum.create', input: { id: 'screw-head-plane', name: 'Head seating plane', datumKind: 'plane', definition: { origin: [0, 0, 'length'], normal: [0, 0, 1], xDirection: [1, 0, 0] } } },
    { kind: 'assembly.create', input: { id: 'configured-root', name: 'Configured screws', occurrenceId: 'active-screw', fixed: true } },
    { kind: 'component.insert', input: { id: 'override-screw', definition: { kind: 'part', partId }, baseTransform: studioV5TranslationMatrix([40, 0, 3]), fixed: false, parameterOverrides: larger.parameterOverrides } },
    { kind: 'mate.create', input: { id: 'configured-heads', name: 'Seat both heads on one plane', mateKind: 'coincident', occurrenceIds: ['active-screw', 'override-screw'], references: [reference('active-screw', 'anchor'), reference('override-screw', 'moving')] } },
  ]);
  const solution = solveStudioV5Assembly(project, 'configured-root'); assert.deepEqual(solution.errors, []); assert.equal(solution.usedLastValid, false);
  near(solution.transforms.get('override-screw')[14], -4, '12 mm active head plane minus 16 mm occurrence head plane');
  const expected = [{ id: 'active-screw', volume: screwVolume(6, 12, 10, 4), z: [0, 16] }, { id: 'override-screw', volume: screwVolume(8, 16, 13, 5.3), z: [-4, 17.3] }];
  await fresh();
  const bodies = await exact(project, expected, 'active M6 and occurrence M8');
  const bom = createStudioBom(project); assert.deepEqual(bom.flatRows.map((row) => row.partNumber).sort(), ['ISO4017-M6x12', 'ISO4017-M8x16']);
  const custom = updateStudioBomDefinition(project, { kind: 'part', id: partId }, { partNumber: 'USER-SCREW-PN' });
  assert(createStudioBom(custom).flatRows.some((row) => row.partNumber === 'USER-SCREW-PN'));
  const standalone = apply(project, [{ kind: 'document.activate', input: { definition: { kind: 'part', partId } } }]);
  assert.equal(createStudioBom(standalone).flatRows[0].partNumber, 'ISO4017-M6x12');
  assert.equal(JSON.stringify(project.partDefinitions[0].parameters), authoredDefaults);
  report.checks.activeAndOccurrence = { bodies, partNumbers: bom.flatRows.map((row) => row.partNumber), overrideHeadPlaneZ: 12, authoredDefaultsUnchanged: true, customPnPreserved: true };

  const switched = switchStudioV5PartConfiguration(project, partId, getStandardPartCatalogSelection(family, 'M6x20').configurationId).project;
  const afterSwitch = [{ id: 'active-screw', volume: screwVolume(6, 20, 10, 4), z: [0, 24] }, { id: 'override-screw', volume: expected[1].volume, z: [4, 25.3] }];
  const changed = await exact(switched, afterSwitch, 'active row switch');
  assert.deepEqual(createStudioBom(switched).flatRows.map((row) => row.partNumber).sort(), ['ISO4017-M6x20', 'ISO4017-M8x16']);
  assert.equal(JSON.stringify(switched.partDefinitions[0].parameters), authoredDefaults);
  const beforeInvalid = JSON.stringify(switched);
  assert.throws(() => switchStudioV5PartConfiguration(switched, partId, 'not-a-configuration'), /does not exist/);
  assert.throws(() => apply(switched, [{ kind: 'component.update', input: { occurrenceId: 'override-screw', patch: { parameterOverrides: { missing_parameter: 1 } } } }]), /parameter/i);
  assert.equal(JSON.stringify(switched), beforeInvalid);
  const saved = JSON.stringify(canonicalStudioV5Project(switched)); await writeFile(resolve(dirname(output), 'configured-screws.mcad'), saved + '\n');
  await fresh(); const reopened = parseStudioV5Project(saved); assert.equal(JSON.stringify(reopened), saved);
  report.checks.switchAndReopen = { changed, reopened: await exact(reopened, afterSwitch, 'fresh configured reopen'), unknownConfigurationRejectedBeforeMutation: true, missingOverrideParameterRejectedBeforeMutation: true };
  const drawing = await kernel.request({ kind: 'drawing-v5', requestId: 'configured-drawing-' + ++revision, projectId: reopened.projectId, revision, document: reopened, views: ['front'] }, 120_000);
  assert.deepEqual(drawing.errors, []); assert.deepEqual(drawing.manifest.bom, createStudioBom(reopened).flatRows); assert.equal(drawing.manifest.hlrPerformance.exactBodyInstanceCount, 2);
  report.checks.drawing = { exactBodies: 2, partNumbers: drawing.manifest.bom.map((row) => row.partNumber), exactProjection: drawing.manifest.exactProjectionEvidence.kind };

  let generic = createStudioV5RuntimePartProject({ projectId: 'configured-feature-suppression', name: 'Configured fixture', units: 'mm', features: [
    { id: 'configured-base', type: 'extrude', name: 'Base', sketch: { shapes: [{ id: 'base-profile', kind: 'rect', x: 0, y: 0, w: 20, h: 20 }], z: 0 }, h: 10 },
    { id: 'configured-boss', type: 'extrude', name: 'Boss', sketch: { shapes: [{ id: 'boss-profile', kind: 'rect', x: 0, y: 0, w: 10, h: 10 }], z: 10 }, h: 5 },
  ] });
  const genericId = generic.rootDocument.partId;
  generic = createStudioV5PartConfigurationSet(generic, { partId: genericId, activeConfigurationId: 'without-boss', configurations: [
    { id: 'without-boss', name: 'Without boss', parameterOverrides: {}, featureSuppressionOverrides: { 'configured-boss': true } },
    { id: 'with-boss', name: 'With boss', parameterOverrides: {}, featureSuppressionOverrides: { 'configured-boss': false } },
  ] }).project;
  generic = apply(generic, [{ kind: 'assembly.create', input: { id: 'suppression-root', name: 'Suppressed feature assembly', occurrenceId: 'configured-fixture', fixed: true } }]);
  const hidden = await exact(generic, [{ id: 'configured-fixture', volume: 4000, z: [0, 10] }], 'configured suppressed boss');
  const shown = switchStudioV5PartConfiguration(generic, genericId, 'with-boss').project;
  report.checks.featureSuppression = { hidden, shown: await exact(shown, [{ id: 'configured-fixture', volume: 4500, z: [0, 15] }], 'configured restored boss') };
  let linked = createExternalHoleProject();
  linked.partDefinitions.find((part) => part.id === externalHoleIds.sourcePart).parameters.push({ id: 'configured-source-hole-radius', name: 'rail_hole_radius', value: 3 });
  linked = createStudioV5PartConfigurationSet(linked, { partId: externalHoleIds.sourcePart, activeConfigurationId: 'wider-source-holes', configurations: [
    { id: 'wider-source-holes', name: 'Wider source holes', parameterOverrides: { rail_hole_radius: 4 }, featureSuppressionOverrides: {} },
    { id: 'without-source-holes', name: 'Missing source holes', parameterOverrides: { rail_hole_radius: 4 }, featureSuppressionOverrides: { [externalHoleIds.sourceFeature]: true } },
  ] }).project;
  const linkedResult = await kernel.request({ kind: 'rebuild', requestId: 'configured-external-' + ++revision, projectId: linked.projectId, revision, document: linked }, 120_000);
  assert.deepEqual(linkedResult.errors, []); assert.equal(linkedResult.bodies.length, 2);
  const linkedBracket = linkedResult.bodies.find((body) => body.sourceBodyId === 'body-bracket-base');
  assert(linkedBracket?.geometry.valid && linkedBracket.geometry.brepValid && !linkedBracket.lastValid);
  near(linkedBracket.geometry.volume, (120 * 80 - 2 * Math.PI * 4 ** 2) * 6, 'Configured source propagates into actual bracket holes');
  const beforeSuppression = JSON.stringify(linked);
  assert.throws(() => switchStudioV5PartConfiguration(linked, externalHoleIds.sourcePart, 'without-source-holes'), /suppressed/);
  assert.equal(JSON.stringify(linked), beforeSuppression);
  report.checks.externalConfiguredSource = { exactBracketVolumeMm3: linkedBracket.geometry.volume, sourceRadiusMm: 4, sourceSuppressionRejectedBeforeMutation: true };
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error.stack }; }
finally { await kernel?.dispose(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), output, failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
