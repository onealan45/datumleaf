// Exercise real offline output controls. No local HTTP server, injected CAD
// results, web-security switches or browser cache are used.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createStudioV5RuntimePartProject } from '../src/static/studio-v5-runtime-document.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  if (!['--executable', '--channel', '--html', '--report'].includes(key) || !process.argv[index + 1]) {
    throw new Error('Usage: node scripts/formcad-offline-output.mjs [--executable PATH | --channel chrome|msedge] [--html PATH] [--report PATH]');
  }
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel), 'Choose --executable or --channel.');
const htmlPath = resolve(root, options.html ?? 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report ?? 'reports/offline-output/report.json');
const outputDir = dirname(reportPath);
await mkdir(outputDir, { recursive: true });
const html = await readFile(htmlPath);
const args = process.platform === 'linux'
  ? ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : [];
const executablePath = options.channel ? undefined : options.executable ?? process.env.PUPPETEER_EXECUTABLE_PATH ?? puppeteer.executablePath();
const headless = false;
const browserChannel = options.channel ?? (/^msedge(?:\.exe)?$/iu.test(basename(executablePath)) ? 'msedge'
  : /^chrome(?:\.exe)?$/iu.test(basename(executablePath)) ? 'chrome' : 'chromium');
const report = {
  schema: 'formcad.offline-output/v1', ok: false, startedAt: new Date().toISOString(),
  html: { path: htmlPath, bytes: html.length, sha256: createHash('sha256').update(html).digest('hex') },
  verifier: { path: 'scripts/formcad-offline-output.mjs', sha256: createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex'),
    dependencies: [{ path: 'scripts/formcad-inspect-print.py', sha256: createHash('sha256').update(await readFile(resolve(root, 'scripts/formcad-inspect-print.py'))).digest('hex') }] },
  environment: { platform: process.platform, architecture: process.arch, node: process.version,
    protocol: 'file:', freshContext: true, offline: true, browserArgs: args, headless,
    browserExecutable: executablePath ?? options.channel, browserChannel, printPreview: 'native-ui-cancel' },
  checks: {}, pageErrors: [], consoleErrors: [], networkRequests: [], artifacts: [],
  limitations: ['Print-preview cancellation and PDF serialization do not certify a physical printer or paper output.',
    'An uninitialized drawing uses the generic fit-scale SVG; initialized sets export their authored active sheet.',
    'This test does not cover every drawing view, tolerance form, font or large assembly.'],
};

const plate = createStudioV5RuntimePartProject({
  projectId: 'formcad-offline-output-plate', bodyId: 'output-plate-body', name: 'Output acceptance plate', units: 'mm',
  parameters: [{ name: 'width', value: 100 }], partMetadata: { partNumber: 'FC-OUTPUT-PLATE', revision: 'A' },
  features: [{ id: 'output-plate-extrude', name: 'Plate', type: 'extrude',
    sketch: { z: 0, shapes: [{ id: 'output-plate-profile', kind: 'rect', x: 0, y: 0, w: 'width', h: 60 }] }, h: 8, through: false }],
});
const platePath = resolve(outputDir, 'output-plate.mcad');
await writeFile(platePath, JSON.stringify(plate));
const assemblyPath = resolve(root, 'tests/assembly-runtime/two-part-constrained.partmode.json');
const assembly = JSON.parse(await readFile(assemblyPath, 'utf8'));

function near(actual, expected, tolerance = 0.002) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `Expected ${expected} ± ${tolerance}; received ${actual}`);
}

async function independentlyInspectPrint(pdfPath, name, pages, expectedText, segmentMm = null) {
  const resultPath = resolve(outputDir, name);
  const arguments_ = [resolve(root, 'scripts/formcad-inspect-print.py'), '--pdf', pdfPath, '--report', resultPath, '--pages', String(pages)];
  for (const text of expectedText) arguments_.push('--expect-text', text);
  if (segmentMm !== null) arguments_.push('--expected-mm-segment', String(segmentMm));
  const child = spawnSync(process.env.FORMCAD_PDF_PYTHON ?? 'python', arguments_, { encoding: 'utf8', timeout: 30_000, maxBuffer: 1_000_000 });
  assert.equal(child.status, 0, `Independent PDF inspection failed. Install PyMuPDF 1.26.6 in the test environment or set FORMCAD_PDF_PYTHON. ${child.error ?? child.stderr ?? child.stdout}`);
  const inspected = JSON.parse(await readFile(resultPath, 'utf8'));
  assert.equal(inspected.ok, true);
  return inspected;
}

