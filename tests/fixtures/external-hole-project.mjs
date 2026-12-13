import { applyCadTransaction } from '../../src/static/studio-agent-service.js';
import { canonicalStudioV5Project, createStudioV5RuntimePartProject } from '../../src/static/studio-v5-runtime-document.js';
import { studioV5MultiplyMatrices, studioV5RotationMatrix, studioV5TranslationMatrix } from '../../src/static/studio-v5-assembly.js';

export const externalHoleIds = Object.freeze({
  project: 'external-hole-acceptance', sourcePart: 'external-hole-acceptance-part', targetPart: 'external-bracket',
  assembly: 'external-equipment', sourceOccurrence: 'external-rail', targetOccurrence: 'external-bracket-occurrence',
  sourceSketch: 'rail-hole-sketch', sourceFeature: 'rail-hole-cut', targetSketch: 'bracket-projected-holes', targetFeature: 'bracket-hole-cut',
});
let serial = 0;
export function applyExternalOperations(project, operations) {
  return canonicalStudioV5Project(applyCadTransaction(project, {
    transactionId: 'external-acceptance-' + ++serial, label: 'External hole acceptance', expectedRevision: 0, atomic: true, operations,
  }).project);
}
const op = (kind, input) => ({ kind, input });
const transform = (translation, rotation = 0) => studioV5MultiplyMatrices(studioV5TranslationMatrix(translation), studioV5RotationMatrix([0, 0, 1], rotation));

export function externalHoleLinkInput({ nested = false } = {}) {
  const ids = externalHoleIds;
  return {
    id: ids.targetSketch, name: 'Linked rail mounting holes', assemblyId: ids.assembly,
    source: { occurrencePath: nested ? [ids.sourceOccurrence, 'external-inner-rail'] : [ids.sourceOccurrence],
      partId: ids.sourcePart, featureId: ids.sourceFeature, sketchId: ids.sourceSketch, entityIds: ['rail-hole-a', 'rail-hole-b'] },
    targetOccurrencePath: [ids.targetOccurrence], plane: 'XY', z: 0,
  };
}

export function createExternalHoleProject({ nested = false, projection = true } = {}) {
  const ids = externalHoleIds;
  let project = createStudioV5RuntimePartProject({ projectId: ids.project, name: 'In-context rail bracket', features: [],
    parameters: [{ name: 'rail_hole_x', value: 20 }, { name: 'rail_hole_radius', value: 3 }] });
  project = applyExternalOperations(project, [
    op('feature.extrude', { id: 'rail-base', name: 'Rail blank', sketch: { shapes: [{ kind: 'rect', x: 40, y: 25, w: 80, h: 50 }] }, height: 8 }),
    op('sketch.constrained.create', { id: ids.sourceSketch, name: 'Parametric rail holes', plane: 'XY', constrained: {
      entities: [{ id: 'rail-origin', kind: 'point', at: [0, 0], fixed: true },
        { id: 'rail-center-a', kind: 'point', at: [20, 15] }, { id: 'rail-center-b', kind: 'point', at: [60, 35] },
        { id: 'rail-hole-a', kind: 'circle', center: 'rail-center-a', r: 3 }, { id: 'rail-hole-b', kind: 'circle', center: 'rail-center-b', r: 3 }],
      constraints: [
        { id: 'rail-a-x', kind: 'horizontalDistance', a: 'rail-origin', b: 'rail-center-a', value: 'rail_hole_x' },
        { id: 'rail-a-y', kind: 'verticalDistance', a: 'rail-origin', b: 'rail-center-a', value: 15 },
        { id: 'rail-b-x', kind: 'horizontalDistance', a: 'rail-origin', b: 'rail-center-b', value: 60 },
        { id: 'rail-b-y', kind: 'verticalDistance', a: 'rail-origin', b: 'rail-center-b', value: 35 },
        { id: 'rail-a-radius', kind: 'radius', circle: 'rail-hole-a', value: 'rail_hole_radius' },
        { id: 'rail-b-radius', kind: 'radius', circle: 'rail-hole-b', value: 'rail_hole_radius' },
      ],
    } }),
    op('feature.cut', { id: ids.sourceFeature, name: 'Two mounting holes', sketchId: ids.sourceSketch, through: true }),
  ]);
  if (nested) {
    project = applyExternalOperations(project, [
      op('assembly.create', { id: 'external-rail-module', name: 'Nested rail module', occurrenceId: 'external-inner-rail', fixed: true }),
      op('component.update', { occurrenceId: 'external-inner-rail', patch: { baseTransform: transform([10, 0, 5], 90) } }),
      op('document.activate', { definition: { kind: 'part', partId: ids.sourcePart } }),
    ]);
  }
  project = applyExternalOperations(project, [
    op('assembly.create', { id: ids.assembly, name: 'Bracket equipment', occurrenceId: ids.sourceOccurrence, fixed: true }),
    ...(nested ? [op('component.replace', { occurrenceId: ids.sourceOccurrence, definition: { kind: 'assembly', assemblyId: 'external-rail-module' } })] : []),
    op('component.update', { occurrenceId: ids.sourceOccurrence, patch: { baseTransform: nested ? transform([100, 100, 12], 90) : transform([100, 20, 0]) } }),
    op('component.createPart', { partId: ids.targetPart, name: 'Mounting bracket', occurrenceId: ids.targetOccurrence, fixed: true, enterContext: true,
      baseTransform: nested ? transform([40, 50, 20], 90) : transform([80, 10, 20]) }),
    op('feature.extrude', { id: 'bracket-base', name: 'Bracket blank', sketch: { shapes: [nested
      ? { kind: 'rect', x: 0, y: 0, w: 160, h: 160 } : { kind: 'rect', x: 60, y: 40, w: 120, h: 80 }] }, height: 6 }),
  ]);
  if (projection) project = applyExternalOperations(project, [
    op('sketch.external.create', externalHoleLinkInput({ nested })),
    op('feature.cut', { id: ids.targetFeature, name: 'Associative mounting holes', sketchId: ids.targetSketch, through: true }),
  ]);
  return project;
}
