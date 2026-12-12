import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createStudioV5Measurement, studioV5Measurements } from '../src/static/studio-v5-inspection.js';
import { canonicalStudioV5Project, prepareStudioV5RuntimeProject, studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { studioV5IdentityMatrix, studioV5MultiplyMatrices, studioV5RotationMatrix, studioV5TranslationMatrix } from '../src/static/studio-v5-assembly.js';
import { createEquipmentProject } from '../src/static/formcad-equipment.js';
import { encodeStudioProjectFile, decodeStudioProjectFile } from '../src/static/studio-project-file.js';
import { resolveTopologyReference } from '../src/static/studio-topology-reference-resolver.js';
import { fingerprintInputs } from './formcad-release-evidence.mjs';

const root = resolve(import.meta.dirname, '..');
const output = resolve(root, process.argv[2] || 'reports/measurement-exact');
await mkdir(output, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 'datumleaf.measurement-exact/v1', ok: false, checks: {}, errors: [], inputs: await fingerprintInputs(root),
  verifier: { path: 'scripts/formcad-measurement-exact.mjs', sha256: hash(await readFile(import.meta.filename)), dependencies: [] } };
for (const path of ['tests/assembly-runtime/two-part-constrained.partmode.json', 'src/static/studio-v5-inspection.js',
  'src/static/studio-project-file.js', 'src/static/studio-topology-reference-resolver.js', 'src/static/studio-topo-naming.js',
  'src/static/formcad-equipment.js', 'src/static/studio-kernel.worker.js', 'src/static/vendor/replicad.module.js', 'src/static/vendor/replicad_single.wasm']) {
  report.verifier.dependencies.push({ path, sha256: hash(await readFile(resolve(root, path))) });
}
const close = (actual, expected, label, tolerance = 1e-7) => assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
const closePoint = (actual, expected, label) => { assert.equal(actual.length, expected.length); actual.forEach((value, index) => close(value, expected[index], label + '[' + index + ']')); };
const reference = (body, item, topologyKind) => ({ bodyId: body.bodyId, name: item.name, topologyKind, signature: structuredClone(item.sig) });
const plane = (body, normal) => body.mesh.topologyFaces.find(face => face.name && face.sig.topologyKind === 'planar-face'
  && face.sig.n.every((value, index) => Math.abs(value - normal[index]) < 1e-6));
const add = (project, id, kind, references, bodyIds = references.map(ref => ref.bodyId)) => createStudioV5Measurement(project,
  { id, name: id, kind, definition: { bodyIds: [...new Set(bodyIds)], references } });
let kernel = null, revision = 0;
async function boot() { kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') }); await kernel.waitForKernel(); }
async function request(project, kind = 'inspect-v5', allowErrors = false) {
  const result = await kernel.request({ kind, requestId: 'measurement-' + ++revision, projectId: project.projectId, revision,
    document: canonicalStudioV5Project(project), ...(kind === 'inspect-v5' ? { mode: 'measurements' } : {}) }, 120000);
  if (!allowErrors) assert.deepEqual(result.errors, []);
  return result;
}
const measured = response => new Map(response.inspection.measurementResults.map(result => [result.id, result]));
function value(results, id) { const item = results.get(id); assert.equal(item?.valid, true, JSON.stringify(item)); return item.value; }
function owner(project) { return project.rootDocument.kind === 'assembly'
  ? project.assemblyDefinitions.find(item => item.id === project.rootDocument.assemblyId)
  : project.partDefinitions.find(item => item.id === project.rootDocument.partId); }
async function reopened(project, filename) {
  const encoded = await encodeStudioProjectFile(project);
  assert.deepEqual(encoded.warnings, []);
  await writeFile(resolve(output, filename), encoded.bytes);
  await kernel.dispose(); kernel = null;
  const loaded = await decodeStudioProjectFile(await readFile(resolve(output, filename)));
  assert.deepEqual(loaded.warnings, []);
  assert.equal(studioV5CanonicalHash(loaded.document), studioV5CanonicalHash(project));
  await boot();
  return { results: measured(await request(loaded.document)), sha256: hash(encoded.bytes), project: loaded.document };
}

try {
  await boot();
  let project = canonicalStudioV5Project(JSON.parse(await readFile(resolve(root, 'tests/assembly-runtime/two-part-constrained.partmode.json'), 'utf8')));
  const initial = await request(project, 'rebuild');
  const base = initial.bodies.find(body => body.sourceBodyId === 'body-base-block');
  const other = initial.bodies.find(body => body.bodyId !== base.bodyId);
  assert(base.geometry.valid && base.geometry.brepValid);
  const edge = base.mesh.edges.find(item => item.name && Math.abs(item.sig.l - 8) < 1e-6);
  const topVertex = base.mesh.topologyVertices.find(item => item.name && Math.abs(item.sig.p[2] - 8) < 1e-6);
  const bottomVertex = base.mesh.topologyVertices.find(item => item.name && Math.abs(item.sig.p[2]) < 1e-6
    && item.sig.p.slice(0, 2).every((value, index) => value === topVertex.sig.p[index]));
  assert(edge && topVertex && bottomVertex);
  project = add(project, 'length', 'edge-length', [reference(base, edge, 'edge')]);
  project = add(project, 'point', 'coordinate', [reference(base, topVertex, 'vertex')]);
  project = add(project, 'distance', 'point-distance', [reference(base, topVertex, 'vertex'), reference(base, bottomVertex, 'vertex')]);
  project = add(project, 'angle', 'face-angle', [reference(base, plane(base, [0, 0, 1]), 'face'), reference(other, plane(other, [0, 0, 1]), 'face')]);
  project = add(project, 'wall', 'wall-thickness', [reference(base, plane(base, [0, 0, 1]), 'face'), reference(base, plane(base, [0, 0, -1]), 'face')]);
  const changes = [];
  for (const height of [8, 12, 12.123456789]) {
    project.partDefinitions.find(part => part.id === 'part-base-block').features[0].h = height;
    project = canonicalStudioV5Project(project);
    const current = await request(project, 'rebuild');
    const currentBase = current.bodies.find(body => body.bodyId === base.bodyId);
    assert(currentBase.mesh.edges.some(item => item.name === edge.name), 'The same semantic edge must survive the height edit.');
    close(currentBase.geometry.volume, 200 * height, 'Edited exact box volume');
    const results = measured(await request(project));
    for (const id of ['length', 'distance', 'wall']) close(value(results, id), height, 'Updated ' + id);
    closePoint(value(results, 'point'), [...topVertex.sig.p.slice(0, 2), height], 'Updated exact vertex');
    close(value(results, 'angle'), 0, 'Current parallel plane angle');
    changes.push({ height, volumeMm3: currentBase.geometry.volume, length: value(results, 'length'), coordinate: value(results, 'point') });
  }
  report.checks.upstreamEdit = { unchangedPersistentEdgeName: edge.name, values: changes, savedSignatureLength: 8, noDisplayQuantization: true };
  const stale = canonicalStudioV5Project(project);
  for (const measurement of owner(stale).metadata.measurements) for (const ref of measurement.definition.references) {
    ref.signature = { p: [999, 998, 997], n: [1, 0, 0], l: 999, r: 999 };
  }
  const recomputed = measured(await request(stale));
  close(value(recomputed, 'length'), 12.123456789, 'Forged saved length ignored');
  close(value(recomputed, 'wall'), 12.123456789, 'Forged saved plane ignored');
  closePoint(value(recomputed, 'point'), [...topVertex.sig.p.slice(0, 2), 12.123456789], 'Forged saved point ignored');
  report.checks.savedSignatureIsNotGeometry = { scalarAndPointAndNormalForgeryIgnored: true };
  const angleDegrees = 31.234567;
  const rootAssembly = owner(project);
  rootAssembly.mates = [];
  for (const occurrence of rootAssembly.occurrences) { occurrence.fixed = true; occurrence.baseTransform = studioV5IdentityMatrix(); }
  rootAssembly.occurrences.find(item => item.id === base.occurrenceInstance.occurrencePath[0]).baseTransform =
    studioV5MultiplyMatrices(studioV5TranslationMatrix([7, 4, -2]), studioV5RotationMatrix([0, 1, 0], angleDegrees));
  const rotated = measured(await request(project));
  close(value(rotated, 'angle'), angleDegrees, 'Current occurrence rotation changes face angle once');
  const [x, y] = topVertex.sig.p, z = 12.123456789, radians = angleDegrees * Math.PI / 180;
  const expectedPoint = [7 + x * Math.cos(radians) + z * Math.sin(radians), 4 + y, -2 - x * Math.sin(radians) + z * Math.cos(radians)];
  closePoint(value(rotated, 'point'), expectedPoint, 'Current occurrence placement applied once');
  close(value(rotated, 'length'), z, 'Rigid placement keeps exact length');
  const assemblyReopen = await reopened(project, 'assembly-measurements.mcad');
  close(value(assemblyReopen.results, 'length'), z, 'Fresh worker assembly length');
  closePoint(value(assemblyReopen.results, 'point'), expectedPoint, 'Fresh worker assembly point');
  close(value(assemblyReopen.results, 'angle'), angleDegrees, 'Fresh worker assembly angle');
  report.checks.placementAndFreshAssembly = { angleDegrees, expectedWorldPoint: expectedPoint, fileSha256: assemblyReopen.sha256 };

  const rejections = [];
  for (const test of [
    { id: 'missing-name', change: ref => { ref.name = 'missing-persistent-edge'; }, code: 'TOPOLOGY_REFERENCE_MISSING' },
    { id: 'unnamed-signature', change: ref => { delete ref.name; }, code: 'MEASUREMENT_REFERENCE_INVALID' },
    { id: 'missing-body', change: ref => { ref.bodyId = 'missing-occurrence'; } },
    { id: 'changed-topology-kind', change: ref => { ref.topologyKind = 'face'; }, code: 'MEASUREMENT_TOPOLOGY_KIND_CHANGED' },
  ]) {
    const damaged = canonicalStudioV5Project(project);
    test.change(owner(damaged).metadata.measurements.find(item => item.id === 'length').definition.references[0]);
    const result = measured(await request(damaged)).get('length');
    assert.equal(result.valid, false); assert.equal(result.value, undefined);
    if (test.code) assert.equal(result.code, test.code);
    rejections.push({ id: test.id, result });
  }
  const damaged = canonicalStudioV5Project(project);
  damaged.partDefinitions.find(part => part.id === 'part-base-block').features[0].h = -1;
  assert.throws(() => canonicalStudioV5Project(damaged), /must evaluate above zero/);
  const suppressed = canonicalStudioV5Project(project);
  suppressed.partDefinitions.find(part => part.id === 'part-base-block').bodies[0].suppressed = true;
  assert.equal(measured(await request(suppressed, 'inspect-v5', true)).get('length').valid, false);
  assert.throws(() => resolveTopologyReference({ reference: { name: 'same-name' }, topologyKind: 'edge',
    candidates: base.mesh.edges.slice(0, 2), getName: () => 'same-name' }), error => error.code === 'TOPOLOGY_REFERENCE_AMBIGUOUS');
  report.checks.refusal = { cases: rejections, invalidFeatureRejectedAtDocumentBoundary: true, suppressedOwnerRefused: true,
    ambiguity: 'Kernel-independent resolver rejects two distinct candidate records with the same name; no native table corruption was injected.' };

  let ring = canonicalStudioV5Project(prepareStudioV5RuntimeProject(createEquipmentProject('bearing', { outer_dia: 30.123456, bore_dia: 12, width: 10.345678 }, { id: 'measurement-ring' })));
  const ringBuild = await request(ring, 'rebuild'), ringBody = ringBuild.bodies[0];
  const outerEdge = ringBody.mesh.edges.find(item => item.name && item.sig.curveType === 'CIRCLE' && item.sig.r > 10);
  const outerFace = ringBody.mesh.topologyFaces.find(item => item.name && item.sig.topologyKind === 'cylindrical-face' && item.sig.r > 10);
  assert(outerEdge && outerFace);
  ring = add(ring, 'radius', 'radius', [reference(ringBody, outerEdge, 'edge')]);
  ring = add(ring, 'diameter', 'diameter', [reference(ringBody, outerFace, 'face')]);
  ring = add(ring, 'circumference', 'edge-length', [reference(ringBody, outerEdge, 'edge')]);
  const radii = [];
  for (const diameter of [30.123456, 34.987654]) {
    ring.partDefinitions[0].parameters.find(parameter => parameter.name === 'outer_dia').value = diameter;
    const results = measured(await request(ring));
    close(value(results, 'radius'), diameter / 2, 'Exact circle radius');
    close(value(results, 'diameter'), diameter, 'Exact cylindrical face diameter');
    close(value(results, 'circumference'), Math.PI * diameter, 'Exact trimmed circular edge length');
    radii.push({ diameter, radius: value(results, 'radius'), circumference: value(results, 'circumference') });
  }
  const ringReopen = await reopened(ring, 'part-measurements.mcad');
  close(value(ringReopen.results, 'diameter'), 34.987654, 'Fresh worker part diameter');
  assert.equal(studioV5Measurements(ringReopen.project).length, 3);
  report.checks.partRadiusAndDiameter = { radii, persistedPartMeasurements: 3, fileSha256: ringReopen.sha256 };
  const curvedAngle = add(ring, 'curved-angle', 'face-angle', [reference(ringBody, outerFace, 'face'), reference(ringBody, plane(ringBody, [0, 0, 1]), 'face')]);
  const curvedResult = measured(await request(curvedAngle)).get('curved-angle');
  assert.equal(curvedResult.valid, false); assert.equal(curvedResult.code, 'MEASUREMENT_PLANAR_FACE_REQUIRED');
  const nonCircular = add(project, 'non-circular-radius', 'radius', [reference(base, edge, 'edge')]);
  const nonCircularResult = measured(await request(nonCircular)).get('non-circular-radius');
  assert.equal(nonCircularResult.valid, false); assert.equal(nonCircularResult.code, 'MEASUREMENT_CIRCULAR_EDGE_REQUIRED');
  report.checks.exactTypeRefusal = { curvedAngle: curvedResult, straightEdgeRadius: nonCircularResult };
  report.finalInputs = await fingerprintInputs(root);
  assert.equal(report.finalInputs.digest, report.inputs.digest);
  report.inputsStable = true;
  report.ok = true;
} catch (error) { report.errors.push({ message: String(error?.message || error), stack: error?.stack }); process.exitCode = 1; }
finally { await kernel?.dispose(); await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), output, errors: report.errors }, null, 2));
