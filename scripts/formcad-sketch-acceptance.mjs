import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createEmptyStudioV5PartProject, prepareStudioV5Project } from '../src/static/studio-project-v5.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { studioV5RootPart, studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { studioV5ParameterValues, evaluateStudioV5Expression } from '../src/static/studio-v5-modeling.js';
import { resolveStudioConstrainedSketch } from '../src/static/studio-sketch-instances.js';
import { solveSketch } from '../src/static/studio-sketch-solver.js';

export function rectangleFourCircleSketch() {
  const corners = [[0, 0], [100, 0], [100, 60], [0, 60]];
  const entities = corners.map((at, index) => ({ id: 'p' + index, kind: 'point', at, ...(index === 0 ? { fixed: true } : {}) }));
  const constraints = [];
  for (let index = 0; index < 4; index++) {
    entities.push({ id: 'edge' + index, kind: 'line', a: 'p' + index, b: 'p' + (index + 1) % 4 });
    constraints.push({ id: 'orientation' + index, kind: index % 2 ? 'vertical' : 'horizontal', line: 'edge' + index });
  }
  constraints.push({ id: 'width', kind: 'horizontalDistance', a: 'p0', b: 'p1', value: 'plate_width' },
    { id: 'height', kind: 'verticalDistance', a: 'p0', b: 'p3', value: 'plate_height' });
  for (let index = 0; index < 4; index++) {
    const dx = index === 0 || index === 3 ? 10 : -10, dy = index < 2 ? 10 : -10;
    entities.push({ id: 'center' + index, kind: 'point', at: [corners[index][0] + dx, corners[index][1] + dy] },
      { id: 'hole' + index, kind: 'circle', center: 'center' + index, r: 3 });
    constraints.push({ id: 'margin-x' + index, kind: 'horizontalDistance', a: 'p' + index, b: 'center' + index, value: dx },
      { id: 'margin-y' + index, kind: 'verticalDistance', a: 'p' + index, b: 'center' + index, value: dy },
      { id: 'radius' + index, kind: 'radius', circle: 'hole' + index, value: 3 });
  }
  return { entities, constraints, blockInstances: [], relations: [] };
}

export function sketchAcceptanceProject() {
  return applyCadTransaction(createEmptyStudioV5PartProject({ projectId: 'prd-four-circle-sketch', name: 'Fully constrained four-hole plate', units: 'mm' }), {
    transactionId: 'create-four-hole-plate', label: 'Create four-hole plate from an empty part', expectedRevision: 0, atomic: true,
    operations: [
      { kind: 'parameter.create', input: { id: 'plate-width', name: 'plate_width', value: 100 } },
      { kind: 'parameter.create', input: { id: 'plate-height', name: 'plate_height', value: 60 } },
      { kind: 'sketch.constrained.create', input: { id: 'plate-profile', name: 'Fixed rectangle and four circles', plane: 'XY', z: 0, constrained: rectangleFourCircleSketch() } },
      { kind: 'feature.extrude', input: { id: 'plate-extrude', name: 'Constrained plate', sketchId: 'plate-profile', height: 8, resultPolicy: { kind: 'new-body', bodyName: 'Plate' } } },
    ],
  }).project;
}

