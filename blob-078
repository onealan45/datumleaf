// Exercise the production worker on a geometry-only STEP made by native
// CadQuery. All geometry oracles are analytic; mesh coordinates are not used.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import * as projects from '../src/static/studio-project-v5.js';
import * as runtime from '../src/static/studio-v5-runtime-document.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { createStudioAnalyticMateSignature } from '../src/static/studio-analytic-mate-reference.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--report', '--python'].includes(key) && process.argv[index + 1], 'Use --report PATH and optional --python EXECUTABLE for native CadQuery readback');
  options[key.slice(2)] = process.argv[index + 1];
}
const reportPath = resolve(root, options.report || 'reports/formcad-external-direct-edit/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const fixturePath = resolve(root, 'tests/fixtures/external-boss-plate.step');
const fixture = await readFile(fixturePath);
const fixtureSha256 = createHash('sha256').update(fixture).digest('hex');
assert.equal(fixtureSha256, 'c3db925d566ce3d8b28c70755ae731d0260478885ae933998bbd01fdea6d5027');
const report = {
  schema: 'formcad.external-direct-edit/v1', ok: false, startedAt: new Date().toISOString(),
  fixture: { path: fixturePath, bytes: fixture.length, sha256: fixtureSha256,
    generator: 'CadQuery 2.7.0 / native OCP 7.8.1.1', history: 'geometry-only STEP' },
  environment: { platform: process.platform, node: process.version, nativeCadQueryRequested: Boolean(options.python) },
  checks: {},
  limitations: [
    'This is a production-kernel/API workflow test, not a browser pointer interaction test.',
    'CadQuery and the product both derive from OCCT; this is not a different-vendor reader certification.',
    'Cylindrical face push/pull is unsupported and is tested as an explicit refusal. Hole enlargement below is an added cylindrical cut, not a direct radius-face edit.',
    'Face rotation, general multi-face delete/heal and arbitrary imported-part topology are not certified by this case.',
    'The added cuts are through-all. An exploratory coplanar blind-cut variant was refused with TOPOLOGY_NAMING_AMBIGUOUS_SUFFIX; it is not claimed as supported by this passing case.',
  ],
};
const tolerance = 2e-5;
const close = (actual, expected, label) => assert(Number.isFinite(actual)
  && Math.abs(actual - expected) <= tolerance, `${label}: ${actual} differs from ${expected}`);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const baseVolume = 100 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8 + 20 * 16 * 4;
let serial = 0, kernel, exactReader;

function reopen(project) {
  const saved = JSON.stringify(projects.prepareStudioV5Project(project));
  const reopened = projects.parseStudioV5Project(saved);
  assert.equal(JSON.stringify(reopened), saved, 'Canonical save/reopen preserves the complete project');
  return reopened;
}
function apply(source, label, input) {
  const before = JSON.stringify(source);
  const result = applyCadTransaction(source, {
    transactionId: `external-edit-${++serial}`, label, expectedRevision: 0, atomic: true,
    operations: [{ kind: 'directEdit.create', input }],
  });
  assert.equal(JSON.stringify(source), before, 'Typed transaction must not mutate its source');
  return reopen(result.project);
}
async function rebuild(project, label) {
  return kernel.request({ kind: 'rebuild', requestId: `external-rebuild-${++serial}-${label}`,
    projectId: project.projectId, revision: serial, document: project, includeExactBrep: true }, 180_000);
}
async function exact(project, label, expectedVolume, expectedBounds) {
  const result = await rebuild(project, label);
  assert.equal(result.kind, 'rebuild-result');
  assert.equal(result.effectiveDocumentHash, runtime.studioV5CanonicalHash(project));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.bodies.length, 1);
  const body = result.bodies[0];
  assert(!body.error && !body.lastValid);
  assert.equal(body.geometry?.valid, true);
  assert.equal(body.geometry?.brepValid, true);
  assert.equal(body.geometry?.solidCount, 1);
  assert.equal(body.geometry?.shellCount, 1);
  assert(typeof body.exactBrep === 'string' && body.exactBrep.length > 100);
  close(body.geometry.volume, expectedVolume, `${label} exact material volume`);
  body.geometry.bounds.flat().forEach((value, index) => close(value, expectedBounds.flat()[index], `${label} exact bound ${index}`));
  const counts = body.mesh.topologyCounts;
  assert(counts.faces > 0 && counts.faces === counts.namedFaces && counts.faces === body.geometry.faceCount);
  assert(counts.edges > 0 && counts.edges === counts.namedEdges && counts.edges === body.geometry.edgeCount);
  assert(counts.vertices > 0 && counts.vertices === counts.namedVertices && counts.vertices === body.geometry.vertexCount);
  assert(!body.mesh.topologyDiagnostics.some(entry => entry.severity === 'error'));
  report.checks[label] = { volumeMm3: body.geometry.volume, expectedVolumeMm3: expectedVolume,
    boundsMm: body.geometry.bounds, topology: counts, validSingleSolid: true, brepSha256: digest(body.exactBrep) };
  return body;
}
function planarFace(body, axis, station, normal) {
  const faces = body.mesh.topologyFaces.filter(face => face.geomType === 'PLANE'
    && Math.abs(face.sig.p[axis] - station) < 1e-5
    && face.sig.n.reduce((sum, value, index) => sum + value * normal[index], 0) > 0.999);
  assert.equal(faces.length, 1, `One uniquely selected exact plane at axis ${axis}, station ${station}`);
  return { name: faces[0].name, sig: structuredClone(faces[0].sig) };
}
function cut(project, bodyId, id, shape) {
  return reopen(runtime.configureStudioV5Feature(project, {
    id, name: id, type: 'cut', plane: { kind: 'base', plane: 'XY' },
    sketch: { z: 0, shapes: [{ id: `${id}-profile`, ...shape }] },
    h: 8, through: true, suppressed: false,
    inputRefs: [{ ownerKind: 'body', ownerId: bodyId, semanticPath: { role: 'target' }, signature: { role: 'target' } }],
  }, { resultPolicy: { kind: 'subtract', targetBodyIds: [bodyId], keepTools: false } }));
}
async function cylindersFromBrep(body, label, enlarged = false) {
  if (!exactReader) {
    const vendor = resolve(root, 'src/static/vendor');
    globalThis.require = createRequire(import.meta.url);
    globalThis.__dirname = vendor;
    const rc = await import('../src/static/vendor/replicad.module.js');
    const factory = await import('../src/static/vendor/replicad-oc.module.js');
    const oc = await factory.default({ locateFile: () => resolve(vendor, 'replicad_single.wasm') });
    rc.setOC(oc); exactReader = { rc, oc };
  }
  const shape = exactReader.rc.deserializeShape(body.exactBrep), faces = shape.faces;
  const cylinders = [];
  try {
    for (const face of faces) {
      if (face.geomType !== 'CYLINDRE') continue;
      const signature = createStudioAnalyticMateSignature(exactReader.oc, face, value => value);
      cylinders.push({ radius: signature.r, axis: signature.a, direction: signature.d });
    }
  } finally { for (const face of faces) face.delete(); shape.delete(); }
  assert.equal(cylinders.length, 4, 'Four analytic cylinder faces in independently deserialized exact B-rep');
  for (const [x, y] of [[-40, -20], [-40, 20], [40, -20], [40, 20]]) {
    const matches = cylinders.filter(entry => Math.abs(entry.axis[0] - x) < tolerance && Math.abs(entry.axis[1] - y) < tolerance);
    assert.equal(matches.length, 1, `One cylindrical hole at ${x},${y}`);
    close(matches[0].radius, enlarged && x === 40 && y === 20 ? 4 : 3, `${label} exact radius at ${x},${y}`);
    close(Math.abs(matches[0].direction[2]), 1, `${label} analytic cylinder Z axis`);
  }
  report.checks[label].analyticCylinders = cylinders;
}

