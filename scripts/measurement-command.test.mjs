import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCadUiCommandTransaction, cadUiTopologyStableId } from '../src/static/studio-v6-interaction.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { createEquipmentProject } from '../src/static/formcad-equipment.js';
import { canonicalStudioV5Project, prepareStudioV5RuntimeProject } from '../src/static/studio-v5-runtime-document.js';

test('visible measurement commands preserve persistent references and reject the wrong owner or geometry', () => {
  const edge = { owner: { kind: 'body', id: 'body-a' }, stableId: cadUiTopologyStableId('edge-a', 'edge:fallback'),
    topologySignature: { kind: 'edge', p: [0, 0, 5], l: 10, curveType: 'LINE' }, expectedGeometry: 'line' };
  const draft = { commandId: 'inspection.measure', draftId: 'draft-measure', baseRevision: 0,
    inputValues: { name: 'Exact length', measurementKind: 'edge-length' }, generatedIds: { measurementId: 'measure-a' },
    boundSelections: { bodies: [{ kind: 'body', id: 'body-a' }], references: [edge] } };
  const build = value => buildCadUiCommandTransaction({ draft: value, expectedRevision: 0, transactionId: 'measure-transaction' });
  const operation = build(draft).transaction.operations[0];
  assert.deepEqual(operation.input.definition.references, [{ bodyId: 'body-a', name: 'edge-a', topologyKind: 'edge',
    signature: { p: [0, 0, 5], l: 10, curveType: 'LINE' } }]);
  const wrongOwner = structuredClone(draft); wrongOwner.boundSelections.bodies[0].id = 'body-b';
  assert.throws(() => build(wrongOwner), /selected bodies/);
  const wrongGeometry = structuredClone(draft); wrongGeometry.inputValues.measurementKind = 'radius';
  assert.throws(() => build(wrongGeometry), /required geometry/);
  const unnamed = structuredClone(draft); unnamed.boundSelections.references[0].stableId = 'edge:fallback';
  assert.throws(() => build(unnamed), /persistent topology name/);
});

test('part parameter changes stay in their explicit scope and leave the input document intact', () => {
  const project = canonicalStudioV5Project(prepareStudioV5RuntimeProject(createEquipmentProject('bearing',
    { outer_dia: 30, bore_dia: 12, width: 10 }, { id: 'scoped-bearing' })));
  const part = project.partDefinitions[0], parameter = part.parameters.find(entry => entry.name === 'outer_dia');
  project.parameters.push({ id: 'project-diameter', name: 'outer_dia', value: 100 });
  const edit = input => applyCadTransaction(project, { transactionId: 'parameter-scope', label: 'Edit scoped diameter',
    expectedRevision: 0, atomic: true, operations: [{ kind: 'parameter.update', input }] });
  const result = edit({ partId: part.id, parameterId: parameter.id, value: 34 });
  assert.equal(result.project.partDefinitions[0].parameters.find(entry => entry.id === parameter.id).value, 34);
  assert.equal(result.project.parameters[0].value, 100);
  assert.equal(part.parameters.find(entry => entry.id === parameter.id).value, 30);
  assert.throws(() => edit({ parameterId: parameter.id, value: 99 }), /does not exist/);
  assert.throws(() => edit({ partId: 'missing-part', parameterId: parameter.id, value: 99 }), /does not exist/);
  assert.throws(() => edit({ partId: part.id, parameterId: 'project-diameter', value: 99 }), /does not exist/);
  assert.equal(edit({ parameterId: 'project-diameter', value: 101 }).project.parameters[0].value, 101);
});
