import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createT12Project, discoverT12References } from '../tests/fixtures/drawing-t12.mjs';
import { createSvgSectionProject, createHollowSectionProject } from '../tests/fixtures/drawing-svg.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  if (!['--executable', '--channel', '--html', '--report'].includes(key) || !process.argv[index + 1]) {
    throw new Error('Usage: node scripts/formcad-drawing-t12.mjs [--executable PATH | --channel chrome|msedge] [--html PATH] [--report PATH]');
  }
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html ?? 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report ?? 'reports/offline-drawing-t12/report.json');
const output = dirname(reportPath);
await mkdir(output, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const html = await readFile(htmlPath);
const executablePath = options.channel ? undefined : options.executable ?? process.env.PUPPETEER_EXECUTABLE_PATH ?? puppeteer.executablePath();
const args = process.platform === 'linux'
  ? ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [];
const report = {
  schema: 'formcad.offline-drawing-t12/v1', ok: false, startedAt: new Date().toISOString(),
  html: { path: htmlPath, bytes: html.length, sha256: hash(html) },
  verifier: { path: 'scripts/formcad-drawing-t12.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(['scripts/formcad-inspect-print.py', 'scripts/formcad-inspect-drawing-svg.py',
      'scripts/formcad-inspect-drawing-dxf.py', 'tests/fixtures/drawing-t12.mjs', 'tests/fixtures/drawing-svg.mjs',
      'tests/cad-corpus/fillet-shell.partmode.json'].map(async path => ({ path, sha256: hash(await readFile(resolve(root, path))) }))) },
  environment: { platform: process.platform, architecture: process.arch, node: process.version,
    browserExecutable: executablePath ?? options.channel, browserChannel: options.channel ?? (/^msedge(?:\.exe)?$/iu.test(basename(executablePath)) ? 'msedge' : /^chrome(?:\.exe)?$/iu.test(basename(executablePath)) ? 'chrome' : 'chromium'),
    protocol: 'file:', offline: true, freshContext: true, headless: true, browserArgs: args },
  checks: {}, downloads: [], pageErrors: [], consoleErrors: [], networkRequests: [],
  limitations: ['This workflow verifies PDF physical geometry and text, not a physical printer.',
    'The independent DXF raster reader uses local CAD fonts and whole-point page sizes; native DXF coordinates and text are also checked directly.'],
};
const near = (actual, expected, tolerance = 1e-5) => assert(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
let browser, page, context;
const project = createT12Project();
let activeProjectId = project.projectId;
let discovery;
const kernel = await createHeadlessKernel();
try { await kernel.waitForKernel(); discovery = await discoverT12References(kernel, project); }
finally { await kernel.dispose(); }
const fixturePath = resolve(output, 'fixture.mcad');
await writeFile(fixturePath, JSON.stringify(project));
await writeFile(resolve(output, 'reference-discovery.json'), JSON.stringify(discovery, null, 2));
const referencesText = discovery.references.map(r => `${r.bodyId}|${r.topologyKind}|${r.name}`).join('\n');
const dimension = document => document.extensions.drawingAnnotations.annotations.find(a => a.kind === 'associative-dimension');

async function settled(previousRevision = -1) {
  await page.waitForFunction(({ id, previous }) => {
    const studio = window.__bwStudio;
    return studio?.projectId() === id && studio.mode().kind === 'idle'
      && studio.appliedRevision() === studio.documentRevision() && studio.appliedRevision() > previous;
  }, { id: activeProjectId, previous: previousRevision }, { timeout: 120000 });
  const state = await page.evaluate(() => ({ revision: window.__bwStudio.documentRevision(),
    document: JSON.parse(window.__bwStudio.docJson()), errors: window.__bwStudio.errors(),
    bodies: window.__bwStudio.bodyResults().map(b => ({ id: b.bodyId, geometry: b.geometry, lastValid: b.lastValid, error: b.error })) }));
  assert.deepEqual(state.errors, []);
  assert(state.bodies.length > 0);
  for (const body of state.bodies) assert(body.geometry?.valid && body.geometry?.brepValid && !body.lastValid && !body.error);
  return state;
}
async function openContext(path, projectId = project.projectId) {
  activeProjectId = projectId;
  context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
  context.on('request', request => { if (/^https?:/u.test(request.url())) report.networkRequests.push(request.url()); });
  await context.setOffline(true);
  page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', error => report.pageErrors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => {
    const s = window.__bwStudio;
    return s?.mode().kind === 'idle' && s.documentRevision() > 0 && s.appliedRevision() === s.documentRevision();
  }, null, { timeout: 120000 });
  assert.equal(await page.evaluate(() => window.__FORMCAD_OFFLINE__), true);
  await page.locator('#bw-open-file').setInputFiles(path);
  return settled();
}
async function openPdf() {
  if (await page.locator('#bw-drawing-pdf').isVisible()) return;
  await page.locator('[data-workspace="output"]').click();
  await page.locator('[data-command-target="bw-export-pdf-open"]:visible').click();
  await page.locator('#bw-drawing-pdf').waitFor({ state: 'visible' });
}
async function download(selector, name) {
  const [item] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.locator(selector).click()]);
  assert.equal(await item.failure(), null);
  const path = resolve(output, name); await item.saveAs(path);
  const bytes = await readFile(path);
  report.downloads.push({ name, bytes: bytes.length, sha256: hash(bytes) });
  return path;
}
async function inspectPdf(name, expectedText, segmentMm, paper = [420, 297], projection) {
  await openPdf();
  const path = await download('#bw-drawing-pdf-download', name + '.pdf');
  const inspectionPath = resolve(output, name + '-inspection.json');
  const command = [resolve(root, 'scripts/formcad-inspect-print.py'), '--pdf', path, '--report', inspectionPath, '--pages', '1'];
  if (projection) command.push('--plate-projection', projection);
  for (const text of expectedText) command.push('--expect-text', text);
  if (segmentMm !== null) command.push('--expected-mm-segment', String(segmentMm));
  const child = spawnSync(process.env.FORMCAD_PDF_PYTHON ?? 'python', command, { encoding: 'utf8', timeout: 30000, maxBuffer: 1000000 });
  assert.equal(child.status, 0, `Independent PDF readback failed: ${child.error ?? (child.stderr || child.stdout)}`);
  const inspection = JSON.parse(await readFile(inspectionPath, 'utf8'));
  assert.equal(inspection.ok, true);
  near(inspection.pages[0].sizeMm[0], paper[0], 0.002); near(inspection.pages[0].sizeMm[1], paper[1], 0.002);
  return { sha256: inspection.pdf.sha256, inspection: basename(inspectionPath), plateProjection: inspection.plateProjection,
    sizeMm: inspection.pages[0].sizeMm, matchingVectorLengthsMm: inspection.pages[0].matchingVectorLengthsMm };
}
async function inspectSvg(name, expectedText, segmentMm, paper = [420, 297], { render = false, pdfPage = 1 } = {}) {
  await openPdf();
  const path = await download('#bw-drawing-svg-download', name + '.svg');
  const inspectionPath = resolve(output, name + '-svg-inspection.json');
  const command = [resolve(root, 'scripts/formcad-inspect-drawing-svg.py'), '--svg', path, '--report', inspectionPath,
    '--paper-mm', ...paper.map(String), '--compare-pdf', resolve(output, name + '.pdf'), '--pdf-page', String(pdfPage)];
  if (render) {
    const imagePath = resolve(output, name + '-browser.png');
    const preview = await context.newPage();
    await preview.setContent('<!doctype html><html><body style="margin:0">' + await readFile(path, 'utf8') + '</body></html>');
    const size = await preview.evaluate(() => {
      const svg = document.querySelector('svg');
      const { x, y, width, height } = svg.viewBox.baseVal;
      if (x !== 0 || y !== 0) throw new Error('Unexpected drawing origin');
      svg.style.width = width + 'px'; svg.style.height = height + 'px'; svg.style.display = 'block';
      return { width: Math.ceil(width), height: Math.ceil(height) };
    });
    await preview.setViewportSize(size);
    await preview.screenshot({ path: imagePath, animations: 'disabled' });
    await preview.close();
    command.push('--rendered-png', imagePath, '--require-clip');
  }
  for (const text of expectedText) command.push('--expect-text', text);
  if (segmentMm !== null) command.push('--expected-mm-segment', String(segmentMm));
  const child = spawnSync(process.env.FORMCAD_PDF_PYTHON ?? 'python', command, { encoding: 'utf8', timeout: 60000, maxBuffer: 1000000 });
  assert.equal(child.status, 0, `Independent SVG readback failed: ${child.error ?? (child.stderr || child.stdout)}`);
  const inspection = JSON.parse(await readFile(inspectionPath, 'utf8'));
  assert.equal(inspection.ok, true);
  return { sha256: inspection.svg.sha256, inspection: basename(inspectionPath), sheetId: inspection.sheet.sheetId,
    sizeMm: inspection.sizeMm, matchingVectorLengthsMm: inspection.matchingVectorLengthsMm, pdfComparison: inspection.pdfComparison, clipCount: inspection.clipCount, browserRaster: inspection.browserRaster };
}
async function inspectDxf(name, expectedText, segmentMm, paper = [420, 297], { sections = false, holes = false, pdfPage = 1 } = {}) {
  await openPdf();
  const path = await download('#bw-drawing-dxf-download', name + '.dxf');
  const inspectionPath = resolve(output, name + '-dxf-inspection.json');
  const command = [resolve(root, 'scripts/formcad-inspect-drawing-dxf.py'), '--dxf', path, '--report', inspectionPath,
    '--paper-mm', ...paper.map(String), '--compare-pdf', resolve(output, name + '.pdf'), '--pdf-page', String(pdfPage)];
  for (const text of expectedText) command.push('--expect-text', text);
  if (segmentMm !== null) command.push('--expected-mm-segment', String(segmentMm));
  if (sections) command.push('--require-section-hatches');
  if (holes) command.push('--require-hole-boundaries');
  const child = spawnSync(process.env.FORMCAD_PDF_PYTHON ?? 'python', command, { encoding: 'utf8', timeout: 60000, maxBuffer: 1000000 });
  assert.equal(child.status, 0, `Independent DXF readback failed: ${child.error ?? (child.stderr || child.stdout)}`);
  const inspection = JSON.parse(await readFile(inspectionPath, 'utf8'));
  assert.equal(inspection.ok, true);
  return { sha256: inspection.dxf.sha256, inspection: basename(inspectionPath),
    sizeMm: inspection.sizeMm, matchingVectorLengthsMm: inspection.matchingVectorLengthsMm,
    entityCounts: inspection.entityCounts, audit: inspection.audit,
    pdfComparison: inspection.pdfComparison, sectionHatches: inspection.sectionHatches,
    sectionContourCounts: inspection.sectionContourCounts, readerFont: inspection.readerFont };
}
async function updateTolerance(tolerance) {
  await openPdf();
  const prefix = '#bw-drawing-associative-dimension-tolerance-';
  await page.locator(prefix + 'kind').selectOption(tolerance.kind);
  if (tolerance.kind === 'symmetric') await page.locator(prefix + 'value').fill(String(tolerance.plusMinusMm));
  if (tolerance.kind === 'unilateral') {
    await page.locator(prefix + 'direction').selectOption(tolerance.direction);
    await page.locator(prefix + 'value').fill(String(tolerance.amountMm));
  }
  if (tolerance.kind === 'limits') {
    await page.locator(prefix + 'lower').fill(String(tolerance.lowerDeviationMm));
    await page.locator(prefix + 'upper').fill(String(tolerance.upperDeviationMm));
  }
  const before = await settled();
  await page.locator('#bw-drawing-associative-dimension-update').click();
  return settled(before.revision);
}

