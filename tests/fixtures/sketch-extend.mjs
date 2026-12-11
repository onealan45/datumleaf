import { createEmptyStudioV5PartProject } from '../../src/static/studio-project-v5.js';
import { applyCadTransaction } from '../../src/static/studio-agent-service.js';

export const point = (id, at, fixed = false) => ({ id, kind: 'point', at, ...(fixed ? { fixed: true } : {}) });

export function blankSketchExtensionProject() {
  return createEmptyStudioV5PartProject({ projectId: 'prd-sketch-extend-authored', name: 'Authored construction and extension', units: 'mm' });
}

// Two genuinely open profiles. Extend must close their topology by retaining
// the authored endpoint IDs and adding coincidence to the boundary endpoint.
export function lineExtensionSketch() {
  return {
    entities: [point('a', [0, 0], true), point('end', [6, 0]), point('corner', [10, 0], true),
      point('top-right', [10, 8], true), point('top-left', [0, 8], true),
      { id: 'extend-line', kind: 'line', a: 'a', b: 'end' },
      { id: 'boundary', kind: 'line', a: 'corner', b: 'top-right' },
      { id: 'top', kind: 'line', a: 'top-right', b: 'top-left' },
      { id: 'left', kind: 'line', a: 'top-left', b: 'a' }],
    constraints: [{ id: 'keep-horizontal', kind: 'horizontal', line: 'extend-line' },
      { id: 'length-reference', kind: 'length', line: 'extend-line', driving: false }],
    blockInstances: [], relations: [],
  };
}

export function arcExtensionSketch() {
  return {
    entities: [point('center', [30, 0], true), point('a', [40, 0], true), point('end', [30, 10]),
      point('corner', [20, 0], true),
      { id: 'extend-arc', kind: 'arc', center: 'center', a: 'a', b: 'end', ccw: true },
      { id: 'boundary', kind: 'line', a: 'corner', b: 'a' }],
    constraints: [{ id: 'radius-reference', kind: 'radius', circle: 'extend-arc', driving: false }],
    blockInstances: [], relations: [],
  };
}

export function sketchExtensionProject() {
  return applyCadTransaction(createEmptyStudioV5PartProject({
    projectId: 'prd-sketch-extend', name: 'Line and arc extension', units: 'mm',
  }), {
    transactionId: 'open-extension-profiles', label: 'Create open line and arc profiles', expectedRevision: 0, atomic: true,
    operations: [
      { kind: 'sketch.constrained.create', input: { id: 'line-profile', name: 'Open rectangle', plane: 'XY', z: 0, constrained: lineExtensionSketch() } },
      { kind: 'sketch.constrained.create', input: { id: 'arc-profile', name: 'Open semicircle', plane: 'XY', z: 0, constrained: arcExtensionSketch() } },
    ],
  }).project;
}
