import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createBomProject } from '../tests/fixtures/bom-project.mjs';
import { createStudioBom, setStudioBomOccurrenceReference } from '../src/static/studio-bom.js';

const project = setStudioBomOccurrenceReference(createBomProject(), 'bom-module', 'bom-screw-4', true);
const kernel = await createHeadlessKernel();
const reportIndex = process.argv.indexOf('--report');
if (reportIndex >= 0 && !process.argv[reportIndex + 1]) throw new Error('--report requires a file path');
const output = resolve(reportIndex >= 0 ? process.argv[reportIndex + 1] : 'reports/bom/kernel.json');
try {
  await kernel.waitForKernel();
  const drawing = await kernel.request({ kind: 'drawing-v5', requestId: 'bom-t13-exact', projectId: project.projectId, revision: 1, document: project, views: ['front', 'top'] });
  assert.equal(drawing.kind, 'drawing-result');
  assert.deepEqual(drawing.errors, []);
  assert.deepEqual(drawing.manifest.bom, createStudioBom(project).flatRows);
  assert.equal(drawing.manifest.bom[0].quantity, 6);
  const evidence = drawing.manifest.hlrPerformance;
  assert.equal(evidence.placedCompoundEvidence.brepValid, true);
  assert.equal(evidence.placedCompoundEvidence.solidCount, 8);
  assert.equal(evidence.exactBodyInstanceCount, 8);
  assert.equal(drawing.manifest.annotations.balloons.length, 1);
  assert.equal(drawing.manifest.annotations.balloons[0].quantity, 6);
  assert.equal(drawing.manifest.annotations.balloons[0].evidence.assemblyProjectionKind, 'occt-hlr-exact');
  assert(drawing.views.every((view) => view.visible.length > 0));
  const allReference = setStudioBomOccurrenceReference(setStudioBomOccurrenceReference(project, 'bom-root', 'bom-module-left', true), 'bom-root', 'bom-module-right', true);
  const referenceDrawing = await kernel.request({ kind: 'drawing-v5', requestId: 'bom-t13-all-reference', projectId: project.projectId, revision: 2, document: allReference, views: ['top'] });
  assert.deepEqual(referenceDrawing.errors, []);
  assert.deepEqual(referenceDrawing.manifest.bom, []);
  assert.equal(referenceDrawing.manifest.hlrPerformance.placedCompoundEvidence.solidCount, 8);
  assert.equal(referenceDrawing.manifest.annotations.balloons.length, 0);
  const report = { ok: true, bomQuantity: 6, exactSolidCount: 8, referenceSolidCount: 2, balloonQuantity: 6, allReference: { bomRows: 0, exactSolids: 8, balloons: 0 }, views: drawing.views.map((view) => view.view), evidence: { brepValid: true, kind: drawing.manifest.exactProjectionEvidence.kind, placementLedgerFingerprint: drawing.manifest.drawingPlan.placementLedgerFingerprint, viewPaths: evidence.viewPathEvidence } };
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally { await kernel.dispose(); }
