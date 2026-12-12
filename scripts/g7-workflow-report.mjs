const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const near = (actual, expected, tolerance = 2e-5) => Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
const entries = value => Array.isArray(value) ? value : [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const automationStages = [
  ['skeleton-frame', 15], ['deck-enclosure', 17], ['rail-carriage', 20], ['standard-fasteners', 24],
  ['mounting-pad', 25], ['context-bracket', 26], ['bracket-fasteners', 30], ['actuation-sensing', 32],
  ['slider-travel', 32], ['source-change', 32], ['part-drawing', 1], ['assembly-drawing', 32],
];

function linkedHoles(value, radius) {
  const volume = 100 * 60 * 6 + 100 * 6 * 80 - Math.PI * 6.25 ** 2 * 6 - 4 * Math.PI * radius ** 2 * 6;
  return value?.referencesOnlyPersisted === true && value.source && near(value.volumeMm3, volume)
    && near(value.expectedVolumeMm3, volume) && entries(value.exactCylinderAxes).length === 4
    && value.exactCylinderAxes.every(axis => near(axis.r, radius) && entries(axis.a).length === 3
      && axis.a.every(Number.isFinite) && entries(axis.d).length === 3 && near(Math.abs(axis.d[2]), 1));
}

export function automationEvidenceErrors(report) {
  const errors = [], checks = report.checks ?? {}, stages = entries(report.stages), downloads = entries(report.downloads);
  if (!same(stages.map(stage => stage.id), automationStages.map(([id]) => id)) || stages.some((stage, index) =>
    stage.exactBodies !== automationStages[index]?.[1] || !(stage.renderedTriangles > 0) || !hash(stage.documentSha256)
    || (stage.id !== 'source-change' && (stage.receipt?.validation?.valid !== true
      || stage.receipt.validation.exactGeometry !== true || !stage.receipt.commitReceipt || stage.receipt.settlement?.status !== 'settled')))) {
    errors.push('G7 A requires all twelve ordered cumulative exact authoring stages and settled receipts');
  }
  if (!linkedHoles(checks.initialExternalHoles, 3.5) || !linkedHoles(checks.changedExternalHoles, 4)
      || checks.sourceUndoRedo !== true) errors.push('G7 A requires four persistent source holes, real source changes and undo/redo');
  const motion = checks.strokeAndInterference;
  if (!same(entries(motion?.stations).map(item => item.station), [-100, -50, 0, 50, 100])
      || entries(motion?.stations).some(item => item.degreesOfFreedom !== 1 || item.exactBodies !== 32
        || item.interference?.bodyCount !== 32 || !near(item.interference.overlapMm3, 0, 1e-6))
      || !same(entries(motion?.rejected).map(item => item.station).sort((a, b) => a - b), [-101, 101])
      || entries(motion?.rejected).some(item => item.rejectedBeforeMutation !== true)) {
    errors.push('G7 A requires five exact stroke poses and both atomic travel-limit refusals');
  }
  const positive = checks.interferencePositiveControl;
  if (!near(positive?.interferenceVolumeMm3, Math.PI * 1640) || !near(positive?.expectedVolumeMm3, Math.PI * 1640)
      || positive?.visibleUndoRestoredDocument !== true || positive.restored?.bodyCount !== 32
      || !near(positive.restored?.overlapMm3, 0, 1e-6)) errors.push('G7 A positive collision control and exact restoration are absent');
  if (checks.pointerOrbit?.trustedMouseDrag !== true || same(checks.pointerOrbit.before?.direction, checks.pointerOrbit.after?.direction)) {
    errors.push('G7 A requires an actual pointer-driven camera change');
  }
  const bom = checks.bom;
  if (bom?.includedQuantity !== 18 || bom.uniquePartDefinitions !== 10 || bom.sharedScrewQuantity !== 8
      || bom.propertyEditedViaUi !== true || entries(bom.rows).reduce((sum, row) => sum + row.quantity, 0) !== 18
      || !entries(bom.rows).some(row => row.partNumber === 'ISO4017-M6x12' && row.quantity === 8)) {
    errors.push('G7 A requires the actual eighteen-occurrence BOM and eight configured M6x12 screws');
  }
  const downloadFor = file => downloads.filter(item => item.path === file && hash(item.sha256) && item.bytes > 0);
  for (const id of ['part-drawing', 'assembly-drawing']) {
    const drawing = stages.find(stage => stage.id === id)?.drawing;
    if (!drawing || !hash(drawing.sha256) || !hash(drawing.inspection?.sha256)
        || !same(drawing.sizeMm?.map(value => Math.round(value)), [420, 297]) || !(drawing.vectorLineCount > 50)
        || downloadFor(drawing.path).length !== 1 || downloadFor(drawing.path)[0]?.sha256 !== drawing.sha256
        || (id === 'part-drawing' && !entries(drawing.matchingVectorLengthsMm).some(value => near(value, 50, 0.02)))) {
      errors.push('G7 A requires the actual inspected A3 PDF download and physical scale: ' + id);
    }
  }
  const reopened = checks.freshOfflineReopen;
  if (reopened?.canonicalEquality !== true || reopened.oldContextClosed !== true || reopened.noRuntimeCacheReused !== true
      || reopened.bomEquality !== true || downloadFor(reopened.savedPath).length !== 1
      || downloadFor(bom?.csvPath).length !== 1 || !linkedHoles(reopened.original, 4)
      || !linkedHoles(reopened.sourceEditedAfterReopen, 3.75)) errors.push('G7 A requires a downloaded project reopened in a fresh context with another live source edit');
  return errors;
}

export function equipmentEvidenceErrors(report, oracle, expectedInstances) {
  const errors = [], checks = report.checks ?? {}, states = entries(report.states);
  const source = oracle.cases?.find(item => item.source.sha256 === report.sourceSha256);
  const leaves = entries(source?.graph?.leaves);
  if (!source || leaves.length !== expectedInstances || report.exactInstances !== expectedInstances) {
    errors.push('G7 B requires the exact native source and instance count for this gate');
  }
  const imported = checks.import, bodies = entries(imported?.bodies);
  const nativeLeaves = new Map(leaves.map(leaf => [JSON.stringify(leaf.path), leaf]));
  if (imported?.parts !== 8 || imported.assemblies !== 4 || bodies.length !== expectedInstances
      || imported.everyNativeInstanceBoundsAndVolumeMatched !== true || bodies.some(body => body.geometry?.valid !== true
        || body.geometry.brepValid !== true || body.geometry.solidCount !== 1 || !(body.geometry.volume > 0)
        || entries(body.geometry.bounds).length !== 2 || body.geometry.bounds.some(point => entries(point).length !== 3 || !point.every(Number.isFinite)))) {
    errors.push('G7 B requires native-oracle geometry for every imported assembly instance');
  }
  if (nativeLeaves.size !== leaves.length || new Set(bodies.map(body => JSON.stringify(body.nativePath))).size !== leaves.length
      || bodies.some(body => {
        const expected = nativeLeaves.get(JSON.stringify(body.nativePath))?.geometry;
        return !expected || !near(body.geometry?.volume, expected.volume)
          || entries(body.geometry?.bounds).flat().length !== 6
          || !body.geometry.bounds.flat().every((value, index) => near(value, expected.bounds?.flat()[index]));
      })) errors.push('G7 B native hierarchy paths, actual bounds and volumes must match the independent source one-to-one');
  const required = ['nativeStepImport', 'authorPNsAndSearch', 'scopedSection', 'directEditSharedImportedPart',
    'replaceComponent', 'drawingAndBomExport', 'freshContextReopen'];
  if (!same(states.map(state => state.label), required) || states.some(state => state.projectId !== imported?.projectId
      || !state.projectId || !state.canonicalHash || state.bodyCount !== expectedInstances)) {
    errors.push('G7 B must preserve the same complete project through every workflow stage');
  }
  const quantities = new Map();
  for (const leaf of leaves) {
    const pn = oracle.engineeringPartNumbers?.[leaf.name];
    quantities.set(pn, (quantities.get(pn) ?? 0) + 1);
  }
  quantities.delete('EQ-PIN-303'); quantities.set('EQ-BKT-202', (quantities.get('EQ-BKT-202') ?? 0) + 1);
  const bomMatches = rows => entries(rows).length === quantities.size && rows.every(row => quantities.get(row.partNumber) === row.quantity)
    && new Set(rows.map(row => row.partNumber)).size === quantities.size && rows.reduce((sum, row) => sum + row.quantity, 0) === expectedInstances;
  if (checks.pnSearch?.query !== 'EQ-BLK-101' || checks.isolation?.renderedBodyIds?.length !== 2
      || checks.isolation.restoredBodies !== expectedInstances || checks.isolation.projectUnchanged !== true
      || checks.sectionAndMeasurement?.scopedBodies !== 2 || checks.sectionAndMeasurement.geometryUnchanged !== true
      || checks.sectionAndMeasurement.result?.valid !== true || !near(checks.sectionAndMeasurement.result?.value, Math.sqrt(674))) {
    errors.push('G7 B requires PN search, restored isolation, scoped section and exact measurement');
  }
  const edited = checks.directEdit, replaced = checks.replace;
  if (edited?.operation !== 'push-pull' || edited.distanceMm !== 2 || !near(edited.finalVolumeMm3, 6400)
      || edited.changedSharedInstances !== leaves.filter(leaf => leaf.name === 'Red block 紅色塊').length
      || edited.originalResourcesUnchanged !== true || replaced?.occurrenceIdPreserved !== true
      || replaced.placementPreserved !== true || !bomMatches(replaced.bom)) errors.push('G7 B requires shared exact editing and identity-preserving component replacement');
  const interference = checks.clearanceAndInterference;
  if (interference?.allBodies !== expectedInstances || interference.noInterference !== true
      || !near(interference.clearance?.minimumClearanceMm, Math.sqrt(674)) || !Array.isArray(interference.exactPairs)
      || interference.exactPairs.some(pair => !near(pair.interferenceVolumeMm3, 0, 1e-7))) {
    errors.push('G7 B requires full-assembly interference and post-edit exact clearance');
  }
  const drawing = checks.drawingAndBom;
  if (!hash(drawing?.svgSha256) || !hash(drawing?.csvSha256) || drawing.unicodeNamesPreserved !== true
      || drawing.sheet?.format?.widthMm !== 420 || drawing.sheet?.format?.heightMm !== 297
      || drawing.exactProjectionEvidence?.kind !== 'occt-hlr-exact'
      || !same(entries(drawing.exactProjectionEvidence?.views).slice().sort(), ['front', 'iso', 'right', 'top'])
      || !bomMatches(drawing.quantities)) errors.push('G7 B requires the actual four-view exact drawing and complete BOM exports');
  const inspected = drawing?.outputInspection, output = inspected?.result;
  if (!hash(inspected?.sha256) || !inspected.file || output?.schema !== 'datumleaf.equipment-output-inspection/v1'
      || output.ok !== true || output.failure || output.svg?.sha256 !== drawing?.svgSha256 || output.csv?.sha256 !== drawing?.csvSha256
      || !hash(output.native?.sha256) || !hash(output.projection?.sha256) || !hash(output.verifier?.sha256)
      || !output.engines?.PyMuPDF || !output.engines?.fontTools || !bomMatches(output.csvRows?.rows) || output.csvRows?.includedQuantity !== expectedInstances) {
    errors.push('G7 B needs the independent inspection of actual downloaded CSV rows and native-bound SVG bytes');
  }
  const vectorViews = entries(output?.drawing?.views);
  if (!same(vectorViews.map(view => view.view).sort(), ['front', 'iso', 'right', 'top'])
      || output?.drawing?.vectorToleranceMm !== 0.003 || output?.drawing?.curveFlatnessBoundMm !== 0.00025 || !(output?.drawing?.renderedInkPixels > 0)
      || !hash(output?.drawing?.renderedInkSha256)
      || vectorViews.some(view => !(view.nativePathCount > 0) || view.expectedPathCount !== view.nativePathCount
        || view.matchedPathCount !== view.expectedPathCount || !(view.nativePrimitiveCount > 0) || !(view.serializedPrimitiveCount > 0)
        || !(view.nativeVisibleInkPixels > 0)
        || !Number.isFinite(view.missingVisibleInkFraction) || view.missingVisibleInkFraction < 0 || view.missingVisibleInkFraction >= 0.01
        || entries(view.nativeBoundsMm).length !== 4 || entries(view.actualBoundsMm).length !== 4
        || !view.actualBoundsMm.every((value, index) => near(value, view.nativeBoundsMm[index], 0.003)))) {
    errors.push('G7 B must independently read and render every native view path at its actual paper bounds');
  }
  const reopened = checks.reopen;
  if (reopened?.sameProjectThroughEveryStage !== true || reopened.exactGeometryUnchanged !== true || !hash(reopened.projectSha256)
      || reopened.restoredMeasurement?.valid !== true || !near(reopened.restoredMeasurement?.value, Math.sqrt(674))
      || reopened.sectionBodies !== 2) errors.push('G7 B requires exact fresh-context save/reopen with restored inspection state');
  return errors;
}
