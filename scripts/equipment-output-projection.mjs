import assert from 'node:assert/strict';
import { layoutStudioDrawingPdf } from '../src/static/studio-drawing-pdf.js';
import { resolveStudioDrawingSheetStyle } from '../src/static/studio-drawing-standards.js';

export const EQUIPMENT_OUTPUT_DEPENDENCIES = Object.freeze([
  'scripts/equipment-output-projection.mjs', 'scripts/formcad-inspect-equipment-output.py',
  'scripts/equipment-download-watch.mjs', 'src/static/studio-kernel-request.js',
  'src/static/studio-drawing-pdf.js', 'src/static/studio-drawing-standards.js', 'src/static/studio-bom.js',
]);

export function equipmentOutputProjection(response, project, revision, expectedInstances, expectedBom, nativeIdentity) {
  assert.equal(response?.kind, 'drawing-result'); assert.deepEqual(response.errors, []);
  assert.equal(response.projectId, project.projectId); assert.equal(response.revision, revision);
  assert.equal(response.manifest?.exactProjectionEvidence?.kind, 'occt-hlr-exact');
  const scope = response.manifest?.hlrPerformance;
  assert.equal(scope?.exactBodyInstanceCount, expectedInstances);
  assert.equal(scope.visibleComponentCount, expectedInstances);
  assert.equal(scope.placedCompoundEvidence?.brepValid, true);
  assert.equal(scope.placedCompoundEvidence.solidCount, expectedInstances);
  if (scope.placedCompoundEvidence.composition) {
    assert.equal(scope.placedCompoundEvidence.composition.checkedMembershipCount, expectedInstances);
  }
  assert.deepEqual(response.views.map(view => view.view).sort(), ['front', 'iso', 'right', 'top']);
  const book = project.extensions?.drawingBook;
  const sheet = book?.sheets.find(item => item.id === book.activeSheetId);
  assert(sheet && sheet.format.widthMm === 420 && sheet.format.heightMm === 297);
  const layout = layoutStudioDrawingPdf(response, { scale: sheet.scale, sheetWidthMm: sheet.format.widthMm,
    sheetHeightMm: sheet.format.heightMm, projection: sheet.format.projection, tangentEdges: sheet.tangentEdges,
    alignments: sheet.alignments, drawingStyle: resolveStudioDrawingSheetStyle(book, project.extensions.drawingStandards, sheet.id), project });
  for (const role of ['visible', 'hidden']) {
    const layer = layout.drawingStyle.layers.find(item => item.id === role);
    assert(layer?.visible && layer.printable, 'Equipment verification requires visible and hidden native geometry layers');
  }
  return { schema: 'datumleaf.equipment-native-projection/v1', native: nativeIdentity,
    projectId: response.projectId, revision, expectedInstances, paperMm: [420, 297], tangentEdges: layout.tangentEdges,
    expectedBom, scope, views: layout.placements.map(placement => ({ view: placement.view,
      placement: [placement.x, placement.y], viewBox: placement.source.viewBox, scale: layout.scale,
      visible: layout.tangentEdges === 'visible' ? placement.source.visible : placement.source.regularVisible,
      hidden: layout.tangentEdges === 'visible' ? placement.source.hidden : placement.source.regularHidden,
      tangent: layout.tangentEdges === 'phantom' ? [...placement.source.tangentHidden, ...placement.source.tangentVisible] : [],
    })) };
}
