import { canonicalStudioV5Project, prepareStudioV5RuntimeProject } from '../../src/static/studio-v5-runtime-document.js';
import { studioV5IdentityMatrix, studioV5TranslationMatrix } from '../../src/static/studio-v5-assembly.js';
import { createEquipmentProject } from '../../src/static/formcad-equipment.js';

export const MEASUREMENT_HEIGHT = 12.123456789;
export const MEASUREMENT_RING = Object.freeze({ outer_dia: 30.123456, bore_dia: 12, width: 10.345678 });
export const MEASUREMENT_RING_EDITED_DIAMETER = 34.987654;

export function createMeasurementAssembly(source) {
  const project = structuredClone(source);
  project.projectId = 'measurement-ui-assembly';
  project.name = 'Exact measurements with an editable base height';
  project.parameters = [{ id: 'measurement-base-height', name: 'base_height', value: 8 }];
  project.partDefinitions.find(part => part.id === 'part-base-block').features[0].h = 'base_height';
  const assembly = project.assemblyDefinitions.find(entry => entry.id === project.rootDocument.assemblyId);
  assembly.mates = [];
  for (const occurrence of assembly.occurrences) {
    occurrence.fixed = true;
    occurrence.baseTransform = occurrence.id === 'occurrence-base' ? studioV5IdentityMatrix() : studioV5TranslationMatrix([28, 0, 0]);
  }
  return canonicalStudioV5Project(project);
}

export function createMeasurementRing() {
  // Keep the factory's native part parameters. The UI must edit that scope.
  return canonicalStudioV5Project(prepareStudioV5RuntimeProject(createEquipmentProject('bearing', MEASUREMENT_RING,
    { id: 'measurement-ui-ring', name: 'Exact circular measurements' })));
}

export function measurementBoxOracle(height) {
  const volume = 20 * 10 * height;
  return { volume, area: 2 * (20 * 10 + (20 + 10) * height), mass: volume * 7850e-9, center: [0, 0, height / 2] };
}

export function measurementRingOracle(diameter) {
  const { bore_dia: bore, width } = MEASUREMENT_RING;
  const section = Math.PI / 4 * (diameter ** 2 - bore ** 2);
  return { volume: section * width, area: 2 * section + Math.PI * (diameter + bore) * width,
    mass: section * width * 7850e-9, center: [0, 0, width / 2] };
}
