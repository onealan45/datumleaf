import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { importReferenceMesh, exportReferenceMeshes, packMeshGlb } from '../src/static/studio-mesh-exchange.js';
import { appendProjectReferenceMeshes, decodeReferenceMesh, meshBase64ToBytes, meshBytesToBase64, updateProjectReferenceMesh } from '../src/static/studio-reference-mesh.js';
import { prepareStudioV5Project, parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { createStudioV5RuntimePartProject, canonicalStudioV5Project } from '../src/static/studio-v5-runtime-document.js';
import { createStudioProjectBundleManifest } from '../src/static/studio-project-bundle.js';

// The browser exporter uses FileReader. Node supplies the same Blob conversion
// here; production imports and exports remain the vendored Three.js code.
globalThis.FileReader ||= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.(); }); }
  readAsDataURL(blob) { blob.arrayBuffer().then(result => { this.result = 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + Buffer.from(result).toString('base64'); this.onloadend?.(); }); }
};
let network = 0;
globalThis.fetch = () => { network++; throw new Error('Mesh tests must never fetch external data.'); };
const checks = {}, encoder = new TextEncoder();
const bounds = meshes => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of meshes) for (let index = 0; index < mesh.positions.length; index++) { const axis = index % 3; min[axis] = Math.min(min[axis], mesh.positions[index]); max[axis] = Math.max(max[axis], mesh.positions[index]); }
  return [min, max];
};
const compareBounds = (actual, expected) => actual.flat().forEach((value, index) => assert(Math.abs(value - expected.flat()[index]) <= 2e-5, JSON.stringify({ actual, expected })));
const obj = encoder.encode('o Tetrahedron\nv 0 0 0\nv 10 0 0\nv 0 20 0\nv 0 0 30\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n');
const imported = await importReferenceMesh(obj, { format: 'obj', units: 'mm', upAxis: 'z', name: 'fixture.obj' });
compareBounds(bounds(imported.meshes), [[0, 0, 0], [10, 20, 30]]);
assert.equal(imported.meshes[0].indices.length / 3, 4);
const inches = await importReferenceMesh(obj, { format: 'obj', units: 'in', upAxis: 'z' });
compareBounds(bounds(inches.meshes), [[0, 0, 0], [254, 508, 762]]);
checks.obj = { triangles: 4, boundsMm: bounds(imported.meshes), inchScale: 25.4 };
await mkdir('reports/mesh-exchange', { recursive: true });
await writeFile('reports/mesh-exchange/tetrahedron.obj', obj);
for (const format of ['stl', 'obj', 'glb', 'gltf']) {
  const bytes = new Uint8Array(await (await exportReferenceMeshes(imported.meshes, format)).arrayBuffer());
  await writeFile('reports/mesh-exchange/tetrahedron.' + format, bytes);
  const reopened = await importReferenceMesh(bytes, { format, units: 'mm', upAxis: 'z' });
  compareBounds(bounds(reopened.meshes), [[0, 0, 0], [10, 20, 30]]);
  assert.equal(reopened.meshes.reduce((sum, mesh) => sum + mesh.indices.length / 3, 0), 4);
  if (format === 'gltf') { const document = JSON.parse(new TextDecoder().decode(bytes)); assert(document.buffers.every(buffer => buffer.uri.startsWith('data:'))); }
  checks[format + 'RoundTrip'] = { bytes: bytes.length, triangles: 4, boundsMm: bounds(reopened.meshes), selfContained: true };
}
const ascii = encoder.encode('solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 20 0\nendloop\nendfacet\nendsolid t\n');
assert.equal((await importReferenceMesh(ascii, { format: 'stl', units: 'mm' })).meshes[0].indices.length, 3);
checks.asciiStl = { triangles: 1 };
const binary = new Uint8Array(42), view = new DataView(binary.buffer);
[0, 0, 0, 0.1, 0, 0, 0, 0.02, 0].forEach((value, index) => view.setFloat32(index * 4, value, true));
[0, 1, 2].forEach((value, index) => view.setUint16(36 + index * 2, value, true));
const gltf = { asset: { version: '2.0' }, buffers: [{ byteLength: binary.length, uri: 'data:application/octet-stream;base64,' + meshBytesToBase64(binary) }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [0.1, 0.02, 0] }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], nodes: [{ mesh: 0, translation: [0.01, 0.02, 0.03] }], scenes: [{ nodes: [0] }], scene: 0 };
const metre = await importReferenceMesh(encoder.encode(JSON.stringify(gltf)), { format: 'gltf' });
compareBounds(bounds(metre.meshes), [[10, -30, 20], [110, -30, 40]]);
checks.gltfUnitsAndTransform = { metresToMm: 1000, axis: 'Y-up to CAD Z-up', boundsMm: bounds(metre.meshes) };
const rawGlbJson = structuredClone(gltf); delete rawGlbJson.buffers[0].uri;
const glb = new Uint8Array(packMeshGlb(rawGlbJson, binary));
compareBounds(bounds((await importReferenceMesh(glb, { format: 'glb' })).meshes), bounds(metre.meshes));
let sequence = 0;
const original = createStudioV5RuntimePartProject({ projectId: 'mesh-test', name: 'Mesh project', units: 'mm', partId: 'mesh-part', bodyId: 'mesh-body', features: [] });
const project = prepareStudioV5Project(appendProjectReferenceMeshes(original, imported, () => 'mesh-test-' + ++sequence));
assert.equal(project.partDefinitions[0].bodies.length, original.partDefinitions[0].bodies.length, 'reference mesh must not become a BRep body');
assert.equal(original.resources.length, 0, 'import must not mutate its source');
const canonical = JSON.stringify(canonicalStudioV5Project(project));
assert.equal(JSON.stringify(canonicalStudioV5Project(parseStudioV5Project(canonical))), canonical);
assert.equal(createStudioProjectBundleManifest(project).unreferencedResourceIds.length, 0);
const mesh = decodeReferenceMesh(meshBase64ToBytes(project.resources[0].data));
compareBounds(bounds([mesh]), bounds(imported.meshes));
assert.equal(updateProjectReferenceMesh(project, project.extensions.meshReferences[0].id, { visible: false }).extensions.meshReferences[0].visible, false);
const removed = prepareStudioV5Project(updateProjectReferenceMesh(project, project.extensions.meshReferences[0].id, { remove: true }));
assert.equal(removed.resources.length, 0);
checks.project = { selfContained: true, checksumVerified: true, canonicalRoundTrip: true, noExactBodyCreated: true, removalReleasesResource: true };
await writeFile('reports/mesh-exchange/reference-project.mcad', canonical);
const rejects = [];
async function reject(name, bytes, options) { await assert.rejects(importReferenceMesh(bytes, options)); rejects.push(name); }
await reject('false-extension', ascii, { format: 'obj', units: 'mm' });
await reject('truncated-stl', ascii.slice(0, 70), { format: 'stl', units: 'mm' });
await reject('invalid-index', encoder.encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 88\n'), { format: 'obj', units: 'mm' });
await reject('nonfinite-coordinate', encoder.encode('v NaN 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'), { format: 'obj', units: 'mm' });
await reject('unit-required', obj, { format: 'obj' });
for (const [name, update] of [
  ['external-buffer', candidate => { candidate.buffers[0].uri = 'https://example.invalid/model.bin'; }],
  ['external-image', candidate => { candidate.images = [{ uri: 'file:///private/image.png' }]; }],
  ['oversized-accessor', candidate => { candidate.accessors[0].count = 30_000_000; }],
  ['out-of-bounds-view', candidate => { candidate.bufferViews[1].byteLength = 1000; }],
  ['cycle', candidate => { candidate.nodes[0].children = [0]; }],
  ['compressed-extension', candidate => { candidate.extensionsRequired = ['KHR_draco_mesh_compression']; }],
  ['animation', candidate => { candidate.animations = [{}]; }],
  ['invalid-transform', candidate => { candidate.nodes[0].rotation = [1, 2, 3, 4]; }],
]) { const candidate = structuredClone(gltf); update(candidate); await reject(name, encoder.encode(JSON.stringify(candidate)), { format: 'gltf' }); }
const truncatedGlb = glb.slice(0, glb.length - 4); await reject('truncated-glb', truncatedGlb, { format: 'glb' });
for (const [name, update] of [
  ['corrupt-embedded-mesh', candidate => { candidate.resources[0].data = candidate.resources[0].data.slice(0, -4) + 'AAAA'; }],
  ['missing-mesh-resource', candidate => { candidate.resources = []; }],
  ['invalid-reference-identity', candidate => { delete candidate.extensions.meshReferences[0].id; }],
  ['exact-body-masquerade', candidate => { candidate.extensions.meshReferences[0].geometryKind = 'solid'; }],
]) { const candidate = structuredClone(project); update(candidate); assert.throws(() => prepareStudioV5Project(candidate)); rejects.push(name); }
assert.equal(network, 0);
checks.rejections = { count: rejects.length, cases: rejects, networkRequests: 0 };
const report = { schema: 'datumleaf.mesh-exchange/v1', ok: true, checks };
await writeFile('reports/mesh-exchange/report.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
