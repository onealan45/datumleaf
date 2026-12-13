import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import * as runtime from '../src/static/studio-v5-runtime-document.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { constrainedEllipse, nearestOnEntity } from '../src/static/studio-sketch-infer.js';
import { solveSketch } from '../src/static/studio-sketch-solver.js';
import { addSketchConstraint } from '../src/static/studio-sketch-constraint-edit.js';
import { prepareStudioV5Project } from '../src/static/studio-project-v5.js';

const output = resolve(process.argv[2] || 'reports/ellipse-profile/report.json');
await mkdir(dirname(output), { recursive: true });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 'datumleaf.ellipse-profile/v1', ok: false, checks: {}, verifier: { path: 'scripts/formcad-ellipse-profile.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))) } };
let serial = 0, kernel;
const apply = (project, operations) => applyCadTransaction(project, { transactionId: 'ellipse-' + ++serial, expectedRevision: 0, atomic: true, label: 'Ellipse acceptance', operations }).project;
const radiusX = 20, radiusY = 10, depth = 8;
function fixture() {
  const project = runtime.createStudioV5RuntimePartProject({ projectId: 'ellipse-profile', name: 'Exact parametric ellipse', units: 'mm',
    parameters: [{ name: 'radius_x', value: radiusX }, { name: 'radius_y', value: radiusY }, { name: 'depth', value: depth }], features: [] });
  return apply(project, [{ kind: 'feature.extrude', input: { id: 'ellipse-solid', name: 'Elliptical extrusion', height: 'depth',
    plane: 'XY', sketch: { z: 7, shapes: [{ kind: 'ellipse', x: 5, y: -3, rx: 'radius_x', ry: 'radius_y', rotation: 30 }] },
    resultPolicy: { kind: 'new-body', bodyName: 'Elliptical solid' } } }]);
}
async function exact(project, label, expectedVolume, repetitions = 1) {
  const response = await kernel.request({ kind: 'rebuild', requestId: 'ellipse-rebuild-' + ++serial, projectId: project.projectId, revision: serial, document: project, includeExactBrep: true }, 120000);
  assert.deepEqual(response.errors, []); assert.equal(response.bodies.length, 1);
  const body = response.bodies[0]; assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.error && !body.lastValid);
  await writeFile(resolve(dirname(output), label + '.brep'), body.exactBrep);
  assert(Math.abs(body.geometry.volume - expectedVolume) < repetitions * 1e-6, label + ' exact analytic volume: ' + body.geometry.volume + ' versus ' + expectedVolume);
  const counts = body.mesh.topologyCounts;
  for (const kind of ['Faces', 'Edges', 'Vertices']) assert.equal(counts[kind.toLowerCase()], counts['named' + kind]);
  assert(!body.mesh.topologyDiagnostics.some(entry => entry.severity === 'error'));
  report.checks[label] = { volume: body.geometry.volume, expectedVolume, bounds: body.geometry.bounds, counts,
    names: body.mesh.topologyFaces.map(entry => entry.name).sort(), brepSha256: digest(body.exactBrep) };
  return body;
}
try {
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const constrained = constrainedEllipse({ center: [0, 0], rx: 20, ry: 10, idPrefix: 'oval' });
  delete constrained.entities[0].fixed;
  constrained.constraints[1].value = 'width / 2';
  constrained.entities.push({ id: 'origin', kind: 'point', fixed: true, at: [0, 0] },
    { id: 'bore', kind: 'circle', center: 'origin', r: 3 });
  constrained.constraints.push({ id: 'r-bore', kind: 'radius', circle: 'bore', value: 'hole_r' },
    { id: 'centers', kind: 'concentric', a: 'oval-ellipse', b: 'bore' });
  const init = runtime.createStudioV5RuntimePartProject({ projectId: 'constrained-ellipse', name: 'Elliptical bearing', units: 'mm',
    parameters: [{ name: 'width', value: 40 }, { name: 'hole_r', value: 3 }, { name: 'height', value: 8 }], features: [] });
  const linked = apply(init, [
    { kind: 'sketch.constrained.create', input: { id: 'bearing', name: 'Bearing', plane: 'XY', z: 0, constrained } },
    { kind: 'feature.extrude', input: { id: 'pad', name: 'Bearing pad', height: 'height', sketchId: 'bearing',
      resultPolicy: { kind: 'new-body', bodyName: 'Bearing' } } },
  ]);
  const blank = await exact(linked, 'constrainedEllipse', Math.PI * (20 * 10 - 3 * 3) * 8);
  const edge = blank.mesh.edges.find(entry => entry.name.includes('bore') && entry.name.includes('cap:end'));
  assert(edge, JSON.stringify(blank.mesh.edges.map(e => e.name)));
  const reference = JSON.parse(JSON.stringify({ name: edge.name, sig: edge.sig }));
  const chamfered = apply(linked, [{ kind: 'feature.chamfer', input: { id: 'finish', radius: 1, edges: [reference],
    resultPolicy: { kind: 'add', targetBodyIds: [blank.bodyId] } } }]);
  const bearingVolume = (width, radius, height) => Math.PI * ((width / 2 * 10 - radius ** 2) * height - radius - 1 / 3);
  await exact(chamfered, 'namedBoreChamfer', bearingVolume(40, 3, 8));
  const widened = apply(chamfered, [{ kind: 'parameter.update', input: { parameterName: 'width', value: 52 } },
    { kind: 'parameter.update', input: { parameterName: 'hole_r', value: 4 } },
    { kind: 'parameter.update', input: { parameterName: 'height', value: 12 } }]);
  await exact(widened, 'namedBoreResized', bearingVolume(52, 4, 12));
  assert.deepEqual(runtime.studioV5RootPart(widened).features.at(-1).edges, [reference]);
  assert.deepEqual(report.checks.namedBoreResized.names, report.checks.namedBoreChamfer.names);
  const guide = constrainedEllipse({ center: [0, 0], rx: 20, ry: 10, idPrefix: 'axis' });
  const base = solveSketch(guide);
  assert.equal(base.status, 'ok'); assert.equal(base.dof, 0);
  assert.equal(nearestOnEntity([12, 8], base.entities, 0.1).entityId, 'axis-ellipse');
  guide.entities.push({ id: 'contact', kind: 'point', at: [12, 7] }, { id: 'left', kind: 'point', at: [-20, 9] },
    { id: 'right', kind: 'point', at: [20, 9] }, { id: 'guide', kind: 'line', a: 'left', b: 'right', construction: true });
  guide.constraints.push({ id: 'point-x', kind: 'horizontalDistance', a: 'axis-c', b: 'contact', value: 12 },
    { id: 'flat', kind: 'horizontal', line: 'guide' });
  const landed = addSketchConstraint(guide, { kind: 'pointOnCircle', point: 'contact', circle: 'axis-ellipse' });
  assert(Math.abs(landed.result.entities.find(e => e.id === 'contact').at[1] - 8) < 1e-7);
  const tangent = addSketchConstraint(landed.sketch, { kind: 'tangent', a: 'guide', b: 'axis-ellipse' });
  assert(Math.abs(tangent.result.entities.find(e => e.id === 'left').at[1] - 10) < 1e-7);
  assert.throws(() => addSketchConstraint(tangent.sketch, { kind: 'distance', a: 'axis-c', b: 'axis-a', value: 25 }));
  const degenerate = constrainedEllipse({ center: [0, 0], rx: 2, ry: 1 });
  degenerate.constraints[1].value = 0;
  const failed = solveSketch(degenerate);
  assert.notEqual(failed.status, 'ok');
  report.checks.constraints = { dof: base.dof, solvedPoint: landed.result.entities.find(e => e.id === 'contact').at,
    tangentY: tangent.result.entities.find(e => e.id === 'left').at[1], degenerateRejected: true, conflictingRadiusRejected: true };
  const initial = fixture(), expected = Math.PI * radiusX * radiusY * depth;
  const body = await exact(initial, 'rotatedEllipse', expected);
  const expectedBounds = [[5 - Math.sqrt(325), -3 - Math.sqrt(175), 7], [5 + Math.sqrt(325), -3 + Math.sqrt(175), 15]];
  assert(Math.max(...body.geometry.bounds.flat().map((value, index) => Math.abs(value - expectedBounds.flat()[index]))) < 1e-5);
  const swapped = apply(initial, [{ kind: 'parameter.update', input: { parameterName: 'radius_x', value: 8 } }, { kind: 'parameter.update', input: { parameterName: 'radius_y', value: 14 } }]);
  await exact(swapped, 'axesSwap', Math.PI * 8 * 14 * 8);
  assert.deepEqual(report.checks.axesSwap.names, report.checks.rotatedEllipse.names);
  const circle = apply(initial, [{ kind: 'parameter.update', input: { parameterName: 'radius_x', value: 12 } }, { kind: 'parameter.update', input: { parameterName: 'radius_y', value: 12 } }]);
  await exact(circle, 'equalAxes', Math.PI * 12 * 12 * 8);
  assert.deepEqual(report.checks.equalAxes.names, report.checks.rotatedEllipse.names);
  const symmetric = structuredClone(prepareStudioV5Project(initial)); runtime.studioV5RootPart(symmetric).features[0].symmetric = true;
  const sym = await exact(prepareStudioV5Project(symmetric), 'symmetric', expected);
  assert(Math.abs(sym.geometry.bounds[0][2] - 3) < 1e-6 && Math.abs(sym.geometry.bounds[1][2] - 11) < 1e-6);
  const yz = apply(initial, [{ kind: 'feature.update', input: { featureId: 'ellipse-solid', patch: { plane: { kind: 'base', plane: 'YZ' } } } }]);
  const rotated = await exact(prepareStudioV5Project(yz), 'yzPlane', expected);
  assert(Math.abs(rotated.geometry.bounds[0][0] - 7) < 1e-6 && Math.abs(rotated.geometry.bounds[1][0] - 15) < 1e-6);
  const elongated = apply(initial, [{ kind: 'parameter.update', input: { parameterName: 'radius_x', value: 10 } },
    { kind: 'parameter.update', input: { parameterName: 'radius_y', value: 8 } },
    { kind: 'parameter.update', input: { parameterName: 'depth', value: 100 } }]);
  const longBody = await exact(elongated, 'elongatedEllipse', Math.PI * 10 * 8 * 100);
  assert(longBody.geometry.centerOfMass.every((value, index) => Math.abs(value - [5, -3, 57][index]) < 1e-7),
    'Elliptical extrusion center of mass must remain on its analytic axis');
  report.checks.elongatedEllipse.centerOfMass = longBody.geometry.centerOfMass;
  const unchanged = JSON.stringify(initial);
  for (const value of [0, -1]) assert.throws(() => apply(initial, [{ kind: 'parameter.update', input: { parameterName: 'radius_x', value } }]));
  const unsupported = structuredClone(initial); runtime.studioV5RootPart(unsupported).features[0].pattern = { kind: 'linear', n: 1, dx: 50, dy: 0 };
  assert.throws(() => prepareStudioV5Project(unsupported), error => error.code === 'FEATURE_SKETCH_PATTERN_COUNT_INVALID');
  assert.equal(JSON.stringify(initial), unchanged);
  report.checks.refusals = { zeroOrNegativeRadiusRejected: true, invalidPatternCountRejected: true, sourceUnchanged: true };
  let cut = runtime.createStudioV5RuntimePartProject({ projectId: 'ellipse-cut', name: 'Elliptical through cut', units: 'mm', parameters: [], features: [
    { id: 'base', name: 'Plate', type: 'extrude', h: 8, sketch: { z: 0, shapes: [{ kind: 'rect', x: 0, y: 0, w: 100, h: 60 }] } },
  ] });
  cut = apply(cut, [{ kind: 'feature.cut', input: { id: 'ellipse-cut', name: 'Ellipse through cut', height: 8, through: true, targetBodyId: runtime.studioV5RootPart(cut).bodies[0].id,
    sketch: { z: 0, shapes: [{ kind: 'ellipse', x: 0, y: 0, rx: 20, ry: 10, rotation: 30 }] } } }]);
  await exact(cut, 'throughCut', 48000 - expected);
  for (const pattern of [{ kind: 'linear', n: 3, dx: 25, dy: 0 }, { kind: 'circular', n: 4, cx: 0, cy: 0 }]) {
    const repeated = apply(cut, [{ kind: 'feature.update', input: { featureId: 'ellipse-cut', patch: { pattern,
      sketch: { z: 0, shapes: [{ ...runtime.studioV5RootPart(cut).features[1].sketch.shapes[0], x: -20, rx: 6, ry: 4 }] } } } }]);
    await exact(repeated, pattern.kind + 'EllipseCut', 48000 - pattern.n * Math.PI * 6 * 4 * 8, pattern.n);
  }
  await writeFile(resolve(dirname(output), 'ellipse.mcad'), JSON.stringify(prepareStudioV5Project(initial)) + '\n');
  const empty = runtime.createStudioV5RuntimePartProject({ projectId: 'ellipse-empty', name: 'Ellipse UI acceptance', units: 'mm',
    parameters: [{ name: 'radius_x', value: 20 }, { name: 'radius_y', value: 10 }, { name: 'depth', value: 8 }], features: [] });
  await writeFile(resolve(dirname(output), 'ellipse-empty.mcad'), JSON.stringify(prepareStudioV5Project(empty)) + '\n');
  const cutSource = runtime.createStudioV5RuntimePartProject({ projectId: 'ellipse-cut-source', name: 'Ellipse cut UI acceptance', units: 'mm', parameters: [], features: [
    { id: 'plate', name: 'Plate', type: 'extrude', h: 8, sketch: { z: 0, shapes: [{ kind: 'rect', x: 0, y: 0, w: 100, h: 60 }] } },
  ] });
  await writeFile(resolve(dirname(output), 'ellipse-cut-source.mcad'), JSON.stringify(prepareStudioV5Project(cutSource)) + '\n');
  const exported = await kernel.request({ kind: 'export-step', requestId: 'ellipse-export-' + ++serial, projectId: initial.projectId, revision: serial, document: initial, bodyIds: [body.bodyId] }, 120000);
  assert.deepEqual(exported.errors, []); const step = Buffer.from(await exported.blob.arrayBuffer());
  await writeFile(resolve(dirname(output), 'ellipse.step'), step); report.checks.stepExport = { bytes: step.length, sha256: digest(step) };
  await kernel.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const bearingSaved = resolve(dirname(output), 'bearing.mcad');
  await writeFile(bearingSaved, JSON.stringify(prepareStudioV5Project(widened)));
  const bearingReopened = prepareStudioV5Project(JSON.parse(await readFile(bearingSaved, 'utf8')));
  await exact(bearingReopened, 'reopenedBearing', bearingVolume(52, 4, 12));
  assert.deepEqual(report.checks.reopenedBearing.names, report.checks.namedBoreChamfer.names);
  const reopened = await exact(prepareStudioV5Project(JSON.parse(JSON.stringify(initial))), 'freshWorker', expected);
  assert.equal(reopened.exactBrep, body.exactBrep); report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
finally { await kernel?.dispose(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), failure: report.failure }));
if (!report.ok) process.exitCode = 1;
