import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprintInputs } from './formcad-release-evidence.mjs';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createT12Project, discoverT12References } from '../tests/fixtures/drawing-t12.mjs';
import { createSvgSectionProject, createHollowSectionProject } from '../tests/fixtures/drawing-svg.mjs';
import { createStudioDrawingAnnotation, updateStudioDrawingAnnotation } from '../src/static/studio-drawing-annotations.js';
import { inspectStudioDrawingBook, createStudioDrawingSheet,
  activateStudioDrawingSheet, requiredStudioDrawingBookViews } from '../src/static/studio-drawing-book.js';
import { createStudioDrawingBookPdf } from '../src/static/studio-drawing-pdf.js';
import { createStudioDrawingBookDxf } from '../src/static/studio-drawing-sheet-dxf.js';
import { createStudioDrawingTable } from '../src/static/studio-drawing-tables.js';
import { resolveStudioDrawingViewRequests } from '../src/static/studio-drawing-views.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, 'reports/drawing-dxf-core');
await mkdir(output, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 'datumleaf.drawing-dxf-core/v1', ok: false, checks: {},
  verifier: { path: 'scripts/formcad-drawing-dxf-core.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(['scripts/formcad-inspect-drawing-dxf.py', 'tests/fixtures/drawing-t12.mjs',
      'tests/fixtures/drawing-svg.mjs', 'tests/cad-corpus/fillet-shell.partmode.json'].map(async path => ({ path, sha256: hash(await readFile(resolve(root, path))) }))) },
  inputs: await fingerprintInputs(root), startedAt: new Date().toISOString() };
