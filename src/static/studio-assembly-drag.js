import { rotateAround, solveStudioV5Assembly, studioV5MultiplyMatrices, studioV5RotationMatrix, studioV5TranslationMatrix } from './studio-v5-assembly.js';

export const STUDIO_ASSEMBLY_DRAG_SCHEMA = 'partmode.assembly-drag/v1';

const clone = (value) => structuredClone(value);

function dragError(code, message, details = {}) {
  const error = new Error(message);
  error.code = code;
  error.details = details;
  return error;
}

function finiteRigidTransform(value, label = 'target transform') {
  if (!Array.isArray(value) || value.length !== 16 || value.some((entry) => !Number.isFinite(entry))) {
    throw dragError('ASSEMBLY_DRAG_TRANSFORM_INVALID', `${label} must contain 16 finite numbers.`);
  }
  const tolerance = 1e-6;
  if (Math.abs(value[3]) > tolerance || Math.abs(value[7]) > tolerance
    || Math.abs(value[11]) > tolerance || Math.abs(value[15] - 1) > tolerance) {
    throw dragError('ASSEMBLY_DRAG_TRANSFORM_INVALID', `${label} must be affine with a [0, 0, 0, 1] final row.`);
  }
  const axes = [
    [value[0], value[1], value[2]],
    [value[4], value[5], value[6]],
    [value[8], value[9], value[10]],
  ];
  const dot = (left, right) => left.reduce((total, entry, index) => total + entry * right[index], 0);
  if (axes.some((axis) => Math.abs(dot(axis, axis) - 1) > tolerance)
    || Math.abs(dot(axes[0], axes[1])) > tolerance
    || Math.abs(dot(axes[0], axes[2])) > tolerance
    || Math.abs(dot(axes[1], axes[2])) > tolerance) {
    throw dragError('ASSEMBLY_DRAG_TRANSFORM_INVALID', `${label} must be rigid without scale or shear.`);
  }
  const determinant = axes[0][0] * (axes[1][1] * axes[2][2] - axes[1][2] * axes[2][1])
    - axes[1][0] * (axes[0][1] * axes[2][2] - axes[0][2] * axes[2][1])
    + axes[2][0] * (axes[0][1] * axes[1][2] - axes[0][2] * axes[1][1]);
  if (Math.abs(determinant - 1) > tolerance) {
    throw dragError('ASSEMBLY_DRAG_TRANSFORM_INVALID', `${label} must be right-handed without reflection.`);
  }
  return [...value];
}

function transformChanged(left, right, tolerance = 1e-8) {
  return left.some((value, index) => Math.abs(value - right[index]) > tolerance);
}

function sameTransform(left, right, tolerance = 1e-7) {
  return !transformChanged(left, right, tolerance);
}

export function studioTravelDrivers(assembly) {
  const fixed = new Set(assembly.occurrences.filter(entry => entry.fixed).map(entry => entry.id));
  const suppressed = new Set(assembly.occurrences.filter(entry => entry.suppressed).map(entry => entry.id));
  for (const mate of assembly.mates) {
    if (!mate.suppressed && mate.kind === 'fixed') for (const id of mate.occurrenceIds) fixed.add(id);
  }
  const drivers = [];
  for (const mate of assembly.mates) {
    if (mate.suppressed || !['slider', 'revolute'].includes(mate.kind) || mate.occurrenceIds.some(id => suppressed.has(id))) continue;
    const [a, b] = mate.occurrenceIds;
    if (fixed.has(a) && fixed.has(b)) continue;
    if (!fixed.has(a) && !fixed.has(b)) {
      drivers.push({ mateId: mate.id, name: mate.name, occurrenceId: b, anchorIndex: 0, relative: true,
        unit: mate.kind === 'slider' ? 'mm' : '°' });
      continue;
    }
    drivers.push({ mateId: mate.id, name: mate.name, occurrenceId: fixed.has(a) ? b : a,
      anchorIndex: fixed.has(a) ? 0 : 1, unit: mate.kind === 'slider' ? 'mm' : '°' });
  }
  return drivers;
}

