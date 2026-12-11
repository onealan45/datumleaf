import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { representativeScaleEvidenceErrors } from './representative-scale-report.mjs';
import { automationEvidenceErrors, equipmentEvidenceErrors } from './g7-workflow-report.mjs';
import { EQUIPMENT_OUTPUT_DEPENDENCIES } from './equipment-output-projection.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const normalized = value => value.split(path.sep).join('/');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export async function fingerprintInputs(root, includeFiles = false) {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
      const file = path.posix.join(directory, entry.name);
      // Importing an independent Python reader may create platform-specific
      // bytecode. It is generated output, not an input to the offline build.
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
  importLifecycle: { schema: 'datumleaf.offline-import-lifecycle/v1', verifier: 'scripts/offline-import-lifecycle.mjs',
    dependencies: ['tests/fixtures/representative-scale.mjs', 'tests/fixtures/step-xcaf/ap214-mm.step', 'tests/fixtures/iges/solid-mm.igs'],
    checks: ['stepCancel', 'stepReplacement', 'igesCancel', 'igesReplacement'] },
  lightweight: { schema: 'datumleaf.offline-lightweight-project/v1', verifier: 'scripts/offline-lightweight-project.mjs',
    dependencies: ['tests/fixtures/representative-scale.mjs', 'src/static/studio-project-file.js', 'src/static/studio-lightweight-preview.js'],
    checks: ['actualSavedPreview', 'sameTabExactToPreview', 'staleRestartRefused', 'freshOfflineLightweightOpen',
      'visiblePreviewAndPointer', 'samePageWebGlLifetime', 'selectedPartHydration', 'scopedAuthorityInvalidatedByReopen',
      'scopedInFlightCancel', 'scopedDelayedReopen', 'cancelControlsReachable',
      'cancelExactUpgrade', 'exactUpgrade', 'existingExactSettlementBarrier', 'normalizedCacheDiscard', 'invalidInputs'] },
  browser: { schema: 'formcad.offline-browser/v1', verifier: 'scripts/offline-browser-smoke.mjs',
    checks: ['brand', 'startup', 'template', 'plate100', 'plate150', 'projectDownload', 'stepDownload',
      'repeatedStepOwnership', 'projectReopen', 'sameProjectIdReopen', 'stepRoundTrip', 'legacyProject',
      'rejectedProjects', 'editDuringFileRead', 'concurrentFileSelection', 'oversizedProject', 'portableProject'] },
  transfer: { schema: 'datumleaf.offline-transfer/v1', verifier: 'scripts/offline-transfer-smoke.mjs',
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
    checks: ['baseFlange', 'angle45', 'editAngle', 'undoRedo', 'invalidAngle', 'flatPattern', 'dxfBendLines', 'projectRoundTrip'] },
  meshUi: { schema: 'datumleaf.offline-mesh-ui/v1', verifier: 'scripts/offline-mesh-ui-smoke.mjs',
    checks: ['objImport', 'undoRedo', 'visibilityAndFit', 'formatDownloadsAndImports', 'modelMeshExport', 'rejections', 'cancelledRead', 'portableProject'] },
  bomUi: { schema: 'datumleaf.offline-bom/v1', verifier: 'scripts/offline-bom-smoke.mjs',
    checks: ['moduleExpansion', 'properties', 'exclusionsAndSave', 'replacementAndPnCollision', 'modelLink', 'narrowWorkspace'] },
  brep: { schema: 'formcad.offline-brep/v1', verifier: 'scripts/offline-brep-smoke.mjs',
    checks: ['partRoundTrip', 'assemblyPlacement', 'failClosed', 'uiRoundTrip'] },
  cylinderRadius: { schema: 'datumleaf.offline-cylinder-radius/v1', verifier: 'scripts/offline-cylinder-radius-smoke.mjs',
    checks: ['importedGeometry', 'cancelPreservesProject', 'refusalPreservesProject', 'radiusThreeToFour', 'undo', 'redo', 'radiusUpdateAddsMaterial', 'freshContextProjectReopen', 'browserStepReadback', 'savedArtifacts'] },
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
  sketch: { schema: 'datumleaf.offline-sketch/v1', verifier: 'scripts/offline-sketch-acceptance.mjs',
    checks: ['initial', 'widthEdit', 'fullyConstrained', 'contradiction', 'lastValid', 'freshReopen'] },
  spline: { schema: 'datumleaf.offline-spline/v1', verifier: 'scripts/offline-spline-profile.mjs',
    checks: ['visibleExtrude', 'knotParameterEdit', 'depthParameterEdit', 'undoRedo', 'fullyConstrained', 'freshReopen', 'invalidDepth', 'visibleThroughCut'] },
  ellipse: { schema: 'datumleaf.offline-ellipse/v1', verifier: 'scripts/offline-ellipse-profile.mjs',
    checks: ['visibleCreate', 'parameterEdit', 'visibleEdit', 'undoRedo', 'invalidRadius', 'freshReopen', 'visibleThroughCut'] },
  frame: { schema: 'datumleaf.offline-frame/v1', verifier: 'scripts/offline-frame-smoke.mjs',
    checks: ['visibleCatalogCreation', 'importedFrame', 'frame_width', 'frame_height', 'actualPdfDownload', 'freshContextReopen'] },
  tubeFrame: { schema: 'datumleaf.offline-frame/v1', verifier: 'scripts/offline-frame-smoke.mjs',
    checks: ['visibleCatalogCreation', 'importedFrame', 'frame_width', 'frame_height', 'actualPdfDownload', 'freshContextReopen'] },
  mechanical: { schema: 'datumleaf.offline-mechanical/v1', verifier: 'scripts/offline-mechanical-smoke.mjs',
    checks: ['sharedEdit', 'independentEdit', 'independentReopen', 'replacement', 'pointerInwardFromStop', 'limitedStationControls', 'sliderReopen'] },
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
for (const [suffix, kind] of [['cylinder-radius', 'cylinderRadius'], ['planar-face', 'planarFace'], ['external-holes', 'externalHoles'], ['step-xcaf', 'stepXcaf'],
  ['g7-automation', 'g7Automation'], ['equipment-1000', 'equipment1000'], ['equipment-10000', 'equipment10000'],
  ['sketch', 'sketch'], ['spline', 'spline'], ['ellipse', 'ellipse'],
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
  if (kind === 'importLifecycle') {
    for (const [format, file] of [['step', 'tests/fixtures/step-xcaf/ap214-mm.step'], ['iges', 'tests/fixtures/iges/solid-mm.igs']]) {
      const cancel = report.checks?.[format + 'Cancel'], replaced = report.checks?.[format + 'Replacement'];
      const sourceSha256 = digest(await readFile(path.join(root, file)));
      for (const pending of [cancel?.nativeTerminal, replaced?.nativeTerminal]) {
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
  if (kind === 'tubeFrame' && report.profile?.area !== 304) errors.push('Hollow 40x40x2 section evidence is absent');
  if (kind === 'frame' && report.profile?.area === 304) errors.push('Tube evidence cannot replace the slotted frame gate');
  if (kind === 'mechanical' && (report.checks?.limitedStationControls?.remainingDof !== 1 || report.checks?.sliderReopen?.remainingDof !== 1)) errors.push('Slider travel and reopen freedom evidence is absent');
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
    for (const [key, length] of [['initial', 50], ['edit', 75]]) {
      const check = report.checks?.[key];
      if (!check?.svg?.matchingVectorLengthsMm?.some(value => Number.isFinite(value) && Math.abs(value - length) < 0.02)
          || check.svg.pdfComparison?.sha256 !== check.sha256) errors.push('SVG scale is not linked to its corresponding PDF: ' + key);
      if (!check?.dxf?.matchingVectorLengthsMm?.some(value => Number.isFinite(value) && Math.abs(value - length) < 0.02)
          || check.dxf.pdfComparison?.sha256 !== check.sha256 || check.dxf.audit?.errors?.length !== 0
          || check.dxf.audit?.fixes?.length !== 0) errors.push('DXF scale and clean native readback are not linked to the corresponding PDF: ' + key);
    }
    const section = report.checks?.sectionSvgClipping;
    if (!(section?.svg?.clipCount >= 3) || !/^[a-f0-9]{64}$/.test(section.svg.browserRaster?.sha256 || '')
        || section.svg.pdfComparison?.sha256 !== section.sha256) errors.push('Browser-rendered SVG section clipping evidence is absent');
    const hollow = report.checks?.hollowSection;
    if (!(hollow?.dxf?.sectionContourCounts?.some(count => count >= 2)) || hollow.dxf.pdfComparison?.sha256 !== hollow.sha256
        || hollow.dxf.audit?.errors?.length !== 0 || hollow.dxf.audit?.fixes?.length !== 0) errors.push('DXF hollow-section inner boundaries and clean native readback are absent');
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
        result.reasons.push(...await offlineErrors(root, source.report, 'browser', htmlSha256));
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
        result.reasons.push(...await offlineErrors(root, source.report, 'browser', htmlSha256, 'win32'));
        const original = source.report.checks?.portableProject;
        if (report.sourceReport?.sha256 !== source.sha256 || report.transferredProject?.sha256 !== original?.projectSha256
            || !/^[a-f0-9]{64}$/.test(original?.projectSha256 || '')) result.reasons.push('Transfer is not bound to the actual project saved by the source Windows browser');
        const from = source.report.environment, to = report.environment;
        if (from.hostIdMethod !== 'sha256-hostname-v1' || to.hostIdMethod !== from.hostIdMethod
            || !/^[a-f0-9]{64}$/.test(from.hostId || '') || !/^[a-f0-9]{64}$/.test(to.hostId || '')
            || from.hostId === to.hostId || report.sourceEnvironment?.hostId !== from.hostId) result.reasons.push('Distinct source and target Windows host identities are required');
        const check = report.checks?.transferredExactGeometry;
        if (check?.documentSha256 !== original?.documentSha256 || !/^[a-f0-9]{64}$/.test(original?.documentSha256 || '')
            || check?.exactResourcesUnchanged !== true || !(check?.embeddedResourceCount > 0)
            || check.geometry?.valid !== true || check.geometry?.brepValid !== true || check.geometry?.solidCount !== 1
            || !Number.isFinite(check.geometry.volume) || Math.abs(check.geometry.volume - (150 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8)) > 1e-6
            || report.checks?.targetSave?.documentUnchanged !== true || !/^[a-f0-9]{64}$/.test(report.checks?.targetSave?.sha256 || '')) result.reasons.push('Cross-machine exact geometry, embedded resources and resave are incomplete');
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
  if (matrix.deliveryStatus !== 'complete') reasons.push('PRD deliveryStatus is not complete');
  for (const item of matrix.requirements ?? []) if (item.implementationStatus !== 'complete') reasons.push(item.id + ' implementation is incomplete');
  for (const item of matrix.scenarios ?? []) if (item.coverageStatus !== 'complete') reasons.push(item.id + ' coverage is incomplete');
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
  const external = await validateExternalEvidence(root, matrix, inventoryFile, artifact.sha256);
  for (const gate of external.results) if (gate.status !== 'verified') reasons.push(gate.gateId + ': ' + gate.reasons.join('; '));
  return { schema: 'formcad.release-check/v1', ok: reasons.length === 0 && external.accepted,
    artifact, inputs: currentInputs, regressions: { passed: passed.size, required: registry.size },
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
