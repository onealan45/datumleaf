import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import * as runtime from '../src/static/studio-v5-runtime-document.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { prepareStudioV5Project } from '../src/static/studio-project-v5.js';

const reportPath = resolve(process.argv[2] || 'reports/spline-profile/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const hash = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 'datumleaf.spline-profile/v1', ok: false, checks: {}, verifier: { path: 'scripts/formcad-spline-profile.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))) } };
const points = [[0, 0], [20, 0], [20, 10], [0, 10]];
const constrained = { entities: [...points.map((at, index) => ({ id: 'p' + index, kind: 'point', at, fixed: true })),
  { id: 'contour', kind: 'spline', through: ['p0', 'p1', 'p2', 'p3', 'p0'] }], constraints: [], blockInstances: [], relations: [] };
let sequence = 0, kernel;
function apply(project, operations) { return applyCadTransaction(project, { transactionId: 'spline-' + ++sequence, label: 'Spline acceptance', expectedRevision: 0, atomic: true, operations }).project; }
function fixture() {
  let project = runtime.createStudioV5RuntimePartProject({ projectId: 'spline-profile-acceptance', name: 'Exact spline profile', units: 'mm', parameters: [], features: [] });
  return apply(project, [
    { kind: 'sketch.constrained.create', input: { id: 'spline-profile', name: 'Closed spline', plane: 'XY', z: 0, constrained } },
    { kind: 'feature.extrude', input: { id: 'spline-solid', name: 'Spline extrusion', sketchId: 'spline-profile', height: 8, resultPolicy: { kind: 'new-body', bodyName: 'Spline body' } } },
  ]);
}
async function rebuild(project, label) {
  const response = await kernel.request({ kind: 'rebuild', requestId: 'spline-rebuild-' + ++sequence, projectId: project.projectId, revision: sequence, document: project, includeExactBrep: true }, 120000);
  assert.deepEqual(response.errors, []);
  assert.equal(response.bodies.length, 1); const body = response.bodies[0];
  assert(body.geometry.valid && body.geometry.brepValid && !body.error && !body.lastValid);
  const counts = body.mesh.topologyCounts;
  assert.equal(counts.faces, counts.namedFaces); assert.equal(counts.edges, counts.namedEdges); assert.equal(counts.vertices, counts.namedVertices);
  assert(!body.mesh.topologyDiagnostics.some(item => item.severity === 'error'));
  report.checks[label] = { volume: body.geometry.volume, bounds: body.geometry.bounds, counts,
    names: body.mesh.topologyFaces.map(face => face.name).sort(), brepSha256: hash(body.exactBrep) };
  return body;
}
try {
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const project = fixture();
  const body = await rebuild(project, 'initial');
  assert(Math.abs(body.geometry.volume - 20 * 10 * 41 / 30 * 8) < 1e-6);
  const widened = structuredClone(constrained);
  widened.entities.filter(entity => ['p1', 'p2'].includes(entity.id)).forEach(entity => { entity.at[0] = 30; });
  const changed = apply(project, [{ kind: 'sketch.constrained.update', input: { sketchId: 'spline-profile', patch: { constrained: widened } } }]);
  const wideBody = await rebuild(changed, 'knotEdit');
  assert(Math.abs(wideBody.geometry.volume - 30 * 10 * 41 / 30 * 8) < 1e-6);
  assert.deepEqual(report.checks.knotEdit.names, report.checks.initial.names, 'Semantic source knots retain their exact generated face identities');
  const reordered = structuredClone(widened); reordered.entities.reverse();
  await rebuild(apply(changed, [{ kind: 'sketch.constrained.update', input: { sketchId: 'spline-profile', patch: { constrained: reordered } } }]), 'reorderedEntities');
  assert.deepEqual(report.checks.reorderedEntities.names, report.checks.knotEdit.names);
  const symmetric = structuredClone(prepareStudioV5Project(project));
  runtime.studioV5RootPart(symmetric).features[0].symmetric = true;
  const symBody = await rebuild(prepareStudioV5Project(symmetric), 'symmetric');
  assert(Math.abs(symBody.geometry.volume - body.geometry.volume) < 1e-6);
  assert(Math.abs(symBody.geometry.bounds[0][2] + 4) < 1e-6 && Math.abs(symBody.geometry.bounds[1][2] - 4) < 1e-6);
  const yz = apply(project, [{ kind: 'sketch.constrained.update', input: { sketchId: 'spline-profile', patch: { plane: 'YZ', z: 7 } } }]);
  const yzBody = await rebuild(yz, 'yzPlaneOffset');
  assert(Math.abs(yzBody.geometry.volume - body.geometry.volume) < 1e-6);
  assert(Math.abs(yzBody.geometry.bounds[0][0] - 7) < 1e-6 && Math.abs(yzBody.geometry.bounds[1][0] - 15) < 1e-6);
  const multi = structuredClone(constrained);
  multi.entities.push({ id: 'hole-center', kind: 'point', at: [10, 5], fixed: true }, { id: 'hole', kind: 'circle', center: 'hole-center', r: 1 });
  multi.constraints.push({ id: 'hole-radius', kind: 'radius', circle: 'hole', value: 1 });
  const unchanged = JSON.stringify(project);
  const withContours = contours => apply(project, [{ kind: 'sketch.constrained.update', input: { sketchId: 'spline-profile', patch: { constrained: contours } } }]);
  const pierced = await rebuild(withContours(multi), 'splineWithCircularHole');
  assert(Math.abs(pierced.geometry.volume - body.geometry.volume + 8 * Math.PI) < 1e-6);
  assert(report.checks.initial.names.every(name => report.checks.splineWithCircularHole.names.includes(name)));
  const inner = structuredClone(constrained);
  inner.entities.push(...[[7, 3], [13, 3], [13, 7], [7, 7]].map((at, i) => ({ id: 'i' + i, kind: 'point', at, fixed: true })),
    { id: 'inset', kind: 'spline', through: ['i0', 'i1', 'i2', 'i3', 'i0'] });
  const hollow = await rebuild(withContours(inner), 'splineWithSplineHole');
  assert(Math.abs(hollow.geometry.volume - (20 * 10 - 6 * 4) * 41 / 30 * 8) < 1e-6);
  inner.entities.reverse();
  await rebuild(withContours(inner), 'innerLoopFirst');
  assert.deepEqual(report.checks.innerLoopFirst.names, report.checks.splineWithSplineHole.names);
  for (const [label, x] of [['intersecting', 22.5], ['tangent', 21.5], ['disconnected', 28]]) {
    const invalid = structuredClone(multi);
    invalid.entities.find(entity => entity.id === 'hole-center').at = [x, 5];
    const result = await kernel.request({ kind: 'rebuild', requestId: label, revision: ++sequence, projectId: project.projectId, document: withContours(invalid), includeExactBrep: true });
    assert(result.errors.length > 0 && !result.bodies.some(entry => entry.geometry?.valid && !entry.lastValid), label);
    assert.equal(result.errors[0].code, label === 'disconnected' ? 'EXTRUDE_REBUILD_FAILED' : 'SKETCH_PROFILE_INTERSECTION');
    assert.equal(result.errors[0].featureId, 'spline-solid');
    report.checks[label] = { errors: result.errors };
  }
  const open = structuredClone(constrained);
  open.entities.at(-1).through.pop();
  assert.throws(() => withContours(open), error => error.code === 'SKETCH_INSTANCES_PROFILE_OPEN');
  assert.equal(JSON.stringify(project), unchanged);
  const mixed = { entities: [
    ...[[0,0],[10,0],[10,8],[5,12],[0,8]].map((at, index) => ({ id: 'm' + index, kind: 'point', at, fixed: true })),
    { id: 'bottom', kind: 'line', a: 'm0', b: 'm1' }, { id: 'right', kind: 'line', a: 'm1', b: 'm2' },
    { id: 'top', kind: 'spline', through: ['m2', 'm3', 'm4'] }, { id: 'left', kind: 'line', a: 'm4', b: 'm0' },
  ], constraints: [], blockInstances: [], relations: [] };
  await rebuild(apply(project, [{ kind: 'sketch.constrained.update', input: { sketchId: 'spline-profile', patch: { constrained: mixed } } }]), 'mixedLineSpline');
  assert.equal(report.checks.mixedLineSpline.counts.faces, 7);
  const rounded = structuredClone(mixed);
  rounded.entities.push({id:'mc',kind:'point',at:[10,4],fixed:true});
  Object.assign(rounded.entities.find(entity=>entity.id==='right'),{kind:'arc',center:'mc'});
  const mixedSolid = apply(project,[{kind:'sketch.constrained.update',input:{sketchId:'spline-profile',patch:{constrained:rounded}}}]);
  const mixedSaved = JSON.stringify(prepareStudioV5Project(mixedSolid));
  await writeFile(resolve(dirname(reportPath),'line-arc-spline.mcad'),mixedSaved);
  const mixedBody=await rebuild(prepareStudioV5Project(JSON.parse(mixedSaved)),'mixedLineArcSpline');
  assert(Math.abs(mixedBody.geometry.volume-report.checks.mixedLineSpline.volume-64*Math.PI)<1e-5);
  let cut = runtime.createStudioV5RuntimePartProject({ projectId: 'spline-cut-acceptance', name: 'Spline cut', units: 'mm', parameters: [], features: [
    { id: 'base', name: 'Base plate', type: 'extrude', h: 8, sketch: { shapes: [{ id: 'base-rect', kind: 'rect', x: 0, y: 0, w: 60, h: 40 }], z: 0 } },
  ] });
  const targetBodyId = runtime.studioV5RootPart(cut).bodies[0].id;
  cut = apply(cut, [
    { kind: 'sketch.constrained.create', input: { id: 'spline-profile', name: 'Spline cut contour', plane: 'XY', z: 0, constrained } },
    { kind: 'feature.cut', input: { id: 'spline-cut', name: 'Spline through cut', sketchId: 'spline-profile', height: 8, through: true, targetBodyId } },
  ]);
  const cutBody = await rebuild(cut, 'throughCut');
  await writeFile(resolve(dirname(reportPath), 'spline-cut.brep'), cutBody.exactBrep);
  assert(Math.abs(cutBody.geometry.volume - (60 * 40 * 8 - body.geometry.volume)) < 1e-6);
  for (const pattern of [{ kind: 'linear', n: 2, dx: -26, dy: 0 }, { kind: 'circular', n: 2, cx: -3, cy: 0 }]) {
    const repeated = apply(cut, [{ kind: 'feature.update', input: { featureId: 'spline-cut', patch: { pattern } } }]);
    const machined = await rebuild(repeated, pattern.kind + 'SplineCut');
    assert(Math.abs(machined.geometry.volume - (60 * 40 * 8 - 2 * body.geometry.volume)) < 1e-6);
  }
  await writeFile(resolve(dirname(reportPath), 'spline.mcad'), JSON.stringify(prepareStudioV5Project(project)) + '\n');
  await kernel.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const reopened = await rebuild(prepareStudioV5Project(JSON.parse(JSON.stringify(project))), 'freshWorkerReopen');
  assert.equal(reopened.exactBrep, body.exactBrep);
  const exported = await kernel.request({ kind: 'export-step', requestId: 'spline-step-' + ++sequence, projectId: project.projectId, revision: sequence, document: project, bodyIds: [body.bodyId] }, 120000);
  assert.deepEqual(exported.errors, []); const step = Buffer.from(await exported.blob.arrayBuffer());
  await writeFile(resolve(dirname(reportPath), 'spline.step'), step);
  report.checks.exportStep = { sha256: hash(step), bytes: step.length };
  const editable = structuredClone(constrained);
  editable.entities.filter(entity => entity.kind === 'point').forEach(entity => { entity.fixed = entity.id === 'p0'; });
  editable.constraints = [
    { id: 'p1-x', kind: 'horizontalDistance', a: 'p0', b: 'p1', value: 'spline_width' },
    { id: 'p1-y', kind: 'verticalDistance', a: 'p0', b: 'p1', value: 0 },
    { id: 'p2-x', kind: 'horizontalDistance', a: 'p0', b: 'p2', value: 'spline_width' },
    { id: 'p2-y', kind: 'verticalDistance', a: 'p0', b: 'p2', value: 10 },
    { id: 'p3-x', kind: 'horizontalDistance', a: 'p0', b: 'p3', value: 0 },
    { id: 'p3-y', kind: 'verticalDistance', a: 'p0', b: 'p3', value: 10 },
  ];
  for (const cutSource of [false, true]) {
    const source = runtime.createStudioV5RuntimePartProject({ projectId: cutSource ? 'spline-cut-ui' : 'spline-ui', name: 'Spline UI acceptance', units: 'mm',
      parameters: [{ name: 'spline_width', value: 20 }, { name: 'spline_depth', value: 8 }],
      features: cutSource ? [{ id: 'base', name: 'Base plate', type: 'extrude', h: 8, sketch: { shapes: [{ id: 'base-rect', kind: 'rect', x: 0, y: 0, w: 60, h: 40 }], z: 0 } }] : [] });
    const ready = apply(source, [{ kind: 'sketch.constrained.create', input: { id: 'spline-profile', name: 'Editable spline', plane: 'XY', z: 0, constrained: editable } }]);
    await writeFile(resolve(dirname(reportPath), cutSource ? 'spline-cut-source.mcad' : 'spline-sketch.mcad'), JSON.stringify(prepareStudioV5Project(ready)) + '\n');
  }
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
finally { await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify(report)); if (!report.ok) process.exitCode = 1;
