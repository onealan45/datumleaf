import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { representativeScaleEvidenceErrors } from './representative-scale-report.mjs';
import { automationEvidenceErrors, equipmentEvidenceErrors } from './g7-workflow-report.mjs';
import { EQUIPMENT_OUTPUT_DEPENDENCIES } from './equipment-output-projection.mjs';
import { studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { createSubassemblyEditProject, SUBASSEMBLY_IDS } from '../tests/fixtures/subassembly-edit.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const normalized = value => value.split(path.sep).join('/');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export async function fingerprintInputs(root, includeFiles = false) {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
      const file = path.posix.join(directory, entry.name);
      if (entry.isDirectory() && entry.name === '__pycache__') continue;
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) files.push(file);
    }
  }
  await Promise.all(['src', 'scripts', 'tests'].map(walk));
  for (const file of ['package.json', 'package-lock.json', 'tsconfig.json', 'LICENSE']) {
    try { await stat(path.join(root, file)); files.push(file); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  files.sort();
  const hash = createHash('sha256');
  const entries = [];
  for (const file of files) {
    const bytes = await readFile(path.join(root, file));
    const sha256 = digest(bytes);
    hash.update(file).update('\0').update(sha256).update('\n');
    if (includeFiles) entries.push({ path: file, bytes: bytes.length, sha256 });
  }
  return { algorithm: 'sha256-path-and-content-v1', digest: hash.digest('hex'), fileCount: files.length,
    ...(includeFiles ? { files: entries } : {}) };
}

export async function htmlArtifact(root) {
  const file = 'dist/Datumleaf.html';
  const bytes = await readFile(path.join(root, file));
  return { path: file, bytes: bytes.length, sha256: digest(bytes) };
}

function evidencePath(root, file) {
  if (typeof file !== 'string' || !file) throw new Error('Evidence path is required');
  const absolute = path.resolve(root, file);
  const relative = path.relative(root, absolute);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('Evidence path must be inside the repository');
  }
  return absolute;
}

async function readEvidence(root, file) {
  const absolute = evidencePath(root, file);
  const bytes = await readFile(absolute);
  return { path: normalized(path.relative(root, absolute)), sha256: digest(bytes), report: JSON.parse(bytes) };
}

const kinds = {
  subassemblyEdit: { schema: 'datumleaf.offline-subassembly-edit/v1', verifier: 'scripts/offline-subassembly-edit-smoke.mjs',
    dependencies: ['tests/fixtures/subassembly-edit.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json',
      'src/static/studio-bom.js', 'src/static/studio-v5-runtime-document.js', 'src/static/studio-model-tree.js'],
    checks: ['initial', 'nestedLeafEntry', 'sharedVisibility', 'treeSubassemblyNavigation', 'replacement', 'undoRedo', 'returnedRoot', 'freshContextReopen'] },
  sketchExtend: { schema: 'datumleaf.offline-sketch-extend/v1', verifier: 'scripts/offline-sketch-extend-smoke.mjs',
    dependencies: ['tests/fixtures/sketch-extend.mjs', 'src/static/studio-v5-runtime-document.js'],
    checks: ['humanAuthoredConstruction', 'bilingualTool', 'uniqueAndFiniteSelection', 'drivingDimensionRefused', 'lineExtension', 'undoRedo', 'arcExtension', 'exactExtrusions', 'freshContextReopen'] },
  status: { schema: 'datumleaf.offline-status/v1', verifier: 'scripts/offline-status-smoke.mjs',
    dependencies: ['tests/assembly-runtime/two-part-constrained.partmode.json'],
    checks: ['selectionCount', 'projectFileDirty', 'bilingual', 'freshContextReopen', 'constraintsAndFailures', 'actualKernelProgress'] },
  modelTree: { schema: 'datumleaf.offline-model-tree/v1', verifier: 'scripts/offline-model-tree-smoke.mjs',
    dependencies: ['tests/fixtures/representative-scale.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json', 'src/static/studio-model-tree.js', 'src/static/studio-view-states.js'],
    checks: ['firstOpenFraming', 'initialWindow', 'searchCollapsedAndExport', 'keyboardAcrossWindows', 'bomReveal', 'viewportReveal',
      'selectionRetainsRows', 'assemblyDocumentUnchanged', 'partFeatureBodySketchDatumSearch', 'mobilePartSearch', 'viewportTools', 'manualViewPreserved', 'savedViewPreserved'] },
  projectUnits: { schema: 'datumleaf.offline-project-units/v1', verifier: 'scripts/offline-project-units-smoke.mjs',
    dependencies: ['tests/fixtures/project-units.mjs', 'tests/fixtures/measurement-ui.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json',
      'src/static/studio-bom.js', 'src/static/studio-v5-runtime-document.js', 'src/static/studio-v5-inspection.js'],
    checks: ['part', 'assembly', 'unknownUnitsRejected'] },
  explodedDrawing: { schema: 'datumleaf.offline-exploded-drawing/v1', verifier: 'scripts/offline-exploded-drawing-smoke.mjs',
    dependencies: ['tests/fixtures/exploded-drawing.mjs', 'tests/fixtures/measurement-ui.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json'],
    checks: ['visibleSavedExplodedView', 'exactExplodedOutput', 'undoRedo', 'upstreamAssociation', 'freshContextReopen', 'deletedReferenceRefused', 'explicitAssembledRepair'] },
  definitionPool: { schema: 'datumleaf.offline-definition-pool/v1', verifier: 'scripts/offline-definition-pool.mjs',
    dependencies: ['tests/fixtures/representative-scale.mjs'], checks: ['parentCancellation', 'retry', 'projectReplacement', 'clearUndo'] },
  measurement: { schema: 'datumleaf.offline-measurement/v1', verifier: 'scripts/offline-measurement-smoke.mjs',
    dependencies: ['tests/fixtures/measurement-ui.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json', 'src/static/formcad-equipment.js',
      'src/static/studio-v5-runtime-document.js', 'src/static/studio-v5-inspection.js'],
    checks: ['invalidFormRefused', 'assemblyMeasurements', 'materialProperties', 'upstreamEdit', 'upstreamProperties',
      'freshAssemblyReopen', 'assemblyDoubleClick', 'invalidReferenceRefused', 'partMeasurements', 'partMaterialProperties',
      'partSavedRows', 'partParameterEdit', 'partParameterProperties', 'freshPartReopen'] },
  topology: { schema: 'datumleaf.offline-topology/v1', verifier: 'scripts/offline-topology-smoke.mjs',
    dependencies: ['tests/fixtures/topology-lifecycle.mjs'],
    checks: ['holeLifecycle', 'radiusOnlyEdit', 'freshContextReopen', 'ambiguityDiagnostic', 'ambiguousPicker', 'explicitReselect'] },
  importLifecycle: { schema: 'datumleaf.offline-import-lifecycle/v1', verifier: 'scripts/offline-import-lifecycle.mjs',
    dependencies: ['tests/fixtures/representative-scale.mjs', 'tests/fixtures/step-xcaf/ap214-mm.step', 'tests/fixtures/iges/solid-mm.igs', 'tests/assembly-runtime/two-part-constrained.partmode.json'],
    checks: ['stepCancel', 'stepReplacement', 'stepIdleTimeout', 'stepTotalTimeout',
      'igesCancel', 'igesReplacement', 'igesIdleTimeout', 'igesTotalTimeout', 'solverFailure'] },
  lightweight: { schema: 'datumleaf.offline-lightweight-project/v1', verifier: 'scripts/offline-lightweight-project.mjs',
    dependencies: ['tests/fixtures/representative-scale.mjs', 'src/static/studio-project-file.js', 'src/static/studio-lightweight-preview.js'],
    checks: ['actualSavedPreview', 'sameTabExactToPreview', 'staleRestartRefused', 'freshOfflineLightweightOpen',
      'visiblePreviewAndPointer', 'samePageWebGlLifetime', 'selectedPartHydration', 'scopedAuthorityInvalidatedByReopen',
      'scopedInFlightCancel', 'scopedDelayedReopen', 'cancelControlsReachable',
      'cancelExactUpgrade', 'exactUpgrade', 'existingExactSettlementBarrier', 'normalizedCacheDiscard', 'invalidInputs'] },
  browser: { schema: 'formcad.offline-browser/v1', verifier: 'scripts/offline-browser-smoke.mjs',
    dependencies: ['scripts/host-identity.mjs'],
    checks: ['brand', 'startup', 'commandSearch', 'drawingWorkspace', 'template', 'plate100', 'plate150', 'projectRename', 'projectDownload', 'projectBackup', 'stepDownload',
      'repeatedStepOwnership', 'projectReopen', 'sameProjectIdReopen', 'stepRoundTrip', 'legacyProject',
      'rejectedProjects', 'editDuringFileRead', 'concurrentFileSelection', 'oversizedProject', 'portableProject'] },
  transfer: { schema: 'datumleaf.offline-transfer/v1', verifier: 'scripts/offline-transfer-smoke.mjs',
    dependencies: ['scripts/host-identity.mjs'],
    checks: ['freshOfflineStartup', 'transferredExactGeometry', 'targetSave'] },
  output: { schema: 'formcad.offline-output/v1', verifier: 'scripts/formcad-offline-output.mjs',
    dependencies: ['scripts/formcad-inspect-print.py'],
    checks: ['plate100', 'plate150', 'plateSvg', 'assemblySvgBom', 'assemblyPdfSheetsAndBom', 'print',
      'chromiumPrintPdf', 'printVectorReadback', 'unicodeDirectPdf', 'unicodePrintFrame', 'unicodePrintReadback',
      'nativePrintPreview', 'unicodeNativePrintPreview'] },
  surfaces: { schema: 'formcad.offline-surfaces/v1', verifier: 'scripts/offline-surfaces-smoke.mjs',
    checks: ['initial', 'unchangedRebuild', 'parameterDependency', 'inspection', 'ui'] },
  surfaceUi: { schema: 'formcad.offline-surface-ui/v1', verifier: 'scripts/offline-surface-ui-smoke.mjs',
    checks: ['plane', 'thicken', 'undoRedo', 'editThickness', 'parameterRebuild', 'fileRoundTrip', 'advancedMode',
      'boundary', 'trim', 'extend', 'trimExtendRebuild', 'boundaryTrimExtendRoundTrip',
      'sweep', 'sew', 'solidify', 'surfaceChainRebuild', 'surfaceChainRoundTrip'] },
  sheetmetalUi: { schema: 'formcad.offline-sheetmetal-ui/v1', verifier: 'scripts/offline-sheetmetal-ui-smoke.mjs',
    checks: ['noBase', 'baseFlange', 'angle45', 'editAngle', 'undoRedo', 'invalidAngle', 'flatPattern', 'dxfBendLines', 'projectRoundTrip'] },
  meshUi: { schema: 'datumleaf.offline-mesh-ui/v1', verifier: 'scripts/offline-mesh-ui-smoke.mjs',
    checks: ['objImport', 'undoRedo', 'visibilityAndFit', 'formatDownloadsAndImports', 'modelMeshExport', 'rejections', 'cancelledRead', 'portableProject'] },
  bomUi: { schema: 'datumleaf.offline-bom/v1', verifier: 'scripts/offline-bom-smoke.mjs',
    checks: ['moduleExpansion', 'properties', 'exclusionsAndSave', 'replacementAndPnCollision', 'modelLink', 'narrowWorkspace'] },
  brep: { schema: 'formcad.offline-brep/v1', verifier: 'scripts/offline-brep-smoke.mjs',
    checks: ['partRoundTrip', 'assemblyPlacement', 'failClosed', 'uiRoundTrip'] },
  cylinderRadius: { schema: 'datumleaf.offline-cylinder-radius/v1', verifier: 'scripts/offline-cylinder-radius-smoke.mjs',
    dependencies: ['tests/fixtures/external-boss-plate.step', 'scripts/formcad-external-direct-edit.mjs'],
    checks: ['importedGeometry', 'cancelPreservesProject', 'refusalPreservesProject', 'radiusThreeToFour', 'undo', 'redo', 'radiusUpdateAddsMaterial', 'freshContextProjectReopen', 'browserStepReadback', 'savedArtifacts', 'cumulative'] },
  planarFace: { schema: 'datumleaf.offline-planar-face/v1', verifier: 'scripts/offline-planar-face-smoke.mjs',
    dependencies: ['tests/fixtures/external-boss-plate.step'],
    checks: ['importedGeometry', 'cancelPreservesProject', 'invalidAngle', 'positiveFive', 'editedTen', 'negativeFive', 'undoRedo', 'freshContextReopen', 'browserStepReadback', 'savedArtifacts'] },
  externalHoles: { schema: 'datumleaf.offline-external-holes/v1', verifier: 'scripts/offline-external-hole-smoke.mjs',
    dependencies: ['tests/fixtures/external-hole-project.mjs'],
    checks: ['uiProjectionAndCut', 'sourceEditAndAtomicFailure', 'freshOfflineReopen', 'detach'] },
  stepXcaf: { schema: 'datumleaf.offline-step-xcaf/v1', verifier: 'scripts/offline-step-xcaf-smoke.mjs',
    dependencies: ['tests/fixtures/step-xcaf/fixtures.json', 'tests/fixtures/step-xcaf/ap214-mm.step',
      'tests/fixtures/step-xcaf/ap242-mm.step', 'tests/fixtures/step-xcaf/ap214-inch.step'],
    checks: ['ap214-mm', 'ap242-mm', 'ap214-inch', 'rejectMalformedPreservesProject'] },
  g7Automation: { schema: 'datumleaf.offline-g7-automation/v1', verifier: 'scripts/offline-g7-automation.mjs',
    dependencies: ['tests/fixtures/g7-automation.mjs', 'scripts/formcad-inspect-print.py'],
    checks: ['initialExternalHoles', 'changedExternalHoles', 'pointerOrbit', 'strokeAndInterference',
      'interferencePositiveControl', 'bom', 'freshOfflineReopen'] },
  library: { schema: 'datumleaf.offline-equipment-library/v1', verifier: 'scripts/offline-equipment-library.mjs',
    dependencies: ['src/static/formcad-equipment.js', 'src/static/studio-v5-modeling.js', 'tests/assembly-runtime/two-part-constrained.partmode.json'],
    checks: ['invalidInput', 'freshReopen'] },
  travel: { schema: 'datumleaf.offline-travel-inspection/v1', verifier: 'scripts/offline-travel-inspection-smoke.mjs',
    dependencies: ['tests/fixtures/travel.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json',
      'src/static/studio-assembly-drag.js', 'src/static/studio-v5-assembly.js', 'src/static/studio-assembly-constraint-core.js'],
    checks: ['slider', 'pointerDrag', 'fourBar', 'unreachableLoop'] },
  sketch: { schema: 'datumleaf.offline-sketch/v1', verifier: 'scripts/offline-sketch-acceptance.mjs',
    checks: ['initial', 'widthEdit', 'fullyConstrained', 'contradiction', 'lastValid', 'freshReopen'] },
  spline: { schema: 'datumleaf.offline-spline/v1', verifier: 'scripts/offline-spline-profile.mjs',
    checks: ['visibleExtrude', 'knotParameterEdit', 'depthParameterEdit', 'undoRedo', 'fullyConstrained', 'freshReopen', 'invalidDepth', 'visibleThroughCut'] },
  ellipse: { schema: 'datumleaf.offline-ellipse/v1', verifier: 'scripts/offline-ellipse-profile.mjs',
    checks: ['visibleCreate', 'parameterEdit', 'visibleEdit', 'undoRedo', 'invalidRadius', 'freshReopen', 'visibleThroughCut'] },
  frame: { schema: 'datumleaf.offline-frame/v1', verifier: 'scripts/offline-frame-smoke.mjs', dependencies: ['scripts/formcad-inspect-print.py'],
    checks: ['visibleCatalogCreation', 'importedFrame', 'frame_width', 'frame_height', 'actualPdfDownload', 'freshContextReopen'] },
  tubeFrame: { schema: 'datumleaf.offline-frame/v1', verifier: 'scripts/offline-frame-smoke.mjs', dependencies: ['scripts/formcad-inspect-print.py'],
    checks: ['visibleCatalogCreation', 'importedFrame', 'frame_width', 'frame_height', 'actualPdfDownload', 'freshContextReopen'] },
  mechanical: { schema: 'datumleaf.offline-mechanical/v1', verifier: 'scripts/offline-mechanical-smoke.mjs',
    checks: ['sharedEdit', 'independentEdit', 'independentReopen', 'replacement', 'pointerInwardFromStop', 'limitedStationControls', 'sliderReopen', 'midstroke'] },
  drawingT12: { schema: 'formcad.offline-drawing-t12/v1', verifier: 'scripts/formcad-drawing-t12.mjs',
    dependencies: ['scripts/formcad-inspect-print.py', 'scripts/formcad-inspect-drawing-svg.py',
      'scripts/formcad-inspect-drawing-dxf.py', 'tests/fixtures/drawing-t12.mjs', 'tests/fixtures/drawing-svg.mjs', 'tests/cad-corpus/fillet-shell.partmode.json'],
    checks: ['initial', 'edit', 'tolerances', 'manufacturingSymbols', 'isoPaperSizes', 'activeSvgSheet',
      'freshReopen', 'staleReference', 'repairedReference', 'sectionSvgClipping', 'activeDxfSheet', 'hollowSection', 'outputControls'] },
  iges: { schema: 'formcad.offline-iges/v1', verifier: 'scripts/offline-iges-smoke.mjs',
    checks: ['solid-mm', 'solid-inch', 'open-face-mm', 'mixed-mm', 'refusals'] },
};
for (const count of [1000, 10000]) {
  const directory = 'tests/fixtures/equipment-workflow' + (count === 10000 ? '-10000' : '');
  kinds['equipment' + count] = { schema: 'datumleaf.offline-equipment-workflow/v1',
    verifier: 'scripts/offline-equipment-workflow.mjs', expectedInstances: count,
    dependencies: [directory + '/equipment-ap242-mm.step', directory + '/fixtures.json', ...EQUIPMENT_OUTPUT_DEPENDENCIES],
    checks: ['import', 'pnSearch', 'isolation', 'sectionAndMeasurement', 'directEdit', 'replace',
      'clearanceAndInterference', 'drawingAndBom', 'reopen'] };
}
const contracts = {
  'windows-chrome-offline-subassembly-edit': ['subassemblyEdit', 'win32', 'chrome'],
  'windows-edge-offline-subassembly-edit': ['subassemblyEdit', 'win32', 'msedge'],
  'windows-chrome-offline-status': ['status', 'win32', 'chrome'],
  'windows-edge-offline-status': ['status', 'win32', 'msedge'],
  'windows-chrome-offline-model-tree': ['modelTree', 'win32', 'chrome'],
  'windows-edge-offline-model-tree': ['modelTree', 'win32', 'msedge'],
  'windows-chrome-offline-project-units': ['projectUnits', 'win32', 'chrome'],
  'windows-edge-offline-project-units': ['projectUnits', 'win32', 'msedge'],
  'windows-chrome-offline-exploded-drawing': ['explodedDrawing', 'win32', 'chrome'],
  'windows-edge-offline-exploded-drawing': ['explodedDrawing', 'win32', 'msedge'],
  'windows-chrome-offline-definition-pool': ['definitionPool', 'win32', 'chrome'],
  'windows-edge-offline-definition-pool': ['definitionPool', 'win32', 'msedge'],
  'windows-chrome-offline-import-lifecycle': ['importLifecycle', 'win32', 'chrome'],
  'windows-edge-offline-import-lifecycle': ['importLifecycle', 'win32', 'msedge'],
  'windows-chrome-offline-lightweight': ['lightweight', 'win32', 'chrome'],
  'windows-edge-offline-lightweight': ['lightweight', 'win32', 'msedge'],
  'linux-offline-mesh-ui': ['meshUi', 'linux'],
  'windows-chrome-offline-mesh-ui': ['meshUi', 'win32', 'chrome'],
  'windows-edge-offline-mesh-ui': ['meshUi', 'win32', 'msedge'],
  'linux-offline-bom-ui': ['bomUi', 'linux'],
  'windows-chrome-offline-bom-ui': ['bomUi', 'win32', 'chrome'],
  'windows-edge-offline-bom-ui': ['bomUi', 'win32', 'msedge'],
  'windows-chrome-offline': ['browser', 'win32', 'chrome'],
  'windows-edge-offline': ['browser', 'win32', 'msedge'],
  'linux-offline-drawing-output': ['output', 'linux'],
  'chrome-offline-drawing-output': ['output', 'win32', 'chrome'],
  'edge-offline-drawing-output': ['output', 'win32', 'msedge'],
  'linux-offline-surfaces': ['surfaces', 'linux'],
  'windows-chrome-offline-surfaces': ['surfaces', 'win32', 'chrome'],
  'windows-edge-offline-surfaces': ['surfaces', 'win32', 'msedge'],
  'linux-offline-surface-ui': ['surfaceUi', 'linux'],
  'windows-chrome-offline-surface-ui': ['surfaceUi', 'win32', 'chrome'],
  'windows-edge-offline-surface-ui': ['surfaceUi', 'win32', 'msedge'],
  'linux-offline-sheetmetal-ui': ['sheetmetalUi', 'linux'],
  'windows-chrome-offline-sheetmetal-ui': ['sheetmetalUi', 'win32', 'chrome'],
  'windows-edge-offline-sheetmetal-ui': ['sheetmetalUi', 'win32', 'msedge'],
  'linux-offline-brep': ['brep', 'linux'],
  'windows-chrome-offline-brep': ['brep', 'win32', 'chrome'],
  'windows-edge-offline-brep': ['brep', 'win32', 'msedge'],
};
for (const [suffix, kind] of [['measurement', 'measurement'], ['topology', 'topology'], ['cylinder-radius', 'cylinderRadius'], ['planar-face', 'planarFace'], ['external-holes', 'externalHoles'], ['step-xcaf', 'stepXcaf'],
  ['g7-automation', 'g7Automation'], ['equipment-1000', 'equipment1000'], ['equipment-10000', 'equipment10000'],
  ['travel', 'travel'], ['library', 'library'],
  ['sketch', 'sketch'], ['sketch-extend', 'sketchExtend'], ['spline', 'spline'], ['ellipse', 'ellipse'],
  ['frame', 'frame'], ['tube-frame', 'tubeFrame'], ['mechanical', 'mechanical'], ['drawing-t12', 'drawingT12'], ['iges', 'iges']]) {
  contracts['windows-chrome-offline-' + suffix] = [kind, 'win32', 'chrome'];
  contracts['windows-edge-offline-' + suffix] = [kind, 'win32', 'msedge'];
}

