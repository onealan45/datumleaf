import { canonicalStudioV5Project } from './studio-v5-runtime-document.js';
import { studioV5IdentityMatrix, studioV5MultiplyMatrices } from './studio-v5-assembly.js';

export const STUDIO_DRAWING_POSE_SCHEMA = 'datumleaf.drawing-pose/v1';
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const assembled = () => ({ kind: 'assembled', explodedViewId: null, name: 'Assembled', transforms: new Map() });
const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function rigidMatrix(matrix) {
  if (!Array.isArray(matrix) || matrix.length !== 16 || matrix.some(value => !Number.isFinite(value))) return false;
  const axes = [matrix.slice(0, 3), matrix.slice(4, 7), matrix.slice(8, 11)], tolerance = 1e-8;
  return [matrix[3], matrix[7], matrix[11], matrix[15] - 1].every(value => Math.abs(value) <= tolerance)
    && axes.every(axis => Math.abs(dot(axis, axis) - 1) <= tolerance)
    && Math.abs(dot(axes[0], axes[1])) <= tolerance && Math.abs(dot(axes[0], axes[2])) <= tolerance
    && Math.abs(dot(axes[1], axes[2])) <= tolerance && Math.abs(dot(cross(axes[0], axes[1]), axes[2]) - 1) <= tolerance;
}

// A drawing selects its own saved pose. The active 3D display pose and solved
// assembly remain independent, including while inspecting another part.
export function resolveStudioDrawingPose(project) {
  const authored = project.extensions?.drawingPose;
  if (!authored || project.rootDocument?.kind !== 'assembly') return assembled();
  if (authored.schema !== STUDIO_DRAWING_POSE_SCHEMA || typeof authored.assemblyId !== 'string'
    || typeof authored.explodedViewId !== 'string' || !authored.explodedViewId) {
    fail('DRAWING_POSE_INVALID', 'The saved drawing pose is invalid. Select an assembled or saved exploded view.');
  }
  const assembly = project.assemblyDefinitions.find(entry => entry.id === authored.assemblyId);
  if (!assembly) fail('DRAWING_POSE_REFERENCE_MISSING', 'The assembly for the saved drawing pose no longer exists. Reselect the drawing pose.');
  if (authored.assemblyId !== project.rootDocument.assemblyId) return assembled();
  const matches = assembly?.explodedViews.filter(entry => entry.id === authored.explodedViewId) || [];
  if (matches.length !== 1) fail('DRAWING_POSE_REFERENCE_MISSING', 'The drawing exploded view "' + authored.explodedViewId + '" is missing or ambiguous. Reselect the drawing pose.');
  const view = matches[0], transforms = new Map();
  const occurrenceIds = new Set(), visited = new Set();
  const visit = current => {
    if (!current || visited.has(current.id)) return;
    visited.add(current.id);
    for (const occurrence of current.occurrences) {
      occurrenceIds.add(occurrence.id);
      if (occurrence.definition.kind === 'assembly') visit(project.assemblyDefinitions.find(entry => entry.id === occurrence.definition.assemblyId));
    }
  };
  visit(assembly);
  if (!Array.isArray(view.steps) || !view.steps.length) fail('DRAWING_POSE_INVALID', 'The drawing exploded view has no steps.');
  for (const [index, step] of view.steps.entries()) {
    if (!Array.isArray(step.occurrenceIds) || !step.occurrenceIds.length || new Set(step.occurrenceIds).size !== step.occurrenceIds.length
      || step.occurrenceIds.some(id => !occurrenceIds.has(id))) {
      fail('DRAWING_POSE_REFERENCE_MISSING', 'Drawing exploded step ' + (index + 1) + ' references a missing or ambiguous component. Reselect the drawing pose.');
    }
    if (!rigidMatrix(step.deltaTransform)) fail('DRAWING_POSE_NON_RIGID', 'Drawing exploded steps must use rigid transforms without scale, shear, reflection or perspective.');
    for (const id of step.occurrenceIds) transforms.set(id, studioV5MultiplyMatrices(step.deltaTransform, transforms.get(id) || studioV5IdentityMatrix()));
  }
  return { kind: 'exploded', assemblyId: assembly.id, explodedViewId: view.id, name: view.name, transforms };
}

export function studioDrawingPoseTransform(pose, occurrencePath, solvedTransform) {
  let delta = studioV5IdentityMatrix();
  for (const id of occurrencePath) {
    const transform = pose.transforms.get(id);
    if (transform) delta = studioV5MultiplyMatrices(transform, delta);
  }
  return studioV5MultiplyMatrices(delta, solvedTransform);
}

export function setStudioDrawingPose(project, explodedViewId = null) {
  const candidate = canonicalStudioV5Project(project);
  if (explodedViewId == null || explodedViewId === '') {
    delete candidate.extensions.drawingPose;
    return candidate;
  }
  if (candidate.rootDocument.kind !== 'assembly') fail('DRAWING_POSE_ASSEMBLY_REQUIRED', 'Exploded drawings require an assembly document.');
  candidate.extensions.drawingPose = { schema: STUDIO_DRAWING_POSE_SCHEMA, assemblyId: candidate.rootDocument.assemblyId, explodedViewId };
  resolveStudioDrawingPose(candidate);
  return candidate;
}