const kernel = await createHeadlessKernel();
let revision = 1;
async function drawing(project) {
  const result = await kernel.request({ kind: 'drawing-v5', requestId: 'sheet-dxf-' + ++revision,
    projectId: project.projectId, revision, document: project,
    views: resolveStudioDrawingViewRequests(project, requiredStudioDrawingBookViews(project)) }, 180000);
  assert.equal(result.kind, 'drawing-result'); assert.deepEqual(result.errors, []);
  return result;
}
function argumentsFor(project, exact) {
  return [exact, project.name, inspectStudioDrawingBook(project), project.extensions.drawingStandards,
    project.extensions.drawingAnnotations, project.extensions.drawingTables, project];
}
async function verify(name, project, exact, expectedText, { segmentMm, page = 1, clip = false, holes = false, pdf = true } = {}) {
  const dxf = createStudioDrawingBookDxf(...argumentsFor(project, exact));
  const dxfPath = resolve(output, name + '.dxf');
  await writeFile(dxfPath, dxf.dxf);
  const pdfPath = resolve(output, name + '.pdf');
  if (pdf) await writeFile(pdfPath, createStudioDrawingBookPdf(...argumentsFor(project, exact)).bytes);
  const reportPath = resolve(output, name + '-inspection.json');
  const args = ['scripts/formcad-inspect-drawing-dxf.py', '--dxf', dxfPath, '--report', reportPath,
    '--paper-mm', String(dxf.manifest.sheet.format.widthMm), String(dxf.manifest.sheet.format.heightMm)];
  if (pdf) args.push('--compare-pdf', pdfPath, '--pdf-page', String(page));
  if (segmentMm != null) args.push('--expected-mm-segment', String(segmentMm));
  if (clip) args.push('--require-section-hatches');
  if (holes) args.push('--require-hole-boundaries');
  for (const text of expectedText) args.push('--expect-text', text);
  const child = spawnSync(process.env.FORMCAD_PDF_PYTHON ?? 'python', args, { encoding: 'utf8', timeout: 60000 });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const inspection = JSON.parse(await readFile(reportPath, 'utf8'));
  assert.equal(inspection.ok, true);
  return { sheet: dxf.manifest.sheet.sheetId, sizeMm: inspection.sizeMm, sectionHatches: inspection.sectionHatches,
    sectionContourCounts: inspection.sectionContourCounts,
    expectedText, matchingVectorLengthsMm: inspection.matchingVectorLengthsMm, pdfComparison: inspection.pdfComparison };
}
try {
  await kernel.waitForKernel();
  let project = createT12Project();
  const discovery = await discoverT12References(kernel, project);
  project = createStudioDrawingAnnotation(project, { kind: 'associative-dimension', sheetId: 'sheet-000001', viewId: 'front',
    dimensionType: 'horizontal', references: discovery.references, labelMm: [90,80], tolerance: { kind: 'symmetric', plusMinusMm: 0.2 } });
  project = createStudioDrawingAnnotation(project, { kind: 'note', sheetId: 'sheet-000001', text: 'START ° OFF SQ | 40 × 40 · Ø6 ±0.02', positionMm: [30,25], sizePt: 8 });
  project = createStudioDrawingAnnotation(project, { kind: 'balloon', sheetId: 'sheet-000001', text: 'MANUAL-7', viewId: 'front', anchor: [0,0], labelMm: [60,40] });
  project = createStudioDrawingTable(project, { kind: 'revision', sheetId: 'sheet-000001', name: 'Release changes', positionMm: [12,55], widthMm: 155,
    entries: [{ revision: 'A', description: 'Initial release', date: '2026-12-10', approvedBy: 'QA' }] });
  let exact = await drawing(project);
  report.checks.completeSheet = await verify('complete-sheet', project, exact,
    ['100 ±0.2 mm', 'T12-PLATE', 'T12 plate', 'MANUAL-7', 'Initial release', 'START ° OFF SQ | 40 × 40 · Ø6 ±0.02', 'Datumleaf'], { segmentMm: 50 });
  project.parameters[0].value = 150;
  project.partDefinitions[0].name = 'T12 revised plate'; project.partDefinitions[0].metadata.partNumber = 'T12-REVISED';
  project.assemblyDefinitions[0].occurrences[1].suppressed = true;
  exact = await drawing(project);
  report.checks.updatedSheet = await verify('updated-sheet', project, exact,
    ['150 ±0.2 mm', '1\nT12-REVISED\nT12 revised plate\n1\nA'], { segmentMm: 75 });
  const stale = updateStudioDrawingAnnotation(project, { annotationId: project.extensions.drawingAnnotations.annotations[0].id,
    patch: { references: [discovery.references[0], { ...discovery.references[1], name: 'vertex:missing' }] } });
  assert.throws(() => createStudioDrawingBookDxf(...argumentsFor(stale, exact)), error => error.code === 'DRAWING_ANNOTATION_REFERENCE_STALE');
  assert.throws(() => createStudioDrawingBookDxf(...argumentsFor(project, exact), { sheetId: 'missing' }), error => error.code === 'DRAWING_SHEET_DXF_INVALID');
  report.checks.refusals = { cases: ['stale-persistent-topology', 'missing-sheet'] };
  project = createStudioDrawingSheet(project, { name: 'Detail sheet', templateId: 'iso-a4-landscape', scale: 0.5, views: ['front'], activate: true });
  project = createStudioDrawingAnnotation(project, { kind: 'note', sheetId: 'sheet-000002', text: 'SECOND SHEET ONLY', positionMm: [25,25], sizePt: 8 });
  exact = await drawing(project);
  report.checks.activeSecondSheet = await verify('second-sheet', project, exact, ['SECOND SHEET ONLY', 'Detail sheet'], { segmentMm: 75, page: 2 });
  const second = createStudioDrawingBookDxf(...argumentsFor(project, exact));
  assert(!second.dxf.includes('MANUAL-7') && second.manifest.bookPageCount === 2);
  project = activateStudioDrawingSheet(project, 'sheet-000001');
  const first = createStudioDrawingBookDxf(...argumentsFor(project, await drawing(project)));
  assert(first.dxf.includes('MANUAL-7') && !first.dxf.includes('SECOND SHEET ONLY'));
  const unicodeText = '原生圖紙 & <檢查> | 100% | \\U+0041';
  const unicode = createStudioDrawingAnnotation(project, { kind: 'note', sheetId: 'sheet-000001', text: unicodeText, positionMm: [30,30], sizePt: 8 });
  report.checks.unicode = await verify('unicode-sheet', unicode, await drawing(unicode), [unicodeText], { segmentMm: 75, pdf: false });

  const sections = createSvgSectionProject(JSON.parse(await readFile('tests/cad-corpus/fillet-shell.partmode.json', 'utf8')));
  const sectionExact = await drawing(sections);
  report.checks.exactSections = await verify('exact-sections', sections, sectionExact, ['Exact sections'], { clip: true });
  assert.equal(createStudioDrawingBookDxf(...argumentsFor(sections, sectionExact)).manifest.sheet.derivedViews.length, 3);
  const hollow = createHollowSectionProject(JSON.parse(await readFile('tests/cad-corpus/fillet-shell.partmode.json', 'utf8')));
  report.checks.hollowSection = await verify('hollow-section', hollow, await drawing(hollow), ['Hollow section'], { holes: true });
  report.finalInputs = await fingerprintInputs(root);
  assert.equal(report.inputs.digest, report.finalInputs.digest, 'Drawing sources changed during the test');
  report.inputsStable = true;
  report.ok = true;
} catch (error) { report.error = { message: String(error), stack: error.stack }; }
finally { await kernel.dispose(); report.finishedAt = new Date().toISOString(); await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); }
console.log(JSON.stringify(report));
if (!report.ok) process.exitCode = 1;
