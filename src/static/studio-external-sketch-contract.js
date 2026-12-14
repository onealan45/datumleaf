import { studioPartConfigurationSettings } from './studio-part-configurations.js';

export const STUDIO_EXTERNAL_SKETCH_SCHEMA = 'datumleaf.external-hole-projection/v1';

export class StudioExternalSketchError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'StudioExternalSketchError';
    this.code = code;
    this.details = details;
  }
}

const fail = (code, message, details) => { throw new StudioExternalSketchError(code, message, details); };
const id = (value, label) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value)) {
    fail('EXTERNAL_REFERENCE_INVALID', label + ' must be a stable entity ID.');
  }
};
const record = (value, keys, label) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some((key) => !keys.includes(key))) {
    fail('EXTERNAL_REFERENCE_INVALID', label + ' contains an invalid or unsupported field.');
  }
};
const occurrencePath = (value, label) => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    fail('EXTERNAL_REFERENCE_INVALID', label + ' must contain 1–100 occurrence IDs.');
  }
  value.forEach((value) => id(value, label));
};

export function studioExternalSketchOccurrence(project, assemblyId, path, { allowSuppressed = false } = {}) {
  let assembly = project.assemblyDefinitions.find((entry) => entry.id === assemblyId);
  let occurrence;
  const ancestors = [];
  if (!assembly) fail('EXTERNAL_REFERENCE_MISSING_ASSEMBLY', 'The external-reference assembly no longer exists.');
  for (const [index, occurrenceId] of path.entries()) {
    occurrence = assembly.occurrences.find((entry) => entry.id === occurrenceId);
    if (!occurrence) fail('EXTERNAL_REFERENCE_MISSING_OCCURRENCE', 'External-reference occurrence "' + occurrenceId + '" no longer exists.');
    if (occurrence.suppressed && !allowSuppressed) fail('EXTERNAL_REFERENCE_SUPPRESSED', 'External-reference occurrence "' + occurrence.name + '" is suppressed.');
    ancestors.push(occurrence);
    if (index < path.length - 1) {
      if (occurrence.definition.kind !== 'assembly') fail('EXTERNAL_REFERENCE_PATH_INVALID', 'External-reference path must traverse subassemblies.');
      assembly = project.assemblyDefinitions.find((entry) => entry.id === occurrence.definition.assemblyId);
      if (!assembly) fail('EXTERNAL_REFERENCE_MISSING_ASSEMBLY', 'An external-reference subassembly no longer exists.');
    }
  }
  if (occurrence.definition.kind !== 'part') fail('EXTERNAL_REFERENCE_PATH_INVALID', 'External-reference path must finish at a part occurrence.');
  return { occurrence, ancestors };
}

