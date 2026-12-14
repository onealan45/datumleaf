import { resolveStudioConstrainedSketch } from './studio-sketch-instances.js';
import { evaluateStudioV5Expression, studioV5ParameterValues } from './studio-v5-modeling.js';
import { solveStudioV5Assembly, studioV5IdentityMatrix, studioV5MultiplyMatrices, studioV5RigidInverse, studioV5TransformPoint, studioV5TransformVector } from './studio-v5-assembly.js';
import { studioSha256BytesHex } from './studio-sha256.js';
import { assertStudioExternalSketchProject, studioExternalSketchOccurrence, StudioExternalSketchError } from './studio-external-sketch-contract.js';
import { studioEffectivePartDefinition } from './studio-part-configurations.js';

const fail = (code, message) => { throw new StudioExternalSketchError(code, message); };
const frame = (plane) => plane === 'YZ' ? [[0, 1, 0], [0, 0, 1], [1, 0, 0]]
  : plane === 'ZX' ? [[0, 0, 1], [1, 0, 0], [0, 1, 0]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const memberId = (sketchId, entityId, role) => 'xp-' + role + '-' + studioSha256BytesHex(new TextEncoder().encode(JSON.stringify([sketchId, entityId]))).slice(0, 32);

export function resolveStudioExternalSketchPart(project, partId) {
  const authored = project.partDefinitions.find((entry) => entry.id === partId);
  if (!authored) fail('EXTERNAL_REFERENCE_MISSING_TARGET', 'The target part no longer exists.');
  if (!authored.sketches.some((entry) => entry.extensions?.externalProjection)) return authored;
  assertStudioExternalSketchProject(project);
  const solutions = new Map();
  const part = structuredClone(authored);
  const targetValues = studioV5ParameterValues(project, part);
  for (const sketch of part.sketches) {
    const reference = sketch.extensions?.externalProjection;
    if (!reference) continue;
    if (!solutions.has(reference.assemblyId)) {
      const solution = solveStudioV5Assembly(project, reference.assemblyId);
      if (solution.errors.length || solution.conflicts.length || solution.usedLastValid) {
        fail('EXTERNAL_REFERENCE_PLACEMENT_UNRESOLVED', 'External projection requires a current solved assembly pose; repair conflicting mates or use datum-based references.');
      }
      solutions.set(reference.assemblyId, solution);
    }
    const solution = solutions.get(reference.assemblyId);
    const leaf = (path) => solution.leafOccurrences.find((entry) => !entry.patternInstance
      && entry.occurrencePath.length === path.length && entry.occurrencePath.every((id, index) => id === path[index]));
    const sourceLeaf = leaf(reference.source.occurrencePath);
    let targetSolution = solution;
    let targetTransform = studioV5IdentityMatrix();
    for (const occurrenceId of reference.targetOccurrencePath) {
      const local = targetSolution?.transforms.get(occurrenceId);
      if (!local) fail('EXTERNAL_REFERENCE_PLACEMENT_UNRESOLVED', 'The target occurrence no longer has a resolved placement.');
      targetTransform = studioV5MultiplyMatrices(targetTransform, local);
      targetSolution = targetSolution.subassemblies.get(occurrenceId);
    }
    if (!sourceLeaf || sourceLeaf.suppressed) {
      fail('EXTERNAL_REFERENCE_PLACEMENT_UNRESOLVED', 'The external source and target must resolve to current occurrences and the source must be unsuppressed.');
    }
    const authoredSource = project.partDefinitions.find((entry) => entry.id === reference.source.partId);
    const occurrence = studioExternalSketchOccurrence(project, reference.assemblyId, reference.source.occurrencePath).occurrence;
    const overrides = occurrence.parameterOverrides || {};
    const sourcePart = studioEffectivePartDefinition(project, authoredSource, overrides);
    const sourceSketch = sourcePart.sketches.find((entry) => entry.id === reference.source.sketchId);
    const sourceValues = studioV5ParameterValues(project, sourcePart);
    const evaluate = (value) => evaluateStudioV5Expression(value, sourceValues);
    const solved = resolveStudioConstrainedSketch(sourcePart, sourceSketch.id, { evaluate, requireClosedProfile: true });
    const sourceEntities = new Map(solved.exactEntities.map((entity) => [entity.id, entity]));
    const sourceFrame = frame(sourceSketch.plane);
    const targetFrame = frame(sketch.plane);
    const sourceNormal = studioV5TransformVector(sourceLeaf.transform, sourceFrame[2]);
    const targetNormal = studioV5TransformVector(targetTransform, targetFrame[2]);
    const cosine = Math.min(1, Math.abs(dot(sourceNormal, targetNormal)));
    const tilted = 1 - cosine > 1e-9;
    if (tilted && !reference.projectEllipse) {
      fail('EXTERNAL_REFERENCE_NONPARALLEL', 'Circular hole projection requires parallel source and target sketch planes; an oblique circle would be an ellipse.');
    }
    if (cosine < 1e-6) fail('EXTERNAL_REFERENCE_DEGENERATE', '來源平面近乎垂直，投影無法形成封閉橢圓。 / Projection is edge-on.');
    const sourceZ = evaluate(sourceSketch.z ?? 0);
    const targetZ = evaluateStudioV5Expression(sketch.z ?? 0, targetValues);
    const inverse = studioV5RigidInverse(targetTransform);
    const normal = studioV5TransformVector(inverse, sourceNormal);
    const nx = dot(normal, targetFrame[0]), ny = dot(normal, targetFrame[1]);
    const normalLength = Math.hypot(nx, ny);
    const entities = [];
    const constraints = [];
    const circles = [];
    for (const entityId of reference.source.entityIds) {
      const circle = sourceEntities.get(entityId);
      if (circle?.kind !== 'circle' || !Array.isArray(circle.center) || !(circle.radius > 0)) {
        fail('EXTERNAL_REFERENCE_MISSING_ENTITY', 'The source circle no longer resolves to one exact solved circle.');
      }
      const sourcePoint = sourceFrame[0].map((value, index) => value * circle.center[0] + sourceFrame[1][index] * circle.center[1] + sourceFrame[2][index] * sourceZ);
      const worldPoint = studioV5TransformPoint(sourceLeaf.transform, sourcePoint);
      const localPoint = studioV5TransformPoint(inverse, worldPoint);
      const at = [dot(localPoint, targetFrame[0]), dot(localPoint, targetFrame[1])];
      if (at.some((value) => !Number.isFinite(value) || Math.abs(value) > 1_000_000)) fail('EXTERNAL_REFERENCE_RANGE', 'Projected hole coordinates exceed the bounded modeling range.');
      const pointId = memberId(sketch.id, entityId, 'center');
      const circleId = memberId(sketch.id, entityId, 'circle');
      entities.push({ id: pointId, kind: 'point', at, fixed: true });
      const evidence = { sourceEntityId: entityId, entityId: circleId, center: at, radius: circle.radius, projectionDistance: dot(localPoint, targetFrame[2]) - targetZ };
      if (tilted) {
        const a = memberId(sketch.id, entityId, 'major'), b = memberId(sketch.id, entityId, 'minor');
        const r = circle.radius / normalLength;
        if (!(circle.radius * cosine > 1e-6 && Number.isFinite(r))) fail('EXTERNAL_REFERENCE_DEGENERATE', 'Projected minor radius is too small.');
        entities.push({ id: a, kind: 'point', fixed: true, at: [at[0] + ny * r, at[1] - nx * r] },
          { id: b, kind: 'point', fixed: true, at: [at[0] + nx * r * cosine, at[1] + ny * r * cosine] },
          { id: circleId, kind: 'ellipse', center: pointId, a, b });
        evidence.minorRadius = circle.radius * cosine;
      } else {
        entities.push({ id: circleId, kind: 'circle', center: pointId, r: circle.radius });
        constraints.push({ id: memberId(sketch.id, entityId, 'radius'), kind: 'radius', circle: circleId, value: circle.radius });
      }
      circles.push(evidence);
    }
    sketch.constrained = { entities, constraints, blockInstances: [], relations: [] };
    delete sketch.extensions.externalProjection;
    sketch.extensions.externalProjectionEvidence = { reference: structuredClone(reference), circles };
  }
  return part;
}

export function studioExternalHoleSources(project, assemblyId, targetPartId) {
  const solution = solveStudioV5Assembly(project, assemblyId, { enumerateOnly: true });
  const entries = [];
  for (const leaf of solution.leafOccurrences) {
    if (leaf.suppressed || leaf.patternInstance || leaf.definition.partId === targetPartId) continue;
    const part = project.partDefinitions.find((entry) => entry.id === leaf.definition.partId);
    for (const feature of part.features) {
      if (feature.type !== 'cut' || feature.suppressed || !feature.sketchId) continue;
      const sketch = part.sketches.find((entry) => entry.id === feature.sketchId && entry.extensions?.studioRole === 'constrained-2d');
      const circles = sketch?.constrained?.entities.filter((entry) => entry.kind === 'circle' && !entry.construction) || [];
      if (circles.length) entries.push({ name: leaf.name + ' / ' + feature.name, occurrencePath: leaf.occurrencePath, partId: part.id, featureId: feature.id, sketchId: sketch.id, entityIds: circles.map((entry) => entry.id) });
    }
  }
  return entries;
}
