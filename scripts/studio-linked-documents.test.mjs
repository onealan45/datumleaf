import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cloneStudioTemplateDocument, STUDIO_TEMPLATES } from '../src/static/studio-templates.js';
import { createEmptyStudioV5PartProject, createStudioV5PartProject, prepareStudioV5Project } from '../src/static/studio-project-v5.js';
import { createExternalHoleProject, externalHoleIds } from '../tests/fixtures/external-hole-project.mjs';
import { resolveStudioExternalSketchPart } from '../src/static/studio-external-sketch.js';
import { solveStudioV5Assembly } from '../src/static/studio-v5-assembly.js';
import {
  assignStudioV5BodyMaterial, assignStudioV5OccurrenceAppearance, ensureStudioV5GenericMaterials, studioV5AppearanceMap,
} from '../src/static/studio-v5-inspection.js';
import { createStudioV5AssemblyFromPart, studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import {
  attachPart, attachParts, createAssembly, partFileId, readAssembly, readPart, resolveAssembly, splitAssembly, writePart,
} from '../src/static/studio-linked-documents.js';

const example = name => prepareStudioV5Project(JSON.parse(readFileSync(new URL('../examples/' + name + '.mcad', import.meta.url))));
const plate = () => cloneStudioTemplateDocument('four-hole-plate');
const encode = value => new TextEncoder().encode(JSON.stringify(value));
const files = split => new Map(split.parts.map(part => [part.fileId, part.bytes]));
const reopen = split => resolveAssembly(readAssembly(split.bytes), files(split));
const withMaterial = (project, index, material) => {
  const part = project.partDefinitions[index];
  return assignStudioV5BodyMaterial(ensureStudioV5GenericMaterials(project), part.id, part.bodies[0].id, 'material-generic-' + material);
};
const occurrences = project => solveStudioV5Assembly(project, project.rootDocument.assemblyId, {
  enumerateOnly: true, previousByAssembly: new Map(),
}).leafOccurrences;

for (const name of ['automation-cell', 'process-equipment']) {
  test(name + ' preserves assembly hierarchy, mates, configurations and editable definitions', () => {
    const source = example(name);
    const original = studioV5CanonicalHash(source);
    const split = splitAssembly(source);
    const manifest = readAssembly(split.bytes);
    assert.equal(split.parts.length, source.partDefinitions.length);
    assert.equal(manifest.links.length, source.partDefinitions.length);
    assert.equal('partDefinitions' in manifest.document, false);
    assert.equal('partConfigurationSets' in manifest.document, false);
    assert.deepEqual(manifest.document.assemblyDefinitions, source.assemblyDefinitions);
    assert.ok(occurrences(source).length > split.parts.length);
    const expected = new Map(source.partDefinitions.map(part => [part.id, part]));
    for (const file of split.parts) {
      const { fileId, document } = readPart(file.bytes);
      assert.equal(fileId, file.fileId);
      assert.equal(file.hash, createHash('sha256').update(file.bytes).digest('hex'));
      assert.deepEqual(document.partDefinitions, [expected.get(file.partId)]);
      assert.deepEqual(document.assemblyDefinitions, []);
      assert.deepEqual(document.partConfigurationSets, source.partConfigurationSets.filter(set => set.partId === file.partId));
    }
    const resolved = reopen(split);
    assert.deepEqual(resolved.changedPartIds, []);
    assert.equal(studioV5CanonicalHash(resolved.document), original);
    assert.equal(studioV5CanonicalHash(source), original);
    const again = splitAssembly(resolved.document, resolved.manifest);
    assert.deepEqual(again.bytes, split.bytes);
    assert.deepEqual(again.parts, split.parts);
  });
}

test('each built-in template supports separate documents, including two files from one part template', () => {
  for (const { id } of STUDIO_TEMPLATES) {
    const project = cloneStudioTemplateDocument(id);
    let split;
    if (project.rootDocument.kind === 'part') {
      const first = createAssembly(project);
      const second = attachPart(first.document, first.manifest, writePart(project).bytes, 'second.dpart');
      assert.equal(second.document.partDefinitions.length, 2, id);
      split = splitAssembly(second.document, second.manifest);
    } else {
      split = splitAssembly(project);
    }
    const opened = reopen(split);
    assert.deepEqual(splitAssembly(opened.document, opened.manifest).bytes, split.bytes, id);
  }
});

test('one thousand placements keep one file and one definition', () => {
  const base = createAssembly(plate());
  const assembly = base.document.assemblyDefinitions[0];
  const original = assembly.occurrences[0];
  assembly.occurrences = Array.from({ length: 1000 }, (_, index) => {
    const item = structuredClone(original);
    item.id = 'occurrence-' + index;
    item.baseTransform[12] = 100 * index;
    return item;
  });
  const split = splitAssembly(base.document, base.manifest);
  assert.equal(split.parts.length, 1);
  assert.equal(split.manifest.links.length, 1);
  const opened = reopen(split);
  assert.equal(opened.document.partDefinitions.length, 1);
  assert.deepEqual(opened.document.assemblyDefinitions[0].occurrences, assembly.occurrences);
  split.parts[0].bytes.fill(0);
  const intact = splitAssembly(opened.document, opened.manifest);
  assert.equal(readPart(intact.parts[0].bytes).fileId, split.parts[0].fileId);
  assert.equal(intact.parts[0].hash, split.parts[0].hash);
});

test('editing one independent rail file updates both placements and preserves mate references', () => {
  const source = example('automation-cell');
  const split = splitAssembly(source);
  const rail = split.parts.find(entry => entry.partId === 'part-automation-rail');
  const { document, fileId } = readPart(rail.bytes);
  document.partDefinitions[0].parameters.find(param => param.name === 'length').value = 510;
  const changed = writePart(document, fileId);
  const selected = files(split).set(fileId, changed.bytes);
  const result = resolveAssembly(readAssembly(split.bytes), selected);
  assert.deepEqual(result.changedPartIds, [rail.partId]);
  const placements = occurrences(result.document).filter(entry => entry.definition.partId === rail.partId);
  assert.equal(placements.length, 2);
  assert.notDeepEqual(placements[0].transform, placements[1].transform);
  const definitions = new Map(result.document.partDefinitions.map(part => [part.id, part]));
  for (const placement of placements) {
    const part = definitions.get(placement.definition.partId);
    assert.equal(part.parameters.find(param => param.name === 'length').value, 510);
  }
  assert.deepEqual(result.document.assemblyDefinitions, source.assemblyDefinitions);
  assert.deepEqual(resolveAssembly(result.manifest, selected).changedPartIds, []);
  const invalid = readPart(changed.bytes).document;
  invalid.partDefinitions[0].referenceGeometry = invalid.partDefinitions[0].referenceGeometry.filter(datum => !datum.id.endsWith(':pair-axis-y'));
  const broken = files(split).set(fileId, writePart(invalid, fileId).bytes);
  assert.throws(() => resolveAssembly(result.manifest, broken), { code: 'MISSING_REFERENCE' });
  assert.deepEqual(resolveAssembly(result.manifest, selected).document, result.document);
});

test('independent files from the same template retain their own parameters, local IDs, metadata and bytes', () => {
  const source = plate();
  const first = writePart(source);
  const second = writePart(source);
  assert.notEqual(first.fileId, second.fileId);
  assert.notEqual(readPart(first.bytes).document.projectId, readPart(second.bytes).document.projectId);
  const base = createAssembly(source, first.fileId, 'base.dpart');
  assert.notEqual(base.document.projectId, first.fileId);
  const repeated = attachPart(base.document, base.manifest, first.bytes, 'renamed.dpart', [130, 0, 0]);
  assert.equal(repeated.document.partDefinitions.length, 1);
  assert.equal(repeated.document.assemblyDefinitions[0].occurrences.length, 2);
  assert.deepEqual(repeated.document.assemblyDefinitions[0].occurrences[1].baseTransform.slice(12, 15), [130, 0, 0]);
  const formatted = new TextEncoder().encode(JSON.stringify(JSON.parse(new TextDecoder().decode(second.bytes)), null, 2));
  const independent = attachPart(repeated.document, repeated.manifest, formatted, 'copy.dpart', [260, 0, 0]);
  assert.equal(independent.document.partDefinitions.length, 2);
  const [one, two] = independent.document.partDefinitions;
  assert.notEqual(one.id, two.id);
  assert.notEqual(one.bodies[0].id, two.bodies[0].id);
  assert.equal(one.name, two.name);
  const split = splitAssembly(independent.document, independent.manifest);
  assert.equal(split.parts.length, 2);
  assert.deepEqual(files(split).get(second.fileId), formatted);
  const reopened = reopen(split);
  assert.deepEqual(reopened.document, independent.document);
  const revised = readPart(formatted);
  revised.document.parameters[0].value = 106;
  const edited = writePart(revised.document, revised.fileId);
  const refreshed = resolveAssembly(reopened.manifest, files(split).set(second.fileId, edited.bytes));
  assert.deepEqual(refreshed.changedPartIds, [two.id]);
  assert.deepEqual(refreshed.document.partDefinitions.map(part => part.parameters[0].value), [80, 106]);
  assert.deepEqual(refreshed.document.assemblyDefinitions, independent.document.assemblyDefinitions);
  const changed = structuredClone(refreshed.document);
  changed.partDefinitions[1].parameters[0].value = 120;
  const saved = splitAssembly(changed, refreshed.manifest);
  const originalCoordinates = readPart(files(saved).get(second.fileId)).document;
  assert.deepEqual(originalCoordinates.partDefinitions, source.partDefinitions);
  assert.equal(originalCoordinates.parameters[0].value, 120);
  assert.deepEqual(originalCoordinates.metadata, source.metadata);
  assert.deepEqual(files(saved).get(first.fileId), first.bytes);
  assert.deepEqual(reopen(saved).document, changed);
});

test('editing inherited parameters on an exported native part leaves the assembly defaults in place', () => {
  const assembly = createStudioV5AssemblyFromPart(plate(), { id: 'assembly', occurrenceId: 'first' });
  const split = splitAssembly(assembly);
  const { document, fileId } = readPart(split.parts[0].bytes);
  document.parameters[0].value = 101;
  const edited = writePart(document, fileId);
  const result = resolveAssembly(readAssembly(split.bytes), files(split).set(fileId, edited.bytes));
  assert.equal(result.document.parameters[0].value, 80);
  assert.equal(result.document.partDefinitions[0].parameters[0].value, 101);
  const saved = splitAssembly(result.document, result.manifest);
  assert.deepEqual(saved.parts[0].bytes, edited.bytes);
  assert.deepEqual(reopen(saved).document, result.document);
});

test('an occurrence keeps its finish when its part no longer uses or stores that material', () => {
  const base = createAssembly(withMaterial(plate(), 0, 'steel'));
  const appearanceId = 'appearance-generic-steel';
  const occurrence = base.document.assemblyDefinitions[0].occurrences[0];
  const assembly = assignStudioV5OccurrenceAppearance(base.document, occurrence.id, appearanceId);
  const split = splitAssembly(assembly, base.manifest);
  const { fileId, bytes } = split.parts[0];
  const replacement = withMaterial(readPart(bytes).document, 0, 'aluminum');
  replacement.materials = replacement.materials.filter(material => material.appearanceId !== appearanceId);
  const changed = files(split).set(fileId, writePart(replacement, fileId).bytes);
  const updated = resolveAssembly(readAssembly(split.bytes), changed);
  const missing = readAssembly(split.bytes);
  missing.document.materials = [];
  assert.throws(() => resolveAssembly(missing, changed), { code: 'MISSING_REFERENCE' });
  const saved = splitAssembly(updated.document, updated.manifest);
  for (const { document } of [updated, reopen(saved)]) {
    assert.equal(document.partDefinitions[0].bodies[0].materialId, 'material-generic-aluminum');
    assert.equal(document.assemblyDefinitions[0].occurrences[0].appearanceOverrideId, appearanceId);
    assert.deepEqual(studioV5AppearanceMap(document).get(appearanceId), studioV5AppearanceMap(assembly).get(appearanceId));
  }
  const conflict = readPart(bytes).document;
  conflict.materials.find(item => item.appearanceId === appearanceId).extensions.studioAppearance.baseColor = '#000000';
  changed.set(fileId, writePart(conflict, fileId).bytes);
  assert.throws(() => resolveAssembly(readAssembly(split.bytes), changed), { code: 'LINK_CONFLICT' });
  conflict.materials.find(item => item.appearanceId === appearanceId).id = 'other-steel';
  conflict.partDefinitions[0].bodies[0].materialId = 'other-steel';
  changed.set(fileId, writePart(conflict, fileId).bytes);
  assert.throws(() => resolveAssembly(readAssembly(split.bytes), changed), { code: 'LINK_CONFLICT' });
});

test('changing a remapped part to use the original material survives separate saves', () => {
  const source = withMaterial(plate(), 0, 'steel');
  const base = createAssembly(source);
  const added = attachPart(base.document, base.manifest, writePart(source).bytes, 'another.dpart');
  const second = added.document.partDefinitions[1].bodies[0];
  assert.notEqual(second.materialId, 'material-generic-steel');
  const assigned = withMaterial(added.document, 1, 'steel');
  const split = splitAssembly(assigned, added.manifest);
  const reopened = reopen(split);
  assert.deepEqual(splitAssembly(assigned, added.manifest).parts, split.parts);
  assert.equal(studioV5CanonicalHash(reopened.document), studioV5CanonicalHash(assigned));
  assert.deepEqual(splitAssembly(reopened.document, reopened.manifest).parts, split.parts);
});

test('new parameters with the same local ID in two edited files remain independent', () => {
  const base = createAssembly(plate());
  const added = attachPart(base.document, base.manifest, writePart(plate()).bytes, 'another.dpart');
  const split = splitAssembly(added.document, added.manifest);
  const changed = files(split);
  for (const [index, { fileId, bytes }] of split.parts.entries()) {
    const { document } = readPart(bytes);
    document.parameters.push({ id: 'new-dimension', name: 'offset', value: 7 + index });
    changed.set(fileId, writePart(document, fileId).bytes);
  }
  const refreshed = resolveAssembly(readAssembly(split.bytes), changed);
  const parameters = refreshed.document.partDefinitions.map(part => part.parameters.find(parameter => parameter.name === 'offset'));
  assert.notEqual(parameters[0].id, parameters[1].id);
  assert.deepEqual(parameters.map(parameter => parameter.value), [7, 8]);
  const saved = splitAssembly(refreshed.document, refreshed.manifest);
  assert.deepEqual(files(saved), changed);
  assert.deepEqual(reopen(saved).document, refreshed.document);
});

test('nested external holes stay editable alone and follow their source through the assembly', () => {
  const ids = externalHoleIds;
  const assembly = createExternalHoleProject({ nested: true });
  assembly.rootDocument = { kind: 'assembly', assemblyId: ids.assembly };
  delete assembly.metadata.editContext;
  const split = splitAssembly(assembly);
  const target = split.parts.find(part => part.partId === ids.targetPart);
  const source = split.parts.find(part => part.partId === ids.sourcePart);
  const detached = readPart(target.bytes).document;
  const projected = detached.partDefinitions[0].sketches.find(sketch => sketch.id === ids.targetSketch);
  assert.equal(projected.extensions.externalProjection, undefined);
  assert.deepEqual(projected.constrained.entities.filter(entity => entity.kind === 'circle').map(entity => entity.r), [3, 3]);
  const opened = reopen(split);
  assert.equal(studioV5CanonicalHash(opened.document), studioV5CanonicalHash(assembly));
  const rail = readPart(source.bytes).document;
  rail.parameters.find(parameter => parameter.name === 'rail_hole_radius').value = 4;
  const updated = files(split).set(source.fileId, writePart(rail, source.fileId).bytes);
  const revised = resolveAssembly(opened.manifest, updated);
  const result = resolveStudioExternalSketchPart(revised.document, ids.targetPart);
  assert.deepEqual(result.sketches[0].extensions.externalProjectionEvidence.circles.map(circle => circle.radius), [4, 4]);
  const saved = splitAssembly(revised.document, revised.manifest);
  const newTarget = readPart(files(saved).get(target.fileId)).document;
  assert.deepEqual(newTarget.partDefinitions[0].sketches[0].constrained.entities.filter(entity => entity.kind === 'circle').map(entity => entity.r), [4, 4]);
  assert.deepEqual(reopen(saved).document, revised.document);
  projected.constrained.entities[0].at[0] += 1;
  const conflict = files(split).set(target.fileId, writePart(detached, target.fileId).bytes);
  assert.throws(() => resolveAssembly(opened.manifest, conflict), { code: 'LINK_CONFLICT' });
  const independent = attachPart(assembly, split.manifest, writePart(rail).bytes, 'duplicate.dpart');
  assert.deepEqual(independent.document.partDefinitions.at(-1).sketches[0].constrained, rail.partDefinitions[0].sketches[0].constrained);
});

test('empty projects receive the inserted component at the specified position without an empty placeholder', () => {
  const source = writePart(plate());
  const first = attachPart(createEmptyStudioV5PartProject(), null, source.bytes, '第一片.dpart', [5, 10, 15]);
  assert.equal(first.document.partDefinitions.length, 1);
  assert.deepEqual(first.document.assemblyDefinitions[0].occurrences[0].baseTransform.slice(12, 15), [5, 10, 15]);
  const second = writePart(plate());
  assert.throws(() => attachPart(first.document, first.manifest, second.bytes, '第一片.DPART'), { code: 'DUPLICATE_LINK' });
});

test('batch insertion keeps distinct plate files independent, reuses aliases and preserves placement order', () => {
  const source = withMaterial(plate(), 0, 'steel');
  const [a, b, c] = Array.from({ length: 3 }, () => writePart(source));
  const batch = new Map([['z.dpart', a.bytes], ['b.dpart', b.bytes], ['a.dpart', a.bytes], ['c.dpart', c.bytes]]);
  const empty = createEmptyStudioV5PartProject();
  const original = structuredClone(empty);
  const { document, manifest, partIds } = attachParts(empty, null, batch, [5, 10, 15], -20);
  assert.deepEqual(empty, original);
  const placed = document.assemblyDefinitions[0].occurrences;
  const parts = document.partDefinitions;
  assert.equal(parts.length, 3);
  assert.equal(new Set(parts.map(part => part.bodies[0].materialId)).size, 3);
  assert.deepEqual(partIds, [parts[0].id, parts[1].id, parts[0].id, parts[2].id]);
  assert.deepEqual(placed.map(item => item.definition.partId), partIds);
  assert.deepEqual(placed.map(item => item.fixed), [true, false, false, false]);
  assert.deepEqual(placed.map(item => item.baseTransform.slice(12, 15)), [[5, 10, 15], [-15, 10, 15], [-35, 10, 15], [-55, 10, 15]]);
  const split = splitAssembly(document, manifest);
  assert.deepEqual(files(split), new Map([a, b, c].map(file => [file.fileId, file.bytes])));
  assert.deepEqual(reopen(split).document, document);
});

test('a batch keeps the original part at the origin and appends to an existing assembly without mutation', () => {
  const batch = new Map([['one.dpart', writePart(plate()).bytes], ['two.dpart', writePart(plate()).bytes]]);
  const first = attachParts(plate(), null, batch, [42, 0, 0]);
  const original = structuredClone(first);
  const again = attachParts(first.document, first.manifest, batch, [12, 0, 0], 0);
  assert.deepEqual(first, original);
  assert.deepEqual(again.partIds, first.partIds);
  assert.equal(again.document.partDefinitions.length, 3);
  assert.deepEqual(again.document.assemblyDefinitions[0].occurrences.map(item => item.baseTransform[12]), [0, 42, 142, 12, 12]);
});

test('invalid or oversized batches fail as a whole before replacing any links', () => {
  const base = createAssembly(plate());
  const original = structuredClone(base);
  const a = writePart(plate());
  const reject = (batch, code, pitch) => assert.throws(() => attachParts(base.document, base.manifest, batch, undefined, pitch), { code });
  const pair = (bytes, name = 'b.dpart') => new Map([['a.dpart', a.bytes], [name, bytes]]);
  reject(new Map(), 'INVALID_FILE');
  reject(pair(new Uint8Array([0xff])), 'INVALID_JSON');
  reject(pair(writePart(plate()).bytes, 'A.DPART'), 'DUPLICATE_LINK');
  reject(pair(writePart(example('sheet-metal-enclosure'), a.fileId).bytes), 'LINK_CONFLICT');
  reject(pair(a.bytes), 'BAD_ASSEMBLY', Infinity);
  const large = new Uint8Array(1024 * 1024);
  reject(new Map(Array.from({ length: 257 }, (_, i) => [i + '.dpart', large])), 'LIMIT_FILE_BYTES');
  reject(new Map(Array.from({ length: 10000 }, (_, i) => [i + '.dpart', a.bytes])), 'LIMIT_OCCURRENCES');
  assert.deepEqual(base, original);
  assert.deepEqual(reopen(splitAssembly(base.document, base.manifest)).document, base.document);
});

test('sheet metal from a duplicate template preserves its edge references through independent edits', () => {
  const sheet = example('sheet-metal-enclosure');
  const base = createAssembly(sheet);
  const other = writePart(sheet);
  const added = attachPart(base.document, base.manifest, other.bytes, 'folded.dpart');
  added.document.partDefinitions[1].name = '第二片外罩';
  const split = splitAssembly(added.document, added.manifest);
  const restored = readPart(files(split).get(other.fileId)).document;
  assert.deepEqual(restored.partDefinitions[0].features, sheet.partDefinitions[0].features);
  assert.equal(restored.partDefinitions[0].name, '第二片外罩');
  assert.deepEqual(reopen(split).document, added.document);
});

test('STEP resources and materials stay with the owning part and do not collide on insertion', () => {
  const step = createStudioV5PartProject({
    name: 'Elbow',
    materials: [{ id: 'alloy', name: 'Alloy', appearanceId: 'finish' }],
    features: [{ type: 'imported-step', extensions: { studioImportedStep: {
      resourceId: 'step-r', exactBrep: true, parametricHistory: false, topologyRegistry: { registryId: 'step-r' },
    } } }],
    resources: [{ id: 'step-r', name: 'Source', mimeType: 'application/step', byteLength: 4, encoding: 'base64', data: 'YWJjZA==' }],
  });
  Object.assign(step.partDefinitions[0].bodies[0], { materialId: 'alloy', appearanceId: 'finish' });
  const assembly = createStudioV5AssemblyFromPart(step, { id: 'assembly', occurrenceId: 'first' });
  const split = splitAssembly(assembly);
  assert.deepEqual(readAssembly(split.bytes).document.resources, []);
  assert.equal(new TextDecoder().decode(split.bytes).includes('YWJjZA=='), false);
  assert.deepEqual(readPart(split.parts[0].bytes).document.resources, step.resources);
  assert.deepEqual(reopen(split).document, assembly);
  const independent = structuredClone(step);
  independent.materials[0].name = 'Steel';
  independent.resources[0].data = 'ZGVmZw==';
  const second = writePart(independent);
  const attached = attachPart(assembly, split.manifest, second.bytes, 'other.dpart');
  const other = attached.document.partDefinitions[1];
  assert.notEqual(other.bodies[0].materialId, 'alloy');
  assert.equal(attached.document.materials.find(item => item.id === other.bodies[0].materialId).name, 'Steel');
  const resource = other.features[0].extensions.studioImportedStep.resourceId;
  assert.notEqual(resource, 'step-r');
  assert.equal(attached.document.resources.find(item => item.id === resource).data, 'ZGVmZw==');
  const again = splitAssembly(attached.document, attached.manifest);
  assert.deepEqual(files(again).get(second.fileId), second.bytes);
  assert.deepEqual(reopen(again).document, attached.document);
  const replacement = structuredClone(attached.document);
  const imported = replacement.partDefinitions[1].features[0].extensions.studioImportedStep;
  imported.resourceId = imported.topologyRegistry.registryId = 'step-r';
  const saved = splitAssembly(replacement, again.manifest);
  const detached = readPart(files(saved).get(second.fileId)).document;
  const active = detached.partDefinitions[0].features[0].extensions.studioImportedStep.resourceId;
  assert.equal(detached.resources.find(entry => entry.id === active).data, 'YWJjZA==');
  assert.equal(detached.resources.find(entry => entry.id === 'step-r').data, 'ZGVmZw==');
  assert.deepEqual(reopen(saved).document, replacement);
  detached.resources.find(entry => entry.id === active).data = 'ZGVmZw==';
  const conflict = files(saved).set(second.fileId, writePart(detached, second.fileId).bytes);
  assert.throws(() => resolveAssembly(saved.manifest, conflict), { code: 'LINK_CONFLICT' });
});

test('rejects missing, mismatched, malformed, duplicate or unsafe input before resolution', () => {
  const base = createAssembly(plate());
  const split = splitAssembly(base.document, base.manifest);
  const { fileId, bytes } = split.parts[0];
  assert.equal(partFileId(bytes), fileId);
  const forged = JSON.parse(new TextDecoder().decode(bytes));
  forged.document.projectId = 'unrelated-project';
  const mismatched = encode(forged);
  assert.throws(() => partFileId(mismatched), { code: 'BAD_PART' });
  assert.throws(() => readPart(mismatched), { code: 'BAD_PART' });
  assert.throws(() => resolveAssembly(split.manifest, files(split).set(fileId, mismatched)), { code: 'BAD_PART' });
  forged.document.projectId = fileId;
  forged.document.rootDocument.partId = 'absent-part';
  assert.throws(() => resolveAssembly(split.manifest, files(split).set(fileId, encode(forged))), { code: 'MISSING_REFERENCE' });
  assert.throws(() => writePart(base.document), { code: 'BAD_PART' });
  assert.throws(() => readPart(new Uint8Array()), { code: 'LIMIT_FILE_BYTES' });
  assert.throws(() => readPart(new Uint8Array([0xff])), { code: 'INVALID_JSON' });
  assert.throws(() => partFileId(split.bytes), { code: 'BAD_PART' });
  assert.throws(() => readAssembly(bytes), { code: 'BAD_ASSEMBLY' });
  assert.throws(() => resolveAssembly(split.manifest, new Map()), { code: 'MISSING_PART' });
  assert.throws(() => resolveAssembly(split.manifest, files(split).set(fileId, writePart(plate()).bytes)), { code: 'WRONG_PART' });
  const other = writePart(example('sheet-metal-enclosure'), fileId);
  assert.throws(() => resolveAssembly(split.manifest, files(split).set(fileId, other.bytes)), { code: 'WRONG_PART' });
  const reject = (change, code) => {
    const value = readAssembly(split.bytes);
    change(value);
    assert.throws(() => readAssembly(encode(value)), { code });
  };
  reject(m => m.links.push(m.links[0]), 'DUPLICATE_LINK');
  reject(m => { m.links[0].fileName = '../escape.dpart'; }, 'INVALID_NAME');
  reject(m => { m.links[0].hash = 'bad'; }, 'BAD_LINK');
  reject(m => { m.links[0].ids = [['id', 'one'], ['id', 'two']]; }, 'BAD_LINK');
  reject(m => { m.links = Array(1001).fill(m.links[0]); }, 'BAD_LINK');
  reject(m => { m.document.partDefinitions = []; }, 'BAD_ASSEMBLY');
  reject(m => { m.document.assemblyDefinitions[0].occurrences[0].definition.partId = 'other'; }, 'BAD_ASSEMBLY');
  const invalid = readPart(bytes).document;
  invalid.partDefinitions[0].featureOrder = [];
  assert.throws(() => readPart(encode({ format: 'datumleaf.part/v1', fileId, document: invalid })));
});
