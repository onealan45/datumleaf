import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { canonicalStudioV5Project } from '../src/static/studio-v5-runtime-document.js';
import { solveStudioV5Assembly, studioV5TranslationMatrix } from '../src/static/studio-v5-assembly.js';
import { resolveStudioExternalSketchPart } from '../src/static/studio-external-sketch.js';
import { createStudioBom } from '../src/static/studio-bom.js';
import { createStudioDrawingBookPdf } from '../src/static/studio-drawing-pdf.js';
import { createG7AutomationPlan, applyG7Operations as apply, G7_AUTOMATION_IDS as ids } from '../tests/fixtures/g7-automation.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, process.argv[2] || 'reports/g7-automation/kernel.json');
await mkdir(dirname(output), { recursive: true });
const digest = (value) => createHash('sha256').update(value).digest('hex');
const near = (actual, expected, label, tolerance = 1e-6) => assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
const sources = ['tests/fixtures/g7-automation.mjs', 'src/static/studio-agent-service.js', 'src/static/studio-external-sketch.js',
  'src/static/studio-external-sketch-contract.js', 'src/static/studio-part-configurations.js', 'src/static/studio-v5-assembly.js',
  'src/static/studio-bom.js', 'src/static/studio-assembly-drawing-plan.js', 'src/static/studio-drawing-pdf.js',
  'src/static/studio-kernel.worker.js', 'src/static/vendor/replicad.module.js', 'src/static/vendor/replicad-oc.module.js', 'src/static/vendor/replicad_single.wasm'];