export function feedTravelAxes(assembly, driver, start, end) {
  const feed = assembly.extensions?.feed;
  const mate = assembly.mates.find(item => item.id === driver.mateId);
  if (!mate?.extensions?.feedJoint) return null;
  const source = feed?.members.find(item => item.mateId === driver.mateId);
  if (!source || source.id !== driver.occurrenceId) throw new Error('進給配合與零件不一致。');
  const rotationOnly = source.role === 'spindle' && feed.lead === 0;
  const mm = source.role === 'spindle' ? feed.lead / 360 : 1;
  for (const offset of [start, end]) {
    const position = feed.position + offset * mm;
    if (!Number.isFinite(position) || position < feed.minimum || position > feed.maximum) throw new Error('超出同步進給行程範圍。');
  }
  const direction = [0, 1, 2].map(i => Number(i === feed.axis));
  return [source, ...feed.members.filter(item => item !== source && !rotationOnly)]
    .filter(item => ['slide', 'spindle'].includes(item.role)).map(item => {
      const joint = assembly.mates.find(entry => entry.id === item.mateId);
      if (!joint?.extensions?.feedJoint || joint.suppressed || joint.occurrenceIds[1] !== item.id) throw new Error('請重新設定同步進給。');
      const degrees = item.role !== 'spindle' ? 0 : rotationOnly ? 1 : feed.lead ? mm * 360 / feed.lead : 0;
      return { occurrenceId: item.id, mateId: item.mateId, direction, origin: feed.centre, start, end,
        unit: driver.unit, feed: { mm, degrees, rotationOnly } };
    });
}

export function applyTravelPlacements(assembly, placements) {
  let update;
  for (const { id, matrix, feedStep } of placements) {
    const part = assembly.occurrences.find(entry => entry.id === id);
    if (!part || part.fixed || part.suppressed) throw new Error('Invalid travel target.');
    part.baseTransform = [...matrix];
    if (!feedStep) continue;
    update = feedStep;
    const joint = assembly.mates.find(entry => entry.id === feedStep.mateId);
    if (joint.kind === 'revolute') joint.value = Number(joint.value) + feedStep.distance;
    joint.extensions.feedJoint.drive += joint.kind === 'slider' ? feedStep.distance : feedStep.angle * Math.PI / 180;
  }
  if (update) {
    const feed = assembly.extensions.feed;
    feed.position += update.distance;
    if (update.rotationOnly) feed.rotation += update.angle;
  }
}

export function studioTravelPlan(solution, travel) {
  const { mateId, start, end, count } = travel || {};
  const driver = studioTravelDrivers(solution.assembly).find(entry => entry.mateId === mateId);
  if (!driver || solution.errors.length || solution.usedLastValid) {
    throw dragError('ASSEMBLY_TRAVEL_INVALID', 'Select a solved slider or revolute mate with one fixed component.');
  }
  if (![start, end, end - start].every(Number.isFinite) || start === end || !Number.isInteger(count) || count < 2 || count > 101) {
    throw dragError('ASSEMBLY_TRAVEL_RANGE', 'Enter two different finite offsets and 2 to 101 samples.');
  }
  const { origin, direction } = solution.motionAxes.get(mateId)[driver.anchorIndex];
  const initial = solution.transforms.get(driver.occurrenceId);
  const targets = Array.from({ length: count }, (_, index) => {
    const offset = index === count - 1 ? end : start + (end - start) * (index / (count - 1));
    const delta = driver.unit === 'mm'
      ? studioV5TranslationMatrix(direction.map(value => value * offset))
      : rotateAround(studioV5RotationMatrix(direction, offset), origin);
    return { offset, transform: studioV5MultiplyMatrices(delta, initial) };
  });
  return { driver, targets };
}

