import { canonicalStudioV5Project, createStudioV5AssemblyMate } from '../../src/static/studio-v5-runtime-document.js';
import { studioAdvancedMateExtension } from '../../src/static/studio-advanced-mates.js';

function pose(x, y, angle = 0, z = 0) {
  const radians = angle * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

export function fourBarPose(degrees) {
  const x = 20 * Math.cos(degrees * Math.PI / 180), y = 20 * Math.sin(degrees * Math.PI / 180);
  return { base: pose(0, 0), crank: pose(0, 0, degrees), coupler: pose(x, y), rocker: pose(40, 0, degrees) };
}

export function travelProject(source, kind = 'slider') {
  const project = structuredClone(source);
  project.projectId = 'travel-' + kind;
  project.name = 'Travel ' + kind;
  const [base, link] = project.partDefinitions, assembly = project.assemblyDefinitions[0];
  assembly.mates = []; assembly.occurrencePatterns = []; assembly.explodedViews = []; assembly.sectionViews = [];
  const loop = kind === 'four-bar' || kind === 'short-coupler';
  const positions = loop ? fourBarPose(kind === 'short-coupler' ? 60 : 45) : { base: pose(0, 0), moving: pose(0, 0) };
  if (kind === 'short-coupler') positions.rocker = pose(40, 0, 120);
  assembly.occurrences = Object.entries(positions).map(([id, baseTransform]) => ({
    id, name: id, definition: { kind: 'part', partId: id === 'base' ? base.id : link.id },
    baseTransform, fixed: id === 'base', visible: true, suppressed: false,
  }));
  for (const [part, stations] of [[base, [0, 40]], [link, [0, 20, 40]]]) {
    for (const station of stations) {
      const id = part.id + '-axis-' + station;
      part.referenceGeometry.push({ id, name: id, kind: 'axis', suppressed: false, definition: { origin: [station, 0, 0], direction: [0, 0, 1] } });
    }
    const id = part.id + '-stop';
    part.referenceGeometry.push({ id, name: id, kind: 'plane', suppressed: false,
      definition: { origin: [0, 0, 0], normal: [0, 0, 1], xDirection: [1, 0, 0] } });
  }
  const ref = (occurrence, position, role) => ({ ownerKind: 'datum',
    ownerId: (occurrence === 'base' ? base.id : link.id) + (position === 'stop' ? '-stop' : '-axis-' + position),
    occurrencePath: [occurrence], semanticPath: { role }, signature: { role } });
  const mate = (id, left, origin, right, destination, kind = 'revolute') => ({
    id, name: id, kind, occurrenceIds: [left, right], suppressed: false,
    references: [ref(left, origin, 'anchor'), ref(right, destination, 'moving')],
  });
  const mates = loop ? [
    mate('input', 'base', 0, 'crank', 0), mate('output', 'base', 40, 'rocker', 0),
    mate('left-pin', 'crank', 20, 'coupler', 0), mate('right-pin', 'rocker', 20, 'coupler', kind === 'short-coupler' ? 20 : 40),
  ] : [mate('guide', 'base', 0, 'moving', 0, kind)];
  if (kind === 'slider') mates.push({ ...mate('stops', 'base', 'stop', 'moving', 'stop', 'limit-distance'),
    extensions: { advancedMate: studioAdvancedMateExtension('limit-distance', { minimum: 0, maximum: 100 }) } });
  return mates.reduce((doc, item) => createStudioV5AssemblyMate(doc, item), canonicalStudioV5Project(project));
}
