import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';
import { canonicalStudioV5Project, studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { studioV5MultiplyMatrices } from '../src/static/studio-v5-assembly.js';
import { STUDIO_V5_PROJECT_LIMITS } from '../src/static/studio-project-v5.js';
import { STUDIO_DISPLAY_PREVIEW_SCHEMA, STUDIO_DISPLAY_PREVIEW_LIMITS, encodeStudioProjectFile, decodeStudioProjectFile, decodeStudioDisplayPreview, studioDisplaySourceKey } from '../src/static/studio-project-file.js';
import { createStudioLightweightPreview, fitStudioCameraClipping } from '../src/static/studio-lightweight-preview.js';
import * as THREE from '../src/static/vendor/three.module.min.js';

const root = resolve(import.meta.dirname, '..');
const output = resolve(root, 'reports/project-file');
await mkdir(output, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = value => new TextEncoder().encode(JSON.stringify(value));
const { project, manifest } = createRepresentativeScaleProject(5, 10);
const report = { schema: 'datumleaf.project-file/v1', ok: false, checks: [], errors: [], sources: [] };
const sources = ['scripts/formcad-project-file.mjs', 'src/static/studio-project-file.js', 'src/static/studio-lightweight-preview.js', 'src/static/studio-kernel.worker.js', 'src/static/vendor/replicad.module.js', 'src/static/vendor/replicad_single.wasm', 'tests/fixtures/representative-scale.mjs'];
for (const path of sources) report.sources.push({ path, sha256: hash(await readFile(resolve(root, path))) });
const kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') });
try {
  await kernel.waitForKernel();
  const exact = await kernel.request({ kind: 'rebuild', requestId: 'project-file-source', projectId: project.projectId, revision: 1, document: project });
  assert.deepEqual(exact.errors, []);
  assert.equal(exact.bodies.length, 10);
  for (const body of exact.bodies) {
    const expected = manifest.definitions.find(entry => entry.partId === body.occurrenceInstance.definition.partId).expectedVolumeMm3;
    assert(body.geometry.valid && body.geometry.brepValid && !body.lastValid && !body.error);
    assert(Math.abs(body.geometry.volume - expected) < 1e-5);
  }
  report.checks.push({ name: 'actual native source', exactBodies: 10, independentVolumeOracles: 10 });
  const a = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
  const b = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
  const preview = { schema: STUDIO_DISPLAY_PREVIEW_SCHEMA, documentHash: studioV5CanonicalHash(project),
    coordinateSpace: 'cad-mm-column-major', producer: 'native codec acceptance',
    templates: exact.bodies.filter(body => body.mesh).map(body => ({ sourceKey: body.sourceKey,
      vertices: body.mesh.vertices, normals: body.mesh.normals, triangles: new Uint32Array(body.mesh.triangles) })),
    bodies: exact.bodies.map(body => ({ bodyId: body.bodyId, sourceKey: body.sourceKey, bodyName: body.bodyName,
      partId: body.occurrenceInstance.definition.partId, sourceBodyId: body.sourceBodyId,
      occurrencePath: body.occurrenceInstance.occurrencePath, visible: body.visible, suppressed: body.suppressed,
      matrix: studioV5MultiplyMatrices(b, studioV5MultiplyMatrices(body.renderTransform, a)), color: 0x93abb7 })) };
  const plain = await encodeStudioProjectFile(project);
  assert.equal(plain.previewIncluded, false);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(plain.bytes)), canonicalStudioV5Project(project));
  const legacy = await decodeStudioProjectFile(plain.bytes);
  assert.equal(studioV5CanonicalHash(legacy.document), preview.documentHash);
  assert.equal(legacy.preview, null);
  const encoded = await encodeStudioProjectFile(project, { preview });
  let localSaves = 0;
  const saveLocalExact = async () => { localSaves++; return 'f'.repeat(64); };
  const staleSave = await encodeStudioProjectFile(project, {
    preview: { ...preview, documentHash: '0'.repeat(64) }, saveLocalExact,
  });
  assert.equal(staleSave.previewIncluded, false);
  assert.equal(localSaves, 0);
  const confirmed = await encodeStudioProjectFile(project, { preview, saveLocalExact });
  assert.equal(localSaves, 1);
  assert.equal((await decodeStudioProjectFile(confirmed.bytes)).preview.localExactReceipt, 'f'.repeat(64));
  assert.equal(encoded.previewIncluded, true);
  assert.deepEqual(encoded.warnings, []);
  const reopened = await decodeStudioProjectFile(encoded.bytes);
  assert.equal(studioV5CanonicalHash(reopened.document), preview.documentHash);
  assert.deepEqual(canonicalStudioV5Project(reopened.document), canonicalStudioV5Project(project));
  assert.deepEqual(reopened.warnings, []);
  assert.equal(reopened.preview.authoritative, false);
  assert.equal(reopened.preview.templates.length, 5);
  assert.equal(reopened.preview.bodies.length, 10);
  for (let index = 0; index < preview.templates.length; index++) for (const field of ['vertices', 'normals', 'triangles']) assert.deepEqual(reopened.preview.templates[index][field], preview.templates[index][field]);
  assert.deepEqual(reopened.preview.bodies.map(body => body.matrix), preview.bodies.map(body => body.matrix));
  assert(!JSON.stringify(reopened.preview).includes('brepValid'));
  report.checks.push({ name: 'legacy and preview roundtrip', canonicalHashUnchanged: true, templates: 5, instances: 10, typedGeometryUnchanged: true, exactAuthority: false });
  const nativeTemplates = exact.bodies.filter(body => body.mesh);
  const sharedSourceAdapters = nativeTemplates.slice(0, 2).map((body, index) => ({ ...body, sourceKey: 'shared-definition', renderSourceKey: 'native-render-' + index }));
  const mapped = new Map(sharedSourceAdapters.map(body => [studioDisplaySourceKey(body), body.mesh]));
  assert.equal(mapped.size, 2);
  assert.notDeepEqual(mapped.get('native-render-0').vertices, mapped.get('native-render-1').vertices);
  assert.equal(studioDisplaySourceKey({ sourceKey: 'source', sourceBodyId: 'body' }), 'source');
  report.checks.push({ name: 'actual native meshes retain distinct render-source identities', metadataAdapterCase: true, distinctTemplates: 2, workerCurrentlyEmitsMatchingSourceKeys: nativeTemplates.every(body => body.renderSourceKey === body.sourceKey) });
  await writeFile(resolve(output, 'native-preview.mcad'), encoded.bytes);
  await writeFile(resolve(output, 'native-legacy.mcad'), plain.bytes);
  report.previewFile = { bytes: encoded.bytes.length, sha256: hash(encoded.bytes) };

  const envelope = JSON.parse(new TextDecoder().decode(encoded.bytes));
  const reconcilable = structuredClone(envelope);
  reconcilable.document.partDefinitions[0].metadata.activeBodyId = null;
  reconcilable.preview.documentHash = studioV5CanonicalHash(reconcilable.document);
  const normalized = await decodeStudioProjectFile(jsonBytes(reconcilable));
  const normalizedLegacy = await decodeStudioProjectFile(jsonBytes(reconcilable.document));
  assert.equal(normalized.preview, null);
  assert.equal(normalized.warnings[0].code, 'STALE_DISPLAY_PREVIEW');
  assert(normalized.document.partDefinitions[0].metadata.activeBodyId);
  assert.deepEqual(canonicalStudioV5Project(normalized.document), canonicalStudioV5Project(normalizedLegacy.document));
  report.checks.push({ name: 'runtime normalization precedes preview validation', activeBodyReconciled: true, staleCacheDiscarded: true, legacyEquivalent: true });
  const negative = async (name, mutate) => {
    const damaged = structuredClone(envelope);
    mutate(damaged.preview);
    const result = await decodeStudioProjectFile(jsonBytes(damaged));
    assert.equal(result.preview, null, name);
    assert.equal(result.warnings.length, 1, name);
    assert.equal(studioV5CanonicalHash(result.document), preview.documentHash, name + ' must preserve editable data');
    report.checks.push({ name, previewRejected: true, documentPreserved: true, code: result.warnings[0].code });
  };
  await negative('stale document hash', value => { value.documentHash = '0'.repeat(64); });
  await negative('tampered bytes', value => { const field = value.templates[0].vertices; field.base64 = (field.base64[0] === 'A' ? 'B' : 'A') + field.base64.slice(1); });
  await negative('wrong declared size', value => { value.templates[0].vertices.byteLength += 4; });
  await negative('duplicate source template', value => { value.templates.push(value.templates[0]); value.decodedBytes += ['vertices', 'normals', 'triangles'].reduce((n, field) => n + value.templates[0][field].byteLength, 0); });
  await negative('missing source body', value => { value.bodies[0].sourceBodyId = 'missing'; });
  await negative('missing occurrence path', value => { value.bodies[0].occurrencePath = ['missing']; });
  await negative('duplicate runtime body', value => { value.bodies[1].bodyId = value.bodies[0].bodyId; });
  await negative('non-rigid placement', value => { value.bodies[0].matrix[0] = 2; });
  await negative('unknown display coordinate basis', value => { value.coordinateSpace = 'unlabelled'; });
  const replaceField = (preview, field, update) => {
    const entry = preview.templates[0][field], bytes = Buffer.from(entry.base64, 'base64');
    update(bytes); entry.base64 = bytes.toString('base64'); entry.sha256 = hash(bytes);
  };
  await negative('non-finite coordinate with valid digest', value => replaceField(value, 'vertices', bytes => bytes.writeFloatLE(NaN, 0)));
  await negative('out-of-range index with valid digest', value => replaceField(value, 'triangles', bytes => bytes.writeUInt32LE(0xffffffff, 0)));
  const oversized = structuredClone(envelope.preview);
  oversized.templates[0].vertices.byteLength = STUDIO_DISPLAY_PREVIEW_LIMITS.decodedBytes + 4;
  let binaryRead = false;
  Object.defineProperty(oversized.templates[0].vertices, 'base64', { get() { binaryRead = true; throw new Error('must not decode'); } });
  await assert.rejects(decodeStudioDisplayPreview(project, oversized), error => error.code === 'DISPLAY_PREVIEW_LIMIT');
  assert.equal(binaryRead, false);
  report.checks.push({ name: 'decoded budget checked before binary access', allocationRefusedBeforeDecode: true });
  const corruptDocument = structuredClone(envelope);
  corruptDocument.document.partDefinitions = [];
  await assert.rejects(decodeStudioProjectFile(jsonBytes(corruptDocument)));
  await assert.rejects(decodeStudioProjectFile(new Uint8Array(STUDIO_V5_PROJECT_LIMITS.fileBytes + 1)), error => error.code === 'LIMIT_FILE_BYTES');
  report.checks.push({ name: 'invalid canonical or oversized file rejects before activation', atomic: true });
  const forged = structuredClone(envelope);
  forged.preview.geometry = { valid: true, brepValid: true };
  forged.preview.templates[0].topologyFaces = [{ name: 'untrusted-face' }];
  const forgery = await decodeStudioProjectFile(jsonBytes(forged));
  assert.equal(forgery.preview.geometry, undefined);
  assert.equal(forgery.preview.templates[0].topologyFaces, undefined);
  report.checks.push({ name: 'cache cannot restore topology or kernel validity', ignoredAuthorityFields: true });

  const parent = new THREE.Group();
  parent.rotation.x = -Math.PI / 2;
  const renderer = createStudioLightweightPreview(THREE, parent);
  renderer.show(reopened.preview);
  const bounds = renderer.bounds(), center = bounds.getCenter(new THREE.Vector3()), radius = bounds.getSize(new THREE.Vector3()).length() * 1.05;
  const camera = new THREE.PerspectiveCamera(45, 1.4, 0.5, 8000);
  const direction = new THREE.Vector3(90, 65, 130).normalize();
  camera.position.copy(center.clone().add(direction.multiplyScalar(radius * 1.4))); camera.lookAt(center); camera.updateMatrixWorld(true);
  const viewport = { left: 0, top: 0, width: 1400, height: 1000 };
  const oldFarPlane = camera.far;
  assert.equal(renderer.hitPoint(camera, viewport), null, 'The old fixed far plane must reproduce the real large-layout clipping failure.');
  fitStudioCameraClipping(camera, center, radius);
  const projected = renderer.hitPoint(camera, viewport);
  assert(projected && projected.ndc.every(value => value >= -1 && value <= 1));
  assert(camera.far > oldFarPlane);
  report.checks.push({ name: 'large-layout camera depth range', oldFarPlane, correctedFarPlane: camera.far,
    fittedDistance: camera.position.distanceTo(center), realNativeTriangleHit: projected, noFramebufferClaim: true });
  renderer.clear();
  for (let cycle = 0; cycle < 20; cycle++) {
    renderer.show(reopened.preview);
    assert.deepEqual(renderer.stats(), { bodies: 10, templates: 5, drawObjects: 5, exactTopologyEntries: 0 });
    assert(!renderer.bounds().isEmpty());
    assert.equal(renderer.select(reopened.preview.bodies[0].bodyId).bodyId, reopened.preview.bodies[0].bodyId);
    renderer.clear();
    assert.equal(parent.children.length, 0);
    assert.deepEqual(renderer.stats(), { bodies: 0, templates: 0, drawObjects: 0, exactTopologyEntries: 0 });
  }
  report.checks.push({ name: 'actual Three.js preview lifetime', cycles: 20, retainedDisplayEntries: 0, exactTopologyEntries: 0, browserPerformanceClaim: false });
  report.ok = true;
} catch (error) {
  report.errors.push({ message: String(error?.message || error), stack: error?.stack });
  process.exitCode = 1;
} finally {
  await kernel.dispose();
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ok: report.ok, checks: report.checks.length, errors: report.errors, report: resolve(output, 'report.json') }));
}