export function relativeTravelPose(project, driver, offset, resolveBodyReference) {
  const id = project.rootDocument.assemblyId;
  const solved = solveStudioV5Assembly(project, id, { resolveBodyReference, drive: { mateId: driver.mateId, offset } });
  if (solved.errors.length || solved.usedLastValid) {
    const ids = [...new Set([driver.mateId, ...solved.conflicts.flat(), ...solved.errors.map(error => error.mateId).filter(Boolean)])];
    throw dragError('ASSEMBLY_TRAVEL_UNSATISFIED', ids.join(', ') + ' · ' + (solved.errors[0]?.message || 'Relative drive failed.'));
  }
  const pose = structuredClone(project);
  for (const occurrence of pose.assemblyDefinitions.find(entry => entry.id === id).occurrences) {
    if (!occurrence.fixed && !occurrence.suppressed) occurrence.baseTransform = [...solved.transforms.get(occurrence.id)];
  }
  return pose;
}

function dragNeighborhood(assembly, driver) {
  const fixed = new Set(assembly.occurrences.filter(item => item.fixed).map(item => item.id));
  const byOccurrence = new Map();
  for (const mate of assembly.mates) {
    if (mate.suppressed) continue;
    if (mate.kind === 'fixed') fixed.add(mate.occurrenceIds[0]);
    for (const id of mate.occurrenceIds) {
      if (!byOccurrence.has(id)) byOccurrence.set(id, []);
      byOccurrence.get(id).push(mate);
    }
  }
  const touched = new Set([driver]);
  const mates = new Set();
  for (const id of touched) {
    for (const mate of byOccurrence.get(id) || []) {
      if (fixed.has(id) && mate.kind !== 'fixed') continue;
      mates.add(mate.id);
      for (const neighbor of mate.occurrenceIds) touched.add(neighbor);
    }
  }
  return { touched, mates };
}

