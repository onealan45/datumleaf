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
  assert(['--report', '--python'].includes(key) && process.argv[index + 1], 'Use --report PATH and optional --python EXECUTABLE');
  options[key.slice(2)] = process.argv[index + 1];
}
const reportPath = resolve(root, options.report || 'reports/cylinder-radius/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const fixturePath = resolve(root, 'tests/fixtures/external-boss-plate.step');
const fixture = await readFile(fixturePath);
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
assert.equal(sha256(fixture), 'c3db925d566ce3d8b28c70755ae731d0260478885ae933998bbd01fdea6d5027');
const baseVolume = 100 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8 + 20 * 16 * 4;
const expectedVolume = (radius) => baseVolume - Math.PI * (radius ** 2 - 3 ** 2) * 8;
const expectedBounds = [[-50, -30, 0], [50, 30, 12]];
const close = (actual, expected, label) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < 2e-5,
  `${label}: ${actual} differs from ${expected}`);
const report = {
  schema: 'datumleaf.cylinder-radius/v1', ok: false, startedAt: new Date().toISOString(),
  fixture: { path: fixturePath, sha256: sha256(fixture), history: 'geometry-only external STEP' },
  verifier: { path: 'scripts/formcad-cylinder-radius.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, node: process.version, nativeCadQueryRequested: Boolean(options.python) },
  checks: {},
  limitations: [
    'The supported edit is a full cylindrical hole between perpendicular planar ends with clearance to other faces.',
    'This script exercises the production worker and typed document API; browser interaction is verified separately.',
    'CadQuery is a separate native reader but also uses OCCT; this does not certify a different CAD vendor.',
  ],
};
let kernel, exactReader, serial = 0;

function savedProject(project) {
  const text = JSON.stringify(projects.prepareStudioV5Project(project));
  const reopened = projects.parseStudioV5Project(text);
  assert.equal(JSON.stringify(reopened), text);
  return reopened;
}
function apply(project, kind, input) {
  const before = JSON.stringify(project);
  const result = applyCadTransaction(project, {
    transactionId: `cylinder-${++serial}`, expectedRevision: 0, atomic: true,
    label: kind, operations: [{ kind, input }],
  });
  assert.equal(JSON.stringify(project), before, 'Typed operation must not mutate the source document');
  return savedProject(result.project);
}
async function rebuild(project) {
  return kernel.request({ kind: 'rebuild', requestId: `cylinder-rebuild-${++serial}`,
    projectId: project.projectId, revision: serial, document: project, includeExactBrep: true }, 180_000);
}
async function importPart(blob, filename) {
  const imported = await kernel.request({ kind: 'import-step-v5', requestId: `cylinder-import-${++serial}`,
    projectId: 'cylinder-radius-' + serial, revision: serial, blob, filename }, 180_000);
  assert.equal(imported.kind, 'import-result'); assert.equal(imported.manifest.exactGeometry, true);
  let project = savedProject(imported.project);
  if (project.rootDocument.kind === 'assembly') project = apply(project, 'document.activate', {
    definition: { kind: 'part', partId: project.partDefinitions[0].id },
  });
  return project;
}
function names(body, kind) {
  const entries = kind === 'Edges' ? body.mesh.edges : body.mesh['topology' + kind];
  assert(Array.isArray(entries), `Topology ${kind} must be available`);
  const values = entries.map((entry) => entry.name).sort();
  assert(values.every((name) => typeof name === 'string' && name.length > 0));
  assert.equal(new Set(values).size, values.length);
  return values;
}
async function exact(project, label, radius, original = null) {
  const result = await rebuild(project);
  assert.equal(result.effectiveDocumentHash, runtime.studioV5CanonicalHash(project));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.bodies.length, 1);
  const body = result.bodies[0];
  assert(!body.error && !body.lastValid && body.geometry?.valid && body.geometry.brepValid);
  assert.equal(body.geometry.solidCount, 1);
  assert.equal(body.geometry.shellCount, 1);
  close(body.geometry.volume, expectedVolume(radius), label + ' volume');
  body.geometry.bounds.flat().forEach((value, index) => close(value, expectedBounds.flat()[index], label + ' bound ' + index));
  const counts = body.mesh.topologyCounts;
  assert.equal(counts.faces, 15); assert.equal(counts.edges, 36); assert.equal(counts.vertices, 24);
  for (const [kind, named] of [['faces', 'namedFaces'], ['edges', 'namedEdges'], ['vertices', 'namedVertices']]) {
    assert.equal(counts[kind], counts[named]);
  }
  assert(!body.mesh.topologyDiagnostics.some((entry) => entry.severity === 'error'));
  if (original) for (const kind of ['Faces', 'Edges', 'Vertices']) {
    assert.deepEqual(names(body, kind), names(original, kind), label + ' retains ' + kind + ' names');
  }
  if (original) for (const source of original.mesh.topologyFaces.filter((face) => face.geomType === 'PLANE')) {
    const current = body.mesh.topologyFaces.find((face) => face.name === source.name);
    assert.equal(current.geomType, 'PLANE');
    current.sig.n.forEach((value, index) => close(value, source.sig.n[index], label + ' planar normal'));
    close(current.sig.p.reduce((sum, value, index) => sum + (value - source.sig.p[index]) * source.sig.n[index], 0),
      0, label + ' unchanged neighbouring plane');
  }
  const shape = exactReader.rc.deserializeShape(body.exactBrep);
  const faces = shape.faces;
  const cylinders = [];
  try {
    for (const face of faces) if (face.geomType === 'CYLINDRE') {
      const signature = createStudioAnalyticMateSignature(exactReader.oc, face, value => value);
      cylinders.push({ radius: signature.r, axis: signature.a, direction: signature.d });
    }
  } finally { for (const face of faces) face.delete(); shape.delete(); }
  assert.equal(cylinders.length, 4);
  for (const [x, y] of [[-40, -20], [-40, 20], [40, -20], [40, 20]]) {
    const matches = cylinders.filter((entry) => Math.abs(entry.axis[0] - x) < 1e-6 && Math.abs(entry.axis[1] - y) < 1e-6);
    assert.equal(matches.length, 1);
    close(matches[0].radius, x === 40 && y === 20 ? radius : 3, label + ' cylinder ' + x + ',' + y);
    close(Math.abs(matches[0].direction[2]), 1, label + ' cylinder axis');
  }
  report.checks[label] = { volumeMm3: body.geometry.volume, expectedVolumeMm3: expectedVolume(radius),
    boundsMm: body.geometry.bounds, topology: counts, cylinders, brepSha256: sha256(body.exactBrep) };
  return body;
}
async function refused(project, label, input, message) {
  const before = JSON.stringify(project);
  const candidate = apply(project, 'directEdit.create', input);
  const result = await rebuild(candidate);
  assert(result.errors.some((error) => error.featureId === input.id && message.test(error.message)), JSON.stringify(result.errors));
  const body = result.bodies.find((entry) => entry.bodyId === input.targetBodyId);
  assert(body?.error && !body.lastValid && body.geometry == null && body.exactBrep == null,
    'A refused radius edit must not publish stale or invented geometry');
  assert.equal(JSON.stringify(project), before);
  report.checks[label] = { refused: true, errors: result.errors };
}