async function verifierErrors(root, report, file, dependencies = []) {
  const expected = digest(await readFile(path.join(root, file)));
  const errors = report.verifier?.sha256 === expected ? [] : ['Report verifier does not match the current test source'];
  for (const dependency of dependencies) {
    const entries = report.verifier?.dependencies?.filter(entry => entry.path === dependency) ?? [];
    if (entries.length !== 1 || entries[0].sha256 !== digest(await readFile(path.join(root, dependency)))) {
      errors.push('Report verifier dependency does not match the current source: ' + dependency);
    }
  }
  return errors;
}

export async function equipmentOutputArtifactErrors(root, report, directory) {
  const errors = [];
  try {
    const inspection = report.checks?.drawingAndBom?.outputInspection;
    const safeFile = name => {
      if (typeof name !== 'string' || !/^[a-zA-Z0-9_.-]+$/.test(name) || name === '.' || name === '..') throw new Error('Output artifact needs a local filename');
      return path.join(directory, name);
    };
    const actual = await readEvidence(root, safeFile(inspection?.file));
    if (actual.sha256 !== inspection.sha256 || JSON.stringify(actual.report) !== JSON.stringify(inspection.result)) throw new Error('Equipment output inspection file was replaced');
    errors.push(...await verifierErrors(root, actual.report, 'scripts/formcad-inspect-equipment-output.py'));
    for (const key of ['svg', 'csv', 'native', 'projection']) {
      const file = actual.report[key];
      const bytes = await readFile(evidencePath(root, safeFile(file?.file)));
      if (bytes.length !== file.bytes || digest(bytes) !== file.sha256) throw new Error('Equipment actual ' + key + ' bytes differ from the independently inspected download');
    }
  } catch (error) { errors.push(error.message); }
  return errors;
}

async function cleanDrawingPair(root, directory, stem, check) {
  const dxf = check?.dxf;
  if (!dxf || dxf.pdfComparison?.pdfSha256 !== check.sha256
      || !Array.isArray(dxf.audit?.errors) || dxf.audit.errors.length
      || !Array.isArray(dxf.audit?.fixes) || dxf.audit.fixes.length) return false;
  const hashFile = async extension => digest(await readFile(evidencePath(root, path.join(directory, stem + extension))));
  return await hashFile('.pdf') === check.sha256 && await hashFile('.dxf') === dxf.sha256;
}

async function fabricationErrors(root, directory, kind, report) {
  const c = report.checks ?? {};
  const read = name => readFile(evidencePath(root, path.join(directory, name)));
  const matches = async (file, hash) => digest(await read(file)) === hash;
  const near = (value, expected) => Number.isFinite(value) && Math.abs(value - expected) < 1e-4;
  const errors = [];
  if (kind === 'surfaceUi') {
    const rebuilt = c.surfaceChainRebuild, saved = c.surfaceChainRoundTrip;
    if (c.sew?.geometry?.solidCount !== 0 || c.sew?.geometry?.volume !== null
        || c.sew.geometry.closed !== true || !near(c.solidify?.geometry?.volume, 3000 * Math.PI)
        || !near(rebuilt?.sweepAreaMm2, 900 * Math.PI) || !near(rebuilt?.sewnAreaMm2, 1100 * Math.PI)
        || !near(rebuilt?.solidVolumeMm3, 4500 * Math.PI) || !near(saved?.volumeMm3, 4500 * Math.PI)
        || saved.surfaceBodies !== 4 || saved.solidBodies !== 1 || saved.canonicalDocumentEqual !== true
        || !await matches('surface-shell-solid.mcad', saved.projectSha256)) {
      errors.push('Surface shell, solid conversion or saved 45 mm rebuild is inconsistent');
    }
  } else if (kind === 'sheetmetalUi') {
    const angle = 2 * Math.PI / 3, allowance = angle * (2 + 0.4);
    if (c.noBase?.refused !== true || c.noBase?.documentPreserved !== true
        || !near(c.baseFlange?.volumeMm3, 6000) || !near(c.angle45?.exactVolumeMm3, 8000 + 250 * Math.PI / 4)
        || !near(c.editAngle?.volumeMm3, 8000 + 250 * angle) || c.invalidAngle?.documentPreserved !== true
        || c.invalidAngle?.rejected !== 180 || !near(c.flatPattern?.neutralAllowanceMm, allowance)
        || !near(c.flatPattern?.volumeMm3, 8000 + 100 * allowance)
        || c.dxfBendLines?.count !== 1 || !near(c.dxfBendLines.centerYMm, -allowance / 2)
        || c.projectRoundTrip?.canonicalDocumentEqual !== true || c.projectRoundTrip.degrees !== 120
        || !await matches('angle120-flat.dxf', c.dxfBendLines.sha256)
        || !await matches('angle120.mcad', c.projectRoundTrip.sha256)) {
      errors.push('Sheet-metal bend, developed length, DXF or saved project is inconsistent');
    }
  } else {
    const area = kind === 'tubeFrame' ? 304 : 1096;
    const rows = [['bottom', 1, 900, 45, 45], ['right', 1, 700, 45, 45],
      ['top', 1, 900, 45, 45], ['left', 1, 700, 45, 45]];
    for (const [stage, width, height] of [['importedFrame', 800, 600], ['frame_width', 900, 600],
      ['frame_height', 900, 700], ['freshContextReopen', 900, 700]]) {
      const bodies = c[stage]?.bodies;
      if (bodies?.length !== 4 || !bodies.every(({ geometry: g, lastValid, error }, index) =>
        !lastValid && !error && g?.brepValid === true && g.solidCount === 1
        && near(g.volume, area * ((index % 2 ? height : width) - 40)))) {
        errors.push('Invalid frame members at ' + stage);
      }
    }
    const inspection = JSON.parse(await read('cut-list.json'));
    if (report.profile?.area !== area || inspection.ok !== true || inspection.pdf?.sha256 !== c.actualPdfDownload?.sha256
        || JSON.stringify(c.actualPdfDownload?.rows) !== JSON.stringify(rows)
        || !await matches('frame-ui.pdf', c.actualPdfDownload.sha256)
        || !await matches('frame-ui.mcad', c.freshContextReopen?.projectSha256)) {
      errors.push('Frame profile, cut schedule PDF or reopened project is inconsistent');
    }
  }
  return errors;
}

