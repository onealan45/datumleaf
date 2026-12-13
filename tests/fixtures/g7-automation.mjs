import { applyCadTransaction } from '../../src/static/studio-agent-service.js';
import { canonicalStudioV5Project, createStudioV5RuntimePartProject, switchStudioV5PartConfiguration } from '../../src/static/studio-v5-runtime-document.js';
import { createEquipmentProject } from '../../src/static/formcad-equipment.js';
import { createStandardPartProject, getStandardPartCatalogSelection } from '../../src/static/studio-standard-parts.js';
import { studioAdvancedMateExtension } from '../../src/static/studio-advanced-mates.js';
import { studioV5MultiplyMatrices, studioV5RotationMatrix, studioV5TranslationMatrix } from '../../src/static/studio-v5-assembly.js';

export const G7_AUTOMATION_IDS = Object.freeze({
  project: 'g7-automation-from-blank', frame: 'g7-automation-from-blank-part', root: 'g7-equipment',
  deck: 'g7-deck', cover: 'g7-cover', rail: 'g7-rail', carriage: 'g7-carriage', carriageModule: 'g7-carriage-module',
  pad: 'g7-mount-pad', bracket: 'g7-bracket', cylinder: 'g7-cylinder', sensor: 'g7-sensor', bolt: 'g7-screw',
  slider: 'g7-slide', travel: 'g7-travel', projected: 'g7-bracket-holes', sourceHoles: 'g7-pad-holes', sourceCut: 'g7-pad-hole-cut',
});
const ids = G7_AUTOMATION_IDS;
const op = (kind, input) => ({ kind, input });
const tr = (point, rotation = null) => rotation
  ? studioV5MultiplyMatrices(studioV5TranslationMatrix(point), studioV5RotationMatrix(...rotation))
  : studioV5TranslationMatrix(point);
const activate = (partId) => op('document.activate', { definition: { kind: 'part', partId } });
const assembly = () => op('document.activate', { definition: { kind: 'assembly', assemblyId: ids.root } });
const datum = (id, name, kind, origin, direction) => op('datum.create', { id, name, datumKind: kind,
  definition: kind === 'axis' ? { origin, direction } : { origin, normal: direction, xDirection: [1, 0, 0] } });
const reference = (occurrencePath, ownerId, role) => ({ ownerKind: 'datum', ownerId, occurrencePath, semanticPath: { role }, signature: { role } });
const box = (id, name, x, y, width, depth, height, z = 0) => op('feature.extrude', { id, name, sketch: { shapes: [{ id: id + '-profile', kind: 'rect', x, y, w: width, h: depth }], z }, height });
const component = (partId, name, point, fixed = true) => op('component.createPart', { partId, name, occurrenceId: partId + '-occ', baseTransform: tr(point), fixed, enterContext: true });

export function applyG7Operations(project, operations, label = 'G7 automation') {
  return canonicalStudioV5Project(applyCadTransaction(project, {
    transactionId: 'g7-' + label.replace(/[^A-Za-z0-9]/g, '-'), label, atomic: true, expectedRevision: 0, operations,
  }).project);
}

function mountingSketch() {
  const entities = [{ id: 'pad-origin', kind: 'point', at: [0, 0], fixed: true }];
  const constraints = [];
  for (const [index, [x, y]] of [[-1, -1], [1, -1], [1, 1], [-1, 1]].entries()) {
    entities.push({ id: 'pad-center-' + index, kind: 'point', at: [x * 30, y * 18] },
      { id: 'pad-hole-' + index, kind: 'circle', center: 'pad-center-' + index, r: 3.5 });
    constraints.push({ id: 'pad-x-' + index, kind: 'horizontalDistance', a: 'pad-origin', b: 'pad-center-' + index, value: x + '*mount_pitch_x/2' },
      { id: 'pad-y-' + index, kind: 'verticalDistance', a: 'pad-origin', b: 'pad-center-' + index, value: y + '*mount_pitch_y/2' },
      { id: 'pad-r-' + index, kind: 'radius', circle: 'pad-hole-' + index, value: 'mount_hole_radius' });
  }
  return { entities, constraints };
}

