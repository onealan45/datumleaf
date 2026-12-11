import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { canonicalStudioV5Project } from '../src/static/studio-v5-runtime-document.js';
import { createStudioV5ExplodedView, activateStudioV5ExplodedView } from '../src/static/studio-v5-inspection.js';
import { studioV5RotationMatrix, studioV5TranslationMatrix, studioV5MultiplyMatrices } from '../src/static/studio-v5-assembly.js';
import { createStudioDrawingBookSvg } from '../src/static/studio-drawing-pdf.js';
import { createExplodedDrawingProject, DRAWING_EXPLODE_ID, DRAWING_MOVING_OCCURRENCE, DRAWING_MOVING_BODY } from '../tests/fixtures/exploded-drawing.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reportIndex = process.argv.indexOf('--report');
const reportPath = resolve(root, reportIndex < 0 ? 'reports/exploded-drawing/report.json' : process.argv[reportIndex + 1]);
await mkdir(dirname(reportPath), { recursive: true });
const hash = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 'datumleaf.exploded-drawing/v1', ok: false,
  verifier: { path: 'scripts/formcad-exploded-drawing.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(['tests/fixtures/exploded-drawing.mjs', 'tests/fixtures/measurement-ui.mjs',
      'tests/assembly-runtime/two-part-constrained.partmode.json'].map(async path => ({ path, sha256: hash(await readFile(resolve(root, path))) }))) },
  tolerances: { exactCoordinateMm: 1e-6, projectedViewBoxMm: 5e-6 }, checks: {} };
const near = (actual, expected, message, tolerance = 1e-6) => assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, message + ': ' + actual + ' != ' + expected);
const rootAssembly = project => project.assemblyDefinitions.find(entry => entry.id === project.rootDocument.assemblyId);
let kernel, serial = 0;
const apply = (project, operations) => applyCadTransaction(project, { transactionId: 'exploded-drawing-' + ++serial,
  expectedRevision: 0, atomic: true, label: 'Exploded drawing acceptance', operations }).project;