async function offlineErrors(root, report, kind, htmlSha256, platform, channel, directory) {
  const contract = kinds[kind];
  const errors = await verifierErrors(root, report, contract.verifier, contract.dependencies);
  if (report.schema !== contract.schema) errors.push('Wrong report schema');
  if (report.ok !== true || report.failure || report.error) errors.push('Report did not pass');
  if ((report.html?.sha256 ?? report.htmlSha256) !== htmlSha256) errors.push('Report HTML does not match the release artifact');
  const env = report.environment ?? {};
  if (platform && env.platform !== platform) errors.push('Wrong operating system');
  if (!['linux', 'win32'].includes(env.platform)) errors.push('Operating system evidence is absent');
  if (channel && env.browserChannel !== channel) errors.push('Wrong browser channel');
  if (typeof (env.browser ?? env.browserVersion) !== 'string' || !(env.browser ?? env.browserVersion)) errors.push('Browser version is absent');
  if (typeof env.browserExecutable !== 'string' || !env.browserExecutable) errors.push('Browser executable is absent');
  if (typeof env.userAgent !== 'string' || !env.userAgent) errors.push('Browser user agent is absent');
  if (env.protocol !== 'file:' || env.freshContext !== true || (env.offline !== true && env.browserContextOffline !== true)) errors.push('Fresh file:// offline execution was not recorded');
  const errorFields = ['browser', 'output', 'drawingT12'].includes(kind) ? ['pageErrors', 'consoleErrors', 'networkRequests'] : ['errors', 'networkRequests'];
  for (const field of errorFields) if (!Array.isArray(report[field]) || report[field].length !== 0) errors.push(field + ' must be an empty array');
  for (const check of contract.checks) if (!isObject(report.checks?.[check])) errors.push('Missing check: ' + check);
  if (kind === 'library') {
    const reopened = report.checks?.freshReopen;
    const families = ['aluminum-extrusion', 'linear-rail', 'pneumatic-cylinder', 'motor', 'bearing', 'ballscrew', 'sensor', 'leveling-foot'];
    if (report.checks?.invalidInput?.preserved !== true || reopened?.count !== families.length
        || !Array.isArray(report.inserted) || report.inserted.length !== families.length
        || families.some(family => !report.inserted.some(item => item.family === family && item.frames?.length >= 6
          && Number.isFinite(item.volume) && item.volume > 0 && Number.isFinite(item.expected)
          && Math.abs(item.volume - item.expected) < Math.max(1e-5, item.expected * 1e-8)))) {
      errors.push('Equipment insertion, dimensional rebuild or mounting datum evidence is incomplete');
    }
    if (digest(await readFile(path.join(directory, 'library.mcad'))) !== reopened?.sha256) errors.push('Equipment project download changed');
  }
  if (kind === 'travel') {
    const { slider, pointerDrag, fourBar, unreachableLoop } = report.checks ?? {};
    const cases = [[0, 'interference', 768, 0], [4, 'interference', 384, 0], [8, 'contact', 0, 0], [12, 'clearance', 0, 4]];
    if (slider?.preserved !== true || slider.slider?.length !== cases.length || cases.some(([offset, state, volume, gap], i) => {
      const point = slider.slider[i];
      return point?.offset !== offset || point.state !== state || point.volume !== volume || point.clearance !== gap || point.dof !== 1;
    })) errors.push('Missing exact interference, contact or clearance along travel');
    if (pointerDrag?.fixedPreserved !== true || pointerDrag.applied !== 4 || pointerDrag.refused !== -3
        || fourBar?.preserved !== true || fourBar.independentlyCheckedPoses !== true || fourBar.samples?.length !== 5
        || !fourBar.samples.every(p => p.dof === 1 && p.rank === 17 && Number.isFinite(p.clearance))
        || unreachableLoop?.preserved !== true || !unreachableLoop.unreachable?.includes('Sample 3')) {
      errors.push('Constrained drag or closed-chain inspection is incomplete');
    }
  }
  if (kind === 'browser') {
    const backup = report.checks?.projectBackup;
    try {
      const original = await readFile(evidencePath(root, path.join(directory, 'offline-roundtrip.mcad')));
      const copy = await readFile(evidencePath(root, path.join(directory, 'offline-backup.mcad')));
      if (!original.equals(copy) || digest(copy) !== backup?.sha256 || backup?.originalUnchanged !== true
          || backup?.freshContextReopen !== true || backup?.exactGeometryPreserved !== true) {
        errors.push('Project backup differs from the saved project or lacks a fresh exact reopen');
      }
    } catch (error) { errors.push('Project backup evidence unavailable: ' + error.message); }
  }
  if (kind === 'subassemblyEdit') {
    const c = report.checks ?? {}, near = (actual, expected) => Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-7;
    const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
    for (const [key, bodyCount, volume, spareVolume, count, base, moving] of [
      ['initial', 6, 8576, 1344, 2, 2, 4], ['nestedLeafEntry', 3, 4288, 1344, 1, 1, 2],
      ['sharedVisibility', 6, 8576, 1344, 2, 2, 4], ['replacement', 3, 4544, 1600, 1, 2, 1],
      ['returnedRoot', 6, 9088, 1600, 2, 4, 2], ['freshContextReopen', 6, 9088, 1600, 2, 4, 2],
    ]) {
      const item = c[key];
      if (item?.exactBodies !== bodyCount || !near(item?.totalVolume, volume)
        || !Array.isArray(item?.spareVolumes) || item.spareVolumes.length !== count || item.spareVolumes.some(value => !near(value, spareVolume))
        || JSON.stringify(item?.bom) !== JSON.stringify([{ partNumber: 'BASE-20', quantity: base }, { partNumber: 'MOV-12', quantity: moving }])
        || item?.stableIdsAndPlacements !== true || item?.unchangedPartDefinitions !== true || item?.unchangedMates !== true || item?.mateCount !== 3) {
        errors.push('Nested shared assembly requires exact physical results, unchanged identities/mates and independently counted BOM: ' + key);
      }
    }
    if (c.nestedLeafEntry?.pathDepth !== 3 || c.nestedLeafEntry?.sharedScopeVisible !== true
      || c.nestedLeafEntry?.selectedOwner !== SUBASSEMBLY_IDS.leaf || c.nestedLeafEntry?.documentPreservedExceptActiveDefinition !== true
      || c.sharedVisibility?.hiddenInstances !== 2 || c.treeSubassemblyNavigation?.levelsOpened !== 2
      || c.treeSubassemblyNavigation?.originalRootRetained !== true || c.treeSubassemblyNavigation?.visibleBodies !== 3
      || c.treeSubassemblyNavigation?.staleSelectionCleared !== true || c.returnedRoot?.staleSelectionCleared !== true
      || c.replacement?.cancelledDraftPreservedDocument !== true || c.undoRedo?.restoredOriginalSpareVolume !== 1344
      || c.undoRedo?.restoredReplacementSpareVolume !== 1600 || c.undoRedo?.noLostMates !== true
      || c.freshContextReopen?.noStaleNavigationState !== true) {
      errors.push('Nested editing requires visible containing/shared definition navigation, linked visibility, real cancellation and Undo/Redo.');
    }
    try {
      const file = c.freshContextReopen?.file;
      if (file?.filename !== 'nested-replacement.mcad' || !hash(file.sha256) || !hash(c.freshContextReopen?.canonicalHash)) throw new Error('Missing actual saved project');
      const bytes = await readFile(evidencePath(root, path.join(directory, file.filename)));
      if (bytes.length !== file.bytes || digest(bytes) !== file.sha256) throw new Error('Saved bytes differ');
      const saved = JSON.parse(bytes.toString('utf8'));
      const source = JSON.parse(await readFile(path.join(root, 'tests/assembly-runtime/two-part-constrained.partmode.json'), 'utf8'));
      const expected = createSubassemblyEditProject(source);
      expected.assemblyDefinitions.find(assembly => assembly.id === SUBASSEMBLY_IDS.leaf).occurrences
        .find(occurrence => occurrence.id === SUBASSEMBLY_IDS.spare).definition = { kind: 'part', partId: 'part-base-block' };
      if (studioV5CanonicalHash(saved) !== c.freshContextReopen.canonicalHash
        || studioV5CanonicalHash(saved) !== studioV5CanonicalHash(expected)) throw new Error('Saved hierarchy contains changes beyond the intended shared spare replacement');
    } catch (error) { errors.push('Nested assembly saved artifact unavailable: ' + error.message); }
  }
  if (kind === 'sketchExtend') {
    const checks = report.checks ?? {}, near = (actual, expected) => Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-6;
    const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
    const sameHash = (a, b) => hash(a) && a === b;
    const endpoint = (sketch, id, at) => {
      const point = sketch?.entities?.find(entity => entity.id === id);
      return point?.kind === 'point' && point.at?.length === 2 && at.every((value, index) => near(point.at[index], value));
    };
    const extendedSketch = (sketch, scope) => {
      const line = scope === 'line', curveId = line ? 'extend-line' : 'extend-arc';
      const curve = sketch?.entities?.find(entity => entity.id === curveId);
      const reference = sketch?.constraints?.find(constraint => constraint.id === (line ? 'length-reference' : 'radius-reference'));
      const attachment = sketch?.constraints?.find(constraint => constraint.id === 'constraint-extend-coincident-1');
      return Array.isArray(sketch?.entities) && sketch.entities.length === (line ? 9 : 6)
        && Array.isArray(sketch.constraints) && sketch.constraints.length === (line ? 3 : 2)
        && curve?.kind === (line ? 'line' : 'arc') && curve.a === 'a' && curve.b === 'end'
        && endpoint(sketch, 'end', line ? [10, 0] : [20, 0]) && endpoint(sketch, 'a', line ? [0, 0] : [40, 0])
        && endpoint(sketch, 'corner', line ? [10, 0] : [20, 0])
        && (line ? sketch.constraints.some(constraint => constraint.id === 'keep-horizontal' && constraint.kind === 'horizontal' && constraint.line === curveId)
          && endpoint(sketch, 'top-right', [10, 8]) && endpoint(sketch, 'top-left', [0, 8])
          : curve.center === 'center' && curve.ccw === true && endpoint(sketch, 'center', [30, 0]))
        && reference?.kind === (line ? 'length' : 'radius') && reference.driving === false && reference.value === undefined
        && reference[line ? 'line' : 'circle'] === curveId
        && attachment?.kind === 'coincident' && attachment.a === 'end' && attachment.b === 'corner';
    };
    const human = checks.humanAuthoredConstruction;
    const humanSketch = sketch => {
      const guide = sketch?.entities?.find(entity => entity.id === human?.guide?.entityId), line = sketch?.entities?.find(entity => entity.id === human?.line?.entityId);
      return guide?.kind === 'line' && guide.construction === true && guide.a === human.guide.a && guide.b === human.guide.b
        && line?.kind === 'line' && !line.construction && line.a === human.line.a && line.b === human.line.b
        && endpoint(sketch, guide.a, [10, -4]) && endpoint(sketch, guide.b, [10, 12])
        && endpoint(sketch, line.a, [0, 0]) && endpoint(sketch, line.b, [10, 0])
        && sketch.entities.filter(entity => entity.kind === 'line' && entity.construction).length === 1
        && sketch.entities.filter(entity => entity.kind === 'line' && !entity.construction).length === 4
        && sketch.constraints?.some(constraint => constraint.kind === 'pointOnLine' && constraint.point === line.b && constraint.line === guide.id);
    };
    const humanGeometry = human?.body?.geometry;
    if (human?.emptyStart?.sketches !== 0 || human?.emptyStart?.features !== 0 || human?.emptyStart?.bodies !== 0
      || human?.guide?.construction !== true || JSON.stringify(human?.guide?.start) !== '[10,-4]' || JSON.stringify(human?.guide?.end) !== '[10,12]'
      || JSON.stringify(human?.line?.before) !== '[6,0]' || JSON.stringify(human?.line?.after) !== '[10,0]'
      || human?.sourceIdsAndConstraintsPreserved !== true || human?.guideUnchanged !== true || !humanSketch(human?.constrained)
      || human?.closedPathCompatibility?.lines !== 4 || human?.closedPathCompatibility?.points !== 4 || human?.closedPathCompatibility?.cancelledDraftPreservedDocument !== true
      || !sameHash(human?.canonicalHash, human?.reopenedHash) || !hash(human?.projectSha256)
      || humanGeometry?.valid !== true || humanGeometry?.brepValid !== true || humanGeometry?.solidCount !== 1 || human?.body?.error || human?.body?.lastValid
      || !near(humanGeometry?.volume, 320) || !near(humanGeometry?.surfaceArea, 304)
      || JSON.stringify(humanGeometry?.bounds) !== '[[0,0,0],[10,8,4]]') {
      errors.push('Sketch Extend requires real empty-project construction/open-line authoring, preserved references, closed-profile compatibility and an exact solid excluding the guide.');
    }
    const picked = checks.uniqueAndFiniteSelection, refusal = checks.drivingDimensionRefused;
    if (checks.bilingualTool?.english !== 'Extend' || checks.bilingualTool?.traditionalChinese !== '延伸' || checks.bilingualTool?.visible !== true
      || picked?.draftUnchanged !== true || !/overlapping endpoints.*ambiguous/i.test(picked?.endpointMessage || '')
      || !/overlapping boundaries.*ambiguous/i.test(picked?.boundaryMessage || '') || !/No forward intersection/i.test(picked?.finiteMessage || '')
      || !sameHash(picked?.activeDocumentHash, picked?.beforeDocumentHash)
      || !sameHash(refusal?.beforeDraftSha256, refusal?.afterDraftSha256) || refusal?.activeDocumentUnchanged !== true
      || refusal?.constraint?.kind !== 'length' || refusal?.constraint?.line !== 'extend-line' || refusal?.constraint?.value !== 6
      || refusal?.constraint?.driving === false || !/constraint/i.test(refusal?.message || '')) {
      errors.push('Sketch Extend must visibly refuse ambiguous picks, finite-boundary misses and driving dimensions without mutating the draft or document.');
    }
    for (const scope of ['line', 'arc']) {
      const check = checks[scope + 'Extension'];
      if (!extendedSketch(check?.constrained, scope) || check?.status !== 'ok' || check?.dof !== 0
        || check?.sourceEntityId !== (scope === 'line' ? 'extend-line' : 'extend-arc') || check?.sourcePointId !== 'end'
        || JSON.stringify(check.endpoint) !== JSON.stringify(scope === 'line' ? [10, 0] : [20, 0])) {
        errors.push('Sketch Extend must retain authored curve/point identity, reference dimensions and closed coincidence topology: ' + scope);
      }
    }
    const undo = checks.undoRedo, reopen = checks.freshContextReopen;
    if (!sameHash(undo?.beforeHash, undo?.undoHash) || !sameHash(undo?.extendedHash, undo?.redoHash)
      || undo.beforeHash === undo.extendedHash || undo.extendedHash !== checks.lineExtension?.documentHash
      || !sameHash(reopen?.beforeHash, reopen?.afterHash) || reopen?.exactGeometryUnchanged !== true
      || JSON.stringify(reopen?.lineEndpoint) !== '[10,0]' || JSON.stringify(reopen?.arcEndpoint) !== '[20,0]') {
      errors.push('Sketch Extend must survive real Undo/Redo and a fresh-context project reopen.');
    }
    const exact = checks.exactExtrusions;
    if (!Array.isArray(exact?.bodies) || exact.bodies.length !== 2 || !Array.isArray(exact?.named) || exact.named.length !== 2) {
      errors.push('Sketch Extend requires two exact extruded solids with named topology.');
    } else {
      for (const [index, volume, area, bounds] of [[0, 320, 304, [[0, 0, 0], [10, 8, 4]]], [1, 200 * Math.PI, 140 * Math.PI + 80, [[20, 0, 0], [40, 10, 4]]]]) {
        const body = exact.bodies[index], geometry = body?.geometry, named = exact.named.find(entry => entry.bodyId === body?.bodyId);
        if (geometry?.valid !== true || geometry?.brepValid !== true || geometry?.solidCount !== 1 || body?.error || body?.lastValid
          || !near(geometry.volume, volume) || !near(geometry.surfaceArea, area)
          || !Array.isArray(geometry.bounds) || geometry.bounds.length !== 2
          || bounds.some((row, i) => !Array.isArray(geometry.bounds[i]) || row.some((value, j) => !near(geometry.bounds[i][j], value)))
          || ['face', 'edge', 'vertex'].some(kind => !(geometry[kind + 'Count'] > 0) || named?.counts?.[kind] !== geometry[kind + 'Count'])) {
          errors.push('Sketch Extend exact analytic rectangle/semicircle geometry or complete persistent topology is absent: ' + index);
        }
      }
    }
    if (!Array.isArray(report.downloads) || report.downloads.length !== 2
      || new Set(report.downloads.map(artifact => artifact.filename)).size !== 2
      || !['extended-profiles.mcad', 'authored-construction.mcad'].every(name => report.downloads.some(artifact => artifact.filename === name))) {
      errors.push('Sketch Extend requires both actual saved MCAD artifacts, including the project authored from empty.');
    }
    for (const artifact of report.downloads || []) {
      try {
        if (artifact.filename === 'authored-construction.mcad') {
          if (!hash(artifact.sha256) || artifact.sha256 !== human?.projectSha256) throw new Error('Invalid human-authored project artifact');
          const bytes = await readFile(evidencePath(root, path.join(directory, artifact.filename)));
          if (bytes.length !== artifact.bytes || digest(bytes) !== artifact.sha256) throw new Error('Actual human-authored bytes differ');
          const saved = JSON.parse(bytes.toString('utf8')), part = saved.partDefinitions?.find(entry => entry.id === saved.rootDocument?.partId);
          const feature = part?.features?.[0];
          if (studioV5CanonicalHash(saved) !== human.reopenedHash || part?.sketches?.length !== 1
            || part.sketches[0].id !== human.sketchId || !humanSketch(part.sketches[0].constrained)
            || part?.features?.length !== 1 || feature?.type !== 'extrude' || feature.suppressed || ![4, '4'].includes(feature.h)
            || feature.sketchId !== human.sketchId || feature.resultPolicy?.kind !== 'new-body'
            || feature.createdBodyId !== human?.body?.bodyId) throw new Error('Saved human-authored line/guide or exact extrusion differs');
          continue;
        }
        if (artifact.filename !== 'extended-profiles.mcad' || !hash(artifact.sha256) || artifact.sha256 !== reopen?.projectSha256) throw new Error('Invalid project artifact');
        const bytes = await readFile(evidencePath(root, path.join(directory, artifact.filename)));
        if (bytes.length !== artifact.bytes || digest(bytes) !== artifact.sha256) throw new Error('Actual saved bytes differ');
        const saved = JSON.parse(bytes.toString('utf8')), part = saved.partDefinitions?.find(entry => entry.id === saved.rootDocument?.partId);
        if (studioV5CanonicalHash(saved) !== reopen?.afterHash || !extendedSketch(part?.sketches?.find(sketch => sketch.id === 'line-profile')?.constrained, 'line')
          || !extendedSketch(part?.sketches?.find(sketch => sketch.id === 'arc-profile')?.constrained, 'arc')) throw new Error('Saved project lost the extended topology or constraints');
        if (part?.features?.length !== 2 || ['line-profile', 'arc-profile'].some(sketchId => {
          const feature = part.features.find(entry => entry.sketchId === sketchId);
          return feature?.type !== 'extrude' || feature.suppressed || ![4, '4'].includes(feature.h) || feature.resultPolicy?.kind !== 'new-body'
            || feature.plane?.kind !== 'base' || feature.plane?.plane !== 'XY'
            || !exact?.bodies?.some(body => body.bodyId === feature.createdBodyId);
        })) throw new Error('Saved project does not contain the two actually measured 4 mm extrusions');
      } catch (error) { errors.push('Sketch Extend project unavailable: ' + error.message); }
    }
  }
  if (kind === 'status') {
    const checks = report.checks ?? {}, selection = checks.selectionCount, file = checks.projectFileDirty;
    const isFile = (value, state, dirty) => value?.state === state && value?.dirty === String(dirty) && typeof value?.text === 'string' && value.text.length > 0;
    if (selection?.actualTreeClick !== true || selection?.actualCanvasClear !== true || selection?.documentUnchanged !== true
      || selection?.selected?.count !== '1' || selection?.cleared?.count !== '0') {
      errors.push('Status selection count must follow actual tree selection and canvas clearing without changing the document.');
    }
    if (!isFile(file?.opened, 'opened', false) || !isFile(file?.changed, 'unsaved', true)
      || !isFile(file?.undone, 'opened', false) || !isFile(file?.redone, 'unsaved', true)
      || !isFile(file?.downloaded, 'downloaded', false) || !isFile(file?.subsequentEdit, 'unsaved', true)
      || file?.recoveryCannotMarkFileSaved !== true || !/^[a-f0-9]{64}$/.test(file?.openedCanonicalHash || '')
      || !/^[a-f0-9]{64}$/.test(file?.savedCanonicalHash || '') || file.openedCanonicalHash === file.savedCanonicalHash
      || !/^[a-f0-9]{64}$/.test(file?.savedSha256 || '')
      || checks.freshContextReopen?.newContext !== true || checks.freshContextReopen?.canonicalHash !== file?.savedCanonicalHash
      || checks.freshContextReopen?.savedSha256 !== file?.savedSha256 || !isFile(checks.freshContextReopen?.file, 'opened', false)) {
      errors.push('Status must distinguish an opened file, browser recovery, dirty edits, an actual project download, Undo/Redo and fresh reopen.');
    }
    const constraints = checks.constraintsAndFailures;
    for (const [key, state, dof] of [['fixed', 'fully-constrained', '0'], ['floating', 'under-constrained', '6'], ['coupled', 'under-constrained', '6']]) {
      if (constraints?.[key]?.state !== state || constraints?.[key]?.dof !== dof || constraints?.[key]?.conflicts !== '0') {
        errors.push('Status must display independent system degrees of freedom: ' + key);
      }
    }
    if (constraints?.coupled?.occurrenceMobilitySum !== 12 || constraints?.conflict?.state !== 'conflict'
      || constraints?.conflict?.conflicts !== '1' || constraints?.kernelFailure?.state !== 'failed'
      || JSON.stringify([...(constraints?.conflictSet || [])].sort()) !== JSON.stringify(['mate-corner-x', 'status-conflicting-distance'])
      || constraints?.part?.state !== 'none' || constraints?.part?.dof !== undefined || constraints?.part?.conflicts !== undefined
      || constraints?.finalKernel?.state !== 'idle') {
      errors.push('Status must show the real mate conflict and kernel failure, clear stale constraints for a Part, and recover to idle.');
    }
    const english = checks.bilingual?.english, chinese = checks.bilingual?.traditionalChinese;
    if (!/selected/.test(english?.selection || '') || !/Unsaved/.test(english?.file || '') || !/DOF/.test(english?.constraints || '')
      || !/已選取/.test(chinese?.selection || '') || !/未儲存/.test(chinese?.file || '') || !/自由度/.test(chinese?.constraints || '')) {
      errors.push('Status must update in English and Traditional Chinese.');
    }
    const progress = (report.progress || []).filter(entry => entry.state === 'working' && entry.projectId?.startsWith('status-'));
    const completed = progress.filter(entry => Number(entry.completed) > 0);
    if (!Array.isArray(report.progress) || !progress.length || checks.actualKernelProgress?.observedStates !== progress.length
      || !completed.length || checks.actualKernelProgress?.finalIdle !== true
      || JSON.stringify(checks.actualKernelProgress?.actualCompletedProgress) !== JSON.stringify(completed)
      || progress.some(entry => !entry.phase || !entry.text || entry.text !== entry.sourceText
        || !Number.isFinite(Number(entry.completed)) || !Number.isFinite(Number(entry.total))
        || Number(entry.completed) < 0 || Number(entry.total) < Number(entry.completed))) {
      errors.push('Status requires actual kernel phase and completed/total progress observations, not an asserted pass flag.');
    }
    if (!Array.isArray(report.downloads) || report.downloads.length !== 1) errors.push('Status requires one actual saved project download.');
    for (const artifact of report.downloads || []) {
      try {
        if (artifact.path !== 'saved-status-project.mcad' || artifact.sha256 !== file?.savedSha256) throw new Error('Invalid saved project artifact');
        const bytes = await readFile(evidencePath(root, path.join(directory, artifact.path)));
        if (bytes.length !== artifact.bytes || digest(bytes) !== artifact.sha256) throw new Error('Actual artifact bytes differ');
        const saved = JSON.parse(bytes.toString('utf8'));
        if (saved.units !== 'in' || studioV5CanonicalHash(saved) !== file?.savedCanonicalHash) throw new Error('Saved project differs from the status receipt');
      } catch (error) { errors.push('Status saved project unavailable: ' + error.message); }
    }
  }
  if (kind === 'projectUnits') {
    const checks = report.checks ?? {};
    const near = (actual, expected, tolerance = 1e-6) => Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
    for (const [scope, volume, area, bodyVolumes] of [['part', 1600, 880, [1600]], ['assembly', 2944, 1632, [1600, 1344]]]) {
      const check = checks[scope], properties = check?.exactProperties;
      const exports = (report.exports || []).filter(item => item.scope === scope);
      if (check?.canonicalOnlyUnitsChanged !== true || check?.physicalGeometryUnchanged !== true
        || check?.densityMassAndBomUnchanged !== true || check?.undoRedo !== true || check?.freshContextReopen !== true
        || !near(properties?.volumeMm3, volume) || !near(properties?.surfaceAreaMm2, area)
        || !near(properties?.massKg, volume * 7850e-9, 1e-10)
        || check?.originalReadouts?.length !== 'Unit length: 8.000 mm' || check?.inchReadouts?.length !== 'Unit length: 0.314961 in'
        || !Array.isArray(check?.physicalBodies) || check.physicalBodies.length !== bodyVolumes.length
        || check.physicalBodies.some((body, index) => body.error || body.lastValid || body.geometry?.valid !== true
          || body.geometry?.brepValid !== true || !near(body.geometry?.volume, bodyVolumes[index]))
        || !/^[a-f0-9]{64}$/.test(check?.savedSha256 || '') || !/^[a-f0-9]{64}$/.test(check?.stepSha256 || '')
        || exports.length !== 1 || exports[0]?.sha256 !== check?.stepSha256
        || !(report.downloads || []).some(item => item.path === scope + '-inches.mcad' && item.sha256 === check?.savedSha256)
        || !(report.downloads || []).some(item => item.path === scope + '-inches.step' && item.sha256 === check?.stepSha256)) {
        errors.push('Unit readouts must preserve canonical geometry, density, mass and BOM through Undo/Redo and fresh reopen: ' + scope);
      }
    }
    if (checks.unknownUnitsRejected?.documentUnchanged !== true || !/units must be mm or in/i.test(checks.unknownUnitsRejected?.diagnostic || '')) {
      errors.push('Unknown project units must be explicitly rejected without changing the current project.');
    }
    for (const artifact of report.downloads || []) {
      try {
        if (!/^[a-zA-Z0-9_.-]+$/.test(artifact.path || '')) throw new Error('Invalid local artifact name');
        const bytes = await readFile(evidencePath(root, path.join(directory, artifact.path)));
        if (bytes.length !== artifact.bytes || digest(bytes) !== artifact.sha256) throw new Error('Actual artifact bytes differ');
        if (artifact.path.endsWith('.step') && !/SI_UNIT\(\.MILLI\.,\.METRE\.\)/.test(bytes.toString('utf8'))) throw new Error('Physical STEP units are not millimetres');
        if (artifact.path.endsWith('.mcad') && JSON.parse(bytes.toString('utf8')).units !== 'in') throw new Error('Saved preferred units differ');
      } catch (error) { errors.push('Project unit artifact unavailable: ' + error.message); }
    }
  }
  if (kind === 'modelTree') {
    const checks = report.checks ?? {};
    const framed = checks.firstOpenFraming, camera = framed?.camera;
    const finiteArray = (value, count) => Array.isArray(value) && value.length === count && value.every(Number.isFinite);
    const tools = checks.viewportTools;
    const changed = (a, b) => finiteArray(a, 3) && finiteArray(b, 3) && a.some((value, i) => Math.abs(value - b[i]) > 1e-5);
    if (tools?.boxSelected !== 'body-base-block' || tools.filters?.join(',') !== 'component,face,edge,vertex,body'
        || tools.lenses?.join(',') !== 'orthographic,perspective' || !finiteArray(tools.centered, 2)
        || tools.centered.some(n => Math.abs(n) >= 0.01) || !(tools.transparentOpacity > 0 && tools.transparentOpacity < 1)
        || !changed(tools.beforeZoom, tools.afterZoom) || !changed(tools.originalTarget, tools.movedTarget)
        || !Array.isArray(tools.directions) || tools.directions.length !== 4
        || !tools.directions.every(axis => finiteArray(axis, 3))
        || new Set(tools.directions.map(axis => JSON.stringify(axis))).size !== 4) {
      errors.push('Viewport projection, navigation, transparency or selection evidence is incomplete.');
    }
    if (camera?.viewId !== 'fit' || !Array.isArray(camera?.bounds) || camera.bounds.length !== 2
      || !camera.bounds.every(point => finiteArray(point, 3))
      || !finiteArray(camera?.viewMatrix, 16) || !finiteArray(camera?.projectionMatrix, 16)
      || !Array.isArray(framed?.projectedCorners) || framed.projectedCorners.length !== 8
      || !framed.projectedCorners.every(point => finiteArray(point, 3) && point.every(value => Math.abs(value) < 1))) {
      errors.push('Ordinary exact file open must frame all eight real assembly bounds corners without a Fit click.');
    } else {
      const multiply = (matrix, point) => [0, 1, 2, 3].map(row => point.reduce((sum, value, column) => sum + matrix[column * 4 + row] * value, 0));
      let index = 0;
      for (const x of [camera.bounds[0][0], camera.bounds[1][0]]) for (const y of [camera.bounds[0][1], camera.bounds[1][1]]) {
        for (const z of [camera.bounds[0][2], camera.bounds[1][2]]) {
          const clip = multiply(camera.projectionMatrix, multiply(camera.viewMatrix, [x, z, -y, 1]));
          if (!(clip[3] > 0) || clip.slice(0, 3).some((value, axis) => Math.abs(value / clip[3] - framed.projectedCorners[index][axis]) > 1e-9)) {
            errors.push('First-open camera corners do not match the recorded raw bounds and camera matrices.');
          }
          index++;
        }
      }
    }
    const validPose = pose => pose && finiteArray(pose.position, 3) && finiteArray(pose.target, 3) && finiteArray(pose.up, 3)
      && ['perspective', 'orthographic'].includes(pose.projection) && Number.isFinite(pose.zoom) && pose.zoom > 0
      && (pose.projection !== 'orthographic' || Number.isFinite(pose.orthographicHeight) && pose.orthographicHeight > 0);
    const samePose = (left, right) => validPose(left) && validPose(right) && left.projection === right.projection
      && ['position', 'target', 'up', 'zoom', ...(left.projection === 'orthographic' ? ['orthographicHeight'] : [])]
        .every(key => [left[key]].flat().every((value, index) => Math.abs(value - [right[key]].flat()[index]) < 1e-8));
    const manual = checks.manualViewPreserved, saved = checks.savedViewPreserved;
    if (manual?.modeAtInput !== 'rebuilding' || manual.visibilityRoundTrip !== true || manual.canonicalDocumentUnchanged !== true
      || !samePose(manual?.beforeSettlement, manual?.afterSettlement) || !samePose(manual?.beforeSettlement, manual?.afterEdits)
      || saved?.freshContext !== true || saved.viewId !== 'saved:saved-camera-control' || !samePose(saved?.expected, saved?.actual)) {
      errors.push('Exact-open framing must preserve saved orientation, manual navigation during rebuild and later edit framing.');
    }
    const validWindow = sample => sample?.windowed === 'true'
      && Number.isInteger(sample.logicalRows) && sample.logicalRows >= 1090 && sample.logicalRows <= 1100
      && Number.isFinite(sample.viewportHeight) && sample.viewportHeight > 0
      && [28, 44].includes(sample.minimumRowHeight)
      && sample.capacity === Math.ceil(sample.viewportHeight / sample.minimumRowHeight) + 13
      && Number.isInteger(sample.mountedRows) && sample.mountedRows > 0
      && sample.mountedRows <= sample.capacity && sample.mountedRows < sample.logicalRows
      && Number.isFinite(sample.scrollTop) && sample.scrollTop >= 0 && sample.scrollHeight > sample.viewportHeight;
    if (!validWindow(checks.initialWindow) || checks.initialWindow.logicalRows !== 1100
      || checks.initialWindow.analyticVolumeChecks !== 1000 || checks.initialWindow.allAnalyticVolumes !== true
      || checks.initialWindow.absentOffscreenRow !== true) {
      errors.push('Model tree requires 1,000 exact analytic volumes and a bounded real DOM window with absent offscreen rows.');
    }
    const searched = checks.searchCollapsedAndExport;
    if (typeof searched?.bodyId !== 'string' || !searched.bodyId
      || typeof searched?.runtimeOccurrenceId !== 'string' || !searched.runtimeOccurrenceId
      || searched.selectedBodyId !== searched.bodyId || searched.selectedOccurrenceId !== searched.runtimeOccurrenceId
      || searched.collapsedRows !== 1090 || searched.originalExpansionRestored !== true
      || searched.exportChoiceRetainedAcrossUnmount !== true) {
      errors.push('Model tree search must select the exact body and restore collapse and export state across unmount.');
    }
    const keyboard = checks.keyboardAcrossWindows;
    if (!validWindow(keyboard?.atEnd) || !(keyboard.atEnd.scrollTop > keyboard.atEnd.viewportHeight)
      || keyboard.homeAndExpansion !== true || typeof keyboard.lastBodyId !== 'string' || !keyboard.lastBodyId
      || typeof keyboard.previousBodyId !== 'string' || !keyboard.previousBodyId || keyboard.previousBodyId === keyboard.lastBodyId) {
      errors.push('Model tree keyboard navigation across unmounted rows and expansion must be verified.');
    }
    for (const name of ['bomReveal', 'viewportReveal']) {
      if (!validWindow(checks[name]) || typeof checks[name]?.bodyId !== 'string' || !checks[name].bodyId) {
        errors.push('Model tree must reveal the selected offscreen body through actual ' + name + ' interaction.');
      }
    }
    if (typeof checks.bomReveal?.runtimeOccurrenceId !== 'string' || !checks.bomReveal.runtimeOccurrenceId
      || checks.viewportReveal?.bodyId === checks.bomReveal?.bodyId
      || checks.selectionRetainsRows?.sameRow !== true || checks.selectionRetainsRows?.mutations !== 0) {
      errors.push('Model tree selection must preserve exact occurrence identity and already mounted row elements.');
    }
    const unchanged = checks.assemblyDocumentUnchanged;
    if (!/^[a-f0-9]{64}$/.test(unchanged?.beforeHash || '') || unchanged.beforeHash !== unchanged.afterHash) {
      errors.push('Model tree navigation must preserve the canonical assembly document.');
    }
    const partSearch = checks.partFeatureBodySketchDatumSearch;
    if (JSON.stringify(partSearch?.queries) !== JSON.stringify(['Base block extrude', 'Base block solid',
      'Searchable maintenance profile', 'datum-base-x']) || partSearch.emptyAndClear !== true
      || checks.mobilePartSearch?.width !== 390 || checks.mobilePartSearch?.height !== 844
      || checks.mobilePartSearch?.documentUnchanged !== true
      || !(checks.mobilePartSearch?.label?.panelWidth > 300)
      || !(checks.mobilePartSearch?.label?.width >= checks.mobilePartSearch?.label?.panelWidth * 0.6)
      || !(checks.mobilePartSearch?.label?.height > 0 && checks.mobilePartSearch.label.height <= 24)) {
      errors.push('Model tree Part feature, body, sketch, datum and mobile search evidence is incomplete.');
    }
  }
  if (kind === 'explodedDrawing') {
    const checks = report.checks ?? {};
    if (Math.abs(checks.exactExplodedOutput?.widthMm - 144) > 5e-6
      || !Number.isFinite(checks.exactExplodedOutput?.widthMm)
      || checks.exactExplodedOutput?.physicalGeometryUnchanged !== true || checks.exactExplodedOutput?.bomUnchanged !== true
      || Math.abs(checks.upstreamAssociation?.exactDimensionMm - 20.123456789) > 1e-6
      || !Number.isFinite(checks.upstreamAssociation?.exactDimensionMm)
      || checks.deletedReferenceRefused?.noProjection !== true || checks.deletedReferenceRefused?.noDownload !== true
      || checks.deletedReferenceRefused?.documentUnchanged !== true
      || !/^[a-f0-9]{64}$/.test(checks.freshContextReopen?.canonicalFileSha256 || '')
      || Math.abs(checks.explicitAssembledRepair?.widthMm - 44) > 5e-6
      || !Number.isFinite(checks.explicitAssembledRepair?.widthMm)) {
      errors.push('Exploded drawings must move exact projection and associations while preserving physical assembly and rejecting lost poses.');
    }
    if (!Array.isArray(report.downloads) || !report.downloads.some(item => item.name.endsWith('.svg'))
      || !report.downloads.some(item => item.name.endsWith('.pdf')) || !report.downloads.some(item => item.name.endsWith('.mcad'))) {
      errors.push('Actual exploded SVG, PDF and saved-project artifacts are required.');
    }
    for (const artifact of report.downloads || []) {
      try {
        if (!/^[a-zA-Z0-9_.-]+$/.test(artifact.name || '')) throw new Error('Invalid local artifact name');
        const bytes = await readFile(evidencePath(root, path.join(directory, artifact.name)));
        if (bytes.length !== artifact.bytes || digest(bytes) !== artifact.sha256) throw new Error('Actual artifact bytes differ');
      } catch (error) { errors.push('Exploded drawing artifact unavailable: ' + error.message); }
    }
  }
  if (kind === 'definitionPool') {
    const { parentCancellation: cancelled, retry, projectReplacement: replacement, clearUndo } = report.checks ?? {};
    const expectedChildren = Math.min(4, Math.max(1, Math.floor(env.hardwareConcurrency / 2)));
    const observed = cancelled?.observedParentAndChildren;
    if (!(expectedChildren >= 2) || cancelled?.nestedChildren !== expectedChildren
      || !Array.isArray(observed) || observed.length !== expectedChildren + 1
      || new Set(observed?.map(target => target.targetId)).size !== expectedChildren + 1
      || observed?.some(target => !target.targetId || !target.url?.startsWith('blob:'))
      || cancelled?.remainingWorkerTargets !== 0 || !(cancelled?.noLateSettlementMs >= 1500)
      || retry?.exactBodies !== 50 || retry?.allAnalyticVolumes !== true || retry?.remainingWorkerTargets !== 1
      || !retry?.parentTargetId || !/^[a-f0-9]{64}$/.test(retry?.canonicalHash || '')
      || clearUndo?.remainingAfterClear !== 0 || clearUndo.documentRestored !== true || clearUndo.exactBodies !== 5
      || !clearUndo.priorWorker || !clearUndo.undoWorker || clearUndo.priorWorker === clearUndo.undoWorker
      || replacement?.oldParentRemoved !== true || replacement?.newExactBodies !== 5
      || replacement?.remainingWorkerTargets !== 1 || replacement?.allAnalyticVolumes !== true) {
      errors.push('Actual embedded parent/child targets must terminate on cancellation and replacement, with exact retry geometry.');
    }
  }
  if (kind === 'measurement') {
    const checks = report.checks ?? {};
    const expected = ['bounding-box', 'minimum-clearance', 'coordinate', 'point-distance', 'edge-length', 'radius', 'diameter', 'face-angle', 'wall-thickness'].sort();
    const authored = [...new Set((report.authored || []).map(entry => entry.kind))].sort();
    if (JSON.stringify(authored) !== JSON.stringify(expected)
      || checks.invalidFormRefused?.canonicalDocumentPreserved !== true
      || checks.upstreamEdit?.authoredReferencesUnchanged !== true
      || checks.invalidReferenceRefused?.namedReferenceDidNotFallBackToValidSignature !== true
      || checks.invalidReferenceRefused?.result?.valid !== false
      || checks.invalidReferenceRefused?.result?.code !== 'TOPOLOGY_REFERENCE_MISSING'
      || checks.partParameterEdit?.nativePartScopePreserved !== true
      || checks.partSavedRows?.evaluatedThroughVisibleRow !== true
      || checks.partSavedRows?.deletedThroughVisibleRow !== true
      || checks.partSavedRows?.undoRestored !== true
      || checks.assemblyDoubleClick?.enteredOwningPart !== true
      || checks.assemblyDoubleClick?.returnedCanonicalDocumentUnchanged !== true
      || checks.assemblyDoubleClick?.nestedSharedDefinition?.enteredOwningPart !== true
      || checks.assemblyDoubleClick?.nestedSharedDefinition?.sharedDefinitionBannerVisible !== true
      || checks.assemblyDoubleClick?.nestedSharedDefinition?.returnedCanonicalDocumentUnchanged !== true
      || checks.assemblyDoubleClick?.nestedSharedDefinition?.occurrencePath?.length !== 2
      || checks.freshAssemblyReopen?.newBrowserContext !== true
      || checks.freshPartReopen?.newBrowserContext !== true
      || [checks.freshAssemblyReopen, checks.freshPartReopen].some(check => !/^[a-f0-9]{64}$/.test(check?.projectSha256 || ''))) {
      errors.push('Measurement evidence must include all nine visible types, precise upstream updates, reference refusal and fresh part/assembly reopen');
    }
  }
  if (kind === 'topology') {
    const checks = report.checks ?? {};
    if (checks.holeLifecycle?.exactVolumeAndFilletAxisCheckedAtEveryStep !== true
      || checks.freshContextReopen?.newBrowserContext !== true
      || !/^[a-f0-9]{64}$/.test(checks.freshContextReopen?.projectSha256 || '')
      || checks.ambiguityDiagnostic?.code !== 'TOPOLOGY_REFERENCE_AMBIGUOUS'
      || checks.ambiguityDiagnostic?.noPublishedSolid !== true
      || checks.ambiguousPicker?.actualCandidateCount !== 2
      || new Set(checks.ambiguousPicker?.candidateStableIds ?? []).size !== 2
      || checks.ambiguousPicker?.preselectedCount !== '0 picked'
      || checks.ambiguousPicker?.applyWithoutReselect?.rejected !== true
      || checks.ambiguousPicker?.applyWithoutReselect?.documentUnchanged !== true
      || checks.explicitReselect?.genuineCanvasClicks !== 3
      || JSON.stringify(checks.explicitReselect?.selectionCounts) !== '[1,2,1]'
      || checks.explicitReselect?.explicitMultipleEdgesAllowed !== true
      || checks.explicitReselect?.validSingleSolid !== true
      || typeof checks.explicitReselect?.persistedReference?.name !== 'string'
      || !checks.explicitReselect.persistedReference.name
      || !(checks.explicitReselect?.exactVolumeMm3 > 0)) {
      errors.push('Topology lifecycle requires unchanged exact fillets, explicit ambiguity refusal and genuine edge reselection');
    }
  }
  if (kind === 'importLifecycle') {
    try {
      const failure = report.checks?.solverFailure;
      const diagnostic = failure?.diagnostic;
      const bytes = await readFile(evidencePath(root, path.join(directory, 'solver-recovery.mcad')));
      const assembly = JSON.parse(bytes).assemblyDefinitions[0];
      if (diagnostic?.code !== 'ASSEMBLY_CONVERGENCE_FAILED' || diagnostic.solutionAccepted !== false
        || diagnostic.reason !== 'iteration-limit' || diagnostic.iterations !== 60 || diagnostic.iterationLimit !== 60
        || !(diagnostic.residual > 90000) || failure.inputTransformPreserved !== true || failure.savedSha256 !== digest(bytes)
        || assembly.occurrences.find(item => item.id === 'occurrence-moving')?.baseTransform?.[14] !== 100000
        || assembly.mates.length !== 1 || assembly.mates[0].id !== 'mate-corner-z'
        || assembly.mates[0].kind !== 'distance' || assembly.mates[0].value !== 0) {
        errors.push('The nonconvergent assembly must retain its input placement and reject the candidate solution');
      }
    } catch (error) { errors.push('Solver recovery: ' + error.message); }
    for (const [format, file] of [['step', 'tests/fixtures/step-xcaf/ap214-mm.step'], ['iges', 'tests/fixtures/iges/solid-mm.igs']]) {
      const cancel = report.checks?.[format + 'Cancel'], replaced = report.checks?.[format + 'Replacement'];
      const sourceSha256 = digest(await readFile(path.join(root, file)));
      const terminals = [cancel?.nativeTerminal, replaced?.nativeTerminal];
      for (const [reason, deadlineMs] of [['Idle', 90_000], ['Total', 900_000]]) {
        const timeout = report.checks?.[format + reason + 'Timeout'];
        terminals.push(timeout?.nativeTerminal);
        if (timeout?.deadlineMs !== deadlineMs || timeout.injection !== 'active-watchdog-callback'
          || !(timeout.staleWindowMs >= 5500) || timeout.historyAndGeometryPreserved !== true || timeout.noAutomaticRestart !== true
          || timeout.existingDocumentHash !== timeout.nativeTerminal?.liveTarget?.documentHash
          || timeout.existingDocumentHash !== cancel?.existingDocumentHash
          || JSON.stringify(timeout.explicitRetryVolumes) !== JSON.stringify(cancel?.explicitRetry?.independentVolumes)) {
          errors.push('Missing or inconsistent import timeout and recovery: ' + format + reason);
        }
      }
      for (const pending of terminals) {
        if (pending?.terminalReceived !== true || pending.requestKind !== 'import-' + format + '-v5'
          || pending.receipt?.kind !== 'import-result' || pending.receipt.sourceFormat !== format
          || pending.receipt.sourceSha256 !== sourceSha256 || !(pending.receipt.partCount > 0) || !(pending.receipt.bodyCount > 0)
          || typeof pending.liveTarget?.projectId !== 'string' || !/^[a-f0-9]{64}$/.test(pending.liveTarget?.documentHash || '')) {
          errors.push('A real current native import receipt is required: ' + format);
        }
      }
      if (cancel?.input !== 'ordinary file picker and Cancel pointer' || cancel.ownsCancelCenter !== true
        || cancel.delayMs !== 5000 || !(cancel.staleWindowMs >= 5500) || !(cancel.undoDepth > 0)
        || ['documentAndHistoryPreserved', 'geometryPreserved', 'noAutomaticRestart'].some(key => cancel[key] !== true)
        || cancel.existingDocumentHash !== cancel.nativeTerminal?.liveTarget?.documentHash
        || cancel.explicitRetry?.exactBodyCount !== 10 || cancel.explicitRetry.generationAdvanced !== true
        || !Array.isArray(cancel.explicitRetry.independentVolumes) || cancel.explicitRetry.independentVolumes.length !== 10
        || cancel.explicitRetry.independentVolumes.some(value => !Number.isFinite(value) || value <= 0)) {
        errors.push('Cancelled import must preserve existing history and geometry and permit an explicit exact retry: ' + format);
      }
      if (replaced?.oldWorkerTerminated !== true || replaced.newerProjectPreserved !== true || !(replaced.staleWindowMs >= 5500)
        || typeof replaced.newerProjectId !== 'string' || replaced.newerProjectId === replaced.nativeTerminal?.liveTarget?.projectId
        || !/^[a-f0-9]{64}$/.test(replaced.newerDocumentHash || '')) errors.push('A newer file must survive the prior native import reply: ' + format);
      try {
        const saved = cancel?.saved;
        if (saved?.file !== format + '-cancelled.mcad') throw new Error('Missing preserved project download');
        const bytes = await readFile(evidencePath(root, path.join(directory, saved.file)));
        if (bytes.length !== saved.bytes || digest(bytes) !== saved.sha256) throw new Error('Preserved project download bytes differ');
        const { studioV5CanonicalHash } = await import('../src/static/studio-v5-runtime-document.js');
        if (studioV5CanonicalHash(JSON.parse(bytes)) !== cancel.existingDocumentHash) throw new Error('Preserved project differs from the document before import');
      } catch (error) { errors.push(format + ': ' + error.message); }
    }
  }
  if (kind === 'lightweight') {
    const check = report.checks;
    if (check?.actualSavedPreview?.sourceTemplates !== 5 || check.actualSavedPreview.runtimeBodies !== 10
      || check.actualSavedPreview.canonicalHashUnchanged !== true || check.actualSavedPreview.independentExactVolumes !== 10
      || !/^[a-f0-9]{64}$/.test(check.actualSavedPreview.sha256 || '')
      || check?.freshOfflineLightweightOpen?.noKernelStarted !== true || check.freshOfflineLightweightOpen.noExactBodiesOrTopology !== true
      || check.freshOfflineLightweightOpen.appliedRevisionUnchanged !== true || check.freshOfflineLightweightOpen.canonicalHashUnchanged !== true
      || check?.cancelExactUpgrade?.previewPreserved !== true || check.cancelExactUpgrade.documentPreserved !== true
      || check.cancelExactUpgrade.noFalseExactSettlement !== true || check.cancelExactUpgrade.noAutomaticRestart !== true
      || check?.exactUpgrade?.independentVolumeOracles !== 10 || check.exactUpgrade.exactBodies !== 10 || check.exactUpgrade.previewReleased !== true
      || check?.existingExactSettlementBarrier?.nativeUpgradeRequired !== true || check.existingExactSettlementBarrier.exactGeometry !== true
      || check?.invalidInputs?.staleCacheDiscardedAndExactRebuilt !== true || check.invalidInputs.invalidCanonicalRejectedBeforeMutation !== true) {
      errors.push('Lightweight preview must preserve canonical data and remain separate from verified exact geometry.');
    }
    if (!(check?.sameTabExactToPreview?.priorTopologyCount > 0)
      || ['topologyEntries', 'selectionOverlays', 'sectionCapObjects', 'exactBodyMeshes', 'exactEdgeLines']
        .some(key => check.sameTabExactToPreview?.actualTeardown?.[key] !== 0)
      || check?.staleRestartRefused?.actualWorkerFailureScheduled !== true || check.staleRestartRefused.noNativeStartup !== true
      || check.staleRestartRefused.previewPreserved !== true || !(check.staleRestartRefused.staleTimerWindowMs >= 5000)
      || check?.normalizedCacheDiscard?.editableProjectActivated !== true || check.normalizedCacheDiscard.activeBodyReconciled !== true
      || check.normalizedCacheDiscard.stalePreviewDiscarded !== true || check.normalizedCacheDiscard.exactBodyCount !== 10) {
      errors.push('Same-page topology teardown, stale restart refusal and pre-activation normalization must be verified.');
    }
    const visible = check?.visiblePreviewAndPointer, hit = visible?.renderedHit;
    const rgba = value => Array.isArray(value) && value.length === 4 && value.every(channel => Number.isInteger(channel) && channel >= 0 && channel <= 255);
    if (visible?.input !== 'real pointer click' || visible.noExactPromotion !== true || visible.compactSaveIconVisible !== true
      || typeof hit?.bodyId !== 'string' || !hit.bodyId || visible.selectedBodyId !== hit.bodyId
      || !Array.isArray(hit.ndc) || hit.ndc.length !== 3 || hit.ndc.some(value => !Number.isFinite(value) || value < -1 || value > 1)
      || !rgba(hit.pixel) || !rgba(hit.background) || !(hit.pixel[3] > 0) || !(hit.difference > 12)
      || hit.difference !== Math.max(...hit.pixel.slice(0, 3).map((value, channel) => Math.abs(value - hit.background[channel])))) {
      errors.push('The preview must occupy a visible framebuffer pixel inside the camera clipping volume and respond to an actual pointer.');
    }
    const lifetime = check?.samePageWebGlLifetime, baseline = lifetime?.baseline;
    if (lifetime?.cycles !== 20 || lifetime.actualRenderedWebGlResources !== true || lifetime.noRetainedPreviewGeometry !== true
      || lifetime.nativeWorkerCyclesClaim !== false || lifetime.GPUByteBudgetClaim !== false
      || !Number.isInteger(baseline?.geometries) || baseline.geometries < 0 || !Number.isInteger(baseline?.textures) || baseline.textures < 0
      || !Array.isArray(lifetime.samples) || lifetime.samples.length !== 20
      || lifetime.samples.some((sample, index) => sample.cycle !== index + 1
        || sample.opened?.workerActive !== false || sample.cleared?.workerActive !== false
        || sample.opened?.topologyEntries !== 0 || sample.cleared?.topologyEntries !== 0
        || !(sample.opened?.geometries >= baseline.geometries + 5)
        || sample.cleared?.geometries !== baseline.geometries || sample.cleared?.textures !== baseline.textures)) {
      errors.push('Twenty actual same-page WebGL preview cycles must return resources to the measured blank baseline.');
    }
    const scoped = check?.selectedPartHydration, reopened = check?.scopedAuthorityInvalidatedByReopen;
    const validOccurrencePath = value => Array.isArray(value) && value.length > 0
      && value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 200);
    if (scoped?.input !== 'real surface pointer and Load selected part button' || scoped.partId !== hit?.partId
      || typeof hit?.partId !== 'string' || !hit.partId
      || !validOccurrencePath(hit.occurrencePath) || !validOccurrencePath(scoped.occurrencePath)
      || JSON.stringify(scoped.occurrencePath) !== JSON.stringify(hit.occurrencePath)
      || !Number.isFinite(scoped.actualLocalVolumeMm3) || !(scoped.expectedLocalVolumeMm3 > 0)
      || Math.abs(scoped.actualLocalVolumeMm3 - scoped.expectedLocalVolumeMm3) >= 1e-5
      || scoped.nativeMemory?.retainedShapeEntries !== 0 || scoped.nativeMemory?.retainedHydratedVariants !== 1
      || ['onlySelectedDefinitionEvaluated', 'fullDocumentStillPreview', 'globalTopologyEmpty', 'appliedRevisionUnchanged', 'canonicalHashUnchanged'].some(key => scoped[key] !== true)
      || ['sameCanonicalHash', 'nativeWorkerTerminated', 'noRetainedScope', 'noGlobalExactPromotion'].some(key => reopened?.[key] !== true)
      || check?.existingExactSettlementBarrier?.selectedScopeInsufficientForGlobalBarrier !== true) {
      errors.push('Selected native geometry must remain scoped, preserve the full exact barrier and lose authority on reopening.');
    }
    const cancelledScope = check?.scopedInFlightCancel, replacedScope = check?.scopedDelayedReopen;
    const nativeProgress = cancelledScope?.progress;
    if (cancelledScope?.phase !== 'real native terminal received; host delivery pending'
      || cancelledScope.nativeTerminalObserved !== true || !isObject(nativeProgress)
      || !['preparing', 'features', 'definitions'].includes(nativeProgress.phase)
      || !Number.isInteger(nativeProgress.sequence) || nativeProgress.sequence <= 0
      || !Number.isInteger(nativeProgress.total) || nativeProgress.total <= 0
      || !Number.isInteger(nativeProgress.completed) || nativeProgress.completed < 0 || nativeProgress.completed > nativeProgress.total
      || cancelledScope.delayedDeliveryMs !== 5000 || !(cancelledScope.staleWindowMs >= 5500)
      || ['workerTerminated', 'noPublishedScope', 'documentPreserved', 'appliedRevisionUnchanged', 'noAutomaticRestart'].some(key => cancelledScope[key] !== true)
      || replacedScope?.nativeTerminalObserved !== true || replacedScope.delayedDeliveryMs !== 5000 || !(replacedScope.staleWindowMs >= 5500)
      || ['sameCanonicalHash', 'newerRevisionPreserved', 'nativeWorkerTerminated', 'noLateScopePromotion', 'noPendingOperation', 'currentStatusPreserved'].some(key => replacedScope[key] !== true)) {
      errors.push('An actual pending native scoped reply must be discarded after cancellation and same-document reopening.');
    }
    const controls = check?.cancelControlsReachable;
    const reachable = (layout, width, height) => layout?.viewport?.width === width && layout.viewport.height === height
      && layout.enabled === true && layout.sameFlowHost === true && layout.overlapArea === 0 && layout.horizontalOverflow <= 1
      && Array.isArray(layout.targets) && layout.targets.length === 5 && layout.targets.every(target => target.ownPointerTarget === true)
      && layout.button?.width > 0 && layout.button.height > 0
      && layout.button.x >= Math.max(0, layout.workspace?.x) && layout.button.y >= Math.max(0, layout.workspace?.y)
      && layout.button.right <= Math.min(width, layout.workspace?.right) && layout.button.bottom <= Math.min(height, layout.workspace?.bottom);
    if (controls?.input !== 'ordinary pointer click' || controls.nativeTerminalObserved !== true
      || controls.persistedBodyNameLength !== 200 || controls.persistedNameVisible !== true
      || ['noForcedClick', 'narrowCancellationTerminatedWorker', 'documentPreserved', 'noPublishedScope'].some(key => controls[key] !== true)
      || !reachable(controls.desktop, 1440, 1000) || !reachable(controls.narrow, 640, 900)) {
      errors.push('Actual cancellation controls must remain reachable in desktop and narrow layouts with a persisted long body name.');
    }
    try {
      const saved = await readFile(evidencePath(root, path.join(directory, 'saved-preview.mcad')));
      if (saved.length !== check?.actualSavedPreview?.bytes || digest(saved) !== check?.actualSavedPreview?.sha256) {
        errors.push('The saved lightweight project bytes differ from the tested preview.');
      }
    } catch (error) { errors.push('The tested lightweight project file is unavailable: ' + error.message); }
    try {
      const saved = await readFile(evidencePath(root, path.join(directory, 'long-body-name-preview.mcad')));
      if (controls?.longNameProject?.filename !== 'long-body-name-preview.mcad'
        || saved.length !== controls.longNameProject.bytes || digest(saved) !== controls.longNameProject.sha256) {
        errors.push('The saved long-name preview differs from the actual cancellation layout fixture.');
      }
    } catch (error) { errors.push('The tested long-name preview file is unavailable: ' + error.message); }
  }
  if (kind === 'output' && (env.headless !== false || report.checks?.nativePrintPreview?.cancelled !== true || report.checks?.unicodeNativePrintPreview?.cancelled !== true)) errors.push('Native print preview completion is absent');
  if (['surfaceUi', 'sheetmetalUi', 'frame', 'tubeFrame'].includes(kind)) {
    errors.push(...await fabricationErrors(root, directory, kind, report));
  }
  if (kind === 'mechanical') {
    if (report.checks?.limitedStationControls?.remainingDof !== 1 || report.checks?.sliderReopen?.remainingDof !== 1) {
      errors.push('Slider travel and reopen freedom evidence is absent');
    }
    const travel = report.checks?.midstroke;
    const expected = [[0, 36, 0], [35, 1, 0], [36, 0, 0], [37, 0, 96], [50, 0, 768],
      [57, 0, 96], [58, 0, 0], [59, 1, 0], [100, 42, 0], [50, 0, 768]];
    if (travel?.reopenedAndReturned !== true || !Array.isArray(travel.samples) || travel.samples.length !== expected.length
      || !expected.every(([station, gap, overlap], index) => {
        const sample = travel.samples[index];
        return sample?.station === station && Number.isFinite(sample.gapMm) && Math.abs(sample.gapMm - gap) < 1e-6
          && Number.isFinite(sample.overlapMm3) && Math.abs(sample.overlapMm3 - overlap) < 1e-6;
      })) errors.push('Missing or incorrect slider clearance, contact and interference samples.');
    try {
      const saved = await readFile(evidencePath(root, path.join(directory, 'Travel-50mm.mcad')));
      if (digest(saved) !== travel?.savedSha256) errors.push('The saved midstroke project differs from the reopened file.');
    } catch (error) { errors.push('The tested midstroke project is unavailable: ' + error.message); }
  }
  if (kind === 'cylinderRadius') {
    try {
      const cumulative = report.checks?.cumulative;
      const load = file => readFile(evidencePath(root, path.join(directory, file)));
      const history = await load('external-edited.mcad');
      const step = await load('cumulative.step');
      const native = JSON.parse(await load('cumulative-native.json'));
      const operations = JSON.parse(history).partDefinitions[0].features.map(feature => feature.operation ?? feature.type);
      const expected = 105 * 60 * 8 - Math.PI * (3 * 3 ** 2 + 4 ** 2) * 8 - 20 * 6 * 8;
      if (operations.join(',') !== 'imported-step,push-pull,change-radius,cut,delete-face'
        || digest(history) !== cumulative?.historySha256 || digest(step) !== cumulative.stepSha256
        || native.stepSha256 !== cumulative.stepSha256 || native.verifierSha256 !== digest(await readFile(path.join(root, 'scripts/formcad-direct-edit-native.py')))
        || native.ok !== true || native.validSingleSolid !== true || cumulative.geometry?.solidCount !== 1
        || cumulative.geometry.brepValid !== true || ![native.volumeMm3, cumulative.geometry.volume].every(
          value => Number.isFinite(value) && Math.abs(value - expected) < 2e-5)) {
        errors.push('Cumulative direct edit history, browser STEP and independent solid readback disagree');
      }
    } catch (error) { errors.push('Direct edit readback: ' + error.message); }
  }
  if (kind === 'planarFace') {
    const required = [['positive-five.step', 5], ['edited-ten.step', 10], ['negative-five.step', -5]];
    if (report.exports?.length !== 3 || !required.every(([filename, angle]) => report.exports.filter(item => item.filename === filename && item.angle === angle && /^[a-f0-9]{64}$/.test(item.sha256 || '')).length === 1)) errors.push('All three separately hashed planar rotation STEP exports are required');
    if (report.checks?.invalidAngle?.activeDocumentUnchanged !== true || report.checks?.cancelPreservesProject?.activeDocumentUnchanged !== true) errors.push('Planar rotation atomic cancellation and refusal evidence is absent');
  }
  if (kind === 'externalHoles') {
    if (report.checks?.uiProjectionAndCut?.referencesOnlyPersisted !== true
        || report.checks?.freshOfflineReopen?.sourceChangeAfterReopen !== true
        || !/^[a-f0-9]{64}$/.test(report.checks?.freshOfflineReopen?.projectSha256 || '')
        || report.checks?.sourceEditAndAtomicFailure?.invalidPlaneRejectedBeforeMutation !== true
        || report.checks?.detach?.sourceEditNoLongerChangesTarget !== true) errors.push('Persistent external-hole association and independent detachment evidence is absent');
  }
  if (kind === 'g7Automation') errors.push(...automationEvidenceErrors(report));
  if (kind === 'equipment1000' || kind === 'equipment10000') {
    const oracle = JSON.parse(await readFile(path.join(root, contract.dependencies[1]), 'utf8'));
    errors.push(...equipmentEvidenceErrors(report, oracle, contract.expectedInstances));
    errors.push(...await equipmentOutputArtifactErrors(root, report, directory));
  }
  if (kind === 'stepXcaf') {
    const fixtures = JSON.parse(await readFile(path.join(root, 'tests/fixtures/step-xcaf/fixtures.json'), 'utf8'));
    if (report.exports?.length !== 3) errors.push('All three XCAF browser STEP exports are required');
    for (const fixture of fixtures.cases) {
      const check = report.checks?.[fixture.id];
      const exports = report.exports?.filter(item => item.id === fixture.id) ?? [];
      if (exports.length !== 1 || !/^[a-f0-9]{64}$/.test(exports[0]?.file?.sha256 || '')
          || check?.source?.sha256 !== fixture.source.sha256 || check.sourceUnits !== fixture.sourceUnits
          || check.parts !== 3 || check.assemblies !== 2 || check.sharedResources !== 3
          || check.exactResourcesUnchanged !== true || !/^[a-f0-9]{64}$/.test(check.saved?.sha256 || '')
          || check.importedBodies?.length !== 6 || check.reopenedBodies?.length !== 6) errors.push('XCAF hierarchy, sharing, units and saved resources are incomplete: ' + fixture.id);
    }
    if (report.checks?.rejectMalformedPreservesProject?.currentDocumentUnchanged !== true) errors.push('Malformed STEP atomic refusal evidence is absent');
  }
  if (kind === 'drawingT12') {
    if (report.checks?.tolerances?.cases?.length !== 4) errors.push('All four tolerance cases are required');
    if (JSON.stringify(report.checks?.isoPaperSizes?.cases?.map(entry => entry.size).sort()) !== JSON.stringify(['a0', 'a1', 'a2', 'a3', 'a4'])) errors.push('A0-A4 physical paper readback is incomplete');
    if (report.checks?.initial?.modelMm !== 100 || report.checks?.initial?.paperMm !== 50 || report.checks?.edit?.modelMm !== 150 || report.checks?.edit?.paperMm !== 75) errors.push('Associative model-to-paper scale evidence is absent');
    for (const [key, length, stem] of [['initial', 50, 'initial-100'], ['edit', 75, 'changed-150']]) {
      const check = report.checks?.[key];
      if (!check?.svg?.matchingVectorLengthsMm?.some(value => Number.isFinite(value) && Math.abs(value - length) < 0.02)
          || check.svg.pdfComparison?.sha256 !== check.sha256) errors.push('SVG scale is not linked to its corresponding PDF: ' + key);
      if (!check?.dxf?.matchingVectorLengthsMm?.some(value => Number.isFinite(value) && Math.abs(value - length) < 0.02)
          || !await cleanDrawingPair(root, directory, stem, check)) errors.push('DXF scale and clean native readback are not linked to the corresponding PDF: ' + key);
    }
    const section = report.checks?.sectionSvgClipping;
    if (!(section?.svg?.clipCount >= 3) || !/^[a-f0-9]{64}$/.test(section.svg.browserRaster?.sha256 || '')
        || section.svg.pdfComparison?.sha256 !== section.sha256) errors.push('Browser-rendered SVG section clipping evidence is absent');
    const hollow = report.checks?.hollowSection;
    if (!(hollow?.dxf?.sectionContourCounts?.some(count => count >= 2))
        || !await cleanDrawingPair(root, directory, 'hollow-section', hollow)) errors.push('DXF hollow-section inner boundaries and clean native readback are absent');
    if (report.checks?.staleReference?.rejected !== true || !report.checks.staleReference.dxfMessage
        || report.checks.staleReference.downloads?.length !== 0) errors.push('Stale drawing references must refuse DXF export');
  }
  if (kind === 'iges' && (report.exports?.length !== 4 || new Set(report.exports.map(entry => entry.id)).size !== 4
      || !['solid-mm', 'solid-inch', 'open-face-mm', 'mixed-mm'].every(id => report.exports.some(entry => entry.id === id && /^[a-f0-9]{64}$/.test(entry.file?.sha256 || ''))))) errors.push('Four separately hashed IGES exports are required');
  return errors;
}