export function createG7AutomationPlan() {
  const initialProject = canonicalStudioV5Project(createStudioV5RuntimePartProject({ projectId: ids.project, name: 'G7 automation handling cell', units: 'mm', features: [] }));
  let project = initialProject;
  const stages = [];
  const append = (id, title, operations, evidence = {}) => {
    project = applyG7Operations(project, operations, id);
    stages.push({ id, title, operations, project, evidence });
  };
  const corners = [[0, 0], ['frame_width', 0], ['frame_width', 'frame_depth'], [0, 'frame_depth']];
  const sides = ['front', 'right', 'back', 'left'];
  const frameOperations = ['frame_width', 'frame_depth', 'frame_height', 'mount_pitch_x', 'mount_pitch_y', 'mount_hole_radius'].map((name, index) =>
    op('parameter.create', { id: 'parameter-' + name, name, value: [800, 600, 700, 60, 36, 3.5][index] }));
  for (const level of ['lower', 'upper']) for (let index = 0; index < 4; index++) {
    const memberId = `g7-${level}-${sides[index]}`;
    const z = level === 'lower' ? 0 : 'frame_height';
    frameOperations.push(op('sketch.path.create', { id: memberId + '-path', name: memberId + ' skeleton', curveKind: 'polyline',
      points: [[...corners[index], z], [...corners[(index + 1) % 4], z]] }),
    op('structural.member.create', { id: memberId, name: memberId, pathSketchId: memberId + '-path', familyId: 't-slot-extrusion', presetId: 't-slot-40x40-solid', placement: { anchor: 'top-center' } }));
  }
  for (const level of ['lower', 'upper']) for (let index = 0; index < 4; index++) for (const [end, offset, otherEnd] of [['start', 3, 'end'], ['end', 1, 'start']]) {
    frameOperations.push(op('structural.treatment.create', { id: `g7-${level}-${sides[index]}-${end}`, name: '45° frame miter', kind: 'corner',
      targetMemberId: `g7-${level}-${sides[index]}`, targetEnd: end, otherMemberId: `g7-${level}-${sides[(index + offset) % 4]}`, otherEnd, style: 'miter' }));
  }
  const bars = [
    ...[[20, 20], ['frame_width-20', 20], ['frame_width-20', 'frame_depth-20'], [20, 'frame_depth-20']]
      .map(([x, y], index) => ({ id: 'post-' + index, points: [[x, y, 20], [x, y, 'frame_height-20']] })),
    { id: 'gantry-left', points: [[80, 300, 733], [80, 300, 980]] },
    { id: 'gantry-right', points: [[720, 300, 733], [720, 300, 980]] },
    { id: 'gantry-beam', points: [[60, 300, 1000], [740, 300, 1000]] },
  ];
  for (const bar of bars) frameOperations.push(op('sketch.path.create', { id: 'g7-' + bar.id + '-path', name: bar.id + ' skeleton', curveKind: 'polyline', points: bar.points }),
    op('structural.member.create', { id: 'g7-' + bar.id, name: 'Frame ' + bar.id, pathSketchId: 'g7-' + bar.id + '-path', familyId: 't-slot-extrusion', presetId: 't-slot-40x40-solid', placement: { anchor: 'center' } }));
  append('skeleton-frame', 'Blank → parametric 40 mm frame with mitered corners', frameOperations, { expectedBodies: 15, frameMembers: 15, miterTreatments: 16 });

  append('deck-enclosure', 'Assembly, work deck, and folded sheet-metal enclosure', [
    op('assembly.create', { id: ids.root, occurrenceId: 'g7-frame-occ', name: 'G7 automation handling cell', occurrenceName: '40x40 frame', fixed: true }),
    component(ids.deck, 'Work deck', [400, 300, 720]), box('g7-deck-base', '800×600 work deck', 0, 0, 800, 600, 12), assembly(),
    component(ids.cover, 'Folded enclosure', [40, 40, 732]),
    datum('g7-cover-plane', 'Enclosure base plane', 'plane', [0, 0, 0], [0, 0, 1]),
    op('sketch.profile.create', { id: 'g7-cover-profile', name: '720×520 enclosure blank', planeDatumId: 'g7-cover-plane', curveKind: 'polyline', points: [[0, 0], [720, 0], [720, 520], [0, 520]] }),
    op('sheetMetal.flange.create', { id: 'g7-cover-base', name: 'Enclosure base', kind: 'base-flange', profileSketchId: 'g7-cover-profile', thickness: 1, bendRadius: 2, kFactor: 0.4 }),
    ...[0, 2].map((segmentIndex) => op('sheetMetal.flange.create', { id: 'g7-cover-wall-' + segmentIndex, name: 'Opposed safety wall', kind: 'edge-flange', baseFeatureId: 'g7-cover-base', segmentIndex, side: 'up', flangeLength: 200, bendAngleDegrees: 90 })),
    assembly(),
  ], { expectedBodies: 17, sheetMetalWalls: 2 });

  let railSource = createEquipmentProject('linear-rail', { length: 420 }, { id: 'g7-catalog-rail', name: 'Guide rail', partNumber: 'G7-RAIL-20-420' });
  railSource = applyG7Operations(railSource, [datum('g7-pair-axis', 'g7-pair-axis', 'axis', [120, 0, 'height'], [0, 1, 0]),
    datum('g7-pair-plane', 'g7-pair-plane', 'plane', [120, 0, 'height'], [0, 1, 0])], 'rail-reference-datums');
  append('rail-carriage', 'Insert paired guide rails and create carriage/fixture', [
    op('component.import', { partId: ids.rail, occurrenceId: 'g7-rail-left', sourceProject: railSource, name: 'Guide rail', baseTransform: tr([280, 300, 733]), fixed: true }),
    op('component.insert', { id: 'g7-rail-right', name: 'Right guide rail', definition: { kind: 'part', partId: ids.rail }, baseTransform: tr([520, 300, 733]), fixed: true }),
    component(ids.carriage, 'Carriage and locating fixture', [400, 300, 748], false),
    box('g7-carriage-base', 'Carriage plate', 0, 0, 300, 120, 20),
    op('feature.cut', { id: 'g7-carriage-boltholes', name: 'Carriage fastener holes', sketch: { shapes: [-100, 100].flatMap((x) => [-35, 35].map((y) => ({ id: 'g7-carriage-hole-' + x + '-' + y, kind: 'circle', x, y, r: 3.5 }))) }, through: true }),
    box('g7-fixture-block', 'Locating fixture block', 0, 0, 120, 80, 30, 20),
    ...[-40, 40].map((x, index) => op('feature.extrude', { id: 'g7-fixture-pin-' + index, name: 'Fixture locating pin ' + (index + 1),
      sketch: { shapes: [{ id: 'g7-fixture-pin-profile-' + index, kind: 'circle', x, y: 0, r: 5 }], z: 50 }, height: 15 })),
    datum('g7-carriage-axis', 'Carriage Y guide', 'axis', [0, 0, 0], [0, 1, 0]),
    datum('g7-carriage-plane', 'Carriage travel station', 'plane', [0, 0, 0], [0, 1, 0]),
    assembly(),
  ], { expectedBodies: 20, guideOccurrences: 2, carriageIncludesFixture: true });

  const selection = getStandardPartCatalogSelection('iso4017-hex-screw', 'M6x12');
  let screwSource = createStandardPartProject('iso4017-hex-screw');
  screwSource = switchStudioV5PartConfiguration(screwSource, screwSource.rootDocument.partId, selection.configurationId).project;
  screwSource = applyG7Operations(screwSource, [datum('g7-screw-axis', 'g7-screw-axis', 'axis', [0, 0, 0], [0, 0, 1]),
    datum('g7-screw-head-plane', 'g7-screw-head-plane', 'plane', [0, 0, 'length'], [0, 0, 1])], 'screw-datums');
  append('standard-fasteners', 'Four catalog screws in a moving carriage subassembly', [
    activate(ids.carriage), op('assembly.create', { id: ids.carriageModule, name: 'Moving carriage module', occurrenceId: 'g7-carriage-core', fixed: true }),
    op('component.import', { partId: ids.bolt, occurrenceId: 'g7-carriage-screw-0', sourceProject: screwSource, name: 'ISO 4017 M6x12 screw', baseTransform: tr([-100, -35, 8]), fixed: true }),
    ...[[100, -35], [100, 35], [-100, 35]].map(([x, y], index) => op('component.insert', { id: 'g7-carriage-screw-' + (index + 1), name: 'Carriage screw ' + (index + 2), definition: { kind: 'part', partId: ids.bolt }, baseTransform: tr([x, y, 8]), fixed: true })),
    assembly(), op('component.replace', { occurrenceId: ids.carriage + '-occ', definition: { kind: 'assembly', assemblyId: ids.carriageModule } }),
  ], { expectedBodies: 24, standard: 'ISO4017-M6x12', sharedScrewOccurrences: 4 });

  append('mounting-pad', 'Create parameter-driven source mounting holes', [
    component(ids.pad, 'Sensor bracket mounting pad', [180, 100, 733]), box('g7-pad-base', 'Mounting pad blank', 0, 0, 100, 60, 8),
    op('sketch.constrained.create', { id: ids.sourceHoles, name: 'Four source mounting holes', plane: 'XY', constrained: mountingSketch() }),
    op('feature.cut', { id: ids.sourceCut, name: 'Source mounting through holes', sketchId: ids.sourceHoles, through: true }),
    ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y], index) => datum('g7-pad-axis-' + index, 'Mount hole axis ' + index, 'axis', [x + '*mount_pitch_x/2', y + '*mount_pitch_y/2', 0], [0, 0, 1])),
    datum('g7-pad-head-plane', 'Bracket screw head station', 'plane', [0, 0, 14], [0, 0, 1]), assembly(),
  ], { expectedBodies: 25, sourceCircleCount: 4 });

  append('context-bracket', 'Create bracket inside assembly from external mounting holes', [
    component(ids.bracket, 'Associative sensor bracket', [180, 100, 741]), box('g7-bracket-base', 'Bracket foot', 0, 0, 100, 60, 6),
    box('g7-bracket-wall', 'Bracket upright', 0, 27, 100, 6, 80, 6),
    op('sketch.constrained.create', { id: 'g7-sensor-bore-profile', name: 'Sensor mounting bore profile', plane: 'ZX', z: 31, constrained: {
      entities: [{ id: 'g7-sensor-bore-center', kind: 'point', at: [50, 0], fixed: true }, { id: 'g7-sensor-bore-circle', kind: 'circle', center: 'g7-sensor-bore-center', r: 6.25 }],
      constraints: [{ id: 'g7-sensor-bore-radius', kind: 'radius', circle: 'g7-sensor-bore-circle', value: 6.25 }],
    } }),
    op('feature.cut', { id: 'g7-bracket-sensorhole', name: 'Sensor mounting bore', sketchId: 'g7-sensor-bore-profile', through: true }),
    op('sketch.external.create', { id: ids.projected, name: 'Associative base holes', assemblyId: ids.root,
      source: { occurrencePath: [ids.pad + '-occ'], partId: ids.pad, featureId: ids.sourceCut, sketchId: ids.sourceHoles, entityIds: [0, 1, 2, 3].map((index) => 'pad-hole-' + index) },
      targetOccurrencePath: [ids.bracket + '-occ'], plane: 'XY', z: 0 }),
    op('feature.cut', { id: 'g7-bracket-hole-cut', name: 'Linked bracket through holes', sketchId: ids.projected, through: true }), assembly(),
  ], { expectedBodies: 26, liveExternalHoles: 4 });

  const importedScrew = project.partDefinitions.find((part) => part.id === ids.bolt);
  const screwAxis = importedScrew.referenceGeometry.find((datum) => datum.name === 'g7-screw-axis').id;
  const screwPlane = importedScrew.referenceGeometry.find((datum) => datum.name === 'g7-screw-head-plane').id;
  const boltOperations = [];
  for (const [index, [x, y]] of [[-1, -1], [1, -1], [1, 1], [-1, 1]].entries()) {
    const occurrenceId = 'g7-bracket-screw-' + index;
    boltOperations.push(op('component.insert', { id: occurrenceId, name: 'Bracket screw ' + (index + 1), definition: { kind: 'part', partId: ids.bolt }, baseTransform: tr([180 + x * 30, 100 + y * 18, 735]), fixed: false }),
      op('mate.create', { id: 'g7-bolt-axis-' + index, name: 'Mount screw concentric ' + index, mateKind: 'concentric', occurrenceIds: [ids.pad + '-occ', occurrenceId],
        references: [reference([ids.pad + '-occ'], 'g7-pad-axis-' + index, 'anchor'), reference([occurrenceId], screwAxis, 'moving')] }),
      op('mate.create', { id: 'g7-bolt-head-' + index, name: 'Mount screw head station ' + index, mateKind: 'coincident', occurrenceIds: [ids.pad + '-occ', occurrenceId],
        references: [reference([ids.pad + '-occ'], 'g7-pad-head-plane', 'anchor'), reference([occurrenceId], screwPlane, 'moving')] }));
  }
  append('bracket-fasteners', 'Locate four shared catalog screws from source hole datums', boltOperations, { expectedBodies: 30, sharedScrewOccurrences: 8 });

  append('actuation-sensing', 'Insert pneumatic cylinder and cylindrical proximity sensor', [
    op('component.import', { partId: ids.cylinder, occurrenceId: ids.cylinder + '-occ', sourceProject: createEquipmentProject('pneumatic-cylinder', { length: 120, extension: 60, stroke: 100 }, { id: 'g7-catalog-cylinder', name: 'Vertical handling cylinder' }),
      name: 'Vertical handling cylinder', baseTransform: tr([400, 300, 980], [[1, 0, 0], 180]), fixed: true }),
    op('component.import', { partId: ids.sensor, occurrenceId: ids.sensor + '-occ', sourceProject: createEquipmentProject('sensor', {}, { id: 'g7-catalog-sensor', name: 'Proximity sensor' }),
      name: 'Proximity sensor', baseTransform: tr([180, 80, 791], [[1, 0, 0], -90]), fixed: true }),
  ], { expectedBodies: 32 });

  const rail = project.partDefinitions.find((part) => part.id === ids.rail);
  const anchorAxis = rail.referenceGeometry.find((datum) => datum.name === 'g7-pair-axis').id;
  const anchorPlane = rail.referenceGeometry.find((datum) => datum.name === 'g7-pair-plane').id;
  const movingPath = [ids.carriage + '-occ', 'g7-carriage-core'];
  append('slider-travel', 'Constrain carriage to a 200 mm Y stroke', [
    op('mate.create', { id: ids.slider, name: 'Y linear guide', mateKind: 'slider', occurrenceIds: ['g7-rail-left', ids.carriage + '-occ'],
      references: [reference(['g7-rail-left'], anchorAxis, 'anchor'), reference(movingPath, 'g7-carriage-axis', 'moving')] }),
    op('mate.create', { id: ids.travel, name: 'Y stroke +/-100 mm', mateKind: 'limit-distance', occurrenceIds: ['g7-rail-left', ids.carriage + '-occ'],
      references: [reference(['g7-rail-left'], anchorPlane, 'anchor'), reference(movingPath, 'g7-carriage-plane', 'moving')],
      extensions: { advancedMate: studioAdvancedMateExtension('limit-distance', { minimum: -100, maximum: 100 }) } }),
  ], { expectedBodies: 32, travelMm: [-100, 100], carriageRemainingDof: 1 });
  append('source-change', 'Change source hole pitch and radius after bracket creation', [
    op('parameter.update', { parameterName: 'mount_pitch_x', value: 64 }), op('parameter.update', { parameterName: 'mount_hole_radius', value: 4 }),
  ], { expectedBodies: 32, mountPitchX: 64, mountRadius: 4 });

  append('part-drawing', 'Create linked bracket detail drawing', [
    activate(ids.bracket), op('project.rename', { name: 'G7 associative bracket' }),
    op('drawing.book.initialize', { title: 'G7 equipment drawings', name: 'G7 associative bracket', templateId: 'iso-a3-landscape', scale: 0.5, views: ['front', 'top', 'right', 'iso'] }),
    op('drawing.annotation.create', { kind: 'model-dimension', sheetId: 'sheet-000001', viewId: 'front', featureId: 'g7-bracket-base', sourceField: 'h', anchorA: [0, 0], anchorB: [0, -6], labelMm: [60, 55] }),
  ], { expectedBodies: 1, drawing: 'part', modelPartId: ids.bracket });
  const annotations = project.extensions.drawingAnnotations.annotations;
  append('assembly-drawing', 'Create total assembly drawing and BOM from the same project', [
    ...annotations.map((annotation) => op('drawing.annotation.delete', { annotationId: annotation.id })), assembly(),
    op('project.rename', { name: 'G7 automation handling cell' }),
    op('drawing.sheet.update', { sheetId: 'sheet-000001', patch: { name: 'G7 total assembly', scale: 'fit', views: ['front', 'top', 'right', 'iso'] } }),
  ], { expectedBodies: 32, drawing: 'assembly', modelAssemblyId: ids.root });
  return { schema: 'datumleaf.g7-automation-plan/v1', initialProject, stages, project,
    scope: 'One cumulative fictional automation-machine project. Catalog cylinders/sensors are declared installation envelopes; no real machine safety or manufacturing certification is implied.',
    expected: { uniqueParts: 10, leafOccurrences: 18, exactBodies: 32, structuralMembers: 15, sharedScrewQuantity: 8, sourceHoles: 4, strokeMm: [-100, 100] } };
}
