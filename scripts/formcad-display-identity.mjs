import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createG7AutomationPlan, applyG7Operations, G7_AUTOMATION_IDS as ids } from '../tests/fixtures/g7-automation.mjs';
import { studioV5TranslationMatrix } from '../src/static/studio-v5-assembly.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = resolve(root, 'src/static/vendor');
globalThis.require = createRequire(import.meta.url);
globalThis.__dirname = vendor;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const output = resolve(root, process.argv[2] || 'reports/topology-display-identity/report.json');
await mkdir(dirname(output), { recursive: true });
const report = { schema: 'datumleaf.topology-display-identity/v1', ok: false, checks: {},
  verifier: { path: 'scripts/formcad-display-identity.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, node: process.version },
  sources: await Promise.all(['src/static/studio-kernel.worker.js', 'src/static/vendor/replicad.module.js',
    'src/static/vendor/replicad_single.wasm', 'tests/fixtures/g7-automation.mjs'].map(async (path) => ({ path, sha256: digest(await readFile(resolve(root, path))) }))) };
let kernel;
function exactSubshapes(oc, shape, kind) {
  const explorer = new oc.TopExp_Explorer_2(shape.wrapped, oc.TopAbs_ShapeEnum['TopAbs_' + kind], oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  const result = [];
  try {
    while (explorer.More()) {
      const item = explorer.Current();
      if (result.some((other) => other.IsSame(item))) item.delete();
      else result.push(item);
      explorer.Next();
    }
    return result;
  } catch (error) { for (const item of result) item.delete(); throw error; }
  finally { explorer.delete(); }
}
function idResolver(exact) {
  return (wrapped) => {
    const matches = exact.map((shape, index) => ({ shape, index })).filter(({ shape }) => shape.IsSame(wrapped.wrapped));
    assert.equal(matches.length, 1, 'A mesh group must resolve through native IsSame to exactly one source.');
    return matches[0].index + 1;
  };
}
async function fresh() {
  await kernel?.dispose();
  kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') });
  await kernel.waitForKernel();
}
let requestId = 0;
async function request(document, extra = {}) {
  return kernel.request({ kind: 'rebuild', requestId: 'display-identity-' + ++requestId,
    projectId: document.projectId, revision: requestId, document, includeExactBrep: true, ...extra }, 180_000);
}
function sourceEvidence(result, expectedBodies) {
  assert.deepEqual(result.errors, []); assert.equal(result.bodies.length, expectedBodies);
  const sources = new Map();
  for (const body of result.bodies) {
    assert(body.geometry?.valid && body.geometry.brepValid && !body.error && !body.lastValid);
    if (!body.mesh) continue;
    const mesh = body.mesh, counts = mesh.topologyCounts;
    assert(counts.faces > 0 && counts.namedFaces === counts.faces);
    assert(counts.edges > 0 && counts.namedEdges === counts.edges);
    assert(counts.vertices > 0 && counts.namedVertices === counts.vertices);
    assert.deepEqual(mesh.topologyDiagnostics, []);
    assert.equal(new Set(mesh.topologyFaces.map((face) => face.faceId)).size, counts.faces);
    assert.equal(new Set(mesh.topologyFaces.map((face) => face.name)).size, counts.faces);
    assert.equal(new Set(mesh.edges.map((edge) => edge.name)).size, counts.edges);
    assert(body.exactBrep);
    sources.set(body.sourceKey, { brepSha256: digest(body.exactBrep), faces: counts.faces, edges: counts.edges, vertices: counts.vertices,
      faceNames: mesh.topologyFaces.map((face) => face.name).sort(), edgeNames: mesh.edges.map((edge) => edge.name).sort(),
      vertexNames: mesh.topologyVertices.map((vertex) => vertex.name).sort() });
  }
  for (const body of result.bodies) assert(sources.has(body.sourceKey), body.bodyId + ' has no exact rendered source');
  return sources;
}
try {
  const rc = await import(pathToFileURL(resolve(vendor, 'replicad.module.js')).href);
  const factory = await import(pathToFileURL(resolve(vendor, 'replicad-oc.module.js')).href);
  const oc = await factory.default({ locateFile: () => resolve(vendor, 'replicad_single.wasm') }); rc.setOC(oc);
  const shape = rc.makeBox([0, 0, 0], [10, 20, 30]);
  const otherSolids = [rc.makeBox([20, 0, 0], [30, 20, 30]), rc.makeBox([40, 0, 0], [50, 20, 30])];
  const rawCompound = new oc.TopoDS_Compound(), builder = new oc.TopoDS_Builder();
  let compound;
  try {
    builder.MakeCompound(rawCompound);
    for (const solid of [shape, ...otherSolids]) builder.Add(rawCompound, solid.wrapped);
    compound = rc.cast(rawCompound);
  } finally { rawCompound.delete(); builder.delete(); }
  const expectedMesh = shape.mesh(), expectedEdges = shape.meshEdges();
  const faces = exactSubshapes(oc, shape, 'FACE'), edges = exactSubshapes(oc, shape, 'EDGE');
  const originalHash = oc.TopoDS_Shape.prototype.HashCode;
  try {
    assert.equal(faces.length, 6); assert.equal(edges.length, 12);
    oc.TopoDS_Shape.prototype.HashCode = () => 7;
    assert(faces.every((face) => face.HashCode(2147483647) === 7));
    const listedFaces = shape.faces, listedEdges = shape.edges;
    try { assert.equal(listedFaces.length, 6); assert.equal(listedEdges.length, 12); }
    finally { for (const entry of [...listedFaces, ...listedEdges]) entry.delete(); }
    const listedSolids = compound._listTopo('solid');
    try { assert.equal(listedSolids.length, 3, 'Hash collisions must not drop exact compound solids.'); }
    finally { for (const entry of listedSolids) entry.delete(); }
    const mesh = shape.mesh({ getFaceId: idResolver(faces) });
    const edgeMesh = shape.meshEdges({ getEdgeId: idResolver(edges) });
    assert.equal(new Set(mesh.faceGroups.map((group) => group.faceId)).size, 6);
    assert.equal(new Set(edgeMesh.edgeGroups.map((group) => group.edgeId)).size, 12);
    for (const key of ['vertices', 'normals', 'triangles']) assert.deepEqual(mesh[key], expectedMesh[key]);
    assert.deepEqual(edgeMesh.lines, expectedEdges.lines);
    report.checks.nativeHashCollision = { reportedHash: 7, distinctCompoundSolids: 3, distinctExactFaces: 6, distinctExactEdges: 12,
      completeFaceGroups: 6, completeEdgeGroups: 12, sameVerticesNormalsTrianglesAndLines: true,
      mapping: 'native IsSame; display IDs carry no persistent naming authority' };
  } finally {
    oc.TopoDS_Shape.prototype.HashCode = originalHash;
    for (const item of [...faces, ...edges]) item.delete();
    compound.delete(); for (const solid of otherSolids) solid.delete();
    shape.delete();
  }

  const plan = createG7AutomationPlan();
  const moved = applyG7Operations(plan.project, [{ kind: 'assembly.drag', input: {
    occurrenceId: ids.carriage + '-occ', targetTransform: studioV5TranslationMatrix([400, 200, 748]),
  } }], 'display-identity-first-motion');
  await fresh(); const before = await request(plan.project); const expectedSources = sourceEvidence(before, 32);
  await fresh(); const after = await request(moved); const actualSources = sourceEvidence(after, 32);
  assert.deepEqual(actualSources, expectedSources, 'A rigid carriage move must preserve exact source BReps and all persistent names.');
  for (const body of after.bodies) {
    const original = before.bodies.find((entry) => entry.bodyId === body.bodyId); assert(original);
    assert(Math.abs(body.geometry.volume - original.geometry.volume) < 1e-6);
  }
  const rail = [...actualSources.entries()].filter(([key]) => key.startsWith(ids.rail + ':'));
  assert.equal(rail.length, 1); assert.equal(rail[0][1].faces, 35); assert.equal(rail[0][1].edges, 78); assert.equal(rail[0][1].vertices, 52);
  report.checks.g7FirstMotion = { coldWorkers: 2, bodies: 32, sourceCount: actualSources.size,
    exactSourceBrepsAndPersistentNamesEqual: true, sourceVolumeToleranceMm3: 1e-6,
    beforeDocumentSha256: digest(JSON.stringify(plan.project)), movedDocumentSha256: digest(JSON.stringify(moved)),
    rail: { faces: 35, edges: 78, vertices: 52 } };

  const part = JSON.parse(await readFile(resolve(root, 'tests/cad-corpus/boolean-cut.partmode.json'), 'utf8'));
  const bodyId = part.partDefinitions[0].bodies[0].id;
  await fresh(); await request(part);
  for (const topologyKind of ['face', 'edge']) {
    const failed = await request(part, { testOnlyTopologyDisplayHashCollision: { bodyId, topologyKind } });
    const body = failed.bodies.find((entry) => entry.bodyId === bodyId); assert(body);
    assert.equal(body.error?.code, 'TOPOLOGY_DISPLAY_HASH_AMBIGUOUS');
    assert.equal(body.error?.stage, 'serialization');
    assert(body.error.diagnostics.some((diagnostic) => diagnostic.code === 'TOPOLOGY_DISPLAY_HASH_AMBIGUOUS'));
    assert(!body.mesh && !body.exactBrep && !body.geometry && !body.lastValid, 'Ambiguous display correlation must publish no geometry.');
    const recovered = await request(part); assert.deepEqual(recovered.errors, []);
    assert(recovered.bodies.find((entry) => entry.bodyId === bodyId)?.geometry?.valid);
  }
  report.checks.ambiguousDisplayIdsRejected = { faces: true, edges: true, noGeometryPublished: true, diagnosticsPreserved: true, recoveryRevalidated: true };
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error.stack, details: error.details }; }
finally { await kernel?.dispose(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify(report)); if (!report.ok) process.exitCode = 1;
