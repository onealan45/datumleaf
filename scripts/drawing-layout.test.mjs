import assert from 'node:assert/strict';
import test from 'node:test';
import { STUDIO_DRAWING_SHEET_TEMPLATES, initializeStudioDrawingBook, inspectStudioDrawingBook, updateStudioDrawingSheet } from '../src/static/studio-drawing-book.js';
import { layoutStudioDrawingPdf, createStudioDrawingPdf } from '../src/static/studio-drawing-pdf.js';
import { createEmptyStudioV5PartProject } from '../src/static/studio-project-v5.js';

const shapes = { front: [80, 8], right: [50, 8], top: [80, 50], iso: [90, 54] };
const views = Object.entries(shapes).map(([view, [w, h]]) => ({
  view, viewBox: [0, 0, w, h], visible: ['M 0 0 H ' + w + ' V ' + h + ' H 0 Z'], hidden: [],
}));
const assembly = {
  views,
  manifest: {
    annotations: { balloons: [1, 2, 3].map(itemNumber => ({ itemNumber, view: 'front', anchor: [itemNumber * 15, 4], label: [87, 4] })) },
    bom: [1, 2, 3].map(itemNumber => ({ itemNumber, partNumber: 'PART-2026-ABCDEFGHIJKLMNOPQRSTUVWXYZ-' + itemNumber, description: '下料設備用可重複使用的輸送帶安裝座', quantity: itemNumber, revision: 'REVB' })),
  },
};
const note = (n, positionMm = [20, 22]) => ({ kind: 'note', id: 'annotation-' + String(n).padStart(6, '0'), text: '尺寸與孔位 ' + n, sizePt: 8, positionMm });
const annotations = annotations => ({ schema: 'partmode.drawing-sheet-annotations/v1', annotations });
const table = { id: 'drawing-table-000001', name: '切割表', kind: 'cut-list', widthMm: 100, positionMm: [20, 22], headers: ['長度 mm', '型號'], rows: [['60', 'A-1234567890'], ['70', 'B-1234567890']] };
const options = {
  drawingAnnotations: annotations(Array.from({ length: 9 }, (_, i) => note(i + 1))),
  drawingTables: { schema: 'partmode.drawing-sheet-tables/v1', tables: [table] },
  arrangement: { lockedIds: ['annotation-000001'] },
};
for (const template of STUDIO_DRAWING_SHEET_TEMPLATES.filter(t => t.standard === 'ISO')) {
  test('Auto layout ' + template.id, () => {
    const settings = { ...options, sheetWidthMm: template.widthMm, sheetHeightMm: template.heightMm };
    const layout = layoutStudioDrawingPdf(assembly, settings);
    const occupied = layout.arrangement.occupied;
    for (const [i, a] of occupied.entries()) {
      assert(a.x >= 6 && a.y >= 6 && a.right <= template.widthMm - 6 && a.bottom <= template.heightMm - 6);
      for (const b of occupied.slice(i + 1)) {
        assert(a.right <= b.x || a.bottom <= b.y || b.right <= a.x || b.bottom <= a.y, a.id + ' overlaps ' + b.id);
      }
    }
    assert.equal(layout.arrangedBalloons.size, 3);
    assert.deepEqual(layout.drawingAnnotations.annotations[0].positionMm, [20, 22]);
    assert.deepEqual(table.positionMm, [20, 22]);
    assert.notDeepEqual(layout.drawingTables.tables[0].positionMm, table.positionMm);
    const output = createStudioDrawingPdf(assembly, '中文測試', { ...settings, includePrintDocument: true });
    assert(output.printDocument.includes('下料設備用可重複使用的輸送帶安裝座'));
    assert(output.printDocument.includes('PART-2026-ABCDEFGHIJKLMNOPQRSTUVWXYZ-1'));
  });
}
test('Fixed collisions fail visibly and preserve all labels', () => {
  const lockedIds = ['annotation-000001', 'annotation-000002'];
  assert.throws(() => layoutStudioDrawingPdf(assembly, { ...options, arrangement: { lockedIds } }),
    error => error.code === 'DRAWING_LAYOUT_CONFLICT' && lockedIds.every(id => error.message.includes(id)));
  assert.equal(options.drawingAnnotations.annotations.length, 9);
});
test('A locked table and an explicit scale survive independent recomputation', () => {
  const selected = { ...options, arrangement: { lockedIds: [table.id] }, scale: 0.5 };
  const layout = layoutStudioDrawingPdf({ views }, selected);
  assert.equal(layout.scale, 0.5);
  assert.deepEqual(layout.drawingTables.tables[0].positionMm, table.positionMm);
  assert.throws(() => layoutStudioDrawingPdf({ views }, { ...selected, scale: 10 }), { code: 'DRAWING_SCALE_DOES_NOT_FIT' });
});
test('Sheet layout settings round-trip and can be removed without changing the original drawing', () => {
  const initial = initializeStudioDrawingBook(createEmptyStudioV5PartProject(), { templateId: 'iso-a3-portrait' });
  const sheetId = initial.extensions.drawingBook.activeSheetId;
  const update = (project, arrangement) => updateStudioDrawingSheet(project, { sheetId, patch: { arrangement } });
  const modified = update(initial, options.arrangement);
  const [sheet] = inspectStudioDrawingBook(JSON.parse(JSON.stringify(modified))).sheets;
  assert.equal(sheet.format.widthMm, 297);
  assert.equal(sheet.format.heightMm, 420);
  assert.deepEqual(sheet.arrangement, options.arrangement);
  assert.deepEqual(update(modified, null), initial);
  assert.throws(() => update(initial, { lockedIds: ['not-an-annotation'] }), { code: 'DRAWING_BOOK_INPUT_INVALID' });
});
test('Dense dimensions use separate offsets and keep the pinned nominal label', () => {
  const dims = [1, 2].map(i => ({ id: 'annotation-00000' + i, kind: 'model-dimension', viewId: 'front', anchors: [[0, 0], [80, 0]], labelMm: [40, 20], displayText: '80 ±0.1 mm' }));
  const layout = layoutStudioDrawingPdf({ views }, { arrangement: options.arrangement, drawingAnnotations: annotations(dims) });
  const [a, b] = layout.drawingAnnotations.annotations;
  assert.deepEqual(a.labelMm, [40, 20]);
  assert.notEqual(a.labelMm[1], b.labelMm[1]);
});