function inspectPdf(bytes, { pages, widthMm = null, sheetSizes = [] }) {
  const text = bytes.toString('latin1');
  assert(text.startsWith('%PDF-1.7\n%'), 'Real PDF header');
  const start = text.match(/startxref\n(\d+)\n%%EOF\n$/u);
  assert(start, 'Complete PDF trailer');
  const xrefOffset = Number(start[1]);
  assert.equal(text.slice(xrefOffset, xrefOffset + 5), 'xref\n', 'Valid PDF xref offset');
  const xref = text.slice(xrefOffset).split('\n');
  const count = Number(xref[1].split(' ')[1]);
  assert(count > 5, 'PDF has real page/font/content objects');
  for (let id = 1; id < count; id++) {
    const offset = Number(xref[2 + id].slice(0, 10));
    assert(text.slice(offset).startsWith(`${id} 0 obj\n`), `PDF object ${id} byte offset`);
  }
  const mediaBoxes = [...text.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/gu)]
    .map(match => [Number(match[1]) * 25.4 / 72, Number(match[2]) * 25.4 / 72]);
  assert.equal((text.match(/\/Type \/Page\b/gu) ?? []).length, pages, 'PDF physical page count');
  assert.equal(mediaBoxes.length, pages);
  for (const [index, size] of sheetSizes.entries()) {
    near(mediaBoxes[index][0], size[0]); near(mediaBoxes[index][1], size[1]);
  }
  const lengths = [];
  const streams = [...text.matchAll(/stream\n([\s\S]*?)endstream/gu)];
  assert(streams.length >= pages, 'PDF has page content streams');
  for (const stream of streams) {
    let cursor = null;
    for (const match of stream[1].matchAll(/(-?(?:\d+\.?\d*|\.\d+))\s+(-?(?:\d+\.?\d*|\.\d+))\s+([ml])(?=\s)/gu)) {
      const point = [Number(match[1]), Number(match[2])];
      if (match[3] === 'l' && cursor) lengths.push(Math.hypot(point[0] - cursor[0], point[1] - cursor[1]) * 25.4 / 72);
      cursor = point;
    }
  }
  assert(lengths.length > 10, 'PDF contains vector geometry, not only labels');
  if (widthMm !== null) {
    assert(text.includes('Scale 1:2'), 'PDF carries authored 1:2 scale');
    assert(text.includes(`(${widthMm}) Tj`), `Dimension label remains model-space ${widthMm} mm`);
    const matching = lengths.filter(length => Math.abs(length - widthMm / 2) < 0.002);
    assert(matching.length >= 3, `100% paper output must include multiple ${widthMm / 2} mm geometry/dimension lines`);
    return { pages, mediaBoxesMm: mediaBoxes, modelWidthMm: widthMm, paperWidthMm: widthMm / 2,
      matchingVectorSegments: matching.length, textDimensionMm: widthMm, vectorSegments: lengths.length, scale: '1:2' };
  }
  return { pages, mediaBoxesMm: mediaBoxes, vectorSegments: lengths.length, text };
}

