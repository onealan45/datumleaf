import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { extendSketchEntity } from '../src/static/studio-sketch-constraint-edit.js';
import { constrainedLineChain, extendEntityToBoundary, pickSketchExtensionEndpoint, pickSketchExtensionBoundary, trimEntityAt } from '../src/static/studio-sketch-infer.js';
import { constraintSketchToLoops, measureSketchDimension, solveSketch } from '../src/static/studio-sketch-solver.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { prepareStudioV5Project } from '../src/static/studio-project-v5.js';
import { studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { point, lineExtensionSketch, arcExtensionSketch, sketchExtensionProject, blankSketchExtensionProject } from '../tests/fixtures/sketch-extend.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = resolve(root, process.argv[2] || 'reports/sketch-extend/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const near = (actual, expected, label, tolerance = 2e-7) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance, `${label}: ${actual} != ${expected}`);
const report = { schema: 'datumleaf.sketch-extend/v1', ok: false,
  verifier: { path: 'scripts/formcad-sketch-extend.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, node: process.version }, checks: {} };
let kernel;
const input = (entityId = 'target', pointId = 'end', boundaryId = 'boundary') => ({ entityId, pointId, boundaryId });
const baseLine = (from = [0, 0], end = [2, 0]) => ({ entities: [point('a', from, true), point('end', end),
  { id: 'target', kind: 'line', a: 'a', b: 'end' }], constraints: [], blockInstances: [], relations: [] });
function withLineBoundary(sketch, a, b) {
  sketch.entities.push(point('ba', a, true), point('bb', b, true), { id: 'boundary', kind: 'line', a: 'ba', b: 'bb' }); return sketch;
}
function withCircleBoundary(sketch, center, radius) {
  sketch.entities.push(point('bc', center, true), { id: 'boundary', kind: 'circle', center: 'bc', r: radius });
  sketch.constraints.push({ id: 'boundary-radius', kind: 'radius', circle: 'boundary', value: radius }); return sketch;
}
function withArcBoundary(sketch, center, a, b, ccw = true) {
  sketch.entities.push(point('bc', center, true), point('ba', a, true), point('bb', b, true),
    { id: 'boundary', kind: 'arc', center: 'bc', a: 'ba', b: 'bb', ccw }); return sketch;
}
function baseArc(a, end, ccw = true, center = [0, 0]) {
  return { entities: [point('c', center, true), point('a', a, true), point('end', end),
    { id: 'target', kind: 'arc', center: 'c', a: 'a', b: 'end', ccw }], constraints: [], blockInstances: [], relations: [] };
}
function extend(label, sketch, expected, selected = input()) {
  const source = JSON.stringify(sketch), ids = sketch.entities.map(e => e.id), constraints = structuredClone(sketch.constraints);
  const result = extendSketchEntity(sketch, selected);
  assert.equal(JSON.stringify(sketch), source, label + ' mutated source');
  assert.deepEqual(result.sketch.entities.map(e => e.id), ids, label + ' changed identities');
  assert.deepEqual(result.sketch.constraints.slice(0, constraints.length), constraints, label + ' changed constraints');
  assert.equal(result.result.status, 'ok');
  expected.forEach((v, i) => near(result.extension.at[i], v, label + ' endpoint'));
  const solved = result.result.entities.find(e => e.id === selected.pointId);
  expected.forEach((v, i) => near(solved.at[i], v, label + ' solved endpoint'));
  report.checks[label] = { endpoint: result.extension.at, addedConstraint: result.addedConstraint,
    status: result.result.status, residual: result.result.residual, dof: result.result.dof, idsPreserved: true, constraintsPreserved: true, sourceUnchanged: true };
  return result;
}
function reject(label, sketch, code, selected = input()) {
  const source = JSON.stringify(sketch); let rejection;
  assert.throws(() => extendSketchEntity(sketch, selected), error => { rejection = { code: error.code, message: error.message }; return error.code === code; }, label);
  assert.equal(JSON.stringify(sketch), source); report.checks[label] = { rejection, sourceUnchanged: true };
}
async function rebuild(project, label) {
  const built = await kernel.request({ kind: 'rebuild', requestId: label, revision: 1, document: project, projectId: project.projectId, includeExactBrep: true }, 120000);
  assert.deepEqual(built.errors, []); assert.equal(built.bodies.length, 2);
  const volumes = built.bodies.map(b => b.geometry.volume).sort((a, b) => a - b);
  near(volumes[0], 320, label + ' rectangle volume', 1e-6); near(volumes[1], 200 * Math.PI, label + ' semicircle volume', 1e-6);
  for (const body of built.bodies) assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && body.exactBrep && !body.error && !body.lastValid);
  return built.bodies.map(body => ({ volume: body.geometry.volume, bounds: body.geometry.bounds,
    surfaceArea: body.geometry.surfaceArea, brepSha256: sha256(body.exactBrep) })).sort((a, b) => a.volume - b.volume);
}
try {
  let authored = { entities: [], constraints: [], blockInstances: [], relations: [] };
  const appendChain = (points, closed, construction) => {
    const source = JSON.stringify(authored);
    const recipe = constrainedLineChain({ sketch: authored, points, closed, construction, idPrefix: 'sk' + authored.entities.length, snapRadiusMm: 10 / 6 });
    assert(recipe); assert.equal(JSON.stringify(authored), source);
    authored.entities.push(...recipe.entities); authored.constraints.push(...recipe.constraints); return recipe;
  };
  const guideRecipe = appendChain([[10, -4], [10, 12]], false, true), guide = guideRecipe.entities.find(e => e.kind === 'line');
  assert.equal(guideRecipe.entities.length, 3); assert.equal(guide.construction, true);
  const openRecipe = appendChain([[0, 0], [6, 0]], false, false), openLine = openRecipe.entities.find(e => e.kind === 'line');
  assert.equal(openRecipe.entities.filter(e => e.kind === 'line').length, 1);
  assert.equal(constraintSketchToLoops(authored).loops.length, 0);
  const beforeGuide = structuredClone(authored.entities.filter(e => [guide.id, guide.a, guide.b].includes(e.id)));
  const authoredExtension = extendSketchEntity(authored, { entityId: openLine.id, pointId: openLine.b, boundaryId: guide.id });
  authored = authoredExtension.sketch;
  assert.deepEqual(authoredExtension.extension.at, [10, 0]);
  assert.deepEqual(authored.entities.filter(e => [guide.id, guide.a, guide.b].includes(e.id)), beforeGuide);
  appendChain([[10, 0], [10, 8], [0, 8], [0, 0]], false, false);
  const authoredLoops = constraintSketchToLoops(authored);
  assert.equal(authoredLoops.status, 'ok'); assert.equal(authoredLoops.loops.length, 1); assert.equal(authoredLoops.loops[0].segments.length, 4);
  assert(!authoredLoops.loops[0].segments.some(segment => segment.entityId === guide.id));
  const ordinaryClosed = constrainedLineChain({ points: [[0, 0], [10, 0], [10, 8], [0, 8]], snapRadiusMm: 10 / 6 });
  assert.equal(constraintSketchToLoops(ordinaryClosed).loops[0].segments.length, 4);
  assert.equal(constrainedLineChain({ points: [[0, 0]], closed: false }), null);
  assert.equal(constrainedLineChain({ points: [[0, 0], [0, 0]], closed: false }), null);
  report.checks.authoredOpenConstruction = { guideId: guide.id, sourceLineId: openLine.id, endpoint: authoredExtension.extension.at,
    attachment: authoredExtension.addedConstraint, openLineCount: 1, constructionLineCount: 1, closedProfileSegments: 4,
    guideUnchanged: true, guideExcludedFromProfile: true, legacyClosedProfileSegments: 4, degenerateRefused: true };
  const line = extend('lineToEndpoint', lineExtensionSketch(), [10, 0], input('extend-line'));
  const arc = extend('arcToEndpoint', arcExtensionSketch(), [20, 0], input('extend-arc'));
  for (const [label, edited] of [['line', line], ['arc', arc]]) {
    const loops = constraintSketchToLoops(edited.sketch);
    assert.equal(loops.status, 'ok'); assert.equal(loops.loops.length, 1);
    assert.equal(edited.result.dof, 0); report.checks[label + 'ClosedTopology'] = { loops: loops.loops, dof: edited.result.dof };
  }
  near(measureSketchDimension(line.sketch, line.sketch.constraints.find(c => c.id === 'length-reference')), 10, 'reference length');
  near(measureSketchDimension(arc.sketch, arc.sketch.constraints.find(c => c.id === 'radius-reference')), 10, 'reference radius');
  const reverse = withLineBoundary(baseLine([0, 0], [6, 0]), [-5, -2], [-5, 2]);
  delete reverse.entities.find(e => e.id === 'a').fixed; reverse.entities.find(e => e.id === 'end').fixed = true;
  extend('lineStartEndpoint', reverse, [-5, 0], input('target', 'a'));
  extend('slopedLineDirection', withLineBoundary(baseLine([1, 2], [4, 6]), [0, 10], [20, 10]), [7, 10]);
  extend('lineCircleNearestForward', withCircleBoundary(baseLine(), [10, 0], 3), [7, 0]);
  extend('lineCircleTangent', withCircleBoundary(baseLine([0, 3], [2, 3]), [10, 0], 3), [10, 3]);
  extend('lineFiniteArcBoundary', withArcBoundary(baseLine(), [10, 0], [10, -3], [10, 3]), [13, 0]);
  extend('clockwiseArc', withLineBoundary(baseArc([10, 0], [0, -10], false), [-10, -2], [-10, 2]), [-10, 0]);
  const startArc = withLineBoundary(baseArc([0, 10], [-10, 0]), [10, -2], [10, 2]);
  delete startArc.entities.find(e => e.id === 'a').fixed; startArc.entities.find(e => e.id === 'end').fixed = true;
  extend('arcStartEndpoint', startArc, [10, 0], input('target', 'a'));
  const h = Math.sqrt(75);
  extend('arcCircleNearestForward', withCircleBoundary(baseArc([10, 0], [h, 5]), [-10, 0], 10), [-5, h]);
  extend('arcFiniteArcBoundary', withArcBoundary(baseArc([10, 0], [h, 5]), [-10, 0], [-10, 10], [0, 0]), [-5, -h]);
  reject('finiteLineMiss', withLineBoundary(baseLine(), [10, 2], [10, 4]), 'SKETCH_EXTEND_NO_INTERSECTION');
  reject('backwardIntersection', withLineBoundary(baseLine(), [-1, -2], [-1, 2]), 'SKETCH_EXTEND_NO_INTERSECTION');
  reject('fullCircleRefused', withLineBoundary(baseArc([10, 0], [0, 10]), [10, -2], [10, 2]), 'SKETCH_EXTEND_NO_INTERSECTION');
  reject('coincidentLineRefused', withLineBoundary(baseLine(), [4, 0], [8, 0]), 'SKETCH_EXTEND_AMBIGUOUS_BOUNDARY');
  reject('coincidentCircleRefused', withCircleBoundary(baseArc([10, 0], [0, 10]), [0, 0], 10), 'SKETCH_EXTEND_AMBIGUOUS_BOUNDARY');
  const fixed = lineExtensionSketch(); fixed.entities.find(e => e.id === 'end').fixed = true;
  reject('fixedEndpointRefused', fixed, 'SKETCH_EXTEND_FIXED_ENDPOINT', input('extend-line'));
  const shared = lineExtensionSketch(); shared.entities.push(point('shared-end', [6, 2]), { id: 'shared-line', kind: 'line', a: 'end', b: 'shared-end' });
  reject('sharedEndpointRefused', shared, 'SKETCH_EXTEND_SHARED_ENDPOINT', input('extend-line'));
  const dimensioned = lineExtensionSketch(); dimensioned.constraints.push({ id: 'driving-length', kind: 'length', line: 'extend-line', value: 6 });
  reject('drivingDimensionPreserved', dimensioned, 'SKETCH_EXTEND_CONSTRAINT_CONFLICT', input('extend-line'));
  const drift = withLineBoundary(baseLine(), [10, -2], [10, 2]);
  drift.entities.filter(e => e.id === 'ba' || e.id === 'bb').forEach(e => delete e.fixed);
  drift.constraints.push({ id: 'target-length', kind: 'length', line: 'target', value: 2 }, { id: 'target-horizontal', kind: 'horizontal', line: 'target' }, { id: 'boundary-vertical', kind: 'vertical', line: 'boundary' });
  const naive = structuredClone(drift); naive.entities.find(e => e.id === 'end').at = [10, 0];
  naive.constraints.push({ kind: 'pointOnLine', point: 'end', line: 'boundary' });
  const naiveSolved = solveSketch(naive); assert.equal(naiveSolved.status, 'ok');
  near(naiveSolved.entities.find(e => e.id === 'ba').at[0], 2, 'naive solver moves the boundary');
  reject('solvableBoundaryDriftRefused', drift, 'SKETCH_EXTEND_CONSTRAINT_CONFLICT');
  report.checks.solvableBoundaryDriftRefused.naiveSolvedStatus = naiveSolved.status;
  report.checks.solvableBoundaryDriftRefused.naiveBoundaryX = naiveSolved.entities.find(e => e.id === 'ba').at[0];
  const related = lineExtensionSketch(); related.relations.push({ id: 'reuse-end', kind: 'coincident', a: { entityId: 'end' }, b: { instanceId: 'placed', memberId: 'point' } });
  reject('placementRelationRefused', related, 'SKETCH_EXTEND_RELATION_CONFLICT', input('extend-line'));
  const metadata = lineExtensionSketch(); metadata.blockInstances.push({ id: 'untouched', definitionId: 'fixture-block', transform: { translation: [50, 60], angleDeg: 12 }, fixed: true });
  metadata.relations.push({ id: 'untouched-relation', kind: 'coincident', a: { entityId: 'a' }, b: { instanceId: 'untouched', memberId: 'origin' } });
  const preserved = extend('unrelatedReuseMetadata', metadata, [10, 0], input('extend-line'));
  assert.deepEqual(preserved.sketch.blockInstances, metadata.blockInstances); assert.deepEqual(preserved.sketch.relations, metadata.relations);
  assert.notEqual(preserved.sketch.blockInstances, metadata.blockInstances);
  const picks = lineExtensionSketch().entities;
  assert.equal(pickSketchExtensionEndpoint({ entities: picks, at: [6, 0], snapRadius: 0.5 }).status, 'ok');
  assert.equal(pickSketchExtensionEndpoint({ entities: picks, at: [0, 0], snapRadius: 0.5 }).status, 'ambiguous');
  assert.equal(pickSketchExtensionBoundary({ entities: picks, at: [10, 8], snapRadius: 0.5 }).status, 'ambiguous');
  assert.equal(pickSketchExtensionBoundary({ entities: picks, at: [10, 4], snapRadius: 0.5 }).entityId, 'boundary');
  assert.equal(pickSketchExtensionBoundary({ entities: [...picks].reverse(), at: [10, 8], snapRadius: 0.5 }).status, 'ambiguous');
  report.checks.uniquePicking = { endpointTieRefused: true, boundaryTieRefused: true, orderIndependent: true, explicitBoundarySelected: true };
  assert.throws(() => extendEntityToBoundary({ sketch: withCircleBoundary(baseLine(), [10, 0], 3), ...input('boundary') }), error => error.code === 'SKETCH_EXTEND_TARGET_UNSUPPORTED');
  const trim = trimEntityAt({ sketch: withLineBoundary(baseLine([-5, 0], [5, 0]), [0, -2], [0, 2]), entityId: 'target', at: [3, 0] });
  const target = trim.entities.find(e => e.id === 'target'), endpoint = trim.entities.find(e => e.id === target.b);
  assert.deepEqual(endpoint.at, [0, 0]); report.checks.trimUnchanged = { endpoint: endpoint.at, finiteIntersectionSemantics: true };

  const project = applyCadTransaction(sketchExtensionProject(), { transactionId: 'extend-and-extrude', label: 'Extend open profiles and create exact solids', expectedRevision: 0, atomic: true,
    operations: [
      { kind: 'sketch.constrained.update', input: { sketchId: 'line-profile', patch: { constrained: line.sketch } } },
      { kind: 'sketch.constrained.update', input: { sketchId: 'arc-profile', patch: { constrained: arc.sketch } } },
      { kind: 'feature.extrude', input: { id: 'line-extrude', name: 'Extended rectangle', sketchId: 'line-profile', height: 4, resultPolicy: { kind: 'new-body', bodyName: 'Rectangle' } } },
      { kind: 'feature.extrude', input: { id: 'arc-extrude', name: 'Extended semicircle', sketchId: 'arc-profile', height: 4, resultPolicy: { kind: 'new-body', bodyName: 'Semicircle' } } },
    ] }).project;
  kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel();
  const authoredProject = applyCadTransaction(blankSketchExtensionProject(), { transactionId: 'authored-construction-profile', label: 'Open construction and line extension', expectedRevision: 0, atomic: true,
    operations: [
      { kind: 'sketch.constrained.create', input: { id: 'authored-profile', name: 'Authored construction and profile', plane: 'XY', z: 0, constrained: authored } },
      { kind: 'feature.extrude', input: { id: 'authored-extrude', name: 'Authored rectangle', sketchId: 'authored-profile', height: 4, resultPolicy: { kind: 'new-body', bodyName: 'Authored rectangle' } } },
    ] }).project;
  const authoredBuilt = await kernel.request({ kind: 'rebuild', requestId: 'authored-guide-excluded', revision: 1,
    projectId: authoredProject.projectId, document: authoredProject, includeExactBrep: true }, 120000);
  assert.deepEqual(authoredBuilt.errors, []); assert.equal(authoredBuilt.bodies.length, 1);
  const authoredBody = authoredBuilt.bodies[0]; assert(authoredBody.geometry.valid && authoredBody.geometry.brepValid && !authoredBody.error && !authoredBody.lastValid);
  near(authoredBody.geometry.volume, 320, 'Construction guide excluded from solid', 1e-6);
  assert.deepEqual(authoredBody.geometry.bounds, [[0, 0, 0], [10, 8, 4]]);
  report.checks.authoredConstructionNative = { geometry: authoredBody.geometry, brepSha256: sha256(authoredBody.exactBrep), sourceSketch: authored };
  const bodies = await rebuild(project, 'extended-native');
  near(bodies[0].surfaceArea, 304, 'rectangle surface area', 1e-6); near(bodies[1].surfaceArea, 140 * Math.PI + 80, 'semicircle surface area', 1e-6);
  report.checks.exactNativeSolids = { bodies, rectangleVolume: 320, semicircleVolume: 200 * Math.PI, documentHash: studioV5CanonicalHash(project) };
  const saved = JSON.stringify(prepareStudioV5Project(project));
  await writeFile(resolve(dirname(reportPath), 'extended-profiles.mcad'), saved + '\n');
  await kernel.dispose(); kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel();
  const reopened = prepareStudioV5Project(JSON.parse(saved));
  assert.equal(studioV5CanonicalHash(reopened), studioV5CanonicalHash(project));
  const freshBodies = await rebuild(reopened, 'fresh-worker-extended'); assert.deepEqual(freshBodies, bodies);
  report.checks.freshWorkerReopen = { documentHash: studioV5CanonicalHash(reopened), exactGeometryUnchanged: true, projectSha256: sha256(saved + '\n') };
  report.ok = true;
} catch (error) { report.failure = { message: String(error), code: error?.code, stack: error?.stack }; }
finally { await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
