import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { attachPart, createAssembly, readPart, resolveAssembly, splitAssembly, writePart } from '../src/static/studio-linked-documents.js';
import { canonicalStudioV5Project, importStudioV5PartDefinition, prepareStudioV5RuntimeProject, remapImportedIds } from '../src/static/studio-v5-runtime-document.js';

test('independent BREP files can share local registry names without sharing project resources', async () => {
  const kernel = await createHeadlessKernel();
  let sequence = 0;
  async function rebuild(project) {
    return kernel.request({ kind: 'rebuild', requestId: 'rebuild-' + ++sequence,
      revision: sequence, projectId: project.projectId, document: canonicalStudioV5Project(project) });
  }
  try {
    await kernel.waitForKernel();
    const fixture = await readFile(new URL('../tests/fixtures/measurement-sphere.brep', import.meta.url));
    const imported = await kernel.request({ kind: 'import-brep-v5', requestId: 'import-ball', projectId: 'ball',
      revision: ++sequence, filename: 'sphere.brep', units: 'mm', blob: new Blob([fixture]) });
    assert.equal(imported.kind, 'import-result');
    const part = canonicalStudioV5Project(prepareStudioV5RuntimeProject(imported.project));
    const first = createAssembly(part, 'ball-a', 'first.dpart');
    const second = writePart(part, 'ball-b');
    const assembly = attachPart(first.document, first.manifest, second.bytes, 'second.dpart', [50, 0, 0]);
    const result = await rebuild(assembly.document);
    assert.deepEqual(result.errors, []);
    assert.equal(result.bodies.length, 2);
    for (const body of result.bodies) {
      assert(body.geometry.valid && body.geometry.solidCount === 1 && !body.lastValid);
      assert(Math.abs(body.geometry.volume - 4 * Math.PI * 12.3456789 ** 3 / 3) < 1e-5);
    }
    const original = part.resources[0];
    const registry = original.extensions.studioImportedStep.topologyRegistry;
    for (const doc of [assembly.document, importStudioV5PartDefinition(first.document, part, { partId: 'ball-new' })]) {
      const other = doc.partDefinitions[1];
      const feature = other.features[0];
      const info = feature.extensions.studioImportedStep;
      const resource = doc.resources.find(item => item.id === info.resourceId);
      assert.notEqual(resource.id, original.id);
      assert.equal(feature.createdBodyId, other.bodies[0].id);
      assert.equal(other.bodies[0].createdByFeatureId, feature.id);
      assert.deepEqual(resource.extensions.studioImportedStep.topologyRegistry, registry);
      assert.equal(info.topologyRegistry.registryId, registry.registryId);
      assert.equal(resource.data, original.data);
    }
    const shapeRef = { ownerId: part.partDefinitions[0].bodies[0].id, semanticPath: { name: registry.entries[0].name } };
    const remapped = remapImportedIds(shapeRef, new Map([[shapeRef.ownerId, 'other-body'], [registry.registryId, 'other-resource']]));
    assert.deepEqual(remapped, { ownerId: 'other-body', semanticPath: shapeRef.semanticPath });
    assembly.document.partDefinitions[1].name = 'Edited sphere';
    const exported = splitAssembly(assembly.document, assembly.manifest);
    const files = new Map(exported.parts.map(item => [item.fileId, item.bytes]));
    const restored = readPart(files.get('ball-b')).document;
    assert.equal(restored.partDefinitions[0].name, 'Edited sphere');
    assert.deepEqual(restored.resources, part.resources);
    const reopened = resolveAssembly(exported.manifest, files);
    assert.deepEqual((await rebuild(reopened.document)).errors, []);
    const mismatched = structuredClone(part);
    mismatched.partDefinitions[0].features[0].extensions.studioImportedStep.topologyRegistry.registryId = 'wrong-registry';
    const invalid = writePart(mismatched, 'ball-mismatch');
    assert.throws(() => attachPart(first.document, first.manifest, invalid.bytes, 'broken.dpart'), { code: 'LINK_CONFLICT' });
    const tampered = structuredClone(reopened.document);
    tampered.resources[1].extensions.studioImportedStep.topologyRegistry.entries[0].name = 'wrong-marker';
    const rejected = await rebuild(tampered);
    assert(rejected.errors.some(item => /structural marker token/.test(item.message)));
  } finally {
    await kernel.dispose();
  }
});