const report = { schema: 'datumleaf.g7-automation-kernel/v1', ok: false, startedAt: new Date().toISOString(),
  verifier: { path: 'scripts/formcad-g7-automation-kernel.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(sources.map(async (path) => ({ path, sha256: digest(await readFile(resolve(root, path))) }))) },
  environment: { platform: process.platform, node: process.version }, stages: [], checks: {},
  authoring: 'One cumulative project authored through production atomic CAD commands. This headless check does not replace offline browser acceptance.' };
let kernel, revision = 0;
async function freshKernel() { await kernel?.dispose(); kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel(); }
async function exact(project, expected, label) {
  const started = performance.now();
  const result = await kernel.request({ kind: 'rebuild', requestId: 'g7-' + ++revision, projectId: project.projectId, revision, document: project, includeExactBrep: true }, 180_000);
  assert.deepEqual(result.errors, [], label + ' rebuild errors');
  assert.equal(result.bodies.length, expected, label + ' exact body count');
  for (const body of result.bodies) assert(body.geometry?.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.lastValid && !body.error, label + ' invalid/stale body ' + body.bodyId);
  for (const body of result.bodies.filter((body) => body.occurrenceInstance?.definition?.partId === ids.bolt)) {
    near(body.geometry.volume, 108 * Math.PI + 200 * Math.sqrt(3), 'M6x12 catalog screw exact volume');
    const nested = body.occurrenceInstance.occurrencePath.includes(ids.carriage + '-occ');
    near(body.geometry.bounds[0][2], nested ? 756 : 735, 'M6x12 screw tip station');
    near(body.geometry.bounds[1][2], nested ? 772 : 751, 'M6x12 screw head station');
  }
  const exactSources = new Map(result.bodies.filter((body) => body.exactBrep).map((body) => [body.sourceKey, body.exactBrep]));
  for (const body of result.bodies) assert(body.exactBrep || exactSources.has(body.sourceKey), 'Each instance must reference an actually serialized exact source BRep.');
  return { result, evidence: { elapsedMs: performance.now() - started, exactBodies: result.bodies.length,
    totalVolumeMm3: result.bodies.reduce((sum, body) => sum + body.geometry.volume, 0),
    bodies: result.bodies.map((body) => ({ bodyId: body.bodyId, sourceBodyId: body.sourceBodyId, occurrencePath: body.occurrenceInstance?.occurrencePath,
      volumeMm3: body.geometry.volume, faceCount: body.geometry.faceCount, bounds: body.geometry.bounds, sourceBrepSha256: digest(body.exactBrep || exactSources.get(body.sourceKey)) })) } };
}
function referenceEvidence(project, result, radius, pitch) {
  const target = project.partDefinitions.find((part) => part.id === ids.bracket);
  const authored = target.sketches.find((sketch) => sketch.id === ids.projected);
  assert.deepEqual(authored.constrained.entities, []); assert(!authored.extensions.externalProjectionEvidence);
  const solved = resolveStudioExternalSketchPart(project, ids.bracket).sketches.find((sketch) => sketch.id === ids.projected);
  const circles = solved.extensions.externalProjectionEvidence.circles;
  assert.equal(circles.length, 4);
  for (const [index, [x, y]] of [[-1, -1], [1, -1], [1, 1], [-1, 1]].entries()) {
    near(circles[index].center[0], x * pitch / 2, 'projected x'); near(circles[index].center[1], y * 18, 'projected y'); near(circles[index].radius, radius, 'projected radius');
  }
  const bracket = result.bodies.find((body) => body.sourceBodyId === 'body-g7-bracket-base' || body.bodyId === 'body-g7-bracket-base');
  assert(bracket, 'Linked bracket body must be present.');
  const expected = 100 * 60 * 6 + 100 * 6 * 80 - Math.PI * 6.25 ** 2 * 6 - 4 * Math.PI * radius ** 2 * 6;
  near(bracket.geometry.volume, expected, 'exact bracket volume');
  const axes = bracket.mesh.topologyFaces.filter((face) => face.sig?.topologyKind === 'cylindrical-face'
    && Math.abs(face.sig.r - radius) < 1e-6 && Math.abs(face.sig.d[2]) > 1 - 1e-6).map((face) => ({ name: face.name, axisPoint: face.sig.a, radius: face.sig.r }));
  assert.equal(axes.length, 4, 'Four actual named cylindrical BRep faces must be present.');
  for (const circle of circles) assert.equal(axes.filter((axis) => Math.hypot(axis.axisPoint[0] - circle.center[0], axis.axisPoint[1] - circle.center[1]) < 1e-6).length, 1, 'Each projected hole must match one actual exact cylinder axis.');
  const pad = result.bodies.find((body) => body.sourceBodyId === 'body-g7-pad-base');
  if (pad) near(pad.geometry.volume, (100 * 60 - 4 * Math.PI * radius ** 2) * 8, 'source pad exact hole volume');
  return { sourceOccurrencePath: authored.extensions.externalProjection.source.occurrencePath, sourceEntityIds: authored.extensions.externalProjection.source.entityIds,
    circles, exactCylinderAxes: axes, volumeMm3: bracket.geometry.volume, expectedVolumeMm3: expected, persistedCoordinates: false };
}
async function inspect(project, label) {
  const result = await kernel.request({ kind: 'inspect-v5', requestId: 'g7-inspect-' + ++revision, projectId: project.projectId, revision, document: project, mode: 'interference' }, 180_000);
  assert.deepEqual(result.errors, [], label + ' inspection errors'); assert.equal(result.inspection.aggregate.valid, true);
  return result.inspection;
}
async function drawing(project, name, expectedBodies) {
  const result = await kernel.request({ kind: 'drawing-v5', requestId: 'g7-drawing-' + ++revision, projectId: project.projectId, revision, document: project, views: ['front', 'top', 'right', 'iso'] }, 180_000);
  assert.deepEqual(result.errors, []); assert.equal(result.views.length, 4); assert(result.views.every((view) => view.visible.length > 0));
  assert.equal(result.manifest.exactProjectionEvidence.kind, 'occt-hlr-exact');
  if (project.rootDocument.kind === 'assembly') {
    assert.equal(result.manifest.hlrPerformance.exactBodyInstanceCount, expectedBodies);
    assert.equal(result.manifest.hlrPerformance.placedCompoundEvidence.brepValid, true);
    assert.equal(result.manifest.hlrPerformance.placedCompoundEvidence.solidCount, expectedBodies);
  } else assert.equal(result.bodies.length, expectedBodies);
  if (project.rootDocument.kind === 'assembly') assert.deepEqual(result.manifest.bom, createStudioBom(project).flatRows);
  const ext = project.extensions;
  const pdf = createStudioDrawingBookPdf(result, project.name, ext.drawingBook, ext.drawingStandards, ext.drawingAnnotations, ext.drawingTables, project);
  const bytes = pdf.bytes;
  assert(pdf.pdfDownloadSupported && bytes?.length > 0);
  await writeFile(resolve(dirname(output), name + '.pdf'), bytes);
  return { views: result.views.map((view) => ({ id: view.view, visibleEdges: view.visible.length, hiddenEdges: view.hidden.length })),
    bodyInstances: expectedBodies, exactProjectionEvidence: result.manifest.exactProjectionEvidence, bom: result.manifest.bom,
    annotations: result.manifest.annotations, pdf: { path: name + '.pdf', bytes: bytes.length, sha256: digest(bytes) } };
}
try {
  const plan = createG7AutomationPlan();
  report.expected = plan.expected;
  await writeFile(resolve(dirname(output), 'authored-final.mcad'), JSON.stringify(plan.project) + '\n');
  assert.equal(plan.initialProject.partDefinitions.length, 1); assert.equal(plan.initialProject.partDefinitions[0].features.length, 0);
  await writeFile(resolve(dirname(output), 'initial-blank.mcad'), JSON.stringify(plan.initialProject) + '\n');
  await freshKernel();
  let project = plan.initialProject;
  for (const stage of plan.stages) {
    project = apply(project, stage.operations, stage.id);
    assert.deepEqual(project, stage.project, stage.id + ' deterministic cumulative command result');
    const built = await exact(project, stage.evidence.expectedBodies, stage.id);
    const entry = { id: stage.id, title: stage.title, operationCount: stage.operations.length, documentSha256: digest(JSON.stringify(project)), ...built.evidence };
    if (stage.id === 'skeleton-frame') {
      const area = 1600 - 4 * (8 * 12 + (14 - 8) * 5);
      for (const body of built.result.bodies) {
        const name = body.bodyId;
        const length = /-(?:front|back)$/u.test(name) ? 760 : /-(?:left|right)$/u.test(name) && !name.includes('gantry') ? 560
          : name.includes('post-') ? 660 : name.endsWith('gantry-beam') ? 680 : 247;
        near(body.geometry.volume, area * length, 'Exact T-slot member volume', 2e-5);
      }
      report.checks.frame = { structuralMembers: 15, miterTreatments: 16, crossSectionAreaMm2: area, totalVolumeMm3: built.evidence.totalVolumeMm3 };
    }
    if (stage.id === 'rail-carriage') {
      const carriage = built.result.bodies.find((body) => body.sourceBodyId === 'body-g7-carriage-base');
      const expected = 300 * 120 * 20 - 4 * Math.PI * 3.5 ** 2 * 20 + 120 * 80 * 30 + 2 * Math.PI * 5 ** 2 * 15;
      near(carriage.geometry.volume, expected, 'Exact carriage, bolt holes, fixture block and locating pins');
      report.checks.carriage = { volumeMm3: carriage.geometry.volume, expectedVolumeMm3: expected, holes: 4, locatingPins: 2 };
    }
    if (stage.id === 'context-bracket') report.checks.initialExternalHoles = referenceEvidence(project, built.result, 3.5, 60);
    if (stage.id === 'source-change') report.checks.changedExternalHoles = referenceEvidence(project, built.result, 4, 64);
    if (stage.evidence.drawing) entry.drawing = await drawing(project, stage.evidence.drawing, stage.evidence.expectedBodies);
    report.stages.push(entry); await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ stage: stage.id, exactBodies: built.evidence.exactBodies, elapsedMs: built.evidence.elapsedMs }));
  }
  const final = project;
  const solved = solveStudioV5Assembly(project, ids.root);
  assert.deepEqual(solved.errors, []); assert.equal(solved.usedLastValid, false);
  assert.equal(solved.degreesOfFreedom.get(ids.carriage + '-occ'), 1);
  assert.equal(solved.leafOccurrences.length, plan.expected.leafOccurrences); assert.equal(project.partDefinitions.length, plan.expected.uniqueParts);
  const bom = createStudioBom(project); assert.deepEqual(bom.diagnostics, []); assert.equal(bom.includedQuantity, plan.expected.leafOccurrences);
  assert.equal(bom.flatRows.find((row) => row.partId === ids.bolt).quantity, 8);
  assert.equal(bom.flatRows.find((row) => row.partId === ids.bolt).partNumber, 'ISO4017-M6x12');
  report.checks.bom = { includedQuantity: bom.includedQuantity, sharedScrewQuantity: 8, rows: bom.flatRows };
  const samples = [];
  for (const station of [-100, -50, 0, 50, 100]) {
    project = apply(project, [{ kind: 'assembly.drag', input: { occurrenceId: ids.carriage + '-occ', targetTransform: studioV5TranslationMatrix([400, 300 + station, 748]) } }], 'stroke-' + station);
    const solution = solveStudioV5Assembly(project, ids.root); assert.deepEqual(solution.errors, []); assert.equal(solution.usedLastValid, false);
    near(solution.transforms.get(ids.carriage + '-occ')[13], 300 + station, 'Carriage Y station', 1e-5);
    const built = await exact(project, 32, 'stroke-' + station);
    const inspected = await inspect(project, 'stroke-' + station);
    const overlap = inspected.pairs.reduce((sum, pair) => sum + pair.interferenceVolumeMm3, 0);
    near(overlap, 0, 'Sampled exact interference');
    samples.push({ station, exactBodies: built.evidence.exactBodies, exactOverlapMm3: overlap, pairCount: inspected.pairs.length });
  }
  const before = JSON.stringify(project), rejections = [];
  for (const [label, point] of [['below-range', [400, 199, 748]], ['above-range', [400, 401, 748]], ['off-axis', [401, 300, 748]]]) {
    assert.throws(() => apply(project, [{ kind: 'assembly.drag', input: { occurrenceId: ids.carriage + '-occ', targetTransform: studioV5TranslationMatrix(point) } }]), /satisf|drag|constraint/i);
    assert.equal(JSON.stringify(project), before); rejections.push(label);
  }
  report.checks.stroke = { rangeMm: [-100, 100], samples, rejectedBeforeMutation: rejections, scope: 'Five discrete exact poses; not a continuous swept-volume proof.' };
  const collision = apply(final, [{ kind: 'component.update', input: { occurrenceId: ids.sensor + '-occ', patch: { baseTransform: studioV5TranslationMatrix([400, 300, 753]) } } }], 'intentional-sensor-collision');
  await exact(collision, 32, 'intentional-sensor-collision');
  const collided = await inspect(collision, 'intentional-sensor-collision');
  const control = collided.pairs.find((pair) => [pair.leftOccurrencePath, pair.rightOccurrencePath].some((path) => path.includes(ids.sensor + '-occ'))
    && [pair.leftOccurrencePath, pair.rightOccurrencePath].some((path) => path.includes(ids.carriage + '-occ')));
  assert(control, 'Exact interference must identify the intentionally colliding sensor and carriage.');
  near(control.interferenceVolumeMm3, Math.PI * (6 ** 2 * 45 + 2 ** 2 * 5), 'Deliberate sensor/carriage overlap', 1e-5);
  report.checks.interferencePositiveControl = { ...control, expectedVolumeMm3: Math.PI * 1640, laterRestoredBySavedProject: true };
  const saved = JSON.stringify(canonicalStudioV5Project(final));
  await writeFile(resolve(dirname(output), 'g7-automation.mcad'), saved + '\n');
  await freshKernel();
  const reopened = parseStudioV5Project(saved); assert.equal(JSON.stringify(reopened), saved);
  const afterReopen = await exact(reopened, 32, 'fresh-worker-reopen');
  assert.deepEqual(createStudioBom(reopened), createStudioBom(final));
  const reopenedHoles = referenceEvidence(reopened, afterReopen.result, 4, 64);
  const edited = apply(reopened, [{ kind: 'parameter.update', input: { parameterName: 'mount_hole_radius', value: 3.75 } }], 'fresh-source-edit');
  const rebuilt = await exact(edited, 32, 'fresh-source-edit');
  report.checks.freshReopen = { canonicalEquality: true, freshWorker: true, bomEquality: true, original: reopenedHoles, sourceEditedAfterReopen: referenceEvidence(edited, rebuilt.result, 3.75, 64) };
  report.ok = true;
} catch (error) { report.error = { message: String(error), stack: error.stack, details: error.details }; }
finally { await kernel?.dispose(); report.completedAt = new Date().toISOString(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, output, stages: report.stages.map((stage) => stage.id), checks: Object.keys(report.checks), error: report.error?.message }));
if (!report.ok) process.exitCode = 1;
