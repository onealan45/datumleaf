import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { createEmptyStudioV5PartProject, prepareStudioV5Project } from '../src/static/studio-project-v5.js';
import { studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { extendSketchEntity } from '../src/static/studio-sketch-constraint-edit.js';
import { createStudioTopoNaming } from '../src/static/studio-topo-naming.js';
import { arcExtensionSketch } from '../tests/fixtures/sketch-extend.mjs';

const root = resolve(import.meta.dirname, '..');
const reportPath = resolve(root, process.argv[2] || 'reports/profile-endpoint-naming/report.json');
const directory = dirname(reportPath);
await mkdir(directory, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sourcePaths = ['scripts/formcad-profile-endpoint-naming.mjs', 'tests/fixtures/sketch-extend.mjs',
  'src/static/studio-kernel.worker.js', 'src/static/studio-topo-naming.js', 'src/static/studio-sketch-instances.js',
  'src/static/studio-sketch-solver.js', 'src/static/studio-sketch-constraint-edit.js'];
const report = { schema: 'datumleaf.profile-endpoint-naming/v1', ok: false,
  scope: 'F03/T03 authored endpoints disambiguate an exact semicircle extrusion; names survive upstream edits and a fresh-worker saved reopen. No browser or performance claim.',
  verifier: { path: sourcePaths[0], sha256: hash(await readFile(import.meta.filename)) },
  environment: { platform: process.platform, node: process.version },
  sources: await Promise.all(sourcePaths.map(async path => ({ path, sha256: hash(await readFile(resolve(root, path))) }))),
  checks: {}, cases: [] };
const close = (actual, expected, label, tolerance = 1e-6) =>
  assert(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance, `${label}: ${actual} != ${expected}`);
const baseEdge = 'E(Farc-extrude:side:boundary|Farc-extrude:side:extend-arc)';
const endpointName = ids => baseEdge + ':point:arc-profile/' + [...ids].sort().map(encodeURIComponent).join('+');
const closedSketch = extendSketchEntity(arcExtensionSketch(), { entityId: 'extend-arc', pointId: 'end', boundaryId: 'boundary' }).sketch;
let kernel, revision = 0;
function apply(project, operations) {
  return applyCadTransaction(project, { transactionId: 'endpoint-naming-' + ++revision,
    expectedRevision: 0, label: 'Exact endpoint naming regression', atomic: true, operations }).project;
}
function projectFor(sketch, height) {
  return apply(createEmptyStudioV5PartProject({ projectId: 'profile-endpoint-naming', name: 'Exact semicircle endpoint provenance', units: 'mm' }), [
    { kind: 'sketch.constrained.create', input: { id: 'arc-profile', name: 'Semicircle', plane: 'XY', z: 0, constrained: sketch } },
    { kind: 'feature.extrude', input: { id: 'arc-extrude', name: 'Semicircle extrusion', sketchId: 'arc-profile', height,
      resultPolicy: { kind: 'new-body', bodyName: 'Semicircle' } } },
  ]);
}
function editedSketch(radius, rotated = false) {
  const sketch = structuredClone(closedSketch);
  for (const point of sketch.entities.filter(entity => entity.kind === 'point')) {
    const sign = rotated ? -1 : 1;
    point.at = [30 + (point.at[0] - 30) * radius / 10 * sign, point.at[1] * radius / 10 * sign];
  }
  return sketch;
}
const topologyNames = body => ({ faces: body.mesh.topologyFaces.map(entry => entry.name).sort(),
  edges: body.mesh.edges.map(entry => entry.name).sort(), vertices: body.mesh.topologyVertices.map(entry => entry.name).sort() });
async function rebuild(label, project, { radius = 10, height = 4, rotated = false, alias = false } = {}) {
  const result = await kernel.request({ kind: 'rebuild', requestId: label + '-' + ++revision, revision,
    projectId: project.projectId, document: project, includeExactBrep: true }, 60000);
  assert.deepEqual(result.errors, [], label);
  assert.equal(result.bodies.length, 1);
  const body = result.bodies[0], counts = body.mesh.topologyCounts;
  assert(!body.error && !body.lastValid && body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1);
  assert.equal(typeof body.exactBrep, 'string'); assert(body.exactBrep.length > 100);
  close(body.geometry.volume, Math.PI * radius * radius * height / 2, label + ' analytic volume');
  close(body.geometry.surfaceArea, Math.PI * radius * radius + (Math.PI + 2) * radius * height, label + ' analytic area');
  for (const [kind, expected] of [['faces', 4], ['edges', 6], ['vertices', 4]]) {
    assert.equal(counts[kind], expected); assert.equal(counts['named' + kind[0].toUpperCase() + kind.slice(1)], expected);
  }
  assert.deepEqual(body.mesh.topologyDiagnostics, []);
  const names = topologyNames(body);
  for (const values of Object.values(names)) assert.equal(new Set(values).size, values.length);
  const endpointEdges = body.mesh.edges.filter(edge => edge.name.startsWith(baseEdge + ':point:'));
  assert.equal(endpointEdges.length, 2);
  const namedEndpoints = [[['a'], 30 + (rotated ? -radius : radius)],
    [['corner', 'end', ...(alias ? ['seam-alias'] : [])], 30 + (rotated ? radius : -radius)]];
  for (const [ids, x] of namedEndpoints) {
    const name = endpointName(ids), edge = endpointEdges.find(entry => entry.name === name);
    assert(edge, label + ' lost authored endpoint name ' + name);
    assert.equal(edge.sig.curveType, 'LINE'); close(edge.sig.l, height, label + ' swept edge length');
    [x, 0, height / 2].forEach((value, axis) => close(edge.sig.p[axis], value, label + ' named edge position'));
    const vertices = body.mesh.topologyVertices.filter(vertex => vertex.name.includes(name)).sort((left, right) => left.sig.p[2] - right.sig.p[2]);
    assert.equal(vertices.length, 2);
    for (let cap = 0; cap < 2; cap++) [x, 0, cap * height].forEach((value, axis) =>
      close(vertices[cap].sig.p[axis], value, label + ' named endpoint position'));
  }
  report.cases.push({ label, radius, height, rotated, alias, volumeMm3: body.geometry.volume,
    surfaceAreaMm2: body.geometry.surfaceArea, counts, names,
    endpointEdges: endpointEdges.map(edge => ({ name: edge.name, signature: edge.sig })),
    documentHash: studioV5CanonicalHash(project), brepSha256: hash(body.exactBrep), validSingleSolid: true });
  return body;
}
async function restart() { await kernel?.dispose(); kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel(); }

try {
  await restart();
  const initialProject = projectFor(closedSketch, 4), initial = await rebuild('initial', initialProject);
  await writeFile(resolve(directory, 'semicircle.brep'), initial.exactBrep);
  const editedProject = projectFor(editedSketch(15), 7), edited = await rebuild('radiusAndHeightEdit', editedProject, { radius: 15, height: 7 });
  assert.deepEqual(topologyNames(edited), topologyNames(initial));
  const rotatedSketch = editedSketch(15, true), rotatedProject = projectFor(rotatedSketch, 7);
  const rotated = await rebuild('rotatedHalfTurn', rotatedProject, { radius: 15, height: 7, rotated: true });
  assert.deepEqual(topologyNames(rotated), topologyNames(initial), 'Changing geometric order must not exchange endpoint identity.');
  const reordered = structuredClone(rotatedSketch); reordered.entities.reverse(); reordered.constraints.reverse();
  const reorderedProject = projectFor(reordered, 7);
  const reorderedBody = await rebuild('reorderedEntitiesAndConstraints', reorderedProject, { radius: 15, height: 7, rotated: true });
  assert.deepEqual(topologyNames(reorderedBody), topologyNames(initial));
  const cached = await rebuild('unchangedCachedRebuild', reorderedProject, { radius: 15, height: 7, rotated: true });
  assert.equal(cached.exactBrep, reorderedBody.exactBrep); assert.deepEqual(topologyNames(cached), topologyNames(initial));
  report.checks.upstreamIdentity = { radius: [10, 15], height: [4, 7], halfTurnSwapsSpatialOrder: true,
    entityAndConstraintOrderIndependent: true, cachedNamesPreserved: true, allFaceEdgeVertexNamesStable: true };

  const aliased = structuredClone(rotatedSketch);
  aliased.entities.push({ id: 'seam-alias', kind: 'point', at: [45, 0] });
  aliased.constraints.push({ id: 'seam-alias-coincidence', kind: 'coincident', a: 'seam-alias', b: 'end' });
  const aliasBody = await rebuild('transitiveCoincidentAlias', projectFor(aliased, 7), { radius: 15, height: 7, rotated: true, alias: true });
  const permuted = structuredClone(aliased); permuted.entities.reverse(); permuted.constraints.reverse();
  for (const constraint of permuted.constraints) if (constraint.kind === 'coincident') [constraint.a, constraint.b] = [constraint.b, constraint.a];
  const permutedProject = projectFor(permuted, 7);
  const permutedBody = await rebuild('permutedCoincidentAliases', permutedProject, { radius: 15, height: 7, rotated: true, alias: true });
  assert.deepEqual(topologyNames(permutedBody), topologyNames(aliasBody));
  report.checks.coincidentAliases = { transitiveOriginalIds: ['corner', 'end', 'seam-alias'],
    constraintOrderIndependent: true, relationDirectionIndependent: true, namesStable: true };

  const savedPath = resolve(directory, 'semicircle.mcad');
  await writeFile(savedPath, JSON.stringify(prepareStudioV5Project(permutedProject)) + '\n');
  await restart();
  const saved = await readFile(savedPath, 'utf8'), reopened = prepareStudioV5Project(JSON.parse(saved));
  assert.equal(studioV5CanonicalHash(reopened), studioV5CanonicalHash(permutedProject));
  const fresh = await rebuild('freshWorkerSavedReopen', reopened, { radius: 15, height: 7, rotated: true, alias: true });
  assert.equal(fresh.exactBrep, permutedBody.exactBrep); assert.deepEqual(topologyNames(fresh), topologyNames(aliasBody));
  await writeFile(resolve(directory, 'reopened-semicircle.brep'), fresh.exactBrep);
  report.checks.savedReopen = { freshWorker: true, actualSavedFileRead: true, sourceSha256: hash(saved),
    exactBrepUnchanged: true, everyPersistentNameUnchanged: true };
  await kernel.dispose(); kernel = null;

  // Native negative controls use the accepted BREP with deliberately absent or
  // false construction provenance. The generic incidence oracle must still
  // refuse the two distinct edges sharing one face pair.
  const vendor = resolve(root, 'src/static/vendor');
  globalThis.require = createRequire(import.meta.url); globalThis.__dirname = vendor;
  const rc = await import('../src/static/vendor/replicad.module.js');
  const { default: initialize } = await import('../src/static/vendor/replicad-oc.module.js');
  const oc = await initialize({ locateFile: () => resolve(vendor, 'replicad_single.wasm') }); rc.setOC(oc);
  const naming = createStudioTopoNaming(rc), shape = rc.deserializeShape(initial.exactBrep);
  const profileSource = { sketchId: 'arc-profile', entities: structuredClone(closedSketch.entities), constraints: structuredClone(closedSketch.constraints) };
  const context = { featureId: 'arc-extrude', entities: [
    { kind: 'line', id: 'boundary', a2: [20, 0], b2: [40, 0] },
    { kind: 'arc', id: 'extend-arc', center2: [30, 0], radius: 10 },
  ], toWorld: point => [point[0], point[1], 0], sweepDirection: [0, 0, 1], capOffsets: [0, 4] };
  const control = (label, source, expectedPass) => {
    const names = naming.creationNamesForSweep(shape, { ...context, ...(source ? { profileSource: source } : {}) });
    let serialized;
    try {
      serialized = naming.serializationNames(shape, names);
      if (expectedPass) {
        assert.deepEqual(serialized.diagnostics, []); assert.equal(serialized.edgeTable.length, 6);
        assert.deepEqual(serialized.edgeTable.map(edge => edge.name).sort(), topologyNames(initial).edges);
      } else {
        assert.equal(names.explicitEdgeTable, undefined);
        assert.equal(serialized.edgeTable.length, 4);
        assert(serialized.diagnostics.some(entry => entry.code === 'TOPOLOGY_NAMING_AMBIGUOUS_SUFFIX'
          && entry.persistentBaseName === baseEdge && entry.candidateCount === 2));
      }
      report.checks[label] = { namedEdges: serialized.edgeTable.length, diagnostics: structuredClone(serialized.diagnostics),
        ...(expectedPass ? { originalPersistentNamesPreserved: true } : { ambiguousCandidatesRefused: true }) };
    } finally { serialized?.dispose(); naming.disposeTable(names); }
  };
  try {
    const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false);
    try { assert(analyzer.IsValid_2()); } finally { analyzer.delete(); }
    close(rc.measureVolume(shape), 200 * Math.PI, 'Independent BREP reader volume');
    report.checks.independentBrepReader = { valid: true, analyticVolumeMm3: 200 * Math.PI, brepSha256: hash(initial.exactBrep) };
    control('missingProvenanceRefused', null, false);
    control('missingCoincidenceRefused', { ...profileSource, constraints: [] }, false);
    const falseSource = structuredClone(profileSource);
    for (const point of falseSource.entities.filter(entity => ['corner', 'end'].includes(entity.id))) point.at = [25, 0];
    control('wrongEndpointProvenanceRefused', falseSource, false);
    const originalHash = oc.TopoDS_Shape.prototype.HashCode;
    try {
      oc.TopoDS_Shape.prototype.HashCode = () => 7;
      control('nativeHashCollision', profileSource, true);
    } finally { oc.TopoDS_Shape.prototype.HashCode = originalHash; }
  } finally { shape.delete(); }
  report.ok = true;
} catch (error) { report.failure = { message: String(error), code: error?.code, stack: error?.stack }; }
finally { await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, cases: report.cases.map(entry => entry.label), checks: Object.keys(report.checks), failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
