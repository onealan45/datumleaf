import assert from 'node:assert/strict';
import { createStudioDrawingPrintDocument, createStudioDrawingPdf } from '../src/static/studio-drawing-pdf.js';

// These independent vector records exercise state restore, cubic curves,
// even-odd clipping and escaped text beyond the rectangular browser fixture.
const content = [
  '0 0 0 RG 1 w [] 0 d',
  'q', '0 0 100 100 re W* n',
  '0 0 m 10 20 30 40 50 60 c h S',
  'q', '1 0 0 RG 2 w [4 2] 0 d', '10 10 m 20 20 l S', 'Q',
  '20 20 m 30 30 l S', 'Q',
  'BT /F1 8 Tf 0 0 0 rg 1 0 0 1 10 20 Tm (<tag> \\(x\\) \\\\) Tj ET',
].join('\n') + '\n';
const html = createStudioDrawingPrintDocument([{ widthMm: 297, heightMm: 210, content }], '</title><script>unsafe()</script>');
assert(!html.includes('<script>'));
assert(html.includes('&lt;/title&gt;&lt;script&gt;unsafe()&lt;/script&gt;'));
assert(html.includes('&lt;tag&gt; (x) \\'));
assert(html.includes('clip-rule="evenodd"'));
assert(html.includes('C 10 20 30 40 50 60'));
const restored = html.match(/<path d="M 20 20 L 30 30"[^>]*>/u)?.[0];
assert(restored?.includes('stroke="rgb(0,0,0)"') && restored.includes('stroke-width="1"') && restored.includes('stroke-dasharray="none"'));
for (const invalid of ['0 0 m 1 1 l UnknownOperator', 'Q', 'q', 'BT /F2 8 Tf ET', '0 0 m 1 1 l S unparsed@', '1 2 RG', 'BT (unterminated Tj ET']) {
  assert.throws(() => createStudioDrawingPrintDocument([{ widthMm: 297, heightMm: 210, content: invalid }]), /print|vector|font|operands|graphics|colour|coordinate/iu);
}
const response = { views: [{ view: 'front', viewBox: [0, 0, 100, 60], visible: ['M 0 0 L 100 0 L 100 60 L 0 60 Z'], hidden: [] }] };
const supported = createStudioDrawingPdf(response, 'Diameter Ø6 ±0.02', { includePrintDocument: true });
assert.equal(supported.pdfDownloadSupported, true);
const pdf = Buffer.from(supported.bytes).toString('latin1');
assert(pdf.includes('\\3306 \\2610.02'), 'WinAnsi engineering symbols must use valid PDF octal codes');
assert(supported.printDocument.includes('Diameter Ø6 ±0.02'));
assert.throws(() => createStudioDrawingPdf(response, '精密零件'), error => error.code === 'DRAWING_PDF_UNSUPPORTED_TEXT');
const browserOnly = createStudioDrawingPdf(response, '精密零件 Ø6 ±0.02', { includePrintDocument: true });
assert.equal(browserOnly.pdfDownloadSupported, false);
assert.equal(browserOnly.bytes, null, 'An unsupported-font PDF must not exist as a downloadable byte array');
assert.equal(browserOnly.mediaType, null);
assert(browserOnly.printDocument.includes('精密零件 Ø6 ±0.02'));
console.log(JSON.stringify({ ok: true, evidence: ['shared vector print state restoration', 'cubic path', 'even-odd clip', 'HTML/text escaping', 'unknown or malformed operators rejected', 'WinAnsi symbols encoded', 'Unicode retained for browser print', 'unsupported direct PDF rejected without lossy bytes'] }));