async function main() {
  const reportPath = resolve(process.argv[2] || 'reports/prd-sketch/report.json');
  await mkdir(dirname(reportPath), { recursive: true });
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const report = { schema: 'datumleaf.prd-sketch/v1', ok: false, verifier: { path: 'scripts/formcad-sketch-acceptance.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) }, environment: { platform: process.platform, node: process.version }, checks: {} };
  let kernel, sequence = 0;
  const near = (actual, expected, label, tolerance = 1e-6) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance, `${label}: ${actual} != ${expected}`);
  async function check(project, width, label) {
    const part = studioV5RootPart(project), values = studioV5ParameterValues(project, part);
    const result = resolveStudioConstrainedSketch(part, 'plate-profile', { requireClosedProfile: true, evaluate: value => evaluateStudioV5Expression(value, values) });
    assert.equal(result.solved.status, 'ok'); assert.equal(result.dof, 0); assert.equal(result.solved.redundantConstraintIds.length, 0);
    assert(result.solved.residual < 1e-7); assert.equal(result.loops.length, 5);
    const byId = new Map(result.solved.entities.map(entity => [entity.id, entity]));
    for (let index = 0; index < 4; index++) {
      const [x, y] = byId.get('center' + index).at;
      near(x, index === 0 || index === 3 ? 10 : width - 10, 'horizontal edge margin');
      near(y, index < 2 ? 10 : 50, 'vertical edge margin'); near(byId.get('hole' + index).solvedR, 3, 'circle radius');
    }
    const rebuilt = await kernel.request({ kind: 'rebuild', requestId: label, projectId: project.projectId, revision: ++sequence, document: project, includeExactBrep: true }, 120000);
    assert.deepEqual(rebuilt.errors, []); assert.equal(rebuilt.bodies.length, 1);
    const body = rebuilt.bodies[0]; assert(body.geometry.valid && body.geometry.brepValid && !body.lastValid && !body.error);
    assert.equal(body.geometry.solidCount, 1); near(body.geometry.volume, (width * 60 - 4 * Math.PI * 9) * 8, 'analytic perforated plate volume');
    [width, 60, 8].forEach((value, index) => near(body.geometry.bounds[1][index] - body.geometry.bounds[0][index], value, 'physical extent'));
    report.checks[label] = { width, dof: result.dof, residual: result.solved.residual, rank: result.rank, equations: result.equations, loops: result.loops.length,
      volume: body.geometry.volume, bounds: body.geometry.bounds, brepSha256: sha256(body.exactBrep), documentHash: studioV5CanonicalHash(project) };
    return body;
  }
  try {
    const initial = sketchAcceptanceProject();
    await writeFile(resolve(dirname(reportPath), 'sketch-original.mcad'), JSON.stringify(prepareStudioV5Project(initial), null, 2) + '\n');
    kernel = await createHeadlessKernel(); await kernel.waitForKernel();
    await check(initial, 100, 'original');
    const changed = applyCadTransaction(initial, { transactionId: 'width-150', label: 'Change driving width', expectedRevision: 0, atomic: true,
      operations: [{ kind: 'parameter.update', input: { parameterName: 'plate_width', value: 150 } }] }).project;
    const validBody = await check(changed, 150, 'resized');
    const before = JSON.stringify(prepareStudioV5Project(changed));
    const conflicting = structuredClone(studioV5RootPart(changed).sketches.find(sketch => sketch.id === 'plate-profile').constrained);
    conflicting.constraints.push({ id: 'contradictory-width', kind: 'horizontalDistance', a: 'p0', b: 'p1', value: 125 });
    const values = studioV5ParameterValues(changed, studioV5RootPart(changed));
    const rejected = solveSketch(conflicting, { resolveDimension: value => evaluateStudioV5Expression(value, values) });
    assert.equal(rejected.status, 'inconsistent'); assert(rejected.conflictSets.some(ids => ids.includes('width') && ids.includes('contradictory-width')));
    let rejection;
    assert.throws(() => applyCadTransaction(changed, { transactionId: 'contradiction', label: 'Invalid width', expectedRevision: 0, atomic: true,
      operations: [{ kind: 'sketch.constrained.update', input: { sketchId: 'plate-profile', patch: { constrained: conflicting } } }] }), error => { rejection = { code: error.code, message: error.message }; return error.code === 'SKETCH_INSTANCES_UNSOLVED'; });
    assert.equal(JSON.stringify(prepareStudioV5Project(changed)), before);
    const preserved = await check(changed, 150, 'afterRejectedEdit');
    assert.equal(preserved.exactBrep, validBody.exactBrep);
    report.checks.conflict = { status: rejected.status, conflictSets: rejected.conflictSets, residual: rejected.residual, rejection, activeDocumentUnchanged: true, exactBrepUnchanged: true };
    await writeFile(resolve(dirname(reportPath), 'sketch-resized.mcad'), before + '\n');
    await kernel.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel();
    const reopened = await check(prepareStudioV5Project(JSON.parse(before)), 150, 'freshWorkerReopen');
    assert.equal(reopened.exactBrep, validBody.exactBrep); report.ok = true;
  } catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
  finally { await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
  console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), failure: report.failure?.message }));
  if (!report.ok) process.exitCode = 1;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