try {
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const imported = await kernel.request({ kind: 'import-step-v5', requestId: `external-import-${++serial}`,
    projectId: 'formcad-native-step-direct-edit', revision: serial,
    blob: new Blob([fixture], { type: 'model/step' }), filename: 'external-boss-plate.step' }, 180_000);
  assert.equal(imported.kind, 'import-result'); assert.equal(imported.manifest.exactGeometry, true);
  let project = reopen(imported.project);
  assert.equal(project.partDefinitions.length, 1);
  // Foreign STEP without recovered product structure imports through the
  // production flat-solid assembly wrapper. Activate its actual part through
  // the normal document operation; retain the owning assembly and resources.
  if (project.rootDocument.kind === 'assembly') {
    const originalRoot = structuredClone(project.rootDocument);
    project = reopen(applyCadTransaction(project, {
      transactionId: `external-activate-${++serial}`, label: 'Open imported part', expectedRevision: 0, atomic: true,
      operations: [{ kind: 'document.activate', input: { definition: { kind: 'part', partId: project.partDefinitions[0].id } } }],
    }).project);
    report.checks.importedPartActivation = { originalRoot, activeRoot: project.rootDocument, owningAssembliesRetained: project.assemblyDefinitions.length };
  }
  assert.equal(project.rootDocument.kind, 'part');
  assert.equal(runtime.studioV5RootPart(project).features.length, 1, 'The foreign file has one imported geometry feature, no authored feature tree');
  let body = await exact(project, 'nativeStepImport', baseVolume, [[-50, -30, 0], [50, 30, 12]]);
  const bodyId = body.bodyId;
  await cylindersFromBrep(body, 'nativeStepImport');
  const cylinder = body.mesh.topologyFaces.find(face => face.geomType === 'CYLINDRE');
  assert(cylinder, 'Imported STEP has a named cylindrical face for the refusal case');
  const refusedProject = apply(project, 'Unsupported cylindrical face push/pull', {
    id: 'external-unsupported-cylinder', name: 'Unsupported cylinder face move', operation: 'push-pull',
    targetBodyId: bodyId, targetFace: { name: cylinder.name, sig: structuredClone(cylinder.sig) }, distance: 1,
  });
  const refused = await rebuild(refusedProject, 'cylinder-refusal');
  assert(refused.errors.some(error => error.featureId === 'external-unsupported-cylinder' && /exact planar face/u.test(error.message)));
  const refusedBody = refused.bodies.find(entry => entry.bodyId === bodyId);
  assert(refusedBody?.error && !refusedBody.lastValid && refusedBody.geometry == null && refusedBody.exactBrep == null,
    'Unsupported cylindrical face must not publish stale or invented exact geometry');
  report.checks.cylindricalFaceRefusal = { supported: false, expectedRefusal: true, errors: refused.errors };

  project = apply(project, 'Move imported planar side by 5 mm', {
    id: 'external-side-push', name: 'Move side +5 mm', operation: 'push-pull', targetBodyId: bodyId,
    targetFace: planarFace(body, 0, 50, [1, 0, 0]), distance: 5,
  });
  body = await exact(project, 'planarSidePush', baseVolume + 5 * 60 * 8, [[-50, -30, 0], [55, 30, 12]]);
  await cylindersFromBrep(body, 'planarSidePush');

  project = cut(project, bodyId, 'external-enlarge-hole-by-cut', { kind: 'circle', x: 40, y: 20, r: 4 });
  const enlargedVolume = baseVolume + 5 * 60 * 8 - Math.PI * (4 ** 2 - 3 ** 2) * 8;
  body = await exact(project, 'holeEnlargementByAddedCut', enlargedVolume, [[-50, -30, 0], [55, 30, 12]]);
  await cylindersFromBrep(body, 'holeEnlargementByAddedCut', true);

  project = cut(project, bodyId, 'external-rectangular-through-cut', { kind: 'rect', x: 0, y: -20, w: 20, h: 6 });
  const cutVolume = enlargedVolume - 20 * 6 * 8;
  body = await exact(project, 'addedRectangularCut', cutVolume, [[-50, -30, 0], [55, 30, 12]]);
  project = apply(project, 'Remove imported boss to existing shelf plane', {
    id: 'external-delete-boss', name: 'Delete boss and patch to Z8', operation: 'delete-face', targetBodyId: bodyId,
    targetFace: planarFace(body, 2, 12, [0, 0, 1]), patchFace: planarFace(body, 2, 8, [0, 0, 1]),
  });
  const finalVolume = cutVolume - 20 * 16 * 4;
  body = await exact(project, 'bossDeleteAndPatch', finalVolume, [[-50, -30, 0], [55, 30, 8]]);
  await cylindersFromBrep(body, 'bossDeleteAndPatch', true);
  const saved = JSON.stringify(projects.prepareStudioV5Project(project));
  const reopened = projects.parseStudioV5Project(saved);
  await kernel.dispose();
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const reopenedBody = await exact(reopened, 'finalCanonicalReopen', finalVolume, [[-50, -30, 0], [55, 30, 8]]);
  assert.equal(reopenedBody.exactBrep, body.exactBrep, 'Save/reopen retains exact final B-rep');
  assert.equal(JSON.stringify(reopened), saved);
  report.checks.finalCanonicalReopen.freshWorker = true;
  const exported = await kernel.request({ kind: 'export-step', requestId: `external-export-${++serial}`,
    projectId: project.projectId, revision: serial, document: reopened, bodyIds: [bodyId] }, 180_000);
  assert.deepEqual(exported.errors, []); assert(exported.blob instanceof Blob);
  const finalStep = Buffer.from(await exported.blob.arrayBuffer());
  const exportedPath = resolve(dirname(reportPath), 'external-edited.step');
  await writeFile(exportedPath, finalStep);
  await writeFile(resolve(dirname(reportPath), 'external-edited.mcad'), saved + '\n');
  report.checks.savedArtifacts = { projectBytes: Buffer.byteLength(saved), projectSha256: digest(saved),
    stepBytes: finalStep.length, stepSha256: digest(finalStep), importedResourceCount: reopened.resources.length,
    featureCount: runtime.studioV5RootPart(reopened).features.length };
  if (options.python) {
    // Independent native importer; all expected values come from the fixture
    // dimensions and authored operations, never from the worker's answer.
    const nativeScript = String.raw`
import sys, json, math, cadquery as cq, OCP
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.GeomAbs import GeomAbs_Cylinder
shape = cq.importers.importStep(sys.argv[1]).val()
assert shape.isValid() and len(shape.Solids()) == 1
bounds = shape.BoundingBox()
actual = [bounds.xmin,bounds.ymin,bounds.zmin,bounds.xmax,bounds.ymax,bounds.zmax]
expected = [-50,-30,0,55,30,8]
for a, e in zip(actual,expected,strict=True): assert abs(a-e) < 2e-5, (a,e)
volume = 105*60*8 - math.pi*(3*3**2 + 4**2)*8 - 20*6*8
assert abs(shape.Volume()-volume) < 2e-5
cylinders = []
for face in shape.Faces():
    surface = BRepAdaptor_Surface(face.wrapped, True)
    if surface.GetType() != GeomAbs_Cylinder: continue
    cylinder = surface.Cylinder(); point = cylinder.Axis().Location(); direction = cylinder.Axis().Direction()
    cylinders.append({'radius':cylinder.Radius(),'axis':[point.X(),point.Y(),point.Z()],'direction':[direction.X(),direction.Y(),direction.Z()]})
assert len(cylinders) == 4
for x,y,r in [(-40,-20,3),(-40,20,3),(40,-20,3),(40,20,4)]:
    found = [c for c in cylinders if abs(c['axis'][0]-x)<2e-5 and abs(c['axis'][1]-y)<2e-5]
    assert len(found)==1 and abs(found[0]['radius']-r)<2e-5 and abs(abs(found[0]['direction'][2])-1)<2e-5
print(json.dumps({'ok':True,'cadquery':cq.__version__,'nativeOCP':OCP.__version__,'validSingleSolid':True,'volumeMm3':shape.Volume(),'expectedVolumeMm3':volume,'boundsMm':[actual[:3],actual[3:]],'cylinders':cylinders}))
`;
    const native = JSON.parse(execFileSync(options.python, ['-c', nativeScript, exportedPath], { encoding: 'utf8', timeout: 120_000, maxBuffer: 1_000_000 }));
    assert.equal(native.ok, true);
    report.checks.nativeStepReadback = { ...native, stepSha256: digest(finalStep) };
  }
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
finally {
  await kernel?.dispose(); report.finishedAt = new Date().toISOString();
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
