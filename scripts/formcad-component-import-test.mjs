import assert from 'node:assert/strict';
import { applyCadTransaction, cadCapabilityManifest } from '../src/static/studio-agent-service.js';
import { canonicalStudioV5Project, createStudioV5RuntimePartProject } from '../src/static/studio-v5-runtime-document.js';
import { createEquipmentProject } from '../src/static/formcad-equipment.js';
import { studioV5TranslationMatrix } from '../src/static/studio-v5-assembly.js';

const apply = (project, operations) => canonicalStudioV5Project(applyCadTransaction(project, {
  transactionId: 'component-import-transaction', label: 'Import a saved part atomically', expectedRevision: 0, atomic: true, operations,
}).project);
const blank = createStudioV5RuntimePartProject({ projectId: 'component-import-target', name: 'Import target', units: 'mm', features: [] });
const target = apply(blank, [{ kind: 'assembly.create', input: { id: 'import-root', name: 'Import root', occurrenceId: 'import-empty', fixed: true } }]);
const source = createEquipmentProject('linear-rail', { length: 420 }, { id: 'component-import-source' });
const input = { partId: 'imported-guide', occurrenceId: 'imported-guide-occ', sourceProject: source, name: 'Imported rail', occurrenceName: 'Left guide',
  fixed: true, baseTransform: studioV5TranslationMatrix([120, 300, 15]) };
const operation = { kind: 'component.import', input };
const targetBefore = JSON.stringify(target), sourceBefore = JSON.stringify(source);
const imported = apply(target, [operation]);
assert.equal(JSON.stringify(target), targetBefore); assert.equal(JSON.stringify(source), sourceBefore);
assert.equal(imported.projectId, target.projectId); assert.equal(imported.partDefinitions.length, 2);
const part = imported.partDefinitions.find((entry) => entry.id === input.partId); assert(part); assert.equal(part.name, 'Imported rail');
assert.equal(part.parameters.find((entry) => entry.name === 'length').value, 420);
const occurrence = imported.assemblyDefinitions[0].occurrences.find((entry) => entry.id === input.occurrenceId);
assert.deepEqual(occurrence.definition, { kind: 'part', partId: input.partId }); assert.deepEqual(occurrence.baseTransform, input.baseTransform); assert.equal(occurrence.fixed, true);
assert.equal(imported.rootDocument.kind, 'assembly');
const capability = cadCapabilityManifest().operations.find((entry) => entry.kind === 'component.import');
assert.equal(capability.state, 'available'); assert.equal(capability.supportsAtomicBatch, true);
const rejected = [];
const inchDisplaySource = { ...source, units: 'in' };
const crossDisplayImport = apply(target, [{ kind: 'component.import', input: { ...input, sourceProject: inchDisplaySource } }]);
assert.deepEqual(crossDisplayImport.partDefinitions, imported.partDefinitions, 'Display preference cannot alter imported canonical geometry');
assert.deepEqual(crossDisplayImport.assemblyDefinitions, imported.assemblyDefinitions, 'Display preference cannot alter placements');
for (const [label, destination, patch, message] of [
  ['duplicate part ID', imported, {}, /already|unique|duplicate/i],
  ['occurrence failure after part copy', target, { partId: 'new-part-before-occurrence-failure', occurrenceId: 'import-empty' }, /already|unique|duplicate/i],
  ['source assembly', target, { sourceProject: target }, /active document is a part/],
  ['unknown source units', target, { sourceProject: { ...source, units: 'furlong' } }, /units must be mm or in/],
  ['missing source geometry document', target, { sourceProject: { ...source, partDefinitions: [] } }, /part|definition/i],
  ['destination is not an assembly', blank, {}, /assembly/i],
]) {
  const before = JSON.stringify(destination);
  assert.throws(() => apply(destination, [{ kind: 'component.import', input: { ...input, ...patch } }]), message, label);
  assert.equal(JSON.stringify(destination), before, label + ' must fail before mutation'); rejected.push(label);
}
console.log(JSON.stringify({ ok: true, importedParts: 1, importedOccurrences: 1, sourceUnchanged: true, targetUnchangedUntilCommit: true, rejectedBeforeMutation: rejected }));
