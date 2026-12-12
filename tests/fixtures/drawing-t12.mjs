import assert from 'node:assert/strict';
import { createStudioV5RuntimePartProject } from '../../src/static/studio-v5-runtime-document.js';
import { prepareStudioV5Project } from '../../src/static/studio-project-v5.js';
import { studioV5TranslationMatrix } from '../../src/static/studio-v5-assembly.js';
import { initializeStudioDrawingBook } from '../../src/static/studio-drawing-book.js';

export function createT12Project() {
  const project = createStudioV5RuntimePartProject({
    projectId: 'datumleaf-drawing-t12', bodyId: 't12-plate-body', name: 'T12 plate assembly', units: 'mm',
    parameters: [{ name: 'width', value: 100 }], partMetadata: { partNumber: 'T12-PLATE', revision: 'A' },
    features: [{ id: 't12-plate-extrude', name: 'Plate', type: 'extrude',
      sketch: { z: 0, shapes: [{ id: 't12-plate-profile', kind: 'rect', x: 0, y: 0, w: 'width', h: 60 }] }, h: 8, through: false }],
  });
  const part = project.partDefinitions[0];
  part.name = 'T12 plate';
  project.assemblyDefinitions = [{ id: 't12-assembly', name: project.name, parameters: [],
    occurrences: ['a', 'b'].map((suffix, index) => ({ id: 't12-occurrence-' + suffix, name: 'Plate ' + suffix,
      definition: { kind: 'part', partId: part.id }, baseTransform: studioV5TranslationMatrix([0, index * 80, 0]),
      fixed: true, visible: true, suppressed: false })),
    mates: [], occurrencePatterns: [], explodedViews: [], sectionViews: [], metadata: {} }];
  project.rootDocument = { kind: 'assembly', assemblyId: 't12-assembly' };
  return initializeStudioDrawingBook(prepareStudioV5Project(project), {
    title: 'Associative T12', templateId: 'iso-a3-landscape', name: 'Assembly dimensions', scale: 0.5, views: ['front', 'top', 'right'],
  });
}

export async function discoverT12References(kernel, project) {
  const source = structuredClone(project);
  source.rootDocument = { kind: 'part', partId: source.partDefinitions[0].id };
  const response = await kernel.request({ kind: 'drawing-v5', requestId: 't12-source-discovery', projectId: source.projectId,
    revision: 1, document: source, views: ['front'] }, 180000);
  assert.equal(response.kind, 'drawing-result'); assert.deepEqual(response.errors, []);
  assert.equal(response.manifest.exactProjectionEvidence.kind, 'occt-hlr-exact');
  const body = response.bodies[0];
  assert.equal(body.topology.schema, 'partmode.drawing-topology-evidence/v1');
  const references = [[-50, -30, 0], [50, -30, 0]].map(point => {
    const matches = body.topology.vertices.filter(entry => entry.point.every((value, axis) => Math.abs(value - point[axis]) < 1e-7));
    assert.equal(matches.length, 1, 'The authored fixture corner must have one exact native vertex');
    assert(matches[0].name);
    return { bodyId: 't12-occurrence-a:' + body.bodyId, topologyKind: 'vertex', name: matches[0].name };
  });
  return { references, sourceEvidence: response.manifest.exactProjectionEvidence, sourceVertices: body.topology.vertices };
}
