import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CadCommandService, applyCadTransaction } from '../src/static/studio-agent-service.js';
import { createStudioV5Measurement, studioV5Measurements } from '../src/static/studio-v5-inspection.js';
import { canonicalStudioV5Project, createStudioV5AssemblyFromPart } from '../src/static/studio-v5-runtime-document.js';
import { createMeasurementRing } from '../tests/fixtures/measurement-ui.mjs';
import { buildCadUiCommandTransaction, cadUiTopologyStableId } from '../src/static/studio-v6-interaction.js';

const transaction = (operations) => ({ transactionId: 'measurement-scope-test', expectedRevision: 0,
  atomic: true, label: 'Verify scoped measurement and parameter changes', operations });

function scopedProject() {
  let project = createMeasurementRing();
  const part = project.partDefinitions.find(entry => entry.id === project.rootDocument.partId);
  project = createStudioV5Measurement(project, { id: 'measurement-part', name: 'Part envelope', kind: 'bounding-box',
    definition: { bodyIds: [part.bodies[0].id] } });
  project = createStudioV5AssemblyFromPart(project, { id: 'measurement-assembly-owner', occurrenceId: 'ring-occurrence',
    name: 'Measurement assembly' });
  project = createStudioV5Measurement(project, { id: 'measurement-assembly', name: 'Assembly envelope', kind: 'bounding-box',
    definition: { bodyIds: ['ring-occurrence:' + part.bodies[0].id] } });
  return { project: canonicalStudioV5Project(project), partId: part.id };
}

test('part and assembly measurements are queryable with their correct tree parent', async () => {
  const { project, partId } = scopedProject();
  const service = new CadCommandService({ project });
  const tree = (await service.query({ kind: 'project.tree', pageSize: 1000 })).items;
  for (const [id, name, parent] of [
    ['measurement-part', 'Part envelope', { kind: 'part', id: partId }],
    ['measurement-assembly', 'Assembly envelope', { kind: 'assembly', id: 'measurement-assembly-owner' }],
  ]) {
    const node = tree.find(entry => entry.kind === 'measurement' && entry.id === id);
    assert(node, id + ' must appear in project.tree');
    assert.deepEqual(node.parent, parent);
    const detail = await service.query({ kind: 'entity.detail', entity: { kind: 'measurement', id } });
    assert.equal(detail.value.name, name);
    assert.equal(detail.value.kind, 'bounding-box');
    const search = await service.query({ kind: 'entity.search', query: name });
    assert(search.items.some(entry => entry.kind === 'measurement' && entry.id === id));
  }
  await assert.rejects(service.query({ kind: 'entity.detail', entity: { kind: 'measurement', id: 'missing-measurement' } }),
    error => error.code === 'MISSING_REFERENCE');
});

test('measurement update and delete address the active part without changing assembly measurements', () => {
  const { project, partId } = scopedProject();
  project.rootDocument = { kind: 'part', partId };
  assert.deepEqual(studioV5Measurements(project).map(entry => entry.id), ['measurement-part']);
  const before = structuredClone(project);
  const updated = applyCadTransaction(project, transaction([{ kind: 'measurement.update',
    input: { measurementId: 'measurement-part', patch: { name: 'Edited part envelope' } } }]));
  assert.deepEqual(updated.changeSet.updated.filter(entry => entry.kind === 'measurement'),
    [{ kind: 'measurement', id: 'measurement-part', name: 'Edited part envelope' }]);
  assert.deepEqual(updated.project.assemblyDefinitions, before.assemblyDefinitions);
  assert.deepEqual(project, before);
  const deleted = applyCadTransaction(updated.project, transaction([{ kind: 'measurement.delete',
    input: { measurementId: 'measurement-part' } }]));
  assert.deepEqual(deleted.changeSet.deleted.filter(entry => entry.kind === 'measurement'),
    [{ kind: 'measurement', id: 'measurement-part', name: 'Edited part envelope' }]);
  assert.deepEqual(studioV5Measurements(deleted.project), []);
  assert.deepEqual(deleted.project.assemblyDefinitions, before.assemblyDefinitions);
  assert.throws(() => applyCadTransaction(project, transaction([{ kind: 'measurement.delete',
    input: { measurementId: 'measurement-assembly' } }])), /no longer exists/);
});

test('part parameter previews expose scoped before and after values and preserve a same-name project parameter', async () => {
  const project = createMeasurementRing();
  const part = project.partDefinitions.find(entry => entry.id === project.rootDocument.partId);
  const parameter = part.parameters.find(entry => entry.name === 'outer_dia');
  project.parameters.push({ id: 'project-outer-dia', name: parameter.name, value: 100 });
  const service = new CadCommandService({ project });
  const before = service.snapshot();
  const preview = await service.preview(transaction([{ kind: 'parameter.update',
    input: { partId: part.id, parameterId: parameter.id, value: 34.987654 } }]), { granted: ['project.edit'] });
  assert.deepEqual(preview.changeSet.parameterDiffs, [{ parameter: { kind: 'parameter', id: parameter.id }, partId: part.id,
    before: parameter.value, after: 34.987654, nameBefore: parameter.name, nameAfter: parameter.name }]);
  const proposed = service.previewSnapshot(preview.previewId, 0);
  assert.equal(proposed.project.parameters.find(entry => entry.id === 'project-outer-dia').value, 100);
  assert.equal(proposed.project.partDefinitions.find(entry => entry.id === part.id).parameters
    .find(entry => entry.id === parameter.id).value, 34.987654);
  assert.deepEqual(service.snapshot(), before, 'Preview must not change the current document.');
  const global = await service.preview(transaction([{ kind: 'parameter.update',
    input: { parameterId: 'project-outer-dia', value: 101 } }]), { granted: ['project.edit'] });
  assert.deepEqual(global.changeSet.parameterDiffs, [{ parameter: { kind: 'parameter', id: 'project-outer-dia' },
    before: 100, after: 101, nameBefore: parameter.name, nameAfter: parameter.name }]);
  assert.equal(service.previewSnapshot(global.previewId, 0).project.partDefinitions.find(entry => entry.id === part.id)
    .parameters.find(entry => entry.id === parameter.id).value, parameter.value);
});

test('radius and diameter authoring accept a persistent sphere face and reject a cone', () => {
  const reference = { owner: { kind: 'body', id: 'sphere-body' },
    stableId: cadUiTopologyStableId('sphere-face', 'face:fallback'), expectedGeometry: 'sphere',
    topologySignature: { kind: 'face', topologyKind: 'spherical-face', p: [0, 0, 12.3456789],
      c: [0, 0, 0], r: 12.3456789, n: [0, 0, 1] } };
  for (const measurementKind of ['radius', 'diameter']) {
    const draft = { commandId: 'inspection.measure', draftId: 'sphere-draft', baseRevision: 0,
      inputValues: { name: 'Sphere ' + measurementKind, measurementKind },
      generatedIds: { measurementId: 'sphere-' + measurementKind },
      boundSelections: { bodies: [reference.owner], references: [reference] } };
    const build = draft => buildCadUiCommandTransaction({ draft, expectedRevision: 0, transactionId: 'sphere-command' });
    const operation = build(draft).transaction.operations[0];
    assert.equal(operation.input.definition.references[0].name, 'sphere-face');
    assert.equal(operation.input.definition.references[0].topologyKind, 'face');
    const wrong = structuredClone(draft);
    wrong.boundSelections.references[0].expectedGeometry = 'cone';
    assert.throws(() => build(wrong), /required geometry/);
  }
});