let browser;
let page;
async function settled(projectId, previousRevision = -1) {
  await page.waitForFunction(({ id, revision }) => {
    const studio = window.__bwStudio;
    return studio?.projectId() === id && studio.mode().kind === 'idle'
      && studio.appliedRevision() === studio.documentRevision() && studio.appliedRevision() > revision;
  }, { id: projectId, revision: previousRevision }, { timeout: 120_000 });
  const state = await page.evaluate(() => ({
    projectId: window.__bwStudio.projectId(), revision: window.__bwStudio.documentRevision(),
    errors: window.__bwStudio.errors(), document: JSON.parse(window.__bwStudio.docJson()),
    bodies: window.__bwStudio.bodyResults().map(body => ({ id: body.bodyId, geometry: body.geometry, lastValid: body.lastValid, error: body.error })),
  }));
  assert.deepEqual(state.errors, []);
  assert(state.bodies.length > 0);
  for (const body of state.bodies) {
    assert(body.geometry?.valid && body.geometry?.brepValid && !body.lastValid && !body.error, 'Current valid exact body');
  }
  return state;
}
async function openPdf() {
  await page.locator('[data-workspace="output"]').click();
  await page.locator('[data-command-target="bw-export-pdf-open"]:visible').click();
  await page.locator('#bw-drawing-pdf').waitFor({ state: 'visible' });
}
async function download(selector, filename) {
  const [item] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.locator(selector).click()]);
  assert.equal(await item.failure(), null);
  const destination = resolve(outputDir, filename);
  await item.saveAs(destination);
  const bytes = await readFile(destination);
  report.artifacts.push({ name: filename, path: destination, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  return bytes;
}
async function svgEvidence(bytes) {
  return page.evaluate((text) => {
    const document = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (document.querySelector('parsererror')) throw new Error('Exported SVG is malformed XML');
    const svg = document.documentElement;
    const metadata = document.querySelector('#datumleaf-drawing-sheet');
    if (metadata) {
      const manifest = JSON.parse(metadata.textContent);
      const lengths = [...document.querySelectorAll('path')].flatMap(path => {
        const matches = [...(path.getAttribute('d') || '').matchAll(/(?:M|L) ([+-]?[\d.]+) ([+-]?[\d.]+)/gu)];
        return matches.slice(1).filter(match => match[0].startsWith('L')).map((match, index) =>
          Math.hypot(Number(match[1]) - Number(matches[index][1]), Number(match[2]) - Number(matches[index][2])) * 25.4 / 72);
      });
      return { physicalSize: [svg.getAttribute('width'), svg.getAttribute('height')], manifest,
        texts: [...document.querySelectorAll('text')].map(node => node.textContent), vectorLengthsMm: lengths,
        externalReferences: [...document.querySelectorAll('[href]')].map(node => node.getAttribute('href')).filter(value => !value.startsWith('#')) };
    }
    const dimension = document.querySelector('[data-auto-dimension="front-width"]');
    const dimensionLine = dimension?.querySelector('line');
    return {
      physicalSize: [svg.getAttribute('width'), svg.getAttribute('height')], scale: svg.getAttribute('data-scale'),
      views: [...document.querySelectorAll('[data-exact-view]')].map(view => ({
        id: view.getAttribute('data-exact-view'), width: Number(view.getAttribute('width')),
        sourceBox: view.getAttribute('viewBox').split(/\s+/).map(Number), pathCount: view.querySelectorAll('path').length,
      })),
      dimension: dimensionLine ? { paperWidth: Math.abs(Number(dimensionLine.getAttribute('x2')) - Number(dimensionLine.getAttribute('x1'))),
        label: dimension.nextElementSibling?.textContent } : null,
      bomRows: [...document.querySelectorAll('.assembly-bom [data-bom-item]')].map(row => [...row.querySelectorAll('text')].map(item => item.textContent)),
      externalReferences: [...document.querySelectorAll('[href]')].map(node => node.getAttribute('href')).filter(value => !value.startsWith('#')),
    };
  }, bytes.toString('utf8'));
}

async function cancelNativePrintPreview() {
  const cdp = await browser.newBrowserCDPSession();
  const deadline = Date.now() + 30_000;
  try {
    let target;
    while (Date.now() < deadline) {
      const { targetInfos } = await cdp.send('Target.getTargets');
      target = targetInfos.find(entry => /^(?:chrome|edge):\/\/print\//u.test(entry.url));
      if (target) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert(target, 'The browser must open its real native print-preview page');
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
    const expression = '(' + (() => new Promise((resolve, reject) => {
      const deadline = performance.now() + 10_000;
      function findCancel(root) {
        for (const element of root.querySelectorAll('*')) {
          if (element.matches('cr-button.cancel-button, fluent-button.cancel')) return element;
          if (element.shadowRoot) {
            const found = findCancel(element.shadowRoot);
            if (found) return found;
          }
        }
      }
      function cancelWhenReady() {
        const button = findCancel(document);
        if (button) {
          resolve({ url: location.href, cancelButton: button.textContent.trim(), cancelled: true });
          setTimeout(() => button.click(), 0);
        } else if (performance.now() >= deadline) reject(new Error('Native print preview has no Cancel button'));
        else setTimeout(cancelWhenReady, 50);
      }
      cancelWhenReady();
    })).toString() + ')()';
    let receive;
    let timeout;
    const response = new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('Native print-preview cancellation timed out')), 15_000);
      receive = event => {
        if (event.sessionId !== sessionId) return;
        const message = JSON.parse(event.message);
        if (message.id !== 1) return;
        if (message.error) reject(new Error(message.error.message));
        else if (message.result.exceptionDetails) reject(new Error(JSON.stringify(message.result.exceptionDetails)));
        else resolve(message.result.result.value);
      };
      cdp.on('Target.receivedMessageFromTarget', receive);
    });
    try {
      const [result] = await Promise.all([response, cdp.send('Target.sendMessageToTarget', { sessionId,
        message: JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }) })]);
      assert.equal(result.cancelled, true);
      return result;
    } finally {
      clearTimeout(timeout);
      cdp.off('Target.receivedMessageFromTarget', receive);
    }
  } finally {
    await cdp.detach();
  }
}

