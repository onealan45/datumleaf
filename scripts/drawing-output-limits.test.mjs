import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutStudioDrawingPdf, createStudioDrawingPrintDocument, STUDIO_DRAWING_OUTPUT_LIMITS as limits } from '../src/static/studio-drawing-pdf.js';

// Bounded validator fixtures, not native geometry or Windows evidence.
const response = paths => ({ errors: [], views: [{ view: 'front', viewBox: [0, 0, 10, 10], visible: paths, hidden: [] }] });
const reject = fn => assert.throws(fn, error => error.code === 'DRAWING_PDF_LIMIT_EXCEEDED');

test('the bounded writer admits a drawing larger than the former 100k path limit', () => {
  assert.equal(layoutStudioDrawingPdf(response(Array(100001).fill('M 0 0 L 10 10'))).placements.length, 1);
});

test('the path count cannot exceed its finite reviewed bound', () => {
  reject(() => layoutStudioDrawingPdf(response(Array(limits.paths + 1).fill('M 0 0 L 1 1'))));
});

test('large path data remains bounded independently of path count', () => {
  const path = 'M 0 0 '.repeat(160000); // 960,000 ASCII bytes, under the per-path bound.
  assert.equal(layoutStudioDrawingPdf(response(Array(20).fill(path))).placements.length, 1);
  reject(() => layoutStudioDrawingPdf(response(Array(Math.floor(limits.pathBytes / path.length) + 1).fill(path))));
});

test('alternate tangent classes cannot bypass the aggregate resource bound', () => {
  const drawing = response(['M 0 0 L 10 10']);
  drawing.views[0].tangentHidden = Array(limits.paths + 1).fill('M 0 0 L 1 1');
  reject(() => layoutStudioDrawingPdf(drawing));
});

test('individual path limits count actual UTF-8 bytes', () => {
  assert.throws(() => layoutStudioDrawingPdf(response(['é'.repeat(500001)])), error => error.code === 'DRAWING_PDF_INVALID');
});

test('oversized vector page content is rejected before parsing or rendering', () => {
  assert.throws(() => createStudioDrawingPrintDocument([{ widthMm: 420, heightMm: 297,
    content: ' '.repeat(limits.outputBytes + 1) }]), error => error.code === 'DRAWING_OUTPUT_LIMIT_EXCEEDED');
});
