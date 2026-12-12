import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import * as runtime from '../src/static/studio-v5-runtime-document.js';
import * as projects from '../src/static/studio-project-v5.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { studioStructuralProfile } from '../src/static/studio-structural-members.js';
import { inspectStudioDrawingBook } from '../src/static/studio-drawing-book.js';
import { createStudioDrawingBookPdf } from '../src/static/studio-drawing-pdf.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tube = process.argv[3] === '--tube';
assert(process.argv[3] === undefined || tube, 'The optional frame variant must be --tube.');
const section = tube ? { familyId: 'rectangular-tube', presetId: 'rect-tube-40x40x2', area: 304, title: '40 × 40 × 2 hollow tube frame' }
  : { familyId: 't-slot-extrusion', presetId: 't-slot-40x40-solid', area: 1096, title: '40 × 40 T-slot frame' };
const reportPath = resolve(root, process.argv[2] || 'reports/prd-frame/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const report = {
  schema: 'datumleaf.prd-frame/v1', ok: false,
  verifier: { path: 'scripts/formcad-frame-acceptance.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, node: process.version }, checks: {},
  profile: tube ? 'Generic 40 × 40 × 2 mm rectangular hollow tube with sharp nominal corners; not a manufacturer-certified section.'
    : 'Generic 40 × 40 mm four-sided T-slot, solid center without a bore; not a manufacturer-certified section.',
};
const sides = ['bottom', 'right', 'top', 'left'];
const close = (actual, expected, label) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < 2e-5, `${label}: ${actual} differs from ${expected}`);
let kernel, revision = 0;
function apply(project, operations) {
  const before = JSON.stringify(project);
  const result = applyCadTransaction(project, { transactionId: `frame-${++revision}`, label: 'Frame acceptance', expectedRevision: 0, atomic: true, operations });
  assert.equal(JSON.stringify(project), before);
  return runtime.canonicalStudioV5Project(result.project);
}
function createFrame() {
  let project = runtime.createStudioV5RuntimePartProject({ projectId: tube ? 'prd-tube-frame-40' : 'prd-frame-40', name: section.title, units: 'mm',
    parameters: [{ name: 'frame_width', value: 800 }, { name: 'frame_height', value: 600 }], features: [] });
  const corners = [[0, 0, 0], ['frame_width', 0, 0], ['frame_width', 'frame_height', 0], [0, 'frame_height', 0]];
  project = apply(project, sides.flatMap((side, index) => [
    { kind: 'sketch.path.create', input: { id: `path-${side}`, name: `${side} skeleton`, curveKind: 'polyline', points: [corners[index], corners[(index + 1) % 4]] } },
    { kind: 'structural.member.create', input: { id: `member-${side}`, name: `Frame ${side}`, pathSketchId: `path-${side}`,
      familyId: section.familyId, presetId: section.presetId, placement: { anchor: 'top-center', rotationDegrees: 0, offset: [0, 0] } } },
  ]));
  project = apply(project, sides.flatMap((side, index) => [
    { kind: 'structural.treatment.create', input: { id: `miter-${side}-start`, kind: 'corner', name: `${side} start miter`, targetMemberId: `member-${side}`,
      targetEnd: 'start', otherMemberId: `member-${sides[(index + 3) % 4]}`, otherEnd: 'end', style: 'miter' } },
    { kind: 'structural.treatment.create', input: { id: `miter-${side}-end`, kind: 'corner', name: `${side} end miter`, targetMemberId: `member-${side}`,
      targetEnd: 'end', otherMemberId: `member-${sides[(index + 1) % 4]}`, otherEnd: 'start', style: 'miter' } },
  ]));
  return apply(project, [
    { kind: 'drawing.book.initialize', input: { title: section.title, templateId: 'iso-a3-landscape', name: 'Frame cut list', scale: 'fit', views: ['top', 'iso'] } },
    { kind: 'drawing.table.create', input: { kind: 'cut-list', sheetId: 'sheet-000001', name: 'Frame cutting schedule', positionMm: [12, 12], widthMm: 240,
      sourceType: 'structural-member', sourceMemberIds: sides.map((side) => `member-${side}`) } },
  ]);
}
function boundsFor(width, height) {
  return [
    [[0, 0, -20], [width, 40, 20]], [[width - 40, 0, -20], [width, height, 20]],
    [[0, height - 40, -20], [width, height, 20]], [[0, 0, -20], [40, height, 20]],
  ];
}
async function rebuild(project) {
  const response = await kernel.request({ kind: 'rebuild', requestId: `frame-rebuild-${++revision}`, projectId: project.projectId,
    revision, document: project, includeExactBrep: true }, 180_000);
  assert.deepEqual(response.errors, []); assert.equal(response.bodies.length, 4);
  assert.equal(response.effectiveDocumentHash, runtime.studioV5CanonicalHash(project));
  return response;
}
async function exact(project, width, height, label) {
  const response = await rebuild(project);
  const part = runtime.studioV5RootPart(project);
  assert.equal(part.features.filter((feature) => feature.type === 'sweep').length, 4);
  assert.equal(part.features.filter((feature) => feature.type === 'weldment-treatment').length, 8);
  const expectedBounds = boundsFor(width, height);
  const records = sides.map((side, index) => {
    const body = response.bodies.find((entry) => entry.bodyId === `body-member-${side}`);
    assert(body && !body.error && !body.lastValid && body.geometry.valid && body.geometry.brepValid);
    assert.equal(body.geometry.solidCount, 1);
    const length = index % 2 === 0 ? width : height;
    close(body.geometry.volume, section.area * (length - 40), side + ' analytically mitered volume');
    body.geometry.bounds.flat().forEach((value, coordinate) => close(value, expectedBounds[index].flat()[coordinate], side + ' bound'));
    const counts = body.mesh.topologyCounts;
    assert.equal(counts.faces, counts.namedFaces); assert.equal(counts.edges, counts.namedEdges); assert.equal(counts.vertices, counts.namedVertices);
    assert(!body.mesh.topologyDiagnostics.some((entry) => entry.severity === 'error'));
    return { side, length, volume: body.geometry.volume, bounds: body.geometry.bounds, brepSha256: sha256(body.exactBrep) };
  });
  const drawing = await kernel.request({ kind: 'drawing-v5', requestId: `frame-drawing-${++revision}`, projectId: project.projectId,
    revision, document: project, views: ['top', 'iso'] }, 180_000);
  assert.deepEqual(drawing.errors, []);
  assert.deepEqual(drawing.manifest.structuralMemberCutEvidence.errors, []);
  const pdf = createStudioDrawingBookPdf(drawing, project.name, inspectStudioDrawingBook(project), null, null, project.extensions.drawingTables, project);
  const table = pdf.manifest.pages.flatMap((page) => page.drawingTables?.tables || []).find((entry) => entry.kind === 'cut-list');
  assert(table); assert.equal(table.rows.length, 4);
  assert.equal(table.evidence.documentHash, runtime.studioV5CanonicalHash(project));
  assert.equal(table.evidence.lengthBasis, 'exact-brep-axial-envelope');
  for (const [index, side] of sides.entries()) {
    const row = table.rows.find((entry) => entry[1] === `Frame ${side}`);
    assert(row); assert.equal(row[4], 1); close(row[5], index % 2 === 0 ? width : height, side + ' cut length');
    assert.equal(row[6], 45, side + ' displayed start cut'); assert.equal(row[7], 45, side + ' displayed end cut');
  }
  report.checks[label] = { width, height, members: records, cutRows: table.rows };
  await writeFile(resolve(dirname(reportPath), `${label}.pdf`), Buffer.from(pdf.bytes));
  return response;
}

