import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import * as runtime from '../src/static/studio-v5-runtime-document.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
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
async function exact(project, label, expectedVolume) {
  const response = await kernel.request({ kind: 'rebuild', requestId: 'ellipse-rebuild-' + ++serial, projectId: project.projectId, revision: serial, document: project, includeExactBrep: true }, 120000);
  assert.deepEqual(response.errors, []); assert.equal(response.bodies.length, 1);
  const body = response.bodies[0]; assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.error && !body.lastValid);
  await writeFile(resolve(dirname(output), label + '.brep'), body.exactBrep);
  assert(Math.abs(body.geometry.volume - expectedVolume) < 1e-6, label + ' exact analytic volume: ' + body.geometry.volume + ' versus ' + expectedVolume);
  const counts = body.mesh.topologyCounts;
  for (const kind of ['Faces', 'Edges', 'Vertices']) assert.equal(counts[kind.toLowerCase()], counts['named' + kind]);
  assert(!body.mesh.topologyDiagnostics.some(entry => entry.severity === 'error'));
  report.checks[label] = { volume: body.geometry.volume, expectedVolume, bounds: body.geometry.bounds, counts,
    names: body.mesh.topologyFaces.map(entry => entry.name).sort(), brepSha256: digest(body.exactBrep) };
  return body;
}
try {
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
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
  const unsupported = structuredClone(initial); runtime.studioV5RootPart(unsupported).features[0].pattern = { kind: 'linear', n: 2, dx: 50, dy: 0 };
  assert.throws(() => prepareStudioV5Project(unsupported), error => error.code === 'ELLIPSE_PROFILE_SCOPE'); assert.equal(JSON.stringify(initial), unchanged);
  report.checks.refusals = { zeroOrNegativeRadiusRejected: true, unsupportedProfilePatternRejected: true, sourceUnchanged: true };
  let cut = runtime.createStudioV5RuntimePartProject({ projectId: 'ellipse-cut', name: 'Elliptical through cut', units: 'mm', parameters: [], features: [
    { id: 'base', name: 'Plate', type: 'extrude', h: 8, sketch: { z: 0, shapes: [{ kind: 'rect', x: 0, y: 0, w: 100, h: 60 }] } },
  ] });
  cut = apply(cut, [{ kind: 'feature.cut', input: { id: 'ellipse-cut', name: 'Ellipse through cut', height: 8, through: true, targetBodyId: runtime.studioV5RootPart(cut).bodies[0].id,
    sketch: { z: 0, shapes: [{ kind: 'ellipse', x: 0, y: 0, rx: 20, ry: 10, rotation: 30 }] } } }]);
  await exact(cut, 'throughCut', 48000 - expected);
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
  const reopened = await exact(prepareStudioV5Project(JSON.parse(JSON.stringify(initial))), 'freshWorker', expected);
  assert.equal(reopened.exactBrep, body.exactBrep); report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
finally { await kernel?.dispose(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), failure: report.failure }));
if (!report.ok) process.exitCode = 1;
