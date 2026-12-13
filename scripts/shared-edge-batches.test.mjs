import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from '../src/static/vendor/three.module.min.js';
import { createEdgeTemplate, createMergedEdgeBuffers, createSharedEdgeBatches } from '../src/static/formcad-render-batches.js';

const signatureKey = value => JSON.stringify(value);
const sourceEdges = [
  { name: 'horizontal', sig: { l: 4 }, points: Float32Array.of(-2, -1, 0, 2, -1, 0) },
  { name: 'vertical', sig: { l: 2 }, points: Float32Array.of(2, -1, 0, 2, 1, 0) },
];
function line(template, matrix, baseColor = 0x30475c) {
  const value = new THREE.LineSegments(template.geometry, new THREE.LineBasicMaterial());
  value.matrix.copy(matrix);
  value.userData = { edgeEntries: template.entries, baseColor, pickedSignatures: new Set() };
  return value;
}
function dispose(objects) {
  for (const object of objects) { object.geometry.dispose(); object.material.dispose(); }
}

test('all repeated edge coordinates, rotations, reflections and colors survive instancing', () => {
  const template = createEdgeTemplate(THREE, sourceEdges);
  const lines = [line(template, new THREE.Matrix4()),
    line(template, new THREE.Matrix4().makeRotationZ(0.37).setPosition(50, 20, -10), '#09a7c4'),
    line(template, new THREE.Matrix4().makeScale(-1, 1, 1).setPosition(-20, 30, 10), '#d04030')];
  const reference = createMergedEdgeBuffers(THREE, lines, signatureKey);
  const result = createSharedEdgeBatches(THREE, lines);
  assert.equal(result.objects.length, 1);
  assert.equal(result.uniqueLines.length, 0);
  const batch = result.objects[0];
  assert.equal(batch.geometry.instanceCount, lines.length);
  const points = batch.geometry.getAttribute('position');
  assert.notEqual(points, template.geometry.getAttribute('position'));
  assert.deepEqual(points.array, template.geometry.getAttribute('position').array);
  const matrices = batch.geometry.getAttribute('occurrenceMatrix0').data.array;
  const colors = batch.geometry.getAttribute('color');
  for (let occurrence = 0; occurrence < lines.length; occurrence++) {
    const matrix = new THREE.Matrix4().fromArray(matrices, occurrence * 16);
    for (let vertex = 0; vertex < points.count; vertex++) {
      const point = new THREE.Vector3().fromBufferAttribute(points, vertex).applyMatrix4(matrix);
      for (const [axis, actual] of point.toArray().entries()) {
        const offset = (occurrence * points.count + vertex) * 3 + axis;
        assert(Math.abs(actual - reference.positions[offset]) < 1e-5);
        assert.equal(colors.array[occurrence * 3 + axis], reference.colors[offset]);
      }
    }
  }
  const original = template.geometry.getAttribute('position').array.slice();
  dispose(result.objects);
  assert.deepEqual(template.geometry.getAttribute('position').array, original);
  template.geometry.dispose();
  for (const value of lines) value.material.dispose();
});

test('selected, partial-range and singleton lines preserve the existing exact fallback', () => {
  const template = createEdgeTemplate(THREE, sourceEdges);
  const lines = Array.from({ length: 4 }, (_, index) => line(template, new THREE.Matrix4().makeTranslation(index * 10, 0, 0)));
  lines[2].userData.pickedSignatures.add(signatureKey(sourceEdges[0].sig));
  lines[3].userData.edgeEntries = [template.entries[1]];
  const result = createSharedEdgeBatches(THREE, lines);
  assert.equal(result.objects.length, 1);
  assert.equal(result.objects[0].geometry.instanceCount, 2);
  assert.deepEqual(result.uniqueLines, lines.slice(2));
  const fallback = createMergedEdgeBuffers(THREE, result.uniqueLines, signatureKey);
  const expected = createMergedEdgeBuffers(THREE, lines.slice(2), signatureKey);
  assert.deepEqual(fallback, expected);
  const singleton = createSharedEdgeBatches(THREE, lines.slice(0, 1));
  assert.deepEqual(singleton, { objects: [], uniqueLines: lines.slice(0, 1) });
  dispose(result.objects); template.geometry.dispose();
  for (const value of lines) value.material.dispose();
});

test('ten thousand occurrences retain one edge source and bounded placement storage', () => {
  const template = createEdgeTemplate(THREE, sourceEdges);
  const lines = Array.from({ length: 10_000 }, (_, index) => line(template, new THREE.Matrix4().makeTranslation(index % 100, Math.floor(index / 100), 0)));
  const result = createSharedEdgeBatches(THREE, lines);
  assert.equal(result.objects.length, 1);
  const geometry = result.objects[0].geometry;
  assert.equal(geometry.getAttribute('position').array.length, 12);
  assert.equal(geometry.getAttribute('occurrenceMatrix0').data.array.byteLength, 10_000 * 16 * 4);
  assert.equal(geometry.getAttribute('color').array.byteLength, 10_000 * 3 * 4);
  assert.equal(geometry.instanceCount, 10_000);
  dispose(result.objects); template.geometry.dispose();
  for (const value of lines) value.material.dispose();
});

test('empty lines create no render objects', () => {
  assert.deepEqual(createSharedEdgeBatches(THREE, []), { objects: [], uniqueLines: [] });
});
