import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemblyOccurrenceOwner, createAssemblyTreeRows, filterModelTreeRows, layoutModelTreeRows, modelTreeWindow } from '../src/static/studio-model-tree.js';

function fixture(count = 10000) {
  const assembly = { occurrences: [
    { id: 'first-root', name: 'First module', definition: { kind: 'part', partId: 'part-bearing' } },
    { id: 'second-root', name: 'Second module', definition: { kind: 'part', partId: 'part-bearing' } },
  ], occurrencePatterns: [], extensions: {} };
  const bodyResults = Array.from({ length: count }, (_, index) => ({ bodyId: 'body-' + index,
    bodyName: 'Bearing ' + index, sourceBodyId: 'source-bearing', occurrenceInstance: {
      occurrencePath: [index < count / 2 ? 'first-root' : 'second-root', 'leaf-' + index], occurrenceId: 'leaf-' + index,
      definition: { kind: 'part', partId: 'part-bearing' } } }));
  return createAssemblyTreeRows({ assembly, bodyResults, partDefinitions: [{ id: 'part-bearing', name: 'Analytic bearing' }],
    assemblyDefinitions: [], isExpanded: occurrence => occurrence.id === 'first-root' });
}

test('10,000 occurrence rows retain identities while the viewport window stays bounded', () => {
  const rows = fixture();
  assert.equal(rows.length, 10002);
  assert.equal(new Set(rows.map(row => row.key)).size, rows.length);
  const layout = layoutModelTreeRows(rows);
  for (const scrollTop of [0, 10000, layout.totalHeight - 480]) {
    const window = modelTreeWindow(layout, scrollTop, 480);
    assert(window.end - window.start <= 29);
    const visible = rows.slice(window.start, window.end);
    assert(visible.length > 0);
    assert(layout.offsets[window.start] <= scrollTop);
    assert(layout.offsets[window.end] >= Math.min(layout.totalHeight, scrollTop + 480));
  }
  const last = rows.at(-1);
  assert.equal(last.id, 'leaf-9999');
  assert.deepEqual(last.bodyIds, ['body-9999']);
  assert.equal(last.parentKey, 'occurrence:second-root');
  assert.equal(last.position, 5000); assert.equal(last.setSize, 5000);
});

test('search includes collapsed ancestors without changing the saved expansion state', () => {
  const rows = fixture(20);
  const original = structuredClone(rows);
  assert.equal(filterModelTreeRows(rows).rows.length, 12);
  const found = filterModelTreeRows(rows, '  BEARING 19  ');
  assert.equal(found.matchedCount, 1);
  assert.deepEqual(found.rows.map(row => row.id), ['second-root', 'leaf-19']);
  assert.deepEqual(filterModelTreeRows(rows, 'missing').rows, []);
  assert.deepEqual(filterModelTreeRows(rows, 'body-19').rows.map(row => row.id), ['second-root', 'leaf-19']);
  assert.deepEqual(filterModelTreeRows(rows, 'body-19', new Set(['occurrence:second-root'])).rows.map(row => row.id), ['second-root']);
  assert.deepEqual(rows, original);
  assert.equal(filterModelTreeRows(rows).rows.length, 12);
});

test('empty trees and exact row boundaries produce valid windows', () => {
  assert.deepEqual(modelTreeWindow(layoutModelTreeRows([]), 0, 500), { start: 0, end: 0 });
  const layout = layoutModelTreeRows(fixture(2), { regularHeight: 44, leafHeight: 44 });
  assert.deepEqual(modelTreeWindow(layout, 44, 44, 0), { start: 1, end: 3 });
  assert.equal(layout.offsets[layout.indexByKey.get('occurrence:second-root')], 88);
});

test('nested edit resolves the authored owner and rejects stale, generated and cyclic paths', () => {
  const occurrence = (id, assemblyId) => ({ id, definition: assemblyId ? { kind: 'assembly', assemblyId } : { kind: 'part', partId: 'plate' } });
  const project = { rootDocument: { kind: 'assembly', assemblyId: 'root' }, assemblyDefinitions: [
    { id: 'root', occurrences: [occurrence('module-a', 'module'), occurrence('module-b', 'module'), occurrence('direct')] },
    { id: 'module', occurrences: [occurrence('inner', 'inner')] },
    { id: 'inner', occurrences: [occurrence('leaf')] },
  ] };
  const before = structuredClone(project);
  for (const rootId of ['module-a', 'module-b']) assert.deepEqual(assemblyOccurrenceOwner(project, [rootId, 'inner', 'leaf']),
    { assemblyId: 'inner', occurrenceId: 'leaf' });
  assert.deepEqual(assemblyOccurrenceOwner(project, ['direct']), { assemblyId: 'root', occurrenceId: 'direct' });
  for (const invalid of [[], ['missing'], ['module-a', 'generated-leaf'], ['direct', 'leaf'], ['module-a', 'inner', 'missing']]) {
    assert.equal(assemblyOccurrenceOwner(project, invalid), null);
  }
  assert.deepEqual(project, before);
  project.assemblyDefinitions[2].occurrences.push(occurrence('loop', 'root'));
  assert.equal(assemblyOccurrenceOwner(project, ['module-a', 'inner', 'loop', 'module-a']), null);
  project.assemblyDefinitions[2].occurrences.push(occurrence('leaf'));
  assert.equal(assemblyOccurrenceOwner(project, ['module-a', 'inner', 'leaf']), null);
});
