import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createEquipmentProject, createProcessProject, equipmentAnalyticVolume, FORMCAD_EQUIPMENT_MATERIALS } from '../../src/static/formcad-equipment.js';
import { canonicalStudioV5Project, prepareStudioV5RuntimeProject } from '../../src/static/studio-v5-runtime-document.js';
import { studioV5TranslationMatrix } from '../../src/static/studio-v5-assembly.js';

export const REPRESENTATIVE_SCALE_CASES = Object.freeze([
  { id: 'equipment-100x1000', definitions: 100, occurrences: 1000, required: true },
  { id: 'equipment-100x10000', definitions: 100, occurrences: 10000, required: true },
  { id: 'equipment-1000x10000', definitions: 1000, occurrences: 10000, required: true },
  { id: 'equipment-10x100', definitions: 10, occurrences: 100, required: false },
]);

const families = ['aluminum-extrusion', 'linear-rail', 'motor', 'bearing', 'hollow-chamber'];
const roles = {
  'aluminum-extrusion': ['concave T-slots', 'through bore'],
  'linear-rail': ['side grooves', 'through-hole array', 'counterbore array'],
  motor: ['blind-hole array', 'cylindrical pilot', 'cylindrical shaft'],
  bearing: ['annular bore', 'cylindrical outer face'],
  'hollow-chamber': ['open internal cavity', 'bottom floor', 'two flanges', '24 flange holes'],
};
const digest = (value) => createHash('sha256').update(value).digest('hex');
let chamberSeed;
function chamber(id, variant) {
  chamberSeed ||= createProcessProject({ moduleCount: 1 }).partDefinitions.find((part) => part.extensions?.formcadEquipment?.role === 'independent-process-chamber');
  assert(chamberSeed);
  const part = JSON.parse(JSON.stringify(chamberSeed).replaceAll('process-module-1-chamber', id));
  const diameter = 300 + variant * 1.5;
  const parameters = { diameter, height: 350 + variant, wall: 6, floor: 12, flange_dia: diameter + 40, flange_height: 20, bolt_pcd: diameter + 20, bolt_dia: 8.5, bolt_count: 12 };
  for (const parameter of part.parameters) parameter.value = parameters[parameter.name];
  const p = parameters;
  const volume = Math.PI / 4 * (p.diameter ** 2 - (p.diameter - 2 * p.wall) ** 2) * p.height
    + Math.PI / 4 * (p.diameter - 2 * p.wall) ** 2 * p.floor
    + Math.PI / 4 * (p.flange_dia ** 2 - p.diameter ** 2) * p.flange_height * 2
    - 2 * p.bolt_count * Math.PI / 4 * p.bolt_dia ** 2 * p.flange_height;
  return { part, parameters, volume };
}

function equipment(family, id, variant) {
  const overrides = family === 'aluminum-extrusion' ? { length: 200 + variant * 2 }
    : family === 'linear-rail' ? { length: 200 + variant * 3 }
      : family === 'motor' ? { length: 50 + variant * 0.5 }
        : { outer_dia: 30 + variant * 0.1, width: 10 + variant * 0.05 };
  const project = createEquipmentProject(family, overrides, { id, partNumber: 'REP-' + id.toUpperCase() });
  return { part: project.partDefinitions[0], parameters: Object.fromEntries(project.partDefinitions[0].parameters.map((parameter) => [parameter.name, parameter.value])), volume: equipmentAnalyticVolume(family, overrides) };
}

const assembly = (id, name, occurrences) => ({ id, name, parameters: [], occurrences, mates: [], occurrencePatterns: [], explodedViews: [], sectionViews: [], metadata: { partNumber: id.toUpperCase() } });
const occurrence = (id, definition, position) => ({ id, name: id, definition, baseTransform: studioV5TranslationMatrix(position), fixed: true, visible: true, suppressed: false });

export function createRepresentativeScaleProject(definitionCount, occurrenceCount) {
  assert(Number.isInteger(definitionCount) && definitionCount >= 5 && definitionCount <= 1000 && definitionCount % 5 === 0);
  assert(Number.isInteger(occurrenceCount) && occurrenceCount >= definitionCount && occurrenceCount <= 10000 && occurrenceCount % definitionCount === 0);
  const partDefinitions = [];
  const definitions = [];
  for (let index = 0; index < definitionCount; index++) {
    const family = families[index % families.length];
    const variant = Math.floor(index / families.length) + 1;
    const id = 'r' + String(index).padStart(4, '0');
    const built = family === 'hollow-chamber' ? chamber(id, variant) : equipment(family, id, variant);
    built.part.name = family + ' ' + variant;
    built.part.metadata = { ...built.part.metadata, partNumber: 'REP-' + id.toUpperCase(), classification: family };
    partDefinitions.push(built.part);
    definitions.push({ partId: built.part.id, family, variant, features: built.part.features.length, expectedVolumeMm3: built.volume, parameters: built.parameters, geometrySignature: digest(JSON.stringify([family, built.parameters])), geometricRoles: roles[family] });
  }
  assert.equal(new Set(definitions.map((entry) => entry.geometrySignature)).size, definitionCount, 'Definition diversity must include actual dimensional differences.');
  const perModule = Math.min(100, definitionCount);
  const moduleCount = definitionCount / perModule;
  const modules = Array.from({ length: moduleCount }, (_, moduleIndex) => assembly('rep-module-' + moduleIndex, '設備模組 ' + moduleIndex,
    Array.from({ length: perModule }, (_, index) => occurrence('rep-child-' + (moduleIndex * perModule + index), { kind: 'part', partId: partDefinitions[moduleIndex * perModule + index].id }, [(index % 10) * 1000, Math.floor(index / 10) * 1000, 0]))));
  const root = assembly('rep-root', '代表設備實例場景', Array.from({ length: occurrenceCount / perModule }, (_, index) => occurrence('rep-module-occ-' + index, { kind: 'assembly', assemblyId: modules[index % moduleCount].id }, [(index % 10) * 11000, Math.floor(index / 10) * 11000, 0])));
  const project = canonicalStudioV5Project(prepareStudioV5RuntimeProject({
    schemaVersion: 5, projectId: 'datumleaf-representative-' + definitionCount + '-' + occurrenceCount,
    name: definitionCount + ' 種設備定義 / ' + occurrenceCount + ' 個實例', units: 'mm', parameters: [],
    materials: structuredClone(FORMCAD_EQUIPMENT_MATERIALS), partDefinitions, assemblyDefinitions: [...modules, root],
    rootDocument: { kind: 'assembly', assemblyId: root.id }, resources: [],
    metadata: { fixture: 'datumleaf.representative-scale/v1', geometry: 'locally authored nominal equipment; five families with independent dimensional variants', productionEquipment: false, activeMateCount: 0, definitionCount, occurrenceCount },
  }));
  return {
    project,
    manifest: { schema: 'datumleaf.representative-fixture/v1', definitionCount, occurrenceCount, uniqueGeometrySignatures: definitionCount, hierarchyDepth: 2, activeMates: 0, allOccurrencesFixed: true, families: families.map((family) => ({ family, definitions: definitions.filter((entry) => entry.family === family).length, occurrences: occurrenceCount / families.length, geometricRoles: roles[family] })), definitions },
  };
}
