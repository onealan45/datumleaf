import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import * as THREE from '../src/static/vendor/three.module.min.js';
import { createSharedSolidBatches } from '../src/static/formcad-render-batches.js';

const geometry = new THREE.BoxGeometry(10, 20, 30);
const material = new THREE.MeshStandardMaterial({ color: '#237d8c' });
const meshes = Array.from({ length: 10000 }, (_, index) => {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.bodyId = 'body-' + index;
  mesh.position.set((index % 100) * 20, Math.floor(index / 100) * 30, 0);
  mesh.updateMatrix();
  return mesh;
});
const started = performance.now();
const result = createSharedSolidBatches(THREE, meshes, { castShadow: true });
const elapsedMs = performance.now() - started;
assert.equal(result.objects.length, 1);
assert.equal(result.entries.size, 10000);
assert.equal(result.uniqueMeshes.length, 0);
const batch = result.objects[0];
assert.ok(batch instanceof THREE.InstancedMesh);
assert.notEqual(batch.geometry, geometry, 'batch disposal must not own the source geometry');
assert.equal(batch.count, 10000);
assert.equal(batch.castShadow, true);
for (const index of [0, 1, 99, 100, 3005, 9999]) {
  const matrix = new THREE.Matrix4();
  batch.getMatrixAt(index, matrix);
  assert.deepEqual(matrix.toArray(), meshes[index].matrix.toArray());
  assert.equal(result.entries.get('body-' + index).instanceIndex, index);
}
batch.updateMatrixWorld(true);
const raycaster = new THREE.Raycaster(new THREE.Vector3(60, 30, 100), new THREE.Vector3(0, 0, -1));
const hits = raycaster.intersectObject(batch);
assert.ok(hits.length > 0, 'rendered instance must exist at the solved transform');
assert.equal(hits[0].instanceId, 103);
assert.ok(Math.abs(hits[0].distance - 85) < 1e-8);
batch.setColorAt(103, new THREE.Color('#ff5500'));
const color = new THREE.Color();
batch.getColorAt(103, color);
assert.equal(color.getHexString(), 'ff5500');
batch.getColorAt(102, color);
assert.equal(color.getHexString(), '237d8c', 'selection color must not leak to other instances');

const negative = new THREE.Mesh(geometry, material);
negative.scale.set(-1, 1, 1);
negative.updateMatrix();
const unique = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 10), material);
const fallback = createSharedSolidBatches(THREE, [meshes[0], unique, negative]);
assert.equal(fallback.objects.length, 0);
assert.equal(fallback.uniqueMeshes.length, 3, 'unsupported negative transform and singleton geometry retain exact fallback');

const sourceBytes = Object.values(geometry.attributes).reduce((sum, attribute) => sum + attribute.array.byteLength, 0) + geometry.index.array.byteLength;
const instanceBytes = batch.instanceMatrix.array.byteLength + batch.instanceColor.array.byteLength;
const report = {
  schema: 'formcad.render-batches-test/v1', status: 'passed', instanceCount: 10000,
  sourceGeometryCount: 1, renderedSolidDrawObjects: result.objects.length,
  geometryBytes: sourceBytes, instanceBytes, totalBatchBytes: sourceBytes + instanceBytes,
  naiveDuplicatedGeometryBytes: sourceBytes * 10000,
  constructionMs: elapsedMs,
  checks: ['rigid instance matrices', 'real Three.js raycast and hit distance', 'per-instance colors', 'negative determinant fallback', 'independent disposal ownership'],
  limitation: 'CPU object and geometry test only; GPU frame time and Windows behavior require browser acceptance.',
};
await mkdir('test-results', { recursive: true });
await writeFile('test-results/formcad-render-batches.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
batch.dispose();
batch.geometry.dispose();
batch.material.dispose();
geometry.dispose();
unique.geometry.dispose();
material.dispose();
