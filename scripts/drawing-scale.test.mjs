import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { layoutStudioDrawingPdf, STUDIO_DRAWING_SCALES } from '../src/static/studio-drawing-pdf.js';
import { createStudioDrawingSvg, STUDIO_DRAWING_SVG_SCALES } from '../src/static/studio-drawing-svg.js';
import { initializeStudioDrawingBook, inspectStudioDrawingBook, updateStudioDrawingSheet, STUDIO_DRAWING_STANDARD_SCALES } from '../src/static/studio-drawing-book.js';
import { createEmptyStudioV5PartProject } from '../src/static/studio-project-v5.js';
import { cadCapabilityManifest } from '../src/static/studio-agent-service.js';

function equipmentViews(multiplier = 1) {
  const sizes = { front: [108191.5, 352], top: [108191.5, 343], right: [343, 352], iso: [77000, 44500] };
  return { kind: 'drawing-result', errors: [], manifest: { exactProjectionEvidence: { kind: 'occt-hlr-exact' } },
    views: Object.entries(sizes).map(([view, size]) => {
      const [width, height] = size.map(value => value * multiplier);
      return { view, viewBox: [0, 0, width, height], visible: [`M 0 0 L ${width} 0 L ${width} ${height} L 0 ${height} Z`], hidden: [] };
    }) };
}
const a3 = { sheetWidthMm: 420, sheetHeightMm: 297 };
function assertInside(layout) {
  for (const view of layout.placements) {
    assert(view.x >= 0 && view.y >= 0);
    assert(view.x + view.width <= layout.sheet.widthMm);
    assert(view.y + view.height <= layout.sheet.heightMm);
  }
}

test('Fit selects a smaller standard ratio for a 108 metre equipment envelope', () => {
  const layout = layoutStudioDrawingPdf(equipmentViews(), { ...a3, scale: 'fit' });
  assert.equal(layout.scale, 0.0005);
  assert.equal(layout.scaleLabel, '1:2000');
  assert(layout.scale <= layout.maximumScale);
  assertInside(layout);
});

test('manual scale remains exact and an oversized manual scale is refused', () => {
  assert.throws(() => layoutStudioDrawingPdf(equipmentViews(), { ...a3, scale: 0.01 }),
    error => error.code === 'DRAWING_SCALE_DOES_NOT_FIT' && error.details.requested === 0.01);
  const layout = layoutStudioDrawingPdf(equipmentViews(), { ...a3, scale: 0.0005 });
  assert.equal(layout.scale, 0.0005);
  assertInside(layout);
});

test('Fit refuses views beyond the smallest supported scale instead of clipping', () => {
  assert.throws(() => layoutStudioDrawingPdf(equipmentViews(1000), { ...a3, scale: 'fit' }),
    error => error.code === 'DRAWING_SCALE_DOES_NOT_FIT' && error.details.minimumSupportedScale === 0.0001);
  assert.throws(() => createStudioDrawingSvg(equipmentViews(1000), 'Oversized'),
    error => error.code === 'DRAWING_SCALE_DOES_NOT_FIT');
});

test('aligned layout uses the same bounded scale sequence', () => {
  const options = { ...a3, alignments: [{ parentView: 'front', childView: 'top', axis: 'vertical', gapMm: 12 }] };
  const layout = layoutStudioDrawingPdf(equipmentViews(), options);
  assert(layout.scale < 0.01);
  assertInside(layout);
  assert.throws(() => layoutStudioDrawingPdf(equipmentViews(), { ...options, scale: 0.01 }),
    error => error.code === 'DRAWING_SCALE_DOES_NOT_FIT');
});

test('first and third angle place the same geometry on opposite sides of the front view', () => {
  for (const projection of ['first-angle', 'third-angle']) {
    for (const alignments of [[], [
      { parentView: 'front', childView: 'top', axis: 'vertical', gapMm: 10 },
      { parentView: 'front', childView: 'right', axis: 'horizontal', gapMm: 8 },
    ]]) {
      const layout = layoutStudioDrawingPdf(equipmentViews(), { ...a3, projection, alignments, scale: 0.0005 });
      const [front, top, right] = layout.placements;
      assertInside(layout);
      assert.equal(front.width, 108191.5 * 0.0005);
      assert.equal(top.x, front.x);
      assert.equal(right.y, front.y);
      if (projection === 'first-angle') {
        assert(top.y > front.y + front.height);
        assert(right.x + right.width < front.x);
      } else {
        assert(top.y + top.height < front.y);
        assert(right.x > front.x + front.width);
      }
      for (const relation of layout.alignmentEvidence) assert(Math.abs(relation.measuredGapMm - relation.gapMm) < 1e-8);
    }
  }
});

test('template and custom sheets preserve their projection across edits and reopening', () => {
  for (const format of [{ templateId: 'iso-a2-landscape' }, { widthMm: 594, heightMm: 420 }]) {
    const project = initializeStudioDrawingBook(createEmptyStudioV5PartProject(), { ...format, projection: 'first-angle' });
    const sheet = inspectStudioDrawingBook(JSON.parse(JSON.stringify(project))).sheets[0];
    assert.equal(sheet.format.projection, 'first-angle');
    assert.equal(sheet.format.widthMm, 594);
    const update = patch => inspectStudioDrawingBook(updateStudioDrawingSheet(project, { sheetId: sheet.id, patch })).sheets[0];
    assert.equal(update({ templateId: 'iso-a3-landscape' }).format.projection, 'first-angle');
    assert.equal(update({ projection: 'third-angle' }).format.projection, 'third-angle');
    assert.throws(() => update({ projection: 'second-angle' }), error => error.code === 'DRAWING_BOOK_INPUT_INVALID');
  }
});

test('legacy SVG accounts for the isometric view when fitting its A4 sheet', () => {
  const svg = createStudioDrawingSvg(equipmentViews(), 'Equipment');
  assert.match(svg, /data-scale="1:2000"/u);
  const response = equipmentViews();
  for (const view of response.views) if (view.view !== 'iso') view.viewBox = [0, 0, 10, 10];
  assert.match(createStudioDrawingSvg(response, 'Wide iso'), /data-scale="1:2000"/u);
});

test('persisted sheets, PDF/SVG, agent schema and visible options agree on all scales', async () => {
  assert.equal(STUDIO_DRAWING_SCALES, STUDIO_DRAWING_STANDARD_SCALES);
  assert.equal(STUDIO_DRAWING_SVG_SCALES, STUDIO_DRAWING_STANDARD_SCALES);
  const source = await readFile(new URL('../src/page.html', import.meta.url), 'utf8');
  const select = source.match(/<select id="bw-drawing-pdf-scale">([\s\S]*?)<\/select>/u)[1];
  const options = [...select.matchAll(/<option value="([^"]+)"/gu)].map(match => match[1]);
  assert.deepEqual(options, ['fit', ...STUDIO_DRAWING_STANDARD_SCALES.map(String)]);
  const capabilities = cadCapabilityManifest();
  for (const kind of ['drawing.book.initialize', 'drawing.sheet.create']) {
    const schema = capabilities.operations.find(operation => operation.kind === kind).inputSchema.properties.input;
    assert.deepEqual(schema.properties.scale.oneOf[1].enum, STUDIO_DRAWING_STANDARD_SCALES);
  }
  for (const scale of STUDIO_DRAWING_STANDARD_SCALES) {
    const project = initializeStudioDrawingBook(createEmptyStudioV5PartProject(), { scale });
    assert.equal(inspectStudioDrawingBook(JSON.parse(JSON.stringify(project))).sheets[0].scale, scale);
  }
});