try {
  const profile = studioStructuralProfile(section.familyId, section.presetId);
  close(profile.area, tube ? 40 * 40 - 36 * 36 : 1600 - 4 * (8 * 12 + (14 - 8) * 5), 'Nominal cross-sectional area');
  assert.equal(profile.points.length, tube ? 4 : 36);
  if (tube) { assert.equal(profile.holes.length, 1); assert.equal(profile.holes[0].length, 4); }
  const project = createFrame();
  await writeFile(resolve(dirname(reportPath), 'frame-original.mcad'), JSON.stringify(project, null, 2) + '\n');
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  await exact(project, 800, 600, 'original');
  const updated = apply(project, [
    { kind: 'parameter.update', input: { parameterName: 'frame_width', value: 900 } },
    { kind: 'parameter.update', input: { parameterName: 'frame_height', value: 700 } },
  ]);
  assert.deepEqual(runtime.studioV5RootPart(updated).featureOrder, runtime.studioV5RootPart(project).featureOrder);
  assert.deepEqual(updated.extensions.drawingTables, project.extensions.drawingTables);
  const changed = await exact(updated, 900, 700, 'resized');
  const saved = JSON.stringify(projects.prepareStudioV5Project(updated));
  const reopened = projects.parseStudioV5Project(saved);
  assert.equal(JSON.stringify(reopened), saved);
  await writeFile(resolve(dirname(reportPath), 'frame-resized.mcad'), saved + '\n');
  await kernel.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const rebuilt = await exact(reopened, 900, 700, 'freshWorkerReopen');
  assert.deepEqual(rebuilt.bodies.map((body) => body.exactBrep), changed.bodies.map((body) => body.exactBrep));
  const exported = await kernel.request({ kind: 'export-step', requestId: `frame-export-${++revision}`, projectId: reopened.projectId,
    revision, document: reopened, bodyIds: sides.map((side) => `body-member-${side}`) }, 180_000);
  assert.deepEqual(exported.errors, []); assert(exported.blob instanceof Blob);
  const step = Buffer.from(await exported.blob.arrayBuffer());
  await writeFile(resolve(dirname(reportPath), 'frame-resized.step'), step);
  const imported = await kernel.request({ kind: 'import-step-v5', requestId: `frame-import-${++revision}`, projectId: 'frame-step-readback',
    revision, blob: new Blob([step], { type: 'model/step' }), filename: 'frame-resized.step' }, 180_000);
  assert.equal(imported.kind, 'import-result'); assert.equal(imported.manifest.exactGeometry, true);
  const readback = await rebuild(imported.project);
  const volumes = readback.bodies.map((body) => { assert(body.geometry.valid && body.geometry.brepValid && !body.lastValid); return body.geometry.volume; }).sort((a, b) => a - b);
  volumes.forEach((value, index) => close(value, [section.area * 660, section.area * 660, section.area * 860, section.area * 860][index], 'STEP volume'));
  report.checks.stepReadback = { sha256: sha256(step), volumes };
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
} finally {
  await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