async function request(kind, document, options = {}) {
  return kernel.request({ kind, requestId: kind + '-' + ++serial, projectId: document.projectId, revision: serial, document, ...options }, 120000);
}
async function drawing(project) {
  const response = await request('drawing-v5', project, { views: ['front', 'top', 'right', 'iso'] });
  assert.deepEqual(response.errors, []); assert.equal(response.views.length, 4);
  assert.equal(response.manifest.exactProjectionEvidence.kind, 'occt-hlr-exact');
  return response;
}
const geometryHash = response => hash(JSON.stringify(response.views.map(view => ({ id: view.view, box: view.viewBox, visible: view.visible, hidden: view.hidden }))));
async function physical(project) {
  const rebuilt = await request('rebuild', project, { includeExactBrep: true }); assert.deepEqual(rebuilt.errors, []);
  assert.equal(rebuilt.bodies.length, 2);
  for (const body of rebuilt.bodies) assert(body.geometry.valid && body.geometry.brepValid && !body.lastValid && !body.error);
  const inspected = await request('inspect-v5', project, { mode: 'clearance' }); assert.deepEqual(inspected.errors, []);
  near(inspected.inspection.pairs[0].minimumClearanceMm, 12, 'Physical assembly clearance remains 12 mm');
  return { bodies: rebuilt.bodies.map(body => ({ bodyId: body.bodyId, geometry: body.geometry, brepSha256: hash(body.exactBrep) })),
    exactClearanceMm: inspected.inspection.pairs[0].minimumClearanceMm };
}
try {
  const source = JSON.parse(await readFile(resolve(root, 'tests/assembly-runtime/two-part-constrained.partmode.json'), 'utf8'));
  let project = createExplodedDrawingProject(source);
  kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel();
  const original = await drawing(project), originalPhysical = await physical(project);
  const displayOnly = await drawing(activateStudioV5ExplodedView(project, DRAWING_EXPLODE_ID));
  assert.equal(geometryHash(displayOnly), geometryHash(original), 'The 3D display pose must not implicitly change drawing output');
  report.checks.independentDisplayPose = { assembledHash: geometryHash(original), active3dDisplayHash: geometryHash(displayOnly) };
  const sourceDocument = JSON.stringify(project);
  project = apply(project, [{ kind: 'drawing.pose.set', input: { explodedViewId: DRAWING_EXPLODE_ID } }]);
  assert.equal(rootAssembly(project).metadata.activeExplodedViewId, undefined);
  assert.equal(JSON.stringify(createExplodedDrawingProject(source)), sourceDocument);
  const exploded = await drawing(project);
  assert.notEqual(geometryHash(exploded), geometryHash(original));
  near(original.views.find(view => view.view === 'front').viewBox[2], 44, 'Assembled projection width', 5e-6);
  near(exploded.views.find(view => view.view === 'front').viewBox[2], 144, 'Exploded projection width', 5e-6);
  const moving = exploded.manifest.drawingPlan.instances.find(entry => entry.instanceId === DRAWING_MOVING_OCCURRENCE);
  near(moving.transform[12], 128, 'Drawing placement combines solved and exploded translation');
  assert.deepEqual(await physical(project), originalPhysical);
  assert.deepEqual(exploded.manifest.bom, original.manifest.bom);
  report.checks.exactExplodedProjection = { pose: exploded.manifest.drawingPose,
    originalWidthMm: original.views.find(view => view.view === 'front').viewBox[2],
    explodedWidthMm: exploded.views.find(view => view.view === 'front').viewBox[2],
    drawingPlacement: moving.transform, physicalAssemblyUnchanged: true, bomUnchanged: true };
  const originalBalloon = original.manifest.annotations.balloons.find(entry => entry.instanceId === DRAWING_MOVING_OCCURRENCE);
  const balloon = exploded.manifest.annotations.balloons.find(entry => entry.instanceId === DRAWING_MOVING_OCCURRENCE);
  near(balloon.anchor[0] - originalBalloon.anchor[0], 100, 'Balloon anchor follows exact exploded support');
  assert.equal(balloon.evidence.kind, 'occt-brep-camera-support');
  // Request the same exact named vertices used by an associative dimension.
  const rebuilt = await request('rebuild', project), movingBody = rebuilt.bodies.find(body => body.bodyId === DRAWING_MOVING_BODY);
  const vertices = movingBody.mesh.topologyVertices;
  const vertexReference = vertex => ({ bodyId: DRAWING_MOVING_BODY, topologyKind: 'vertex', name: vertex.name });
  assert(vertices.length >= 2 && vertices.every(vertex => vertex.name));
  project = apply(project, [{ kind: 'drawing.annotation.create', input: { kind: 'associative-dimension', sheetId: 'sheet-000001',
    name: 'Persistent moving body dimension', viewId: 'front', dimensionType: 'distance', references: vertices.slice(0, 2).map(vertexReference), labelMm: [40, 45] } }]);
  const withTopology = await drawing(project), exactBody = withTopology.bodies.find(body => body.bodyId === DRAWING_MOVING_BODY);
  near(exactBody.exactPlacement[12], 128, 'Exact topology follows drawing placement');
  near(exactBody.geometry.bounds[0][0], 122, 'Exact posed minimum X');
  near(exactBody.geometry.bounds[1][0], 134, 'Exact posed maximum X');
  assert(exactBody.topology.vertices.every(vertex => vertex.point[0] >= 122 - 1e-6 && vertex.point[0] <= 134 + 1e-6));
  const svg = createStudioDrawingBookSvg(withTopology, project.name, project.extensions.drawingBook,
    project.extensions.drawingStandards, project.extensions.drawingAnnotations, project.extensions.drawingTables, project);
  assert.equal(svg.manifest.drawingPose.explodedViewId, DRAWING_EXPLODE_ID);
  const initialDimension = svg.manifest.sheet.drawingAnnotations.annotations.find(annotation => annotation.kind === 'associative-dimension');
  near(initialDimension.resolvedValue, 14, 'Exact initial associative dimension');
  assert.equal(initialDimension.sourceEvidence.kind, 'exact-persistent-topology-dimension');
  initialDimension.anchors.forEach(point => near(point[0], 122, 'Dimension anchors follow the exploded pose'));
  await writeFile(resolve(dirname(reportPath), 'exploded.svg'), svg.svg);
  report.checks.balloonAndTopology = { originalAnchor: originalBalloon.anchor, explodedAnchor: balloon.anchor,
    exactPlacement: exactBody.exactPlacement, exactBounds: exactBody.geometry.bounds, svgSha256: hash(svg.svg) };
  const beforeReferences = structuredClone(project.extensions.drawingAnnotations);
  project = apply(project, [{ kind: 'parameter.update', input: { parameterName: 'moving_height', value: 20.123456789 } }]);
  const edited = await drawing(project), editedBody = edited.bodies.find(body => body.bodyId === DRAWING_MOVING_BODY);
  near(editedBody.geometry.volume, 12 * 8 * 20.123456789, 'Upstream exact volume');
  near(editedBody.geometry.bounds[1][2], 20.123456789, 'Upstream exact height');
  assert.deepEqual(project.extensions.drawingAnnotations, beforeReferences);
  assert.equal(edited.manifest.drawingPose.explodedViewId, DRAWING_EXPLODE_ID);
  const changedSvg = createStudioDrawingBookSvg(edited, project.name, project.extensions.drawingBook,
    project.extensions.drawingStandards, project.extensions.drawingAnnotations, project.extensions.drawingTables, project);
  assert.notEqual(hash(changedSvg.svg), hash(svg.svg));
  const editedDimension = changedSvg.manifest.sheet.drawingAnnotations.annotations.find(annotation => annotation.kind === 'associative-dimension');
  near(editedDimension.resolvedValue, 20.123456789, 'Exact updated associative dimension');
  assert.equal(editedDimension.sourceEvidence.kind, 'exact-persistent-topology-dimension');
  editedDimension.anchors.forEach(point => near(point[0], 122, 'Updated dimension anchors retain exploded placement'));
  report.checks.upstreamAssociation = { volumeMm3: editedBody.geometry.volume, heightMm: editedBody.geometry.bounds[1][2],
    initialDimension: initialDimension.resolvedValue, updatedDimension: editedDimension.resolvedValue,
    initialAnchors: initialDimension.anchors, updatedAnchors: editedDimension.anchors, persistentReferencesUnchanged: true };
  const saved = JSON.stringify(canonicalStudioV5Project(project)); await writeFile(resolve(dirname(reportPath), 'exploded.mcad'), saved + '\n');
  await kernel.dispose(); kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel();
  const reopened = await drawing(JSON.parse(saved)); assert.equal(geometryHash(reopened), geometryHash(edited));
  report.checks.freshWorkerReopen = { geometryHash: geometryHash(reopened), canonicalDocumentSha256: hash(saved) };
  const rotated = createStudioV5ExplodedView(project, { id: 'drawing-rotated', name: 'Rotated service pose', steps: [{
    occurrenceIds: [DRAWING_MOVING_OCCURRENCE], deltaTransform: studioV5MultiplyMatrices(studioV5TranslationMatrix([100, 0, 0]), studioV5RotationMatrix([0, 0, 1], 90)) }] });
  const rotatedProject = apply(rotated, [{ kind: 'drawing.pose.set', input: { explodedViewId: 'drawing-rotated' } }]);
  const rotatedDrawing = await drawing(rotatedProject), rotatedBody = rotatedDrawing.bodies.find(body => body.bodyId === DRAWING_MOVING_BODY);
  [96, 22, 0, 104, 34, 20.123456789].forEach((value, index) => near(rotatedBody.geometry.bounds.flat()[index], value, 'Rotated exact bounds'));
  report.checks.rotatedRigidPlacement = { exactBounds: rotatedBody.geometry.bounds, drawingPlacement: rotatedBody.exactPlacement };
  report.checks.refusals = [];
  for (const [label, change] of [
    ['missing-view', candidate => { candidate.extensions.drawingPose.explodedViewId = 'deleted-view'; }],
    ['missing-assembly', candidate => { candidate.extensions.drawingPose.assemblyId = 'deleted-assembly'; }],
    ['missing-occurrence', candidate => { rootAssembly(candidate).explodedViews[0].steps[0].occurrenceIds = ['deleted-occurrence']; }],
    ['non-rigid-step', candidate => { rootAssembly(candidate).explodedViews[0].steps[0].deltaTransform[0] = 2; }],
  ]) {
    const candidate = structuredClone(project); change(candidate); const before = JSON.stringify(candidate);
    const refused = await request('drawing-v5', candidate, { views: ['front'] });
    assert(refused.errors.length > 0); assert.equal(refused.views, null); assert.equal(refused.manifest, null);
    assert.equal(JSON.stringify(candidate), before); report.checks.refusals.push({ label, errors: refused.errors, noProjection: true });
  }
  assert.throws(() => apply(project, [{ kind: 'drawing.pose.set', input: { explodedViewId: 'deleted-view' } }]));
  const repaired = apply(project, [{ kind: 'drawing.pose.set', input: { explodedViewId: null } }]);
  const repairedDrawing = await drawing(repaired); near(repairedDrawing.views.find(view => view.view === 'front').viewBox[2], 44, 'Explicit assembled repair', 5e-6);
  report.checks.explicitAssembledRepair = { widthMm: repairedDrawing.views.find(view => view.view === 'front').viewBox[2] }; report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error.stack }; }
finally { await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
