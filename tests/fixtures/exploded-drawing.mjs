import { canonicalStudioV5Project } from '../../src/static/studio-v5-runtime-document.js';
import { createStudioV5ExplodedView, activateStudioV5ExplodedView } from '../../src/static/studio-v5-inspection.js';
import { applyCadTransaction } from '../../src/static/studio-agent-service.js';
import { createMeasurementAssembly } from './measurement-ui.mjs';

export const DRAWING_EXPLODE_ID = 'drawing-service-explode';
export const DRAWING_MOVING_OCCURRENCE = 'occurrence-moving';
export const DRAWING_MOVING_BODY = DRAWING_MOVING_OCCURRENCE + ':body-moving-block';
export function createExplodedDrawingProject(source, { savedView = true } = {}) {
  let project = createMeasurementAssembly(source);
  project.projectId = 'exploded-drawing-acceptance';
  project.name = 'Exploded assembly drawing';
  project.parameters.push({ id: 'moving-height-parameter', name: 'moving_height', value: 14 });
  project.partDefinitions.find(part => part.id === 'part-moving-block').features[0].h = 'moving_height';
  if (savedView) {
    project = createStudioV5ExplodedView(project, { id: DRAWING_EXPLODE_ID, name: 'Service separation',
      steps: [{ occurrenceIds: [DRAWING_MOVING_OCCURRENCE], translation: [100, 0, 0] }] });
    project = activateStudioV5ExplodedView(project, null);
  }
  project = applyCadTransaction(project, { transactionId: 'drawing-book-fixture', atomic: true, expectedRevision: 0,
    label: 'Create drawing sheets', operations: [{ kind: 'drawing.book.initialize', input: { name: 'Assembly service drawing',
      templateId: 'iso-a3-landscape', scale: 0.5, views: ['front', 'top', 'right', 'iso'] } }] }).project;
  return canonicalStudioV5Project(project);
}
