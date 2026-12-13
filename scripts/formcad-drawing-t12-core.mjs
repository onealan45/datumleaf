import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createT12Project, discoverT12References } from '../tests/fixtures/drawing-t12.mjs';
import { createStudioDrawingAnnotation, updateStudioDrawingAnnotation } from '../src/static/studio-drawing-annotations.js';
import { inspectStudioDrawingBook, updateStudioDrawingSheet } from '../src/static/studio-drawing-book.js';
import { createStudioDrawingBookPdf } from '../src/static/studio-drawing-pdf.js';
import { prepareStudioV5Project } from '../src/static/studio-project-v5.js';
import { studioV5RotationMatrix, studioV5TransformPoint } from '../src/static/studio-v5-assembly.js';

const output = 'reports/drawing-t12-core';
await mkdir(output, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { ok: false, checks: {} };
const kernel = await createHeadlessKernel();
let revision = 1;
async function drawing(project, view = ['front', 'top', 'right']) {
  const response = await kernel.request({ kind: 'drawing-v5', requestId: 't12-' + ++revision,
    projectId: project.projectId, revision, document: project, views: view }, 180000);
  assert.equal(response.kind, 'drawing-result'); assert.deepEqual(response.errors, []);
  assert.equal(response.manifest.exactProjectionEvidence.kind, 'occt-hlr-exact');
  return response;
}
function pdf(project, exact) {
  return createStudioDrawingBookPdf(exact, project.name, inspectStudioDrawingBook(project), null,
    project.extensions.drawingAnnotations, null, project);
}
const resolved = result => result.manifest.pages[0].drawingAnnotations.annotations[0];
const near = (a,b) => assert(Math.abs(a-b) < 1e-7, `${a} != ${b}`);
try {
  await kernel.waitForKernel();
  let project = createT12Project();
  const discovery = await discoverT12References(kernel, project);
  await writeFile(output + '/fixture.mcad', JSON.stringify(project));
  await writeFile(output + '/reference-discovery.json', JSON.stringify(discovery, null, 2));
  project = createStudioDrawingAnnotation(project, { kind: 'associative-dimension', sheetId: 'sheet-000001', viewId: 'front',
    dimensionType: 'horizontal', references: discovery.references, labelMm: [90, 80] });
  let exact = await drawing(project);
  await writeFile(output + '/initial-exact.json', JSON.stringify(exact));
  const initial = pdf(project, exact);
  assert.equal(exact.bodies.length, 1, 'Only explicitly referenced occurrences require expensive topology evidence');
  assert.equal(exact.bodies[0].bodyId, 't12-occurrence-a:t12-plate-body');
  assert.equal(exact.bodies[0].coordinateSpace, 'assembly-world');
  assert.equal(resolved(initial).resolvedValue, 100); assert.equal(resolved(initial).displayText, '100 mm');
  assert.equal(exact.manifest.bom[0].quantity, 2);
  await writeFile(output + '/initial.pdf', initial.bytes);
  project.parameters[0].value = 150;
  project.partDefinitions[0].name = 'T12 revised plate'; project.partDefinitions[0].metadata.partNumber = 'T12-REVISED';
  project.assemblyDefinitions[0].occurrences[1].suppressed = true;
  project = prepareStudioV5Project(project);
  exact = await drawing(project); const changed = pdf(project, exact);
  assert.equal(resolved(changed).resolvedValue, 150); assert.equal(resolved(changed).displayText, '150 mm');
  assert.deepEqual(resolved(changed).references, resolved(initial).references);
  assert.equal(exact.manifest.bom[0].quantity, 1); assert.equal(exact.manifest.bom[0].partNumber, 'T12-REVISED');
  assert.equal(exact.manifest.bom[0].name, 'T12 revised plate');
  assert.notEqual(hash(initial.bytes), hash(changed.bytes));
  await writeFile(output + '/changed.pdf', changed.bytes);
  report.checks.associativeAssembly = { valuesMm: [100, 150], unchangedPersistentNames: true, quantities: [2, 1], changedPartNumber: 'T12-REVISED' };
  const cases = [
    [{ kind: 'symmetric', plusMinusMm: 0.2 }, '150 ±0.2 mm', 149.8, 150.2],
    [{ kind: 'symmetric', plusMinusMm: 0.0005 }, '150 ±0.0005 mm', 149.9995, 150.0005],
    [{ kind: 'limits', lowerDeviationMm: -0.1, upperDeviationMm: 0.3 }, '150.3 / 149.9 mm', 149.9, 150.3],
    [{ kind: 'unilateral', direction: 'plus', amountMm: 0.4 }, '150 +0.4/0 mm', 150, 150.4],
    [{ kind: 'unilateral', direction: 'minus', amountMm: 0.4 }, '150 0/-0.4 mm', 149.6, 150],
  ];
  const annotationId = project.extensions.drawingAnnotations.annotations[0].id;
  report.checks.tolerances = [];
  for (const [tolerance, text, lower, upper] of cases) {
    const current = updateStudioDrawingAnnotation(project, { annotationId, patch: { tolerance } });
    const result = pdf(current, await drawing(current)); const dimension = resolved(result);
    assert.equal(dimension.displayText, text);
    near(dimension.resolvedTolerance.lowerLimitMm, lower); near(dimension.resolvedTolerance.upperLimitMm, upper);
    assert.deepEqual(prepareStudioV5Project(JSON.parse(JSON.stringify(current))).extensions.drawingAnnotations, current.extensions.drawingAnnotations);
    report.checks.tolerances.push({ tolerance, text, lower, upper, pdfSha256: hash(result.bytes) });
  }
  const missing = updateStudioDrawingAnnotation(project, { annotationId, patch: { references: [discovery.references[0], { ...discovery.references[1], name: 'vertex:missing' }] } });
  const missingExact = await drawing(missing);
  assert.throws(() => pdf(missing, missingExact), error => error.code === 'DRAWING_ANNOTATION_REFERENCE_STALE');
  assert.throws(() => updateStudioDrawingAnnotation(project, { annotationId, patch: { tolerance: { kind: 'limits', lowerDeviationMm: 1, upperDeviationMm: -1 } } }), error => error.code === 'DRAWING_ANNOTATION_INPUT_INVALID');
  for (const plusMinusMm of [null, '', NaN, Infinity, -0.1]) {
    assert.throws(() => updateStudioDrawingAnnotation(project, { annotationId, patch: { tolerance: { kind: 'symmetric', plusMinusMm } } }), error => error.code === 'DRAWING_ANNOTATION_INPUT_INVALID');
  }
  const rotated = structuredClone(project); rotated.assemblyDefinitions[0].occurrences[0].baseTransform = studioV5RotationMatrix([0,0,1], 30);
  const rotatedExact = await drawing(rotated);
  const expectedPoints = [[-75,-30,0],[75,-30,0]].map(point => studioV5TransformPoint(rotated.assemblyDefinitions[0].occurrences[0].baseTransform, point));
  resolved(pdf(rotated, rotatedExact)).sourceEvidence.points3d.forEach((point, index) => point.forEach((value, axis) => near(value, expectedPoints[index][axis])));
  report.checks.actualOccurrencePlacement = { rotationDeg: 30, points3d: expectedPoints };
  report.checks.refusals = ['missing-persistent-name', 'reversed-limit-range', 'non-numeric-non-finite-or-negative-tolerance'];
  const symbols = 'START ° OFF SQ | 40 × 40 · Ø6 ±0.02';
  const symbolProject = createStudioDrawingAnnotation(project, { kind: 'note', sheetId: 'sheet-000001', text: symbols, positionMm: [30,25], sizePt: 8 });
  const symbolPdf = pdf(symbolProject, await drawing(symbolProject));
  await writeFile(output + '/manufacturing-symbols.pdf', symbolPdf.bytes);
  assert.throws(() => createStudioDrawingAnnotation(project, { kind: 'note', sheetId: 'sheet-000001', text: 'unsafe\u0007text', positionMm: [30,25], sizePt: 8 }), error => error.code === 'DRAWING_ANNOTATION_INPUT_INVALID');
  report.checks.manufacturingSymbols = { text: symbols, pdfSha256: hash(symbolPdf.bytes), controlsRejected: true };
  let imported = createT12Project();
  imported.rootDocument = { kind: 'part', partId: imported.partDefinitions[0].id };
  imported.parameters.push({ id: 't12-depth-parameter', name: 'depth', value: 8 });
  imported.partDefinitions[0].features[0].h = 'depth';
  imported = createStudioDrawingAnnotation(imported, { kind: 'model-dimension', sheetId: 'sheet-000001', viewId: 'front',
    featureId: 't12-plate-extrude', sourceField: 'h', anchorA: [0,0], anchorB: [0,-8], labelMm: [100,80],
    tolerance: { kind: 'symmetric', plusMinusMm: 0.02 } });
  const importedBefore = resolved(pdf(imported, await drawing(imported)));
  assert.equal(importedBefore.displayText, '8 ±0.02 mm');
  imported.parameters.find(entry => entry.name === 'depth').value = 12;
  const importedAfter = resolved(pdf(imported, await drawing(imported)));
  assert.equal(importedAfter.displayText, '12 ±0.02 mm');
  near(importedAfter.resolvedTolerance.lowerLimitMm, 11.98); near(importedAfter.resolvedTolerance.upperLimitMm, 12.02);
  report.checks.importedModelTolerance = { valuesMm: [8,12], authoredExpression: importedAfter.authoredExpression,
    tolerance: importedAfter.resolvedTolerance };
  report.checks.isoPaperSizes = [];
  for (const [size, width, height] of [['A4',297,210],['A3',420,297],['A2',594,420],['A1',841,594],['A0',1189,841]]) {
    const current = updateStudioDrawingSheet(project, { sheetId: 'sheet-000001', patch: { templateId: 'iso-' + size.toLowerCase() + '-landscape' } });
    const result = pdf(current, await drawing(current));
    const text = Buffer.from(result.bytes).toString('latin1');
    const boxes = [...text.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)]; assert.equal(boxes.length, 1);
    assert(Math.abs(Number(boxes[0][1])*25.4/72 - width) < 0.002); assert(Math.abs(Number(boxes[0][2])*25.4/72 - height) < 0.002);
    report.checks.isoPaperSizes.push({ size, widthMm: width, heightMm: height, pdfSha256: hash(result.bytes) });
  }
  report.ok = true;
} catch (error) { report.error = { message: String(error), stack: error.stack }; }
finally { await kernel.dispose(); await writeFile(output + '/report.json', JSON.stringify(report, null, 2)); }
console.log(JSON.stringify(report));
if (!report.ok) process.exitCode = 1;