export async function validateExternalEvidence(root, matrix, inventoryFile, htmlSha256) {
  let inventory;
  let inventoryError;
  try {
    const loaded = await readEvidence(root, inventoryFile);
    inventory = loaded.report;
    if (inventory.schema !== 'formcad.external-evidence/v1' || !isObject(inventory.reports)) throw new Error('Invalid external evidence inventory');
    const known = new Set(matrix.externalGates.map(gate => gate.id));
    for (const id of Object.keys(inventory.reports)) if (!known.has(id)) throw new Error('Unknown evidence gate: ' + id);
  } catch (error) { inventoryError = error.message; }
  const results = [];
  for (const gate of matrix.externalGates ?? []) {
    const result = { gateId: gate.id, status: 'rejected', reasons: [] };
    try {
      if (inventoryError) throw new Error(inventoryError);
      const entry = inventory.reports[gate.id];
      const loaded = await readEvidence(root, entry?.path);
      result.report = loaded.path;
      result.reportSha256 = loaded.sha256;
      const report = loaded.report;
      if (gate.id === 'independent-step-cad') {
        result.reasons.push(...await verifierErrors(root, report, 'scripts/formcad-independent-cad.py'));
        if (report.schema !== 'formcad.independent-cad/v1' || report.ok !== true || report.failure) result.reasons.push('Independent CAD report did not pass');
        if (!report.environment?.cadquery || !report.environment?.nativeOCP) result.reasons.push('Independent native reader version is absent');
        const source = await readEvidence(root, entry.sourceReport);
        result.sourceReportSha256 = source.sha256;
        result.reasons.push(...await offlineErrors(root, source.report, 'browser', htmlSha256, undefined, undefined, path.dirname(source.path)));
        const exportedSha = source.report.checks?.stepDownload?.sha256;
        if (!/^[a-f0-9]{64}$/.test(exportedSha ?? '') || report.sourceStep?.sha256 !== exportedSha) result.reasons.push('STEP readback is not linked to the tested HTML export');
        if (report.checks?.independentPlateReadback?.valid !== true || report.checks?.independentPlateReadback?.solidCount !== 1) result.reasons.push('Independent STEP geometry evidence is absent');
      } else if (gate.id === 'independent-iges-cad') {
        result.reasons.push(...await verifierErrors(root, report, 'scripts/formcad-iges-native.py'));
        if (report.schema !== 'formcad.iges-native/v1' || report.stage !== 'readback' || report.ok !== true || report.error || report.failure) result.reasons.push('Native IGES readback did not pass');
        if (!report.environment?.cadquery || !report.environment?.nativeOCP) result.reasons.push('Independent native reader version is absent');
        const source = await readEvidence(root, entry.sourceReport);
        result.sourceReportSha256 = source.sha256;
        result.reasons.push(...await offlineErrors(root, source.report, 'iges', htmlSha256));
        if (report.browserReport?.sha256 !== source.sha256 || report.htmlSha256 !== htmlSha256) result.reasons.push('IGES readback is not linked to the tested browser report and HTML');
        for (const id of ['solid-mm', 'solid-inch', 'open-face-mm', 'mixed-mm']) {
          const file = source.report.exports?.find(item => item.id === id)?.file;
          const checked = report.checks?.[id];
          if (!/^[a-f0-9]{64}$/.test(file?.sha256 || '') || checked?.file?.sha256 !== file.sha256
              || !Array.isArray(checked?.nativeGeometry) || checked.nativeGeometry.length !== (id === 'mixed-mm' ? 2 : 1)) result.reasons.push('IGES native geometry and export digest differ: ' + id);
        }
      } else if (gate.id === 'windows-representative-scale') {
        let acceptanceReview;
        if (entry.review) {
          const reviewed = await readEvidence(root, entry.review);
          acceptanceReview = reviewed.report;
          result.review = reviewed.path;
          result.reviewSha256 = reviewed.sha256;
        }
        result.reasons.push(...await representativeScaleEvidenceErrors(root, report,
          { requireFull: true, htmlSha256, requireAcceptanceReview: true, acceptanceReview, reportSha256: loaded.sha256 }));
      } else if (gate.id === 'windows-cross-machine-portability') {
        result.reasons.push(...await offlineErrors(root, report, 'transfer', htmlSha256, 'win32'));
        const source = await readEvidence(root, entry.sourceReport);
        result.sourceReportSha256 = source.sha256;
        result.reasons.push(...await offlineErrors(root, source.report, 'browser', htmlSha256, 'win32', undefined, path.dirname(source.path)));
        const original = source.report.checks?.portableProject;
        if (report.sourceReport?.sha256 !== source.sha256 || report.transferredProject?.sha256 !== original?.projectSha256
            || !/^[a-f0-9]{64}$/.test(original?.projectSha256 || '')) result.reasons.push('Transfer is not bound to the actual project saved by the source Windows browser');
        const from = source.report.environment ?? {}, to = report.environment ?? {}, recordedSource = report.sourceEnvironment ?? {};
        if (from.hostIdMethod !== 'sha256-smbios-uuid-v1' || to.hostIdMethod !== from.hostIdMethod
            || recordedSource.hostIdMethod !== from.hostIdMethod || recordedSource.platform !== 'win32'
            || !/^[a-f0-9]{64}$/.test(from.hostId || '') || !/^[a-f0-9]{64}$/.test(to.hostId || '')
            || from.hostId === to.hostId || recordedSource.hostId !== from.hostId) result.reasons.push('Distinct source and target Windows SMBIOS hardware identities are required');
        const check = report.checks?.transferredExactGeometry;
        if (check?.documentSha256 !== original?.documentSha256 || !/^[a-f0-9]{64}$/.test(original?.documentSha256 || '')
            || check?.exactResourcesUnchanged !== true || !(check?.embeddedResourceCount > 0)
            || check.geometry?.valid !== true || check.geometry?.brepValid !== true || check.geometry?.solidCount !== 1
            || !Number.isFinite(check.geometry.volume) || Math.abs(check.geometry.volume - (150 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8)) > 1e-6
            || report.checks?.targetSave?.documentUnchanged !== true || !/^[a-f0-9]{64}$/.test(report.checks?.targetSave?.sha256 || '')) result.reasons.push('Cross-machine exact geometry, embedded resources and resave are incomplete');
      } else if (gate.id === 'independent-project-units-cad') {
        result.reasons.push(...await verifierErrors(root, report, 'scripts/formcad-project-units-native.py'));
        if (report.schema !== 'datumleaf.project-units-native/v1' || report.ok !== true || report.error || report.failure
          || !report.environment?.cadquery || !report.environment?.ocp) result.reasons.push('Independent native unit readback did not pass.');
        const source = await readEvidence(root, entry.sourceReport);
        result.sourceReportSha256 = source.sha256;
        result.reasons.push(...await offlineErrors(root, source.report, 'projectUnits', htmlSha256, undefined, undefined, path.dirname(source.path)));
        if (report.sourceReport?.sha256 !== source.sha256 || report.htmlSha256 !== htmlSha256) result.reasons.push('Native units evidence is not bound to the actual browser export and HTML.');
        const expected = { part: [[1600, [-10, -5, 0, 10, 5, 8]]],
          assembly: [[1600, [-10, -5, 0, 10, 5, 8]], [1344, [22, -4, 0, 34, 4, 14]]] };
        const near = (actual, value) => Number.isFinite(actual) && Math.abs(actual - value) <= 1e-6;
        for (const [scope, bodies] of Object.entries(expected)) {
          const check = report.checks?.[scope], exported = source.report.exports?.filter(item => item.scope === scope);
          if (exported?.length !== 1 || check?.stepSha256 !== exported[0]?.sha256 || check?.declaredUnits !== 'mm'
            || !Array.isArray(check?.bodies) || check.bodies.length !== bodies.length
            || bodies.some(([volume, bounds], index) => !near(check.bodies?.[index]?.volumeMm3, volume)
              || !Array.isArray(check.bodies?.[index]?.boundsMm) || check.bodies[index].boundsMm.length !== 6
              || bounds.some((value, coordinate) => !near(check.bodies[index].boundsMm[coordinate], value)))) {
            result.reasons.push('Independent STEP physical dimensions or units differ: ' + scope);
          }
        }
      } else if (gate.id === 'independent-step-xcaf-cad') {
        result.reasons.push(...await verifierErrors(root, report, 'scripts/formcad-step-xcaf-native.py'));
        if (report.schema !== 'datumleaf.step-xcaf-native/v1' || report.stage !== 'readback' || report.ok !== true || report.error || report.failure) result.reasons.push('Native XCAF STEP readback did not pass');
        if (!report.environment?.cadquery || !report.environment?.nativeOCP) result.reasons.push('Independent native reader version is absent');
        const source = await readEvidence(root, entry.sourceReport);
        result.sourceReportSha256 = source.sha256;
        result.reasons.push(...await offlineErrors(root, source.report, 'stepXcaf', htmlSha256));
        if (report.browserReport?.sha256 !== source.sha256 || report.htmlSha256 !== htmlSha256) result.reasons.push('XCAF readback is not linked to the tested browser report and HTML');
        if (report.fixtures?.sha256 !== digest(await readFile(path.join(root, 'tests/fixtures/step-xcaf/fixtures.json')))) result.reasons.push('XCAF native fixtures differ from the current oracles');
        for (const file of source.report.exports ?? []) {
          const checked = report.checks?.[file.id];
          if (checked?.source?.sha256 !== file.file.sha256 || checked?.graph?.definitions?.length !== 5
              || checked.graph?.leaves?.length !== 6) result.reasons.push('XCAF native hierarchy and exported digest differ: ' + file.id);
        }
      } else if (gate.id === 'independent-planar-face-cad') {
        result.reasons.push(...await verifierErrors(root, report, 'scripts/formcad-planar-face-native.py'));
        if (report.schema !== 'datumleaf.planar-face-native/v1' || report.ok !== true || report.error || report.failure) result.reasons.push('Native planar rotation readback did not pass');
        if (!report.environment?.cadquery || !report.environment?.nativeOCP) result.reasons.push('Independent native reader version is absent');
        const source = await readEvidence(root, entry.sourceReport);
        result.sourceReportSha256 = source.sha256;
        result.reasons.push(...await offlineErrors(root, source.report, 'planarFace', htmlSha256));
        if (report.sourceReport?.sha256 !== source.sha256 || report.htmlSha256 !== htmlSha256) result.reasons.push('Planar rotation readback is not linked to the tested browser report and HTML');
        for (const file of source.report.exports ?? []) {
          const checked = report.checks?.[file.filename];
          if (checked?.sha256 !== file.sha256 || checked?.angle !== file.angle || checked?.validSolid !== true
              || checked?.rotatedPlane?.normal?.length !== 3 || !checked.rotatedPlane.normal.every(Number.isFinite)) result.reasons.push('Planar rotation native geometry and export digest differ: ' + file.filename);
        }
      } else {
        const contract = contracts[gate.id];
        if (!contract) throw new Error('No acceptance validator for this gate; it remains incomplete');
        result.reasons.push(...await offlineErrors(root, report, contract[0], htmlSha256, contract[1], contract[2], path.dirname(loaded.path)));
      }
      if (result.reasons.length === 0) result.status = 'verified';
    } catch (error) { result.reasons.push(error.message); }
    results.push(result);
  }
  return { accepted: results.length > 0 && results.every(result => result.status === 'verified'), results };
}

