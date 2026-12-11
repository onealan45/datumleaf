import { createStudioV5RuntimePartProject, prepareStudioV5RuntimeProject, studioV5RootPart } from '../../src/static/studio-v5-runtime-document.js';

export const TOPOLOGY_BODY_ID = 'topology-plate-body';
export const TOPOLOGY_FILLET_ID = 'topology-corner-fillet';
export const TOPOLOGY_EDGE_REFERENCE = Object.freeze({
  name: 'E(Ftopology-stock:side:inline-shape:stock-profile:rect-edge:bottom|Ftopology-stock:side:inline-shape:stock-profile:rect-edge:left)',
  sig: { p: [-50, -30, 4], l: 8, curveType: 'LINE' },
});
export const AMBIGUOUS_EDGE_SIGNATURE = Object.freeze({ p: [0, -5, 6], l: 12, curveType: 'LINE' });

export function createTopologyPlate({ width = 100, holes = [], edge = null } = {}) {
  const project = createStudioV5RuntimePartProject({
    projectId: 'datumleaf-topology-lifecycle', name: 'Persistent corner with upstream holes', units: 'mm',
    bodyId: TOPOLOGY_BODY_ID, parameters: [{ name: 'width', value: width }],
    features: [{ id: 'topology-stock', type: 'extrude', name: '100 × 60 × 8 plate',
      sketch: { z: 0, shapes: [{ id: 'stock-profile', kind: 'rect', x: 0, y: 0, w: 'width', h: 60 }] },
      h: 8, through: false, createdBodyId: TOPOLOGY_BODY_ID,
      resultPolicy: { kind: 'new-body', bodyName: 'Corner plate' } }],
  });
  const part = studioV5RootPart(project);
  for (const id of holes) {
    part.features.push({ id: 'topology-hole-' + id, type: 'cut', name: 'Diameter 6 hole ' + id,
      sketch: { z: 0, shapes: [{ id: 'hole-profile-' + id, kind: 'circle', x: id === 'left' ? -20 : 20, y: 0, r: 3 }] },
      h: 8, through: true, resultPolicy: { kind: 'subtract', targetBodyIds: [TOPOLOGY_BODY_ID] },
      suppressed: false, inputRefs: [] });
  }
  if (edge) part.features.push({ id: TOPOLOGY_FILLET_ID, type: 'fillet', name: 'R2 lower-left vertical corner',
    r: 2, edges: [structuredClone(edge)], tangentPropagation: false,
    resultPolicy: { kind: 'add', targetBodyIds: [TOPOLOGY_BODY_ID] }, suppressed: false,
    inputRefs: [{ ownerKind: 'body', ownerId: TOPOLOGY_BODY_ID,
      semanticPath: { role: 'target' }, signature: { role: 'target' } }] });
  part.featureOrder = part.features.map(feature => feature.id);
  return prepareStudioV5RuntimeProject(project);
}

export function topologyPlateVolume(width, holeCount, filleted = true, radius = 2) {
  return width * 60 * 8 - holeCount * Math.PI * 3 ** 2 * 8 - (filleted ? (1 - Math.PI / 4) * radius ** 2 * 8 : 0);
}

export function createAmbiguousFilletPlate(edge = null) {
  return createStudioV5RuntimePartProject({
    projectId: 'datumleaf-topology-ambiguity', bodyId: 'ambiguous-plate-body',
    name: 'Two distinct edges within legacy signature tolerance', units: 'mm', parameters: [],
    features: [{ id: 'ambiguous-stock', type: 'extrude', name: 'Thin reference plate',
      sketch: { z: 0, shapes: [{ id: 'thin-profile', kind: 'rect', x: 0, y: 0, w: 0.02, h: 10 }] },
      h: 12, through: false, createdBodyId: 'ambiguous-plate-body',
      resultPolicy: { kind: 'new-body', bodyName: 'Thin reference plate' } },
    ...(edge ? [{ id: 'ambiguous-fillet', type: 'fillet', name: 'Ambiguous legacy edge reference', r: 0.002,
      edges: [structuredClone(edge)], tangentPropagation: false,
      resultPolicy: { kind: 'add', targetBodyIds: ['ambiguous-plate-body'] }, suppressed: false,
      inputRefs: [{ ownerKind: 'body', ownerId: 'ambiguous-plate-body', semanticPath: { role: 'target' }, signature: { role: 'target' } }] }] : [])],
  });
}
