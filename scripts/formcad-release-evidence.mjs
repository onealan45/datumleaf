import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const normalized = value => value.split(path.sep).join('/');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export async function fingerprintInputs(root, includeFiles = false) {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
      const file = path.posix.join(directory, entry.name);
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
  browser: { schema: 'formcad.offline-browser/v1', verifier: 'scripts/offline-browser-smoke.mjs',
    checks: ['brand', 'startup', 'template', 'plate100', 'plate150', 'projectDownload', 'stepDownload',
      'repeatedStepOwnership', 'projectReopen', 'sameProjectIdReopen', 'stepRoundTrip', 'legacyProject',
      'rejectedProjects', 'editDuringFileRead', 'concurrentFileSelection', 'oversizedProject', 'portableProject'] },
  output: { schema: 'formcad.offline-output/v1', verifier: 'scripts/formcad-offline-output.mjs',
    checks: ['plate100', 'plate150', 'plateSvg', 'assemblySvgBom', 'assemblyPdfSheetsAndBom', 'print',
      'chromiumPrintPdf', 'printVectorReadback', 'unicodeDirectPdf', 'unicodePrintFrame', 'unicodePrintReadback',
      'nativePrintPreview', 'unicodeNativePrintPreview'] },
  surfaces: { schema: 'formcad.offline-surfaces/v1', verifier: 'scripts/offline-surfaces-smoke.mjs',
    checks: ['initial', 'unchangedRebuild', 'parameterDependency', 'inspection', 'ui'] },
  surfaceUi: { schema: 'formcad.offline-surface-ui/v1', verifier: 'scripts/offline-surface-ui-smoke.mjs',
    checks: ['plane', 'thicken', 'undoRedo', 'editThickness', 'parameterRebuild', 'fileRoundTrip', 'advancedMode',
      'boundary', 'trim', 'extend', 'trimExtendRebuild', 'boundaryTrimExtendRoundTrip'] },
  sheetmetalUi: { schema: 'formcad.offline-sheetmetal-ui/v1', verifier: 'scripts/offline-sheetmetal-ui-smoke.mjs',
    checks: ['baseFlange', 'angle45', 'editAngle', 'undoRedo', 'invalidAngle', 'flatPattern', 'dxfBendLines', 'projectRoundTrip'] },
  meshUi: { schema: 'datumleaf.offline-mesh-ui/v1', verifier: 'scripts/offline-mesh-ui-smoke.mjs',
    checks: ['objImport', 'undoRedo', 'visibilityAndFit', 'formatDownloadsAndImports', 'modelMeshExport', 'rejections', 'cancelledRead', 'portableProject'] },
  bomUi: { schema: 'datumleaf.offline-bom/v1', verifier: 'scripts/offline-bom-smoke.mjs',
    checks: ['moduleExpansion', 'properties', 'exclusionsAndSave', 'replacementAndPnCollision', 'modelLink', 'narrowWorkspace'] },
  brep: { schema: 'formcad.offline-brep/v1', verifier: 'scripts/offline-brep-smoke.mjs',
    checks: ['partRoundTrip', 'assemblyPlacement', 'failClosed', 'uiRoundTrip'] },
};
const contracts = {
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

async function verifierErrors(root, report, file) {
  const expected = digest(await readFile(path.join(root, file)));
  return report.verifier?.sha256 === expected ? [] : ['Report verifier does not match the current test source'];
}

async function offlineErrors(root, report, kind, htmlSha256, platform, channel) {
  const contract = kinds[kind];
  const errors = await verifierErrors(root, report, contract.verifier);
  if (report.schema !== contract.schema) errors.push('Wrong report schema');
  if (report.ok !== true || report.failure) errors.push('Report did not pass');
  if ((report.html?.sha256 ?? report.htmlSha256) !== htmlSha256) errors.push('Report HTML does not match the release artifact');
  const env = report.environment ?? {};
  if (platform && env.platform !== platform) errors.push('Wrong operating system');
  if (!['linux', 'win32'].includes(env.platform)) errors.push('Operating system evidence is absent');
  if (channel && env.browserChannel !== channel) errors.push('Wrong browser channel');
  if (typeof (env.browser ?? env.browserVersion) !== 'string' || !(env.browser ?? env.browserVersion)) errors.push('Browser version is absent');
  if (typeof env.browserExecutable !== 'string' || !env.browserExecutable) errors.push('Browser executable is absent');
  if (typeof env.userAgent !== 'string' || !env.userAgent) errors.push('Browser user agent is absent');
  if (env.protocol !== 'file:' || env.freshContext !== true || (env.offline !== true && env.browserContextOffline !== true)) errors.push('Fresh file:// offline execution was not recorded');
  const errorFields = ['browser', 'output'].includes(kind) ? ['pageErrors', 'consoleErrors', 'networkRequests'] : ['errors', 'networkRequests'];
  for (const field of errorFields) if (!Array.isArray(report[field]) || report[field].length !== 0) errors.push(field + ' must be an empty array');
  for (const check of contract.checks) if (!isObject(report.checks?.[check])) errors.push('Missing check: ' + check);
  if (kind === 'output' && (env.headless !== false || report.checks?.nativePrintPreview?.cancelled !== true || report.checks?.unicodeNativePrintPreview?.cancelled !== true)) errors.push('Native print preview completion is absent');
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
      } else {
        const contract = contracts[gate.id];
        if (!contract) throw new Error('No acceptance validator for this gate; it remains incomplete');
        result.reasons.push(...await offlineErrors(root, report, contract[0], htmlSha256, contract[1], contract[2]));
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