try {
  browser = await chromium.launch({ ...(options.channel ? { channel: options.channel } : { executablePath }), headless: true, args });
  let state = await openContext(fixturePath);
  report.environment.browserVersion = browser.version();
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  assert.equal(state.bodies.length, 2); state.bodies.forEach(body => near(body.geometry.volume, 48000));
  await openPdf();
  await page.locator('#bw-drawing-associative-dimension-type').selectOption('horizontal');
  await page.locator('#bw-drawing-associative-dimension-view').selectOption('front');
  await page.locator('#bw-drawing-associative-dimension-references').fill(referencesText);
  await page.locator('#bw-drawing-associative-dimension-label').fill('90,80');
  await page.locator('#bw-drawing-associative-dimension-add').click();
  state = await settled(state.revision);
  const authored = structuredClone(dimension(state.document));
  assert.deepEqual(authored.references, discovery.references);
  await page.locator('#bw-drawing-associative-dimension').selectOption(authored.id);
  const initial = await inspectPdf('initial-100', ['100 mm', 'Scale 1:2', '1\nT12-PLATE\nT12 plate\n2\nA', 'Datumleaf'], 50);
  report.checks.initial = { ...initial, modelMm: 100, paperMm: 50, persistentReferences: authored.references,
    svg: await inspectSvg('initial-100', ['100 mm', 'T12-PLATE', 'T12 plate'], 50),
    dxf: await inspectDxf('initial-100', ['100 mm', 'T12-PLATE', 'T12 plate'], 50) };

  if (await page.locator('#bw-drawing-pdf').isVisible()) await page.locator('#bw-drawing-pdf-close').click();
  await page.locator('[data-pval="0"]').fill('150');
  await page.locator('[data-pval="0"]').press('Tab');
  state = await settled(state.revision);
  state.bodies.forEach(body => near(body.geometry.volume, 72000));
  await page.locator('#bw-bom-open').click();
  await page.locator('.bom-row-select').first().click();
  await page.locator('#bw-bom-name').fill('T12 revised plate');
  await page.locator('#bw-bom-partNumber').fill('T12-REVISED');
  await page.locator('#bw-bom-properties button[type="submit"]').click();
  state = await settled(state.revision);
  assert.equal(await page.locator('#bw-bom-summary').getAttribute('data-quantity'), '2');
  await page.locator('#bw-bom-occurrence').selectOption(JSON.stringify(['t12-assembly', 't12-occurrence-b']));
  await page.locator('#bw-bom-suppressed').check();
  state = await settled(state.revision);
  assert.equal(await page.locator('#bw-bom-summary').getAttribute('data-quantity'), '1');
  assert.equal(state.bodies.length, 1); near(state.bodies[0].geometry.volume, 72000);
  await page.screenshot({ path: resolve(output, 'updated-bom.png') });
  await page.locator('#bw-bom-close').click();
  await openPdf();
  const changed = await inspectPdf('changed-150', ['150 mm', 'Scale 1:2', 'third angle', '1\nT12-REVISED\nT12 revised plate\n1\nA'], 75, [420, 297], 'third-angle');
  assert.notEqual(initial.sha256, changed.sha256);
  assert.deepEqual(dimension(state.document).references, authored.references);
  report.checks.edit = { ...changed, modelMm: 150, paperMm: 75, quantities: [2, 1], partNumber: 'T12-REVISED', name: 'T12 revised plate', unchangedPersistentReferences: true,
    svg: await inspectSvg('changed-150', ['150 mm', '1\nT12-REVISED\nT12 revised plate\n1\nA'], 75),
    dxf: await inspectDxf('changed-150', ['150 mm', '1\nT12-REVISED\nT12 revised plate\n1\nA'], 75) };

  await openPdf();
  await page.locator('#bw-drawing-sheet-projection').selectOption('first-angle');
  await page.locator('#bw-drawing-sheet-apply').click();
  state = await settled(state.revision);
  const firstAngleText = ['150 mm', 'Scale 1:2', 'first angle', 'T12-REVISED'];
  report.checks.firstAngle = { ...await inspectPdf('first-angle', firstAngleText, 75, [420, 297], 'first-angle'),
    svg: await inspectSvg('first-angle', firstAngleText, 75),
    dxf: await inspectDxf('first-angle', firstAngleText, 75) };

  report.checks.tolerances = { cases: [] };
  const toleranceCases = [
    [{ kind: 'symmetric', plusMinusMm: 0.2 }, '150 ±0.2 mm'],
    [{ kind: 'limits', lowerDeviationMm: -0.1, upperDeviationMm: 0.3 }, '150.3 / 149.9 mm'],
    [{ kind: 'unilateral', direction: 'plus', amountMm: 0.4 }, '150 +0.4/0 mm'],
    [{ kind: 'unilateral', direction: 'minus', amountMm: 0.4 }, '150 0/-0.4 mm'],
  ];
  for (const [index, [tolerance, text]] of toleranceCases.entries()) {
    state = await updateTolerance(tolerance);
    assert.deepEqual(dimension(state.document).tolerance, tolerance);
    report.checks.tolerances.cases.push({ tolerance, text, ...await inspectPdf('tolerance-' + index, [text], 75),
      svg: await inspectSvg('tolerance-' + index, [text], 75),
      dxf: await inspectDxf('tolerance-' + index, [text], 75) });
  }
  const symbols = 'START ° OFF SQ | 40 × 40 · Ø6 ±0.02';
  await openPdf();
  await page.locator('#bw-drawing-annotation-kind').selectOption('note');
  await page.locator('#bw-drawing-annotation-text').fill(symbols);
  await page.locator('#bw-drawing-annotation-position').fill('30,25');
  await page.locator('#bw-drawing-annotation-add').click();
  state = await settled(state.revision);
  report.checks.manufacturingSymbols = { ...await inspectPdf('manufacturing-symbols', [symbols, '150 0/-0.4 mm'], 75),
    svg: await inspectSvg('manufacturing-symbols', [symbols, '150 0/-0.4 mm'], 75),
    dxf: await inspectDxf('manufacturing-symbols', [symbols, '150 0/-0.4 mm'], 75) };

  report.checks.isoPaperSizes = { cases: [] };
  for (const [size, width, height] of [['a4',297,210],['a3',420,297],['a2',594,420],['a1',841,594],['a0',1189,841]]) {
    await openPdf();
    await page.locator('#bw-drawing-sheet-template').selectOption('iso-' + size + '-landscape');
    await page.locator('#bw-drawing-sheet-apply').click();
    state = await settled(state.revision);
    report.checks.isoPaperSizes.cases.push({ size, ...await inspectPdf('paper-' + size, ['150 0/-0.4 mm', symbols], 75, [width, height]),
      svg: await inspectSvg('paper-' + size, ['150 0/-0.4 mm', symbols], 75, [width, height]),
      dxf: await inspectDxf('paper-' + size, ['150 0/-0.4 mm', symbols], 75, [width, height]) });
  }
  await openPdf();
  await page.locator('#bw-drawing-sheet-template').selectOption('iso-a3-landscape');
  await page.locator('#bw-drawing-sheet-apply').click(); state = await settled(state.revision);
  await page.locator('#bw-drawing-sheet-template').selectOption('iso-a4-landscape');
  await page.locator('#bw-drawing-sheet-views').selectOption(['front']);
  await page.locator('#bw-drawing-sheet-add').click(); state = await settled(state.revision);
  assert.equal(state.document.extensions.drawingBook.activeSheetId, 'sheet-000002');
  await download('#bw-drawing-pdf-download', 'second-sheet.pdf');
  report.checks.activeSvgSheet = await inspectSvg('second-sheet', ['Sheet 2', 'T12-REVISED'], 75, [297,210], { pdfPage: 2 });
  assert.equal(report.checks.activeSvgSheet.sheetId, 'sheet-000002');
  report.checks.activeDxfSheet = await inspectDxf('second-sheet', ['Sheet 2', 'T12-REVISED'], 75, [297,210], { pdfPage: 2 });
  await page.locator('#bw-drawing-sheet-delete').click(); state = await settled(state.revision);
  assert.equal(state.document.extensions.drawingBook.activeSheetId, 'sheet-000001');
  const expectedAnnotations = structuredClone(state.document.extensions.drawingAnnotations);
  await page.locator('#bw-drawing-pdf-close').click();
  const saved = await download('#bw-save-file', 'edited-drawing.mcad');
  await context.close();
  state = await openContext(saved);
  assert.deepEqual(state.document.extensions.drawingAnnotations, expectedAnnotations);
  assert.equal(state.document.extensions.drawingBook.sheets[0].format.projection, 'first-angle');
  assert.equal(state.document.partDefinitions[0].name, 'T12 revised plate');
  assert.equal(state.document.assemblyDefinitions[0].occurrences[1].suppressed, true);
  await openPdf();
  report.checks.freshReopen = { ...await inspectPdf('fresh-reopen', ['150 0/-0.4 mm', '1\nT12-REVISED\nT12 revised plate\n1\nA', symbols], 75),
    svg: await inspectSvg('fresh-reopen', ['150 0/-0.4 mm', 'T12-REVISED', symbols], 75),
    dxf: await inspectDxf('fresh-reopen', ['150 0/-0.4 mm', 'T12-REVISED', symbols], 75) };

  await openPdf();
  await page.locator('#bw-drawing-associative-dimension').selectOption(authored.id);
  const stale = [discovery.references[0], { ...discovery.references[1], name: 'vertex:missing' }];
  await page.locator('#bw-drawing-associative-dimension-references').fill(stale.map(r => `${r.bodyId}|${r.topologyKind}|${r.name}`).join('\n'));
  await page.locator('#bw-drawing-associative-dimension-update').click();
  state = await settled(state.revision);
  const unexpected = [];
  const onDownload = item => unexpected.push(item.suggestedFilename());
  page.on('download', onDownload);
  await page.locator('#bw-drawing-pdf-download').click();
  const error = page.locator('#bw-drawing-pdf-output-error');
  await error.waitFor({ state: 'visible', timeout: 120000 });
  const message = await error.textContent();
  assert.match(message, /persistent|topology|reference/i);
  assert.deepEqual(unexpected, []);
  await page.locator('#bw-drawing-svg-download').click();
  await page.waitForFunction(() => /^SVG drawing failed:/u.test(document.getElementById('bw-drawing-pdf-output-error').textContent));
  const svgMessage = await error.textContent();
  assert.match(svgMessage, /persistent|topology|reference/i);
  assert.deepEqual(unexpected, []);
  await page.locator('#bw-drawing-dxf-download').click();
  await page.waitForFunction(() => /^DXF drawing failed:/u.test(document.getElementById('bw-drawing-pdf-output-error').textContent));
  const dxfMessage = await error.textContent();
  assert.match(dxfMessage, /persistent|topology|reference/i);
  assert.deepEqual(unexpected, []);
  await page.screenshot({ path: resolve(output, 'stale-reference-refused.png') });
  page.off('download', onDownload);
  report.checks.staleReference = { rejected: true, visibleMessage: message, svgMessage, dxfMessage, downloads: unexpected, validModelVolume: state.bodies[0].geometry.volume };
  await page.locator('#bw-drawing-associative-dimension-references').fill(referencesText);
  await page.locator('#bw-drawing-associative-dimension-update').click();
  await settled(state.revision);
  report.checks.repairedReference = { ...await inspectPdf('repaired-reference', ['150 0/-0.4 mm', symbols], 75),
    svg: await inspectSvg('repaired-reference', ['150 0/-0.4 mm', symbols], 75),
    dxf: await inspectDxf('repaired-reference', ['150 0/-0.4 mm', symbols], 75) };
  const sectionProject = JSON.parse(await readFile(resolve(root, 'tests/cad-corpus/fillet-shell.partmode.json'), 'utf8'));
  const sectionFixturePath = resolve(output, 'section-fixture.mcad');
  await writeFile(sectionFixturePath, JSON.stringify(sectionProject));
  await context.close();
  state = await openContext(sectionFixturePath, sectionProject.projectId);
  await openPdf();
  const expectedViews = createSvgSectionProject(sectionProject).extensions.drawingViews.derivedViews;
  const field = key => page.locator('#bw-drawing-derived-view-' + key);
  for (const view of expectedViews) {
    const { planes, half, boundary, depthMm } = view.definition;
    await field('kind').selectOption(view.kind);
    await field('source').selectOption(view.sourceViewId);
    await field('name').fill(view.name);
    if (planes) await field('planes').fill(planes.map(p => [p.origin, p.normal, p.xAxis, p.keepSide].join(' | ')).join('\n'));
    if (half) {
      await field('half-axis').selectOption(half.axis);
      await field('half-side').selectOption(half.side);
      await field('half-at').fill(String(half.at));
    }
    if (boundary) {
      await field('boundary-kind').selectOption(boundary.kind);
      for (const key of ['x', 'y', 'radius']) await field('boundary-' + key).fill(String(boundary[key]));
      await field('depth').fill(String(depthMm));
    }
    await field('add').click();
    state = await settled(state.revision);
    assert.deepEqual(state.document.extensions.drawingViews.derivedViews.at(-1), view);
  }
  await page.locator('#bw-drawing-sheet-template').selectOption('iso-a3-landscape');
  await page.locator('#bw-drawing-sheet-name').fill('Exact sections');
  await page.locator('#bw-drawing-sheet-views').selectOption(expectedViews.map(view => view.id));
  await page.locator('#bw-drawing-pdf-scale').selectOption('1');
  await page.locator('#bw-drawing-book-initialize').click();
  state = await settled(state.revision);
  const sheet = state.document.extensions.drawingBook.sheets[0];
  assert.equal(sheet.format.size, 'A3');
  assert.equal(sheet.name, 'Exact sections');
  assert.deepEqual(sheet.views, expectedViews.map(view => view.id));
  await page.locator('#bw-drawing-preview-refresh').click();
  await page.waitForFunction(() => document.querySelector('#bw-drawing-preview-image')?.naturalWidth > 0);
  await page.screenshot({ path: resolve(output, 'exact-sections-preview.png') });
  report.checks.sectionSvgClipping = { authoredInUi: expectedViews.map(view => view.kind),
    ...await inspectPdf('exact-sections', ['Exact sections'], null),
    svg: await inspectSvg('exact-sections', ['Exact sections'], null, [420,297], { render: true }),
    dxf: await inspectDxf('exact-sections', ['Exact sections'], null, [420,297], { sections: true }) };
  assert(report.checks.sectionSvgClipping.svg.clipCount >= 3);
  const hollowProject = createHollowSectionProject(JSON.parse(await readFile(resolve(root, 'tests/cad-corpus/fillet-shell.partmode.json'), 'utf8')));
  const hollowFixturePath = resolve(output, 'hollow-fixture.mcad');
  await writeFile(hollowFixturePath, JSON.stringify(hollowProject));
  await context.close();
  await openContext(hollowFixturePath, hollowProject.projectId);
  report.checks.hollowSection = { ...await inspectPdf('hollow-section', ['Hollow section'], null, [297,210]),
    svg: await inspectSvg('hollow-section', ['Hollow section'], null, [297,210], { render: true }),
    dxf: await inspectDxf('hollow-section', ['Hollow section'], null, [297,210], { holes: true }) };
  await page.setViewportSize({ width: 640, height: 900 });
  await page.locator('#bw-drawing-dxf-download').scrollIntoViewIfNeeded();
  const controls = await page.locator('.ws-drawing-output-actions button').evaluateAll(buttons => buttons.map(button => {
    const bounds = button.getBoundingClientRect();
    return { label: button.textContent, disabled: button.disabled, x: bounds.x, right: bounds.right, width: bounds.width };
  }));
  assert.equal(controls.length, 4);
  controls.forEach(control => assert(!control.disabled && control.x >= 0 && control.right <= 640 && control.width > 0));
  await page.screenshot({ path: resolve(output, 'drawing-output-640.png') });
  report.checks.outputControls = { viewportWidth: 640, controls };
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []); assert.deepEqual(report.networkRequests, []);
  report.ok = true;
} catch (error) {
  report.error = { message: String(error), stack: error.stack };
  if (page) {
    await page.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {});
    report.failureState = await page.evaluate(() => ({ mode: window.__bwStudio?.mode(), errors: window.__bwStudio?.errors(),
      revision: window.__bwStudio?.documentRevision(), appliedRevision: window.__bwStudio?.appliedRevision(),
      drawingError: document.getElementById('bw-drawing-pdf-output-error')?.textContent,
      drawingMessages: [...document.querySelectorAll('#bw-drawing-pdf [role="alert"], #bw-drawing-error')].map(e => e.textContent) })).catch(() => null);
  }
} finally {
  await browser?.close(); report.finishedAt = new Date().toISOString();
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), error: report.error }));
if (!report.ok) process.exitCode = 1;
