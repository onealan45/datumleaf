import assert from 'node:assert/strict';
import { test } from 'node:test';
import { automationEvidenceErrors, equipmentEvidenceErrors } from './g7-workflow-report.mjs';

// Synthetic receipts exercise rejection rules. They are not CAD acceptance evidence.
const hash = '1'.repeat(64);
function linked(radius) {
  const volume = 84000 - Math.PI * 6.25 ** 2 * 6 - 4 * Math.PI * radius ** 2 * 6;
  return { referencesOnlyPersisted: true, source: { partId: 'source' }, volumeMm3: volume, expectedVolumeMm3: volume,
    exactCylinderAxes: [-32, 32].flatMap(x => [-18, 18].map(y => ({ r: radius, a: [x, y, 0], d: [0, 0, 1] }))) };
}
function automation() {
  const stages = [['skeleton-frame', 15], ['deck-enclosure', 17], ['rail-carriage', 20], ['standard-fasteners', 24],
    ['mounting-pad', 25], ['context-bracket', 26], ['bracket-fasteners', 30], ['actuation-sensing', 32],
    ['slider-travel', 32], ['source-change', 32], ['part-drawing', 1], ['assembly-drawing', 32]].map(([id, exactBodies]) => ({
    id, exactBodies, renderedTriangles: 100, documentSha256: hash,
    receipt: { validation: { valid: true, exactGeometry: true }, commitReceipt: {}, settlement: { status: 'settled' } },
  }));
  for (const id of ['part-drawing', 'assembly-drawing']) stages.find(stage => stage.id === id).drawing = {
    path: 'C:\\fixture\\' + id + '.pdf', sha256: hash, inspection: { sha256: hash }, sizeMm: [420, 297], vectorLineCount: 100,
    matchingVectorLengthsMm: [50],
  };
  const paths = ['part-drawing.pdf', 'assembly-drawing.pdf', 'bom.csv', 'saved.mcad'];
  return { stages, downloads: paths.map(name => ({ path: 'C:\\fixture\\' + name, bytes: 100, sha256: hash })), checks: {
    initialExternalHoles: linked(3.5), changedExternalHoles: linked(4), sourceUndoRedo: true,
    pointerOrbit: { trustedMouseDrag: true, before: { direction: [0, 0, 1] }, after: { direction: [1, 0, 0] } },
    strokeAndInterference: { stations: [-100, -50, 0, 50, 100].map(station => ({ station, degreesOfFreedom: 1, exactBodies: 32,
      interference: { bodyCount: 32, overlapMm3: 0 } })), rejected: [-101, 101].map(station => ({ station, rejectedBeforeMutation: true })) },
    interferencePositiveControl: { interferenceVolumeMm3: Math.PI * 1640, expectedVolumeMm3: Math.PI * 1640,
      visibleUndoRestoredDocument: true, restored: { bodyCount: 32, overlapMm3: 0 } },
    bom: { includedQuantity: 18, uniquePartDefinitions: 10, sharedScrewQuantity: 8, propertyEditedViaUi: true,
      rows: [{ partNumber: 'ISO4017-M6x12', quantity: 8 }, { partNumber: 'fixture', quantity: 10 }], csvPath: 'C:\\fixture\\bom.csv' },
    freshOfflineReopen: { canonicalEquality: true, oldContextClosed: true, noRuntimeCacheReused: true, bomEquality: true,
      savedPath: 'C:\\fixture\\saved.mcad', original: linked(4), sourceEditedAfterReopen: linked(3.75) },
  } };
}
function equipment() {
  const count = 1000;
  const leaves = [...Array.from({ length: 998 }, () => ({ name: 'Red block 紅色塊' })), { name: 'Blue bracket 藍支座' }, { name: 'Green pin 綠插銷' }]
    .map((leaf, index) => ({ ...leaf, path: ['native-instance-' + index], geometry: { volume: 6000, bounds: [[0, 0, 0], [10, 20, 30]] } }));
  const oracle = { cases: [{ source: { sha256: hash }, graph: { leaves } }], engineeringPartNumbers: {
    'Red block 紅色塊': 'EQ-BLK-101', 'Blue bracket 藍支座': 'EQ-BKT-202', 'Green pin 綠插銷': 'EQ-PIN-303',
  } };
  const bom = [{ partNumber: 'EQ-BLK-101', quantity: 998 }, { partNumber: 'EQ-BKT-202', quantity: 2 }];
  const report = { sourceSha256: hash, exactInstances: count,
    states: ['nativeStepImport', 'authorPNsAndSearch', 'scopedSection', 'directEditSharedImportedPart', 'replaceComponent',
      'drawingAndBomExport', 'freshContextReopen'].map(label => ({ label, projectId: 'same-project', canonicalHash: hash, bodyCount: count })),
    checks: {
      import: { parts: 8, assemblies: 4, projectId: 'same-project', everyNativeInstanceBoundsAndVolumeMatched: true,
        bodies: Array.from({ length: count }, (_, index) => ({ bodyId: String(index), nativePath: leaves[index].path, geometry: { valid: true, brepValid: true, solidCount: 1,
          volume: 6000, bounds: [[0, 0, 0], [10, 20, 30]] } })) },
      pnSearch: { query: 'EQ-BLK-101' }, isolation: { renderedBodyIds: ['a', 'b'], restoredBodies: count, projectUnchanged: true },
      sectionAndMeasurement: { scopedBodies: 2, geometryUnchanged: true, result: { valid: true, value: Math.sqrt(674) } },
      directEdit: { operation: 'push-pull', distanceMm: 2, finalVolumeMm3: 6400, changedSharedInstances: 998, originalResourcesUnchanged: true },
      replace: { occurrenceIdPreserved: true, placementPreserved: true, bom },
      clearanceAndInterference: { allBodies: count, noInterference: true, clearance: { minimumClearanceMm: Math.sqrt(674) }, exactPairs: [] },
      drawingAndBom: { svgSha256: hash, csvSha256: hash, unicodeNamesPreserved: true, sheet: { format: { widthMm: 420, heightMm: 297 } },
        exactProjectionEvidence: { kind: 'occt-hlr-exact', views: ['front', 'iso', 'right', 'top'] }, quantities: structuredClone(bom),
        outputInspection: { file: 'inspection.json', sha256: hash, result: {
          schema: 'datumleaf.equipment-output-inspection/v1', ok: true, verifier: { sha256: hash }, engines: { PyMuPDF: 'unit-test fixture', fontTools: 'unit-test fixture' },
          svg: { sha256: hash }, csv: { sha256: hash }, native: { sha256: hash }, projection: { sha256: hash },
          csvRows: { rows: structuredClone(bom), includedQuantity: count },
          drawing: { vectorToleranceMm: 0.003, curveFlatnessBoundMm: 0.00025, renderedInkPixels: 100, renderedInkSha256: hash,
            views: ['front', 'iso', 'right', 'top'].map(view => ({ view, nativePathCount: 4, expectedPathCount: 4,
              matchedPathCount: 4, nativePrimitiveCount: 4, serializedPrimitiveCount: 4,
              nativeBoundsMm: [0, 0, 10, 20], actualBoundsMm: [0, 0, 10, 20],
              nativeVisibleInkPixels: 100, missingVisibleInkFraction: 0 })) },
        } } },
      reopen: { sameProjectThroughEveryStage: true, exactGeometryUnchanged: true, projectSha256: hash,
        restoredMeasurement: { valid: true, value: Math.sqrt(674) }, sectionBodies: 2 },
    } };
  return { report, oracle, count };
}

