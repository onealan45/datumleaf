import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from '../src/static/vendor/three.module.min.js';
import { createEdgeTemplate, createSharedEdgeBatches, createSharedSolidBatches } from '../src/static/formcad-render-batches.js';

function repeatedSolid(geometry) {
  const material = new THREE.MeshStandardMaterial();
  const meshes = [0, 1].map(index => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.bodyId = 'solid-' + index;
    mesh.matrix.makeTranslation(3 * index, 0, 0);
    return mesh;
  });
  const { objects: [batch] } = createSharedSolidBatches(THREE, meshes);
  material.dispose();
  return batch;
}

test('a repeated solid shares static bytes with distinct upload and disposal ownership', () => {
  const source = new THREE.BufferGeometry();
  source.setAttribute('position', new THREE.BufferAttribute(Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), 3));
  source.setIndex(new THREE.BufferAttribute(Uint32Array.of(0, 1, 2), 1));
  source.computeVertexNormals();
  source.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9), 3));
  source.setDrawRange(0, 3);
  source.addGroup(0, 3, 0);
  let disposed = 0;
  source.addEventListener('dispose', () => disposed++);
  const batch = repeatedSolid(source);
  assert.notEqual(batch.geometry, source);
  assert.deepEqual(batch.geometry.groups, source.groups);
  assert.deepEqual(batch.geometry.drawRange, source.drawRange);
  assert.equal(batch.geometry.hasAttribute('color'), false);
  assert.equal(source.hasAttribute('color'), true);
  for (const key of ['position', 'normal', 'index']) {
    const attribute = geometry => key === 'index' ? geometry.index : geometry.getAttribute(key);
    const shared = attribute(batch.geometry), original = attribute(source);
    assert.notEqual(shared, original);
    assert.equal(shared.array.buffer, original.array.buffer);
    const version = original.version;
    shared.needsUpdate = true;
    assert.equal(original.version, version);
  }
  const ray = new THREE.Raycaster(new THREE.Vector3(3.25, 0.25, 1), new THREE.Vector3(0, 0, -1));
  assert.equal(ray.intersectObject(batch)[0].instanceId, 1);
  batch.dispose(); batch.material.dispose(); batch.geometry.dispose();
  assert.equal(disposed, 0);
  source.dispose();
  assert.equal(disposed, 1);
});

test('dynamic source updates remain independent of a displayed batch', () => {
  const source = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), 3);
  source.setAttribute('position', positions.setUsage(THREE.DynamicDrawUsage));
  const batch = repeatedSolid(source);
  positions.setX(0, 2);
  assert.equal(batch.geometry.getAttribute('position').getX(0), 0);
  batch.dispose(); batch.material.dispose(); batch.geometry.dispose(); source.dispose();
});

test('degenerate edge ranges and selection indices survive batch disposal', () => {
  const template = createEdgeTemplate(THREE, [
    { sig: 'point', points: Float32Array.of(-1, 0, 0, -1, 0, 0) },
    { sig: 'line', points: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 0, 0, 2, 0, 0) },
  ]);
  const lines = [0, 1].map(() => {
    const line = new THREE.LineSegments(template.geometry, new THREE.LineBasicMaterial());
    line.userData.edgeEntries = template.entries;
    return line;
  });
  const { objects: [batch] } = createSharedEdgeBatches(THREE, lines);
  const source = template.geometry.getAttribute('position');
  const display = batch.geometry.getAttribute('position');
  assert.notEqual(source, display);
  assert.equal(source.array.buffer, display.array.buffer);
  assert.deepEqual(template.entries.map(({ start, count }) => [start, count]), [[0, 2], [2, 6]]);
  batch.geometry.dispose(); batch.material.dispose();
  const ray = new THREE.Raycaster(new THREE.Vector3(1.5, 0, 1), new THREE.Vector3(0, 0, -1));
  ray.params.Line.threshold = 0.01;
  const [hit] = ray.intersectObject(lines[0]);
  assert.equal(hit.index, 6);
  assert.equal(template.entries.find(entry => hit.index >= entry.start && hit.index < entry.start + entry.count).sig, 'line');
  for (const line of lines) line.material.dispose();
  template.geometry.dispose();
});