export function assertStudioExternalSketchProject(project) {
  const edges = new Map();
  let count = 0;
  let resolvedEntityCount = 0;
  for (const part of project.partDefinitions || []) for (const sketch of part.sketches || []) {
    const reference = sketch.extensions?.externalProjection;
    if (reference === undefined) continue;
    count++;
    record(reference, ['schema', 'assemblyId', 'source', 'targetOccurrencePath', 'projectEllipse'], 'External projection');
    if (reference.projectEllipse !== undefined && typeof reference.projectEllipse !== 'boolean') fail('EXTERNAL_REFERENCE_INVALID', 'Invalid ellipse projection option.');
    if (reference.schema !== STUDIO_EXTERNAL_SKETCH_SCHEMA) fail('EXTERNAL_REFERENCE_SCHEMA', 'Unsupported external hole-projection schema.');
    id(reference.assemblyId, 'Assembly');
    occurrencePath(reference.targetOccurrencePath, 'Target occurrence path');
    record(reference.source, ['occurrencePath', 'partId', 'featureId', 'sketchId', 'entityIds'], 'External source');
    const source = reference.source;
    occurrencePath(source.occurrencePath, 'Source occurrence path');
    for (const key of ['partId', 'featureId', 'sketchId']) id(source[key], 'Source ' + key);
    if (!Array.isArray(source.entityIds) || !source.entityIds.length || source.entityIds.length > 256
        || new Set(source.entityIds).size !== source.entityIds.length) {
      fail('EXTERNAL_REFERENCE_INVALID', 'Select 1–256 different source circle entities.');
    }
    source.entityIds.forEach((value) => id(value, 'Source circle'));
    resolvedEntityCount += source.entityIds.length * (reference.projectEllipse ? 4 : 2);
    if (resolvedEntityCount > 25_000) fail('EXTERNAL_REFERENCE_LIMIT', 'External projections exceed the project limit of 25,000 resolved sketch entities.');
    if (sketch.extensions.studioRole !== 'constrained-2d'
        || !sketch.constrained || Object.values(sketch.constrained).some((value) => !Array.isArray(value) || value.length)) {
      fail('EXTERNAL_REFERENCE_READ_ONLY', 'A linked external sketch stores references only; detach it before editing its members.');
    }
    const targetOccurrence = studioExternalSketchOccurrence(project, reference.assemblyId, reference.targetOccurrencePath, { allowSuppressed: true }).occurrence;
    if (targetOccurrence.definition.partId !== part.id) fail('EXTERNAL_REFERENCE_TARGET_CHANGED', 'The external-reference target occurrence now uses another part.');
    const sourceOccurrence = studioExternalSketchOccurrence(project, reference.assemblyId, source.occurrencePath).occurrence;
    if (sourceOccurrence.definition.partId !== source.partId) fail('EXTERNAL_REFERENCE_SOURCE_CHANGED', 'The external-reference source occurrence now uses another part.');
    const sourcePart = project.partDefinitions.find((entry) => entry.id === source.partId);
    const sourceSketch = sourcePart?.sketches.find((entry) => entry.id === source.sketchId);
    const sourceFeature = sourcePart?.features.find((entry) => entry.id === source.featureId);
    if (!sourcePart || !sourceSketch || !sourceFeature) fail('EXTERNAL_REFERENCE_MISSING_SOURCE', 'The referenced source sketch or hole feature no longer exists.');
    if (sourceFeature.type !== 'cut' || sourceFeature.sketchId !== sourceSketch.id
        || sourceSketch.extensions?.studioRole !== 'constrained-2d') {
      fail('EXTERNAL_REFERENCE_SOURCE_CHANGED', 'The source must remain a Cut driven by the referenced constrained sketch.');
    }
    const sourceBodies = sourcePart.bodies.filter((body) => body.featureIds.includes(sourceFeature.id));
    const rollback = sourcePart.metadata?.rollbackFeatureId;
    const sourceSuppression = studioPartConfigurationSettings(project, sourcePart, sourceOccurrence.parameterOverrides || {}).featureSuppressionOverrides;
    const suppressed = Object.hasOwn(sourceSuppression, sourceFeature.id) ? sourceSuppression[sourceFeature.id] : sourceFeature.suppressed;
    if (suppressed || !sourceBodies.length || sourceBodies.every((body) => body.suppressed)
        || (rollback && sourcePart.featureOrder.indexOf(sourceFeature.id) > sourcePart.featureOrder.indexOf(rollback))) {
      fail('EXTERNAL_REFERENCE_SUPPRESSED', 'The referenced source hole is suppressed or outside the active feature history.');
    }
    for (const entityId of source.entityIds) {
      const entity = sourceSketch.constrained?.entities.find((entry) => entry.id === entityId);
      if (!entity || entity.kind !== 'circle' || entity.construction) {
        fail('EXTERNAL_REFERENCE_MISSING_ENTITY', 'Source circle "' + entityId + '" is missing, construction-only, or no longer a circle.');
      }
    }
    if (!edges.has(part.id)) edges.set(part.id, new Set());
    edges.get(part.id).add(sourcePart.id);
  }
  const visiting = new Set();
  const visited = new Set();
  const visit = (partId, chain) => {
    if (visiting.has(partId)) fail('CYCLIC_EXTERNAL_REFERENCE', 'Cross-part reference cycle: ' + [...chain, partId].join(' → ') + '.');
    if (visited.has(partId)) return;
    visiting.add(partId);
    for (const source of edges.get(partId) || []) visit(source, [...chain, partId]);
    visiting.delete(partId);
    visited.add(partId);
  };
  for (const partId of edges.keys()) visit(partId, []);
  return { count };
}
