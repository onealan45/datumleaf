import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fingerprintInputs, htmlArtifact, validateExternalEvidence, checkRelease } from './formcad-release-evidence.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const browserChecks = ['brand', 'startup', 'template', 'plate100', 'plate150', 'projectDownload', 'stepDownload',
  'repeatedStepOwnership', 'projectReopen', 'sameProjectIdReopen', 'stepRoundTrip', 'legacyProject',
  'rejectedProjects', 'editDuringFileRead', 'concurrentFileSelection', 'oversizedProject', 'portableProject'];

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'datumleaf-evidence-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const directory of ['src/static', 'scripts', 'tests', 'dist', 'reports']) await mkdir(path.join(root, directory), { recursive: true });
  const write = async (file, value) => writeFile(path.join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
  await write('src/page.html', '<html>fixture</html>');
  await write('src/static/style.css', 'body { color: black }');
  await write('src/static/icon.svg', '<svg/>');
  await write('src/static/kernel.wasm', 'fixture wasm');
  await write('scripts/offline-browser-smoke.mjs', 'fixture verifier');
  await write('scripts/formcad-independent-cad.py', '# fixture native verifier');
  await write('scripts/build-offline.mjs', '// fixture builder');
  await write('package.json', { name: 'fixture' });
  await write('package-lock.json', { lockfileVersion: 3 });
  await write('tsconfig.json', {});
  await write('LICENSE', 'fixture license');
  const artifactText = '<html>fixture release</html>';
  await write('dist/Datumleaf.html', artifactText);
  const matrix = { schema: 'formcad.acceptance/v1', deliveryStatus: 'complete',
    requirements: [{ id: 'F01', implementationStatus: 'complete' }],
    scenarios: [{ id: 'T14', coverageStatus: 'complete' }],
    testRegistry: [{ id: 'fixture-regression' }],
    externalGates: [{ id: 'windows-chrome-offline', status: 'verified' }] };
  const browser = { schema: 'formcad.offline-browser/v1', ok: true,
    verifier: { sha256: sha('fixture verifier') },
    environment: { platform: 'win32', browserChannel: 'chrome', browser: '159',
      browserExecutable: 'C:/Chrome/chrome.exe', userAgent: 'fixture Chrome',
      protocol: 'file:', freshContext: true, browserContextOffline: true },
    html: { sha256: sha(artifactText) }, checks: Object.fromEntries(browserChecks.map(key => [key, {}])),
    pageErrors: [], consoleErrors: [], networkRequests: [] };
  browser.checks.stepDownload.sha256 = sha('fixture STEP');
  const inventory = { schema: 'formcad.external-evidence/v1', reports: {
    'windows-chrome-offline': { path: 'reports/browser.json' } } };
  await write('tests/formcad-acceptance.json', matrix);
  await write('reports/browser.json', browser);
  await write('reports/evidence.json', inventory);
  const refresh = async () => {
    await write('tests/formcad-acceptance.json', matrix);
    const fingerprint = await fingerprintInputs(root);
    const artifact = await htmlArtifact(root);
    await write('dist/offline-build.json', { ...artifact, inputFingerprint: fingerprint });
    const regression = { schema: 'formcad.regression-run/v1', regressionStatus: 'passed',
      revision: { inputsStable: true, initialInputs: fingerprint, finalInputs: fingerprint },
      acceptanceMatrixSha256: sha(await readFile(path.join(root, 'tests/formcad-acceptance.json'))),
      artifactAtStart: artifact, artifactAtEnd: artifact, results: [{ id: 'fixture-regression', status: 'passed' }] };
    await write('reports/regression.json', regression);
  };
  await refresh();
  const external = () => validateExternalEvidence(root, matrix, 'reports/evidence.json', sha(artifactText));
  const release = () => checkRelease(root, ['reports/regression.json'], 'reports/evidence.json');
  return { root, write, matrix, browser, inventory, external, release, refresh };
}

test('a current fixture report passes while a manually verified status alone cannot', async t => {
  const f = await fixture(t);
  assert.equal((await f.external()).accepted, true);
  await f.write('reports/evidence.json', { schema: 'formcad.external-evidence/v1', reports: {} });
  const result = await f.external();
  assert.equal(result.accepted, false);
  assert.match(result.results[0].reasons.join(), /path is required/);
});

for (const [name, change, reason] of [
  ['stale HTML', report => { report.html.sha256 = '0'.repeat(64); }, /HTML/],
  ['wrong platform', report => { report.environment.platform = 'linux'; }, /operating system/],
  ['wrong browser', report => { report.environment.browserChannel = 'msedge'; }, /browser channel/],
  ['missing browser identity', report => { delete report.environment.userAgent; }, /user agent/],
  ['old verifier', report => { report.verifier.sha256 = '0'.repeat(64); }, /verifier/],
  ['HTTP activity', report => { report.networkRequests.push('https://example.invalid/'); }, /networkRequests/],
  ['missing checks', report => { delete report.checks.stepRoundTrip; }, /Missing check/],
  ['missing file-safety evidence', report => { delete report.checks.editDuringFileRead; }, /Missing check/],
  ['failed report', report => { report.ok = false; }, /did not pass/],
]) {
  test('rejects ' + name + ' despite verified status', async t => {
    const f = await fixture(t);
    change(f.browser);
    await f.write('reports/browser.json', f.browser);
    const result = await f.external();
    assert.equal(result.accepted, false);
    assert.match(result.results[0].reasons.join(), reason);
  });
}

