import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as THREE from '../src/static/vendor/three.module.min.js';
import { createEdgeTemplate, createMergedEdgeBuffers } from '../src/static/formcad-render-batches.js';
import { baselineEdgeTemplate, baselineMergedEdgeGeometry } from '../tests/fixtures/render-edge-buffer-baseline.mjs';

const key = signature => JSON.stringify(signature || null);
const bytes = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength);
const edges = [
  { name: 'line-a', sig: { p: [1, 2, 3] }, points: Float32Array.from([1.1234567, -0, 3, 4, 5, -6, 4, 5, -6]) },
  { name: 'line-b', sig: { p: [7, 8, 9] }, points: Float32Array.from([7, 8, 9, -10, 11, 12]) },
  { name: 'empty', sig: {}, points: new Float32Array(0) },
];

function allocations(operation) {
  const original = globalThis.Float32Array, allocated = [];
  globalThis.Float32Array = new Proxy(original, { construct(target, args) {
    const array = Reflect.construct(target, args);
    allocated.push({ array, numericLength: typeof args[0] === 'number' });
    return array;
  } });
  try { return { value: operation(), allocated }; }
  finally { globalThis.Float32Array = original; }
}

test('unique edge templates retain exact coordinates, ordering, names and range ownership', () => {
  const before = baselineEdgeTemplate(THREE, edges);
  const { value: after, allocated } = allocations(() => createEdgeTemplate(THREE, edges));
  assert.deepEqual(after.entries, before.entries);
  assert(bytes(after.geometry.getAttribute('position').array).equals(bytes(before.geometry.getAttribute('position').array)));
  assert.equal(allocated.length, 1);
  assert.equal(allocated[0].numericLength, true);
  assert.equal(after.geometry.getAttribute('position').array, allocated[0].array);
  assert.equal(after.entries[0].sig, edges[0].sig);
  assert.equal(after.entries.length, 2);
  before.geometry.dispose(); after.geometry.dispose();
});

test('merged buffers match the old writer byte for byte across rotations, mirrors and selected edges', () => {
  const template = createEdgeTemplate(THREE, edges);
  const transforms = [new THREE.Matrix4(), new THREE.Matrix4().makeRotationZ(0.37).setPosition(1.25, -9, 14),
    new THREE.Matrix4().makeScale(-1, 1, 1).setPosition(-999, 0.1, 0)];
  const lines = transforms.map((matrix, index) => ({ geometry: template.geometry, matrix,
    userData: { edgeEntries: template.entries, baseColor: index === 1 ? '#08a7c4' : 0x30475c,
      pickedSignatures: new Set(index === 2 ? [key(edges[0].sig)] : []) } }));
  const before = baselineMergedEdgeGeometry(THREE, lines, key);
  const { value: after, allocated } = allocations(() => createMergedEdgeBuffers(THREE, lines, key));
  assert.equal(after.vertexCount, 18);
  assert(bytes(after.positions).equals(bytes(before.getAttribute('position').array)));
  assert(bytes(after.colors).equals(bytes(before.getAttribute('color').array)));
  assert.equal(allocated.length, 2);
  assert(allocated.every(entry => entry.numericLength && entry.array.length === 54));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(after.positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(after.colors, 3));
  assert.equal(geometry.getAttribute('position').array, after.positions);
  assert.equal(geometry.getAttribute('color').array, after.colors);
  geometry.dispose(); before.dispose(); template.geometry.dispose();
});

test('empty edges and empty buckets allocate no coordinate payload', () => {
  const template = createEdgeTemplate(THREE, []);
  assert.equal(template.geometry.getAttribute('position').array.byteLength, 0);
  assert.deepEqual(template.entries, []);
  const merged = createMergedEdgeBuffers(THREE, [], key);
  assert.equal(merged.vertexCount, 0);
  assert.equal(merged.positions.byteLength + merged.colors.byteLength, 0);
  template.geometry.dispose();
});

test('the real selection updater avoids full topology for empty and whole-body selections', async () => {
  const source = await readFile(new URL('../src/static/studio.js', import.meta.url), 'utf8');
  const start = source.indexOf('  function updateV6SelectionVisuals() {');
  const end = source.indexOf('\n  function syncInspectionDisplay(', start);
  assert(start > 0 && end > start);
  const body = source.slice(start, end);
  for (const selection of [[], [{ kind: 'body', id: 'body-1' }], [{ owner: { kind: 'body', id: 'body-1' } }]]) {
    let cleared = 0, requested = 0, topologyCalls = 0;
    const updater = new Function('clearV6SelectionOverlays', 'currentV6Selections', 'v6TopologyInventory', 'requestSceneRender',
      'v6TopologySelectionMatches', body + '\nreturn updateV6SelectionVisuals;')(
      () => cleared++, () => selection, () => { topologyCalls++; return []; }, () => requested++, () => false);
    updater();
    assert.equal(cleared, 1); assert.equal(requested, 1);
    assert.equal(topologyCalls, selection.some(ref => ref.owner) ? 1 : 0);
  }
});
