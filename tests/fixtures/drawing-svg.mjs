import { canonicalStudioV5Project } from '../../src/static/studio-v5-runtime-document.js';
import { initializeStudioDrawingBook } from '../../src/static/studio-drawing-book.js';
import { createStudioDerivedDrawingView } from '../../src/static/studio-drawing-views.js';

export function createSvgSectionProject(source) {
  let project = canonicalStudioV5Project(source);
  const transverse = { origin: [0,0,7], normal: [0,-1,0], xAxis: [1,0,0], keepSide: 'positive' };
  const longitudinal = { origin: [-30,0,7], normal: [1,0,0], xAxis: [0,1,0], keepSide: 'positive' };
  for (const [kind, definition] of [
    ['full-section', { planes: [longitudinal], hatchAngleDeg: 45 }],
    ['half-section', { planes: [transverse,longitudinal], half: { axis: 'x', side: 'positive', at: -30 }, hatchAngleDeg: 45 }],
    ['broken-out-section', { boundary: { kind: 'circle', x: -30, y: 7, radius: 6 }, depthMm: 6, hatchAngleDeg: 45 }],
  ]) project = createStudioDerivedDrawingView(project, { name: kind, kind, sourceViewId: 'front', definition });
  return initializeStudioDrawingBook(project, { name: 'Exact sections', templateId: 'iso-a3-landscape', scale: 1,
    views: project.extensions.drawingViews.derivedViews.map(view => view.id) });
}

export function createHollowSectionProject(source) {
  let project = canonicalStudioV5Project(source);
  const part = project.partDefinitions[0];
  part.bodies = part.bodies.filter(body => body.id === 'body-shell-box');
  part.features = part.features.filter(feature => ['feature-shell-box', 'feature-open-shell'].includes(feature.id));
  part.featureOrder = part.features.map(feature => feature.id);
  part.metadata.activeBodyId = 'body-shell-box';
  project = createStudioDerivedDrawingView(project, { name: 'Hollow section', kind: 'full-section', sourceViewId: 'top',
    definition: { planes: [{ origin: [30,0,7], normal: [0,0,1], xAxis: [1,0,0], keepSide: 'positive' }], hatchAngleDeg: 45 } });
  return initializeStudioDrawingBook(project, { name: 'Hollow section', templateId: 'iso-a4-landscape', scale: 2,
    views: [project.extensions.drawingViews.derivedViews[0].id] });
}
