import { readFileSync } from 'node:fs';
import { canonicalStudioV5Project } from '../../src/static/studio-v5-runtime-document.js';

// Four occurrences of the same exact extruded solid. The first pair shares
// depth; the second has different depth. No hand-authored display mesh.
export function createCameraProjectionProject() {
  const project = JSON.parse(readFileSync(new URL('../assembly-runtime/two-part-constrained.partmode.json', import.meta.url), 'utf8'));
  project.projectId = 'project-camera-projection';
  project.name = 'Parallel and perspective projection';
  project.partDefinitions = [project.partDefinitions[0]];
  const placements = [
    { id: 'equal-left', name: 'Equal depth left', translation: [-25, 0, 0] },
    { id: 'equal-right', name: 'Equal depth right', translation: [25, 0, 0] },
    { id: 'depth-near', name: 'Near block', translation: [-25, -50, 30] },
    { id: 'depth-far', name: 'Far block', translation: [25, 20, 30] },
  ];
  const assembly = project.assemblyDefinitions[0];
  const source = assembly.occurrences[0];
  assembly.mates = [];
  assembly.occurrences = placements.map(entry => ({ ...structuredClone(source), id: entry.id, name: entry.name,
    baseTransform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...entry.translation, 1], fixed: true }));
  return { project: canonicalStudioV5Project(project), placements, expectedVolume: 20 * 10 * 8, size: [20, 10, 8] };
}