async function printAndReturn() {
  const [preview] = await Promise.all([
    cancelNativePrintPreview(),
    page.locator('#bw-drawing-pdf-print').click(),
  ]);
  await page.waitForFunction(() => {
    const error = document.getElementById('bw-drawing-pdf-output-error');
    const dialog = document.getElementById('bw-drawing-pdf');
    return (error && !error.hidden && error.textContent.trim()) || Number(dialog?.dataset.afterPrintCount) > 0;
  }, null, { timeout: 30_000 });
  return preview;
}

try {
  browser = await chromium.launch({ headless, args,
    ...(options.channel ? { channel: options.channel } : { executablePath }) });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, offline: true, acceptDownloads: true });
  context.on('request', request => { if (/^https?:/u.test(request.url())) report.networkRequests.push(request.url()); });
  // Observation only; this does not replace print(), change its output, or
  // modify browser permissions. It runs in new print frames as well.
  await context.addInitScript(() => {
    window.__formcadObservedPrintEvents = 0;
    window.__formcadObservedAfterPrintEvents = 0;
    window.addEventListener('beforeprint', () => { window.__formcadObservedPrintEvents++; });
    window.addEventListener('afterprint', () => { window.__formcadObservedAfterPrintEvents++; });
  });
  page = await context.newPage();
  page.on('pageerror', error => report.pageErrors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()); });
  page.setDefaultTimeout(30_000);
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle', null, { timeout: 60_000 });
  assert.equal(new URL(page.url()).protocol, 'file:');
  assert.equal(await page.evaluate(() => window.__FORMCAD_OFFLINE__), true);
  report.environment.browserVersion = browser.version();
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  report.environment.webglRenderer = await page.evaluate(() => {
    const gl = document.querySelector('canvas[aria-label="3D modeling canvas"]')?.getContext('webgl2');
    const extension = gl?.getExtension('WEBGL_debug_renderer_info');
    return extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : 'unavailable';
  });

  await page.locator('#bw-open-file').setInputFiles(platePath);
  let state = await settled(plate.projectId);
  near(state.bodies[0].geometry.volume, 48000, 1e-5);
  await openPdf();
  await page.locator('#bw-drawing-pdf-scale').selectOption('0.5');
  await page.locator('#bw-drawing-sheet-views').selectOption(['front', 'top', 'right']);
  await page.locator('#bw-drawing-book-initialize').click();
  state = await settled(plate.projectId, state.revision);
  assert.equal(state.document.extensions.drawingBook.sheets[0].scale, 0.5);
  const plate100Pdf = await download('#bw-drawing-pdf-download', 'plate-100-scale-half.pdf');
  report.checks.plate100 = inspectPdf(plate100Pdf, { pages: 1, widthMm: 100, sheetSizes: [[297, 210]] });

  const parameterIndex = state.document.parameters.findIndex(entry => entry.name === 'width');
  assert(parameterIndex >= 0);
  const parameter = page.locator(`[data-pval="${parameterIndex}"]`);
  await parameter.fill('150'); await parameter.press('Tab');
  state = await settled(plate.projectId, state.revision);
  near(state.bodies[0].geometry.volume, 72000, 1e-5);
  await openPdf();
  const plate150Pdf = await download('#bw-drawing-pdf-download', 'plate-150-scale-half.pdf');
  report.checks.plate150 = inspectPdf(plate150Pdf, { pages: 1, widthMm: 150, sheetSizes: [[297, 210]] });
  assert.notDeepEqual(plate100Pdf, plate150Pdf, 'Updated model must change drawing bytes');

  const plateSvg = await download('[data-command-target="bw-export-drawing"]:visible', 'plate-150.svg');
  const svg = await svgEvidence(plateSvg);
  assert.deepEqual(svg.physicalSize, ['297mm', '210mm']);
  assert.deepEqual(svg.externalReferences, []);
  assert.equal(svg.manifest.schema, 'datumleaf.drawing-sheet-svg/v1');
  assert.equal(svg.manifest.sheet.scale, 0.5);
  assert.deepEqual(svg.manifest.sheet.views, ['front', 'top', 'right']);
  assert(svg.vectorLengthsMm.some(length => Math.abs(length - 75) < 0.02), 'Actual SVG vectors must retain the authored 1:2 scale');
  assert(svg.texts.some(text => /^150(?:\s*mm)?$/u.test(text)), 'The updated model dimension must be visible in the SVG');
  report.checks.plateSvg = svg;

  await page.locator('#bw-open-file').setInputFiles(assemblyPath);
  state = await settled(assembly.projectId);
  await page.locator('[data-workspace="output"]').click();
  const assemblySvg = await download('[data-command-target="bw-export-drawing"]:visible', 'assembly-bom.svg');
  const bom = await svgEvidence(assemblySvg);
  assert.equal(bom.bomRows.length, 2);
  assert.deepEqual(bom.bomRows.map(row => row[1]).sort(), ['PM-BASE-100', 'PM-MOVING-200']);
  assert(bom.bomRows.every(row => row[3] === '1'), 'Each source part has one occurrence');
  report.checks.assemblySvgBom = bom;

  await openPdf();
  await page.locator('#bw-drawing-pdf-scale').selectOption('0.5');
  await page.locator('#bw-drawing-book-initialize').click();
  state = await settled(assembly.projectId, state.revision);
  await page.locator('#bw-drawing-sheet-template').selectOption('iso-a3-landscape');
  await page.locator('#bw-drawing-sheet-add').click();
  state = await settled(assembly.projectId, state.revision);
  assert.equal(state.document.extensions.drawingBook.sheets.length, 2);
  const assemblyPdf = await download('#bw-drawing-pdf-download', 'assembly-two-sheet.pdf');
  const pdf = inspectPdf(assemblyPdf, { pages: 2, sheetSizes: [[297, 210], [420, 297]] });
  assert(pdf.text.includes('(PM-BASE-100)') && pdf.text.includes('(PM-MOVING-200)'), 'PDF carries actual BOM PN values');
  delete pdf.text;
  report.checks.assemblyPdfSheetsAndBom = pdf;

  await openPdf();
  report.checks.nativePrintPreview = await printAndReturn();
  const print = await page.evaluate(() => {
    const frame = document.querySelector('iframe[title*="print"]');
    let frameEvidence = {};
    try { frameEvidence = { documentReady: frame?.contentDocument?.readyState,
      svgCount: frame?.contentDocument?.querySelectorAll('svg').length ?? 0,
      beforePrintEvents: frame?.contentWindow?.__formcadObservedPrintEvents ?? 0,
      afterPrintEvents: frame?.contentWindow?.__formcadObservedAfterPrintEvents ?? 0,
      sheets: [...(frame?.contentDocument?.querySelectorAll('svg[data-print-page]') ?? [])].map(svg => ({
        width: svg.getAttribute('width'), height: svg.getAttribute('height'), viewBox: svg.getAttribute('viewBox'),
        paths: svg.querySelectorAll('path').length, text: svg.textContent,
      })) }; } catch { frameEvidence = { crossOrigin: true }; }
    const error = document.getElementById('bw-drawing-pdf-output-error');
    const dialog = document.getElementById('bw-drawing-pdf');
    return { framePresent: Boolean(frame), frameSource: frame?.src?.split(':')[0] ?? null,
      srcdoc: Boolean(frame?.srcdoc), ...frameEvidence,
      state: dialog?.dataset.printState, sourceRevision: Number(dialog?.dataset.printSourceRevision),
      lifecycleBefore: Number(dialog?.dataset.beforePrintCount), lifecycleAfter: Number(dialog?.dataset.afterPrintCount),
      busy: dialog?.getAttribute('aria-busy'),
      error: error && !error.hidden ? error.textContent : '', mainBeforePrintEvents: window.__formcadObservedPrintEvents,
      status: document.getElementById('bw-studio-msg')?.textContent };
  });
  assert.equal(print.error, '', 'Print workflow must not report an error');
  assert(print.framePresent, 'Print path must create an actual print frame');
  assert.equal(print.srcdoc, true, 'Print vector pages must load without a browser PDF-viewer plugin');
  assert.equal(print.svgCount, 2);
  assert.deepEqual(print.sheets.map(sheet => [sheet.width, sheet.height]), [['297mm', '210mm'], ['420mm', '297mm']]);
  assert(print.sheets.every(sheet => sheet.paths > 10 && sheet.text.includes('PM-BASE-100') && sheet.text.includes('PM-MOVING-200')));
  assert(print.beforePrintEvents > 0 && print.lifecycleBefore > 0, 'Native print must actually dispatch beforeprint');
  assert(print.afterPrintEvents > 0 && print.lifecycleAfter > 0, 'Native print must return through afterprint');
  assert.equal(print.busy, 'false', 'Printing must return the output controls to a usable state');
  assert.equal(print.sourceRevision, state.revision, 'Printed pages must use the current exact drawing revision');
  print.status = 'beforeprint-and-afterprint-observed';
  report.checks.print = print;
  // Render those exact captured vector pages through Chromium's real printing
  // pipeline as an additional check on physical pagination (not only CSS text).
  const printDocument = await page.locator('iframe[title*="print"]').evaluate(frame => frame.srcdoc);
  const printHtmlPath = resolve(outputDir, 'captured-print-pages.html');
  await writeFile(printHtmlPath, printDocument);
  const printPage = await context.newPage();
  await printPage.goto(pathToFileURL(printHtmlPath).href, { waitUntil: 'load' });
  const printedPdf = await printPage.pdf({ preferCSSPageSize: true, printBackground: true });
  await printPage.close();
  const printPdfPath = resolve(outputDir, 'chromium-printed-pages.pdf');
  await writeFile(printPdfPath, printedPdf);
  const actualPaperSizes = [...printedPdf.toString('latin1').matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/gu)]
    .map(match => [Number(match[1]) * 25.4 / 72, Number(match[2]) * 25.4 / 72]);
  assert.equal(actualPaperSizes.length, 2, 'Real browser printing must produce exactly two physical pages');
  // Chromium's print backend quantizes a CSS paper edge to approximately one
  // 96-dpi CSS pixel. This allowance applies only to the paper MediaBox, never
  // to model dimensions or vector-scale checks above.
  const paperQuantizationMm = 25.4 / 96 + 0.002;
  for (const [index, expected] of [[297, 210], [420, 297]].entries()) {
    near(actualPaperSizes[index][0], expected[0], paperQuantizationMm); near(actualPaperSizes[index][1], expected[1], paperQuantizationMm);
  }
  report.checks.chromiumPrintPdf = { pages: actualPaperSizes.length, paperSizesMm: actualPaperSizes,
    paperQuantizationToleranceMm: paperQuantizationMm, sourceRevision: print.sourceRevision };
  report.artifacts.push({ name: 'chromium-printed-pages.pdf', path: printPdfPath, bytes: printedPdf.length,
    sha256: createHash('sha256').update(printedPdf).digest('hex') });
  report.checks.printVectorReadback = await independentlyInspectPrint(printPdfPath, 'print-vector-inspection.json', 2, ['PM-BASE-100', 'PM-MOVING-200'], 16);

  // A Chinese name/PN and engineering symbols must survive the browser's
  // actual PDF serializer. An ASCII-only direct PDF must fail explicitly.
  const unicode = structuredClone(assembly);
  unicode.projectId = 'formcad-unicode-output';
  unicode.name = '精密機構總圖 Ø6 ±0.02';
  unicode.assemblyDefinitions.find(entry => entry.id === unicode.rootDocument.assemblyId).name = unicode.name;
  unicode.partDefinitions[0].name = '精密底座';
  unicode.partDefinitions[0].metadata.partNumber = '測試-PN-Ø6';
  unicode.partDefinitions[0].metadata.description = '精密導軌 Ø6 ±0.02';
  const unicodePath = resolve(outputDir, 'unicode-output.mcad');
  await writeFile(unicodePath, JSON.stringify(unicode));
  await page.locator('#bw-open-file').setInputFiles(unicodePath);
  state = await settled(unicode.projectId);
  await openPdf();
  await page.locator('#bw-drawing-pdf-scale').selectOption('0.5');
  await page.locator('#bw-drawing-book-initialize').click();
  state = await settled(unicode.projectId, state.revision);
  const unexpectedDownloads = [];
  const collectDownload = item => unexpectedDownloads.push(item.suggestedFilename());
  page.on('download', collectDownload);
  await page.locator('#bw-drawing-pdf-download').click();
  await page.waitForFunction(() => {
    const error = document.getElementById('bw-drawing-pdf-output-error');
    return document.getElementById('bw-drawing-pdf')?.getAttribute('aria-busy') === 'false' && error && !error.hidden && error.textContent.includes('停止直接下載');
  });
  page.off('download', collectDownload);
  assert.deepEqual(unexpectedDownloads, [], 'Unsupported text must never create a lossy PDF download');
  report.checks.unicodeDirectPdf = { rejected: true, reason: await page.locator('#bw-drawing-pdf-output-error').textContent(), downloads: unexpectedDownloads };
  report.checks.unicodeNativePrintPreview = await printAndReturn();
  const unicodePrint = await page.locator('iframe[title*="print"]').evaluate(frame => ({
    html: frame.srcdoc, text: frame.contentDocument?.body.textContent,
    before: frame.contentWindow?.__formcadObservedPrintEvents,
    after: frame.contentWindow?.__formcadObservedAfterPrintEvents,
    sourceRevision: Number(frame.dataset.sourceRevision),
  }));
  report.checks.unicodePrintFrame = { text: unicodePrint.text, before: unicodePrint.before,
    after: unicodePrint.after, sourceRevision: unicodePrint.sourceRevision };
  for (const expected of ['精密機構總圖', '測試-PN-Ø6', '精密導軌', 'Ø6', '±0.02']) assert(unicodePrint.text.includes(expected), `Print frame lost ${expected}`);
  assert(unicodePrint.before > 0 && unicodePrint.after > 0);
  assert.equal(unicodePrint.sourceRevision, state.revision);
  const unicodeHtmlPath = resolve(outputDir, 'unicode-print-pages.html');
  await writeFile(unicodeHtmlPath, unicodePrint.html);
  const unicodePage = await context.newPage();
  await unicodePage.goto(pathToFileURL(unicodeHtmlPath).href, { waitUntil: 'load' });
  await unicodePage.evaluate(() => document.fonts.ready);
  const unicodePdf = await unicodePage.pdf({ preferCSSPageSize: true, printBackground: true });
  await unicodePage.close();
  const unicodePdfPath = resolve(outputDir, 'unicode-printed.pdf');
  await writeFile(unicodePdfPath, unicodePdf);
  report.checks.unicodePrintReadback = await independentlyInspectPrint(unicodePdfPath, 'unicode-print-inspection.json', 1,
    ['精密機構總圖', '測試-PN-Ø6', '精密導軌', 'Ø6', '±0.02'], 16);
  report.artifacts.push({ name: 'unicode-printed.pdf', path: unicodePdfPath, bytes: unicodePdf.length,
    sha256: createHash('sha256').update(unicodePdf).digest('hex') });
  await page.screenshot({ path: resolve(outputDir, 'offline-output-final.png'), fullPage: false });
  assert.deepEqual(report.networkRequests, [], 'Offline output must not attempt HTTP(S) requests');
  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(report.consoleErrors, []);
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  if (page) {
    report.failure.liveState = await page.evaluate(() => ({
      project: window.__bwStudio?.projectId(), errors: window.__bwStudio?.errors(),
      message: document.getElementById('bw-studio-msg')?.textContent,
      outputError: document.getElementById('bw-drawing-pdf-output-error')?.textContent,
      printState: document.getElementById('bw-drawing-pdf')?.dataset.printState,
      outputBusy: document.getElementById('bw-drawing-pdf')?.getAttribute('aria-busy'),
      printFrames: [...document.querySelectorAll('iframe')].map(frame => ({ title: frame.title,
        src: frame.src.split(':')[0], srcdoc: Boolean(frame.srcdoc), ready: frame.contentDocument?.readyState })),
    })).catch(() => null);
    await page.screenshot({ path: resolve(outputDir, 'offline-output-failure.png'), fullPage: false }).catch(() => {});
  }
} finally {
  await browser?.close();
  report.finishedAt = new Date().toISOString();
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, browser: report.environment.browserVersion,
  checks: Object.keys(report.checks), networkRequests: report.networkRequests,
  pageErrors: report.pageErrors, consoleErrors: report.consoleErrors, failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