try {
  const vendor = resolve(root, 'src/static/vendor');
  globalThis.require = createRequire(import.meta.url); globalThis.__dirname = vendor;
  const rc = await import('../src/static/vendor/replicad.module.js');
  const factory = await import('../src/static/vendor/replicad-oc.module.js');
  const oc = await factory.default({ locateFile: () => resolve(vendor, 'replicad_single.wasm') });
  rc.setOC(oc); exactReader = { rc, oc };
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const original = await importPart(new Blob([fixture], { type: 'model/step' }), 'external-boss-plate.step');
  const originalPart = runtime.studioV5RootPart(original);
  assert.equal(originalPart.features.length, 1);
  assert.equal(originalPart.features[0].type, 'imported-step');
  const base = await exact(original, 'importedGeometry', 3);
  const candidates = base.mesh.topologyFaces.filter((face) => face.sig.topologyKind === 'cylindrical-face'
    && Math.abs(face.sig.a[0] - 40) < 1e-5 && Math.abs(face.sig.a[1] - 20) < 1e-5);
  assert.equal(candidates.length, 1);
  const targetFace = { name: candidates[0].name, sig: structuredClone(candidates[0].sig) };
  const input = { id: 'external-hole-radius', name: 'Hole R4', operation: 'change-radius',
    targetBodyId: base.bodyId, targetFace, radius: 4 };
  for (const radius of [0, -1, 1_000_001, NaN]) {
    assert.throws(() => apply(original, 'directEdit.create', { ...input, radius }), /radius|finite|number/iu);
  }
  report.checks.invalidRadiusInput = { refusedValues: ['0', '-1', '1000001', 'NaN'] };
  const plane = base.mesh.topologyFaces.find((face) => face.geomType === 'PLANE');
  await refused(original, 'planarFaceRefused', { ...input, id: 'radius-plane', targetFace: { name: plane.name, sig: plane.sig } }, /cylindrical face/iu);
  await refused(original, 'unchangedRadiusRefused', { ...input, id: 'radius-unchanged', radius: 3 }, /must change/iu);
  await refused(original, 'wallIntersectionRefused', { ...input, id: 'radius-wall', radius: 12 }, /available clearance/iu);
  for (const [label, message] of [['partialCylinderRefused', /complete untrimmed/iu], ['externalCylinderRefused', /cylindrical hole/iu]]) {
    const solid = rc.makeBox([0, 0, 0], [10, 10, 8]);
    const cylinder = rc.makeCylinder(3, 8, [9, 5, 0]);
    const sample = label === 'partialCylinderRefused' ? solid.cut(cylinder) : cylinder.clone();
    try {
      const project = await importPart(rc.exportSTEP([{ shape: sample, name: label }]), label + '.step');
      const rebuilt = await rebuild(project);
      assert.deepEqual(rebuilt.errors, []);
      const body = rebuilt.bodies[0];
      assert(body.geometry?.valid);
      const face = body.mesh.topologyFaces.find((entry) => entry.sig.topologyKind === 'cylindrical-face');
      assert(face);
      await refused(project, label, { ...input, id: label, targetBodyId: body.bodyId,
        targetFace: { name: face.name, sig: face.sig } }, message);
    } finally { sample.delete(); cylinder.delete(); solid.delete(); }
  }
  let project = apply(original, 'directEdit.create', input);
  let body = await exact(project, 'radiusThreeToFour', 4, base);
  assert.deepEqual(runtime.studioV5RootPart(project).features.map((feature) => feature.type), ['imported-step', 'direct-edit']);
  const smaller = apply(project, 'directEdit.update', { featureId: input.id, patch: { radius: '2 + 0.5' } });
  assert.equal(runtime.studioV5RootPart(smaller).features[1].radius, '2 + 0.5');
  await exact(smaller, 'radiusUpdateAddsMaterial', 2.5, base);
  const removed = apply(smaller, 'directEdit.delete', { featureId: input.id });
  const restored = await exact(removed, 'deleteRestoresOriginal', 3, base);
  assert.equal(restored.exactBrep, base.exactBrep);
  project = savedProject(project);
  const saved = JSON.stringify(project);
  await kernel.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const reopened = await exact(projects.parseStudioV5Project(saved), 'freshWorkerReopen', 4, base);
  assert.equal(reopened.exactBrep, body.exactBrep);
  const exported = await kernel.request({ kind: 'export-step', requestId: `cylinder-export-${++serial}`,
    projectId: project.projectId, revision: serial, document: project, bodyIds: [base.bodyId] }, 180_000);
  assert.deepEqual(exported.errors, []); assert(exported.blob instanceof Blob);
  const step = Buffer.from(await exported.blob.arrayBuffer());
  const stepPath = resolve(dirname(reportPath), 'radius-four.step');
  await writeFile(stepPath, step); await writeFile(resolve(dirname(reportPath), 'radius-four.mcad'), saved + '\n');
  await writeFile(resolve(dirname(reportPath), 'original-import.mcad'), JSON.stringify(original) + '\n');
  const readback = await importPart(new Blob([step], { type: 'model/step' }), 'radius-four.step');
  await exact(readback, 'productStepReadback', 4);
  if (options.python) {
    const script = String.raw`
import sys, json, math, cadquery as cq, OCP
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.GeomAbs import GeomAbs_Cylinder
shape = cq.importers.importStep(sys.argv[1]).val()
assert shape.isValid() and len(shape.Solids()) == 1 and len(shape.Faces()) == 15
b = shape.BoundingBox()
bounds = [b.xmin,b.ymin,b.zmin,b.xmax,b.ymax,b.zmax]
for a,e in zip(bounds,[-50,-30,0,50,30,12],strict=True): assert abs(a-e)<2e-5
expected = 100*60*8 - math.pi*(3*3**2+4**2)*8 + 20*16*4
assert abs(shape.Volume()-expected)<2e-5
cylinders = []
for face in shape.Faces():
    surface = BRepAdaptor_Surface(face.wrapped, True)
    if surface.GetType() != GeomAbs_Cylinder: continue
    cylinder = surface.Cylinder(); p = cylinder.Axis().Location()
    cylinders.append({'radius':cylinder.Radius(),'axis':[p.X(),p.Y(),p.Z()]})
assert len(cylinders)==4
for x,y,r in [(-40,-20,3),(-40,20,3),(40,-20,3),(40,20,4)]:
    found = [c for c in cylinders if abs(c['axis'][0]-x)<2e-5 and abs(c['axis'][1]-y)<2e-5]
    assert len(found)==1 and abs(found[0]['radius']-r)<2e-5
print(json.dumps({'ok':True,'cadquery':cq.__version__,'nativeOCP':OCP.__version__,'volumeMm3':shape.Volume(),'boundsMm':bounds,'cylinders':cylinders}))
`;
    const native = JSON.parse(execFileSync(options.python, ['-c', script, stepPath], { encoding: 'utf8', timeout: 120_000 }));
    assert.equal(native.ok, true); report.checks.nativeStepReadback = native;
  }
  report.checks.savedArtifacts = { stepSha256: sha256(step), projectSha256: sha256(saved),
    featureTypes: runtime.studioV5RootPart(project).features.map((feature) => feature.type) };
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
finally {
  await kernel?.dispose(); report.finishedAt = new Date().toISOString();
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