test('rejects a report path outside the repository', async t => {
  const f = await fixture(t);
  f.inventory.reports['windows-chrome-offline'].path = '../outside.json';
  await f.write('reports/evidence.json', f.inventory);
  const result = await f.external();
  assert.equal(result.accepted, false);
  assert.match(result.results[0].reasons.join(), /inside the repository/);
});

test('native CAD evidence must link to the exact STEP exported by this HTML', async t => {
  const f = await fixture(t);
  f.matrix.externalGates.push({ id: 'independent-step-cad', status: 'verified' });
  f.inventory.reports['independent-step-cad'] = { path: 'reports/native.json', sourceReport: 'reports/browser.json' };
  const native = { schema: 'formcad.independent-cad/v1', ok: true, verifier: { sha256: sha('# fixture native verifier') },
    environment: { cadquery: 'fixture', nativeOCP: 'fixture' }, sourceStep: { sha256: sha('fixture STEP') },
    checks: { independentPlateReadback: { valid: true, solidCount: 1 } } };
  await f.write('reports/evidence.json', f.inventory);
  await f.write('reports/native.json', native);
  assert.equal((await f.external()).accepted, true);
  native.sourceStep.sha256 = sha('different STEP');
  await f.write('reports/native.json', native);
  const result = await f.external();
  assert.equal(result.accepted, false);
  assert.match(result.results[1].reasons.join(), /not linked/);
});

test('unimplemented representative-scale acceptance cannot be approved with a status or unrelated report', async t => {
  const f = await fixture(t);
  f.matrix.externalGates.push({ id: 'windows-representative-scale', status: 'verified' });
  f.inventory.reports['windows-representative-scale'] = { path: 'reports/browser.json' };
  await f.write('reports/evidence.json', f.inventory);
  const result = await f.external();
  assert.equal(result.accepted, false);
  assert.match(result.results[1].reasons.join(), /No acceptance validator/);
});

test('release validation requires current complete regression and external evidence', async t => {
  const f = await fixture(t);
  assert.equal((await f.release()).ok, true);
  const missing = await checkRelease(f.root, [], undefined);
  assert.equal(missing.ok, false);
  assert(missing.reasons.some(reason => reason.includes('Current regression reports')));
  f.matrix.deliveryStatus = 'partial';
  await f.refresh();
  assert.equal((await f.release()).ok, false);
});

test('a passing regression for another artifact is rejected', async t => {
  const f = await fixture(t);
  const report = JSON.parse(await readFile(path.join(f.root, 'reports/regression.json')));
  report.artifactAtEnd.sha256 = '0'.repeat(64);
  await f.write('reports/regression.json', report);
  const result = await f.release();
  assert.equal(result.ok, false);
  assert(result.reasons.some(reason => reason.includes('current HTML artifact')));
});

test('fingerprints include template, CSS, icon, WASM, builder, license and lockfile with normalized paths', async t => {
  const f = await fixture(t);
  const original = await fingerprintInputs(f.root, true);
  for (const file of ['src/page.html', 'src/static/style.css', 'src/static/icon.svg', 'src/static/kernel.wasm',
    'scripts/build-offline.mjs', 'LICENSE', 'package-lock.json']) {
    assert(original.files.some(entry => entry.path === file));
  }
  assert(original.files.every(entry => !entry.path.includes('\\')));
  await f.write('src/static/style.css', 'body { color: white }');
  const changed = await fingerprintInputs(f.root);
  assert.notEqual(changed.digest, original.digest);
  const result = await f.release();
  assert.equal(result.ok, false);
  assert(result.reasons.some(reason => reason.includes('Build inputs changed')));
  assert(result.reasons.some(reason => reason.includes('source fingerprint is stale')));
});

test('drawing release evidence must contain completed native print previews', async t => {
  const f = await fixture(t);
  await f.write('scripts/formcad-offline-output.mjs', 'fixture print verifier');
  f.matrix.externalGates = [{ id: 'chrome-offline-drawing-output', status: 'verified' }];
  const report = structuredClone(f.browser);
  report.schema = 'formcad.offline-output/v1';
  report.verifier.sha256 = sha('fixture print verifier');
  report.environment.headless = false;
  const checks = ['plate100', 'plate150', 'plateSvg', 'assemblySvgBom', 'assemblyPdfSheetsAndBom', 'print',
    'chromiumPrintPdf', 'printVectorReadback', 'unicodeDirectPdf', 'unicodePrintFrame', 'unicodePrintReadback',
    'nativePrintPreview', 'unicodeNativePrintPreview'];
  report.checks = Object.fromEntries(checks.map(key => [key, {}]));
  report.checks.nativePrintPreview.cancelled = true;
  report.checks.unicodeNativePrintPreview.cancelled = true;
  await f.write('reports/print.json', report);
  await f.write('reports/evidence.json', { schema: 'formcad.external-evidence/v1',
    reports: { 'chrome-offline-drawing-output': { path: 'reports/print.json' } } });
  assert.equal((await f.external()).accepted, true);
  report.checks.nativePrintPreview.cancelled = false;
  await f.write('reports/print.json', report);
  const result = await f.external();
  assert.equal(result.accepted, false);
  assert.match(result.results[0].reasons.join(), /Native print preview/);
});