export async function checkRelease(root, regressionFiles, inventoryFile) {
  const matrixBytes = await readFile(path.join(root, 'tests/formcad-acceptance.json'));
  const matrix = JSON.parse(matrixBytes);
  if (matrix.schema !== 'formcad.acceptance/v1') throw new Error('Invalid acceptance matrix schema');
  const artifact = await htmlArtifact(root);
  const currentInputs = await fingerprintInputs(root);
  const reasons = [];
  const manifest = JSON.parse(await readFile(path.join(root, 'dist/offline-build.json')));
  if (manifest.sha256 !== artifact.sha256 || manifest.bytes !== artifact.bytes) reasons.push('Build manifest does not match the current HTML');
  if (manifest.inputFingerprint?.digest !== currentInputs.digest) reasons.push('Build inputs changed; rebuild the standalone HTML');
  const registry = new Set(matrix.testRegistry.map(test => test.id));
  const passed = new Set();
  if (regressionFiles.length === 0) reasons.push('Current regression reports are required');
  for (const file of regressionFiles) {
    try {
      const { report } = await readEvidence(root, file);
      if (report.schema !== 'formcad.regression-run/v1' || report.regressionStatus !== 'passed') throw new Error('Regression report did not pass');
      if (report.revision?.inputsStable !== true || report.revision.initialInputs?.digest !== currentInputs.digest || report.revision.finalInputs?.digest !== currentInputs.digest) throw new Error('Regression source fingerprint is stale');
      if (report.acceptanceMatrixSha256 !== digest(matrixBytes)) throw new Error('Regression acceptance matrix is stale');
      if (report.artifactAtStart?.sha256 !== artifact.sha256 || report.artifactAtEnd?.sha256 !== artifact.sha256) throw new Error('Regression did not retain the current HTML artifact');
      if (!Array.isArray(report.results) || report.results.length === 0) throw new Error('Regression results are absent');
      for (const test of report.results) {
        if (!registry.has(test.id) || test.status !== 'passed') throw new Error('Unknown or failing regression: ' + test.id);
        passed.add(test.id);
      }
    } catch (error) { reasons.push(file + ': ' + error.message); }
  }
  for (const id of registry) if (!passed.has(id)) reasons.push('Missing passing regression: ' + id);
  const buildAndRegressionsPassed = reasons.length === 0;
  if (matrix.deliveryStatus !== 'complete') reasons.push('PRD deliveryStatus is not complete');
  for (const item of matrix.requirements ?? []) if (item.implementationStatus !== 'complete') reasons.push(item.id + ' implementation is incomplete');
  for (const item of matrix.scenarios ?? []) if (item.coverageStatus !== 'complete') reasons.push(item.id + ' coverage is incomplete');
  const external = await validateExternalEvidence(root, matrix, inventoryFile, artifact.sha256);
  for (const gate of external.results) if (gate.status !== 'verified') reasons.push(gate.gateId + ': ' + gate.reasons.join('; '));
  return { schema: 'formcad.release-check/v1', ok: reasons.length === 0 && external.accepted,
    artifact, inputs: currentInputs, buildAndRegressionsPassed, regressions: { passed: passed.size, required: registry.size },
    externalEvidence: external, reasons };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const regressions = [];
  let inventory;
  let reportFile;
  try {
    for (let i = 2; i < process.argv.length; i += 2) {
      const flag = process.argv[i], value = process.argv[i + 1];
      if (!value || !['--regression', '--external-evidence', '--report'].includes(flag)) throw new Error('Usage: node scripts/formcad-release-evidence.mjs --regression PATH [--regression PATH] --external-evidence PATH [--report PATH]');
      if (flag === '--regression') regressions.push(value);
      if (flag === '--external-evidence') inventory = value;
      if (flag === '--report') reportFile = value;
    }
    const result = await checkRelease(root, regressions, inventory);
    if (reportFile) {
      const output = evidencePath(root, reportFile);
      await mkdir(path.dirname(output), { recursive: true });
      await writeFile(output, JSON.stringify(result, null, 2) + '\n');
    }
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    console.error('Release check rejected: ' + error.message);
    process.exitCode = 1;
  }
}
