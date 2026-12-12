import { canonicalStudioV5Project } from '../../src/static/studio-v5-runtime-document.js';
import { ensureStudioV5GenericMaterials, assignStudioV5BodyMaterial } from '../../src/static/studio-v5-inspection.js';
import { createMeasurementAssembly } from './measurement-ui.mjs';

export function createProjectUnitsFixtures(source) {
  let assembly = ensureStudioV5GenericMaterials(createMeasurementAssembly(source));
  assembly.projectId = 'project-units-assembly'; assembly.name = 'Project unit display acceptance';
  for (const part of assembly.partDefinitions) for (const body of part.bodies) {
    assembly = assignStudioV5BodyMaterial(assembly, part.id, body.id, 'material-generic-steel');
  }
  const part = structuredClone(assembly);
  part.projectId = 'project-units-part'; part.name = 'Part unit display acceptance';
  part.rootDocument = { kind: 'part', partId: 'part-base-block' };
  return { part: canonicalStudioV5Project(part), assembly: canonicalStudioV5Project(assembly) };
}

export const PROJECT_UNITS_ORACLE = Object.freeze({
  part: { volumeMm3: 1600, surfaceAreaMm2: 880, massKg: 1600 * 7850e-9, centerMm: [0, 0, 4],
    bodies: [{ bounds: [-10, -5, 0, 10, 5, 8], volumeMm3: 1600 }] },
  assembly: { volumeMm3: 2944, surfaceAreaMm2: 1632, massKg: 2944 * 7850e-9,
    centerMm: [28 * 1344 / 2944, 0, (4 * 1600 + 7 * 1344) / 2944],
    bodies: [{ bounds: [-10, -5, 0, 10, 5, 8], volumeMm3: 1600 }, { bounds: [22, -4, 0, 34, 4, 14], volumeMm3: 1344 }] },
});