test('synthetic complete G7 receipts satisfy the report contract', () => {
  assert.deepEqual(automationEvidenceErrors(automation()), []);
  const f = equipment(); assert.deepEqual(equipmentEvidenceErrors(f.report, f.oracle, f.count), []);
});
for (const [name, mutate] of [
  ['missing authoring stage', report => report.stages.splice(3, 1)],
  ['approximate authoring preview', report => { report.stages[0].receipt.validation.exactGeometry = false; }],
  ['lost source association', report => { report.checks.changedExternalHoles.referencesOnlyPersisted = false; }],
  ['missing stroke pose', report => report.checks.strokeAndInterference.stations.pop()],
  ['false collision-free positive control', report => { report.checks.interferencePositiveControl.interferenceVolumeMm3 = 0; }],
  ['unchanged pointer view', report => { report.checks.pointerOrbit.after = report.checks.pointerOrbit.before; }],
  ['unconfigured fasteners', report => { report.checks.bom.rows[0].partNumber = 'ISO4017-M5x10'; }],
  ['substituted PDF', report => { report.stages.at(-1).drawing.sha256 = '2'.repeat(64); }],
  ['wrong printed scale', report => { report.stages.at(-2).drawing.matchingVectorLengthsMm = [100]; }],
  ['old worker reused after save', report => { report.checks.freshOfflineReopen.noRuntimeCacheReused = false; }],
  ['unlinked saved file', report => report.downloads.pop()],
  ['stale holes after reopen', report => { report.checks.freshOfflineReopen.sourceEditedAfterReopen = linked(4); }],
]) test('G7 A rejects ' + name, () => {
  const report = automation(); mutate(report); assert(automationEvidenceErrors(report).length > 0);
});
for (const [name, mutate] of [
  ['substituted STEP source', report => { report.sourceSha256 = '2'.repeat(64); }],
  ['one thousand substituted for ten thousand', report => { report.exactInstances = 10000; }],
  ['missing exact imported instance', report => report.checks.import.bodies.pop()],
  ['invalid BRep among instances', report => { report.checks.import.bodies[500].geometry.brepValid = false; }],
  ['replacement project partway through', report => { report.states[3].projectId = 'different'; }],
  ['partial interference scope', report => { report.checks.clearanceAndInterference.allBodies = 20; }],
  ['lost occurrence placement', report => { report.checks.replace.placementPreserved = false; }],
  ['incomplete drawing views', report => report.checks.drawingAndBom.exactProjectionEvidence.views.pop()],
  ['substituted BOM quantity', report => { report.checks.drawingAndBom.quantities[0].quantity -= 1; }],
  ['unlinked reopened project', report => { delete report.checks.reopen.projectSha256; }],
  ['forged native matching flag with wrong volume', report => { report.checks.import.bodies[500].geometry.volume = 7000; }],
  ['duplicated native occurrence', report => { report.checks.import.bodies[500].nativePath = report.checks.import.bodies[499].nativePath; }],
  ['SVG metadata without independently inspected output', report => { delete report.checks.drawingAndBom.outputInspection; }],
  ['wrong actual downloaded CSV quantity', report => { report.checks.drawingAndBom.outputInspection.result.csvRows.rows[0].quantity--; }],
  ['missing actual native drawing path', report => { report.checks.drawingAndBom.outputInspection.result.drawing.views[0].matchedPathCount--; }],
  ['wrong actual paper-space vector extent', report => { report.checks.drawingAndBom.outputInspection.result.drawing.views[0].actualBoundsMm[2] += 1; }],
  ['invisible native model paths', report => { report.checks.drawingAndBom.outputInspection.result.drawing.views[0].missingVisibleInkFraction = 1; }],
]) test('G7 B rejects ' + name, () => {
  const f = equipment(); mutate(f.report); assert(equipmentEvidenceErrors(f.report, f.oracle, f.count).length > 0);
});