export function previewStudioAssemblyDrag(project, occurrenceId, targetTransform, resolveBodyReference) {
  if (project?.schemaVersion !== 5 || project.rootDocument?.kind !== 'assembly') {
    throw dragError('ASSEMBLY_DRAG_DOCUMENT_REQUIRED', 'Drag with mates requires an active schema-5 assembly document.');
  }
  const assemblyId = project.rootDocument.assemblyId;
  const sourceAssembly = project.assemblyDefinitions?.find((entry) => entry.id === assemblyId);
  if (!sourceAssembly) throw dragError('ASSEMBLY_DRAG_DOCUMENT_REQUIRED', `Assembly "${assemblyId}" is missing.`);
  const sourceOccurrence = sourceAssembly.occurrences?.find((entry) => entry.id === occurrenceId);
  if (!sourceOccurrence) {
    throw dragError('ASSEMBLY_DRAG_OCCURRENCE_MISSING', `Occurrence "${occurrenceId}" is not a direct child of the active assembly.`);
  }
  if (sourceOccurrence.fixed || sourceOccurrence.suppressed) {
    throw dragError('ASSEMBLY_DRAG_OCCURRENCE_FIXED', `Occurrence "${occurrenceId}" is fixed or suppressed and cannot be dragged.`);
  }
  if ((sourceAssembly.mates || []).some((mate) => !mate.suppressed && mate.kind === 'fixed'
    && mate.occurrenceIds?.includes(occurrenceId))) {
    throw dragError('ASSEMBLY_DRAG_OCCURRENCE_FIXED', `Occurrence "${occurrenceId}" has an active Fixed mate and cannot be dragged.`);
  }
  const target = finiteRigidTransform(targetTransform);
  const { touched, mates } = dragNeighborhood(sourceAssembly, occurrenceId);
  const drivenAssembly = {
    ...sourceAssembly, occurrencePatterns: [],
    occurrences: sourceAssembly.occurrences.filter(item => touched.has(item.id)).map(item =>
      item.id === occurrenceId ? { ...item, fixed: true, baseTransform: target } : item),
    mates: sourceAssembly.mates.filter(mate => mates.has(mate.id)),
  };
  const driven = { ...project, assemblyDefinitions: project.assemblyDefinitions.map(entry => entry.id === assemblyId ? drivenAssembly : entry) };
  const drivenSolution = solveStudioV5Assembly(driven, assemblyId, { resolveBodyReference });
  if (drivenSolution.errors.length || drivenSolution.usedLastValid) {
    const ids = new Set(drivenSolution.conflicts.flat());
    if (!ids.size) for (const issue of drivenSolution.errors) if (issue.mateId) ids.add(issue.mateId);
    const reason = ids.size ? [...ids].map(id => {
      const name = sourceAssembly.mates.find(mate => mate.id === id)?.name;
      return name && name !== id ? name + ' (' + id + ')' : id;
    }).join(', ') : drivenSolution.errors[0]?.message;
    throw dragError('ASSEMBLY_DRAG_UNSATISFIED', 'The mate graph cannot satisfy the requested component drag.' + (reason ? ' · ' + reason : ''), {
      errors: clone(drivenSolution.errors),
      conflicts: clone(drivenSolution.conflicts),
    });
  }
  const solvedTarget = drivenSolution.transforms.get(occurrenceId);
  if (!solvedTarget || !sameTransform(solvedTarget, target)) {
    throw dragError('ASSEMBLY_DRAG_TARGET_REJECTED', 'The solved drag did not retain the requested driver transform.');
  }

  const candidate = clone(project);
  const candidateAssembly = candidate.assemblyDefinitions.find((entry) => entry.id === assemblyId);
  const occurrenceTransforms = {};
  for (const occurrence of candidateAssembly.occurrences) {
    if (!touched.has(occurrence.id)) continue;
    const solved = drivenSolution.transforms.get(occurrence.id);
    if (!solved) throw dragError('ASSEMBLY_DRAG_SOLUTION_INCOMPLETE', `The solver omitted occurrence "${occurrence.id}".`);
    occurrence.baseTransform = [...solved];
  }
  const settled = solveStudioV5Assembly(candidate, assemblyId, { resolveBodyReference });
  if (settled.errors.length || settled.usedLastValid) {
    throw dragError('ASSEMBLY_DRAG_SETTLEMENT_FAILED', 'The mate-driven placement did not remain valid after removing the temporary drag driver.', {
      errors: clone(settled.errors),
    });
  }
  for (const occurrence of candidateAssembly.occurrences) {
    const settledTransform = settled.transforms.get(occurrence.id);
    if (!settledTransform || (touched.has(occurrence.id) && !sameTransform(settledTransform, occurrence.baseTransform))) {
      throw dragError('ASSEMBLY_DRAG_SETTLEMENT_FAILED', `Occurrence "${occurrence.id}" moved after the drag driver was removed.`);
    }
    occurrenceTransforms[occurrence.id] = [...settledTransform];
  }
  const affectedOccurrenceIds = sourceAssembly.occurrences
    .filter((occurrence) => touched.has(occurrence.id) && transformChanged(occurrence.baseTransform, occurrenceTransforms[occurrence.id]))
    .map((occurrence) => occurrence.id);
  return {
    schema: STUDIO_ASSEMBLY_DRAG_SCHEMA,
    project: candidate,
    assemblyId,
    driverOccurrenceId: occurrenceId,
    affectedOccurrenceIds,
    occurrenceTransforms,
    solver: {
      state: settled.state,
      drivenOccurrenceCount: touched.size,
      drivenMateIds: [...mates],
      rank: settled.solverRank,
      iterations: drivenSolution.matePasses,
      degreesOfFreedom: Object.fromEntries(settled.degreesOfFreedom),
    },
  };
}
