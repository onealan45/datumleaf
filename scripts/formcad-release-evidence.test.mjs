import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fingerprintInputs, htmlArtifact, validateExternalEvidence, checkRelease, equipmentOutputArtifactErrors } from './formcad-release-evidence.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const browserChecks = ['brand', 'startup', 'template', 'plate100', 'plate150', 'projectDownload', 'stepDownload',
  'repeatedStepOwnership', 'projectReopen', 'sameProjectIdReopen', 'stepRoundTrip', 'legacyProject',
  'rejectedProjects', 'editDuringFileRead', 'concurrentFileSelection', 'oversizedProject', 'portableProject'];

async function equipmentArtifactFixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'datumleaf-equipment-artifacts-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'scripts'));
  await mkdir(path.join(root, 'reports'));
  const verifier = '# Synthetic artifact-contract fixture; not an executed inspection.';
  await writeFile(path.join(root, 'scripts/formcad-inspect-equipment-output.py'), verifier);
  const child = { schema: 'datumleaf.equipment-output-inspection/v1', ok: true,
    verifier: { sha256: sha(verifier) } };
  for (const [key, file, bytes] of [['svg', 'drawing.svg', '<svg/>'], ['csv', 'bom.csv', 'PN,Quantity\nPN-1,2\n'],
    ['native', 'native.json', '{"fixture":"native"}'], ['projection', 'projection.json', '{"fixture":"layout"}']]) {
    await writeFile(path.join(root, 'reports', file), bytes);
    child[key] = { file, bytes: Buffer.byteLength(bytes), sha256: sha(bytes) };
  }
  const childBytes = JSON.stringify(child);
  await writeFile(path.join(root, 'reports/inspection.json'), childBytes);
  const report = { checks: { drawingAndBom: { outputInspection: { file: 'inspection.json', sha256: sha(childBytes), result: child } } } };
  return { root, report, child, check: () => equipmentOutputArtifactErrors(root, report, 'reports') };
}

test('equipment artifact contract reads all actual files, not only claimed hashes', async t => {
  const f = await equipmentArtifactFixture(t);
  assert.deepEqual(await f.check(), []);
});

for (const key of ['svg', 'csv', 'native', 'projection']) {
  test('equipment gate rejects substituted ' + key + ' bytes with the same claimed passed report', async t => {
    const f = await equipmentArtifactFixture(t);
    await writeFile(path.join(f.root, 'reports', f.child[key].file), 'substituted bytes');
    assert.match((await f.check()).join('\n'), /actual.*bytes differ/);
  });
}

test('equipment gate rejects replaced or missing independent reports and stale verifier source', async t => {
  const f = await equipmentArtifactFixture(t);
  await writeFile(path.join(f.root, 'scripts/formcad-inspect-equipment-output.py'), '# changed verifier');
  assert.match((await f.check()).join('\n'), /verifier/);
  await writeFile(path.join(f.root, 'reports/inspection.json'), '{"ok":true}');
  assert.match((await f.check()).join('\n'), /was replaced/);
  await rm(path.join(f.root, 'reports/inspection.json'));
  assert((await f.check()).length > 0);
});

test('equipment gate rejects an inspection filename escaping its artifact directory', async t => {
  const f = await equipmentArtifactFixture(t);
  f.report.checks.drawingAndBom.outputInspection.file = '../inspection.json';
  assert.match((await f.check()).join('\n'), /local filename/);
});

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

test('native IGES evidence binds all four exported files and the complete browser report', async t => {
  const f = await fixture(t);
  await f.write('scripts/offline-iges-smoke.mjs', 'fixture IGES browser verifier');
  await f.write('scripts/formcad-iges-native.py', '# fixture IGES native verifier');
  const ids = ['solid-mm', 'solid-inch', 'open-face-mm', 'mixed-mm'];
  const browser = { schema: 'formcad.offline-iges/v1', ok: true, environment: f.browser.environment,
    verifier: { sha256: sha('fixture IGES browser verifier') }, htmlSha256: f.browser.html.sha256,
    checks: Object.fromEntries([...ids, 'refusals'].map(id => [id, {}])), errors: [], networkRequests: [],
    exports: ids.map(id => ({ id, file: { sha256: sha(id + ' IGES bytes') } })) };
  await f.write('reports/iges-browser.json', browser);
  const native = { schema: 'formcad.iges-native/v1', ok: true, stage: 'readback',
    verifier: { sha256: sha('# fixture IGES native verifier') }, environment: { cadquery: 'fixture', nativeOCP: 'fixture' },
    htmlSha256: browser.htmlSha256, browserReport: { sha256: sha(await readFile(path.join(f.root, 'reports/iges-browser.json'))) },
    checks: Object.fromEntries(browser.exports.map(entry => [entry.id, { file: entry.file, nativeGeometry: Array.from({ length: entry.id === 'mixed-mm' ? 2 : 1 }, () => ({})) }])) };
  f.matrix.externalGates.push({ id: 'independent-iges-cad' });
  f.inventory.reports['independent-iges-cad'] = { path: 'reports/iges-native.json', sourceReport: 'reports/iges-browser.json' };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/iges-native.json', native);
  assert.equal((await f.external()).accepted, true);
  const original = native.checks['solid-inch'].file;
  native.checks['solid-inch'].file = { sha256: sha('substituted file') }; await f.write('reports/iges-native.json', native);
  assert.equal((await f.external()).accepted, false);
  native.checks['solid-inch'].file = original; native.browserReport.sha256 = sha('different browser report'); await f.write('reports/iges-native.json', native);
  assert.equal((await f.external()).accepted, false);
});

test('planar rotation native readback binds all three angles to the actual browser exports', async t => {
  const f = await fixture(t);
  await mkdir(path.join(f.root, 'tests/fixtures'), { recursive: true });
  await f.write('tests/fixtures/external-boss-plate.step', 'fixture plate');
  await f.write('scripts/offline-planar-face-smoke.mjs', 'fixture planar browser verifier');
  await f.write('scripts/formcad-planar-face-native.py', '# fixture planar native verifier');
  const exports = [['positive-five.step', 5], ['edited-ten.step', 10], ['negative-five.step', -5]]
    .map(([filename, angle]) => ({ filename, angle, sha256: sha(filename) }));
  const checks = Object.fromEntries(['importedGeometry', 'cancelPreservesProject', 'invalidAngle', 'positiveFive', 'editedTen', 'negativeFive', 'undoRedo', 'freshContextReopen', 'browserStepReadback', 'savedArtifacts'].map(name => [name, {}]));
  checks.cancelPreservesProject.activeDocumentUnchanged = true; checks.invalidAngle.activeDocumentUnchanged = true;
  const browser = { schema: 'datumleaf.offline-planar-face/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: f.browser.environment, verifier: { sha256: sha('fixture planar browser verifier'),
      dependencies: [{ path: 'tests/fixtures/external-boss-plate.step', sha256: sha('fixture plate') }] },
    checks, exports, errors: [], networkRequests: [] };
  await f.write('reports/planar-browser.json', browser);
  const native = { schema: 'datumleaf.planar-face-native/v1', ok: true, htmlSha256: browser.htmlSha256,
    verifier: { sha256: sha('# fixture planar native verifier') }, environment: { cadquery: 'fixture', nativeOCP: 'fixture' },
    sourceReport: { sha256: sha(await readFile(path.join(f.root, 'reports/planar-browser.json'))) },
    checks: Object.fromEntries(exports.map(file => [file.filename, { ...file, validSolid: true, rotatedPlane: { normal: [1, 0, 0] } }])) };
  f.matrix.externalGates.push({ id: 'independent-planar-face-cad' });
  f.inventory.reports['independent-planar-face-cad'] = { path: 'reports/planar-native.json', sourceReport: 'reports/planar-browser.json' };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/planar-native.json', native);
  assert.equal((await f.external()).accepted, true);
  native.checks['negative-five.step'].angle = 5; await f.write('reports/planar-native.json', native);
  assert.equal((await f.external()).accepted, false);
  native.checks['negative-five.step'].angle = -5; native.checks['edited-ten.step'].sha256 = sha('substituted STEP');
  await f.write('reports/planar-native.json', native); assert.equal((await f.external()).accepted, false);
  native.checks['edited-ten.step'].sha256 = sha('edited-ten.step'); native.sourceReport.sha256 = sha('another browser report');
  await f.write('reports/planar-native.json', native); assert.equal((await f.external()).accepted, false);
});

test('external-hole evidence requires current fixtures, persistent linkage and actual saved-file identity', async t => {
  const f = await fixture(t);
  await mkdir(path.join(f.root, 'tests/fixtures'), { recursive: true });
  await f.write('tests/fixtures/external-hole-project.mjs', 'fixture linked holes');
  await f.write('scripts/offline-external-hole-smoke.mjs', 'fixture hole browser verifier');
  const browser = { schema: 'datumleaf.offline-external-holes/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: f.browser.environment, verifier: { sha256: sha('fixture hole browser verifier'),
      dependencies: [{ path: 'tests/fixtures/external-hole-project.mjs', sha256: sha('fixture linked holes') }] },
    checks: { uiProjectionAndCut: { referencesOnlyPersisted: true }, sourceEditAndAtomicFailure: { invalidPlaneRejectedBeforeMutation: true },
      freshOfflineReopen: { sourceChangeAfterReopen: true, projectSha256: sha('downloaded project') }, detach: { sourceEditNoLongerChangesTarget: true } },
    errors: [], networkRequests: [] };
  f.matrix.externalGates.push({ id: 'windows-chrome-offline-external-holes' });
  f.inventory.reports['windows-chrome-offline-external-holes'] = { path: 'reports/holes.json' };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/holes.json', browser);
  assert.equal((await f.external()).accepted, true);
  delete browser.checks.freshOfflineReopen.projectSha256; await f.write('reports/holes.json', browser);
  assert.equal((await f.external()).accepted, false);
  browser.checks.freshOfflineReopen.projectSha256 = sha('downloaded project'); browser.checks.freshOfflineReopen.sourceChangeAfterReopen = false;
  await f.write('reports/holes.json', browser); assert.equal((await f.external()).accepted, false);
  browser.checks.freshOfflineReopen.sourceChangeAfterReopen = true; await f.write('reports/holes.json', browser);
  await f.write('tests/fixtures/external-hole-project.mjs', 'changed fixture'); assert.equal((await f.external()).accepted, false);
});

test('drawing T12 requires both scale states, four tolerance cases and all five paper sizes', async t => {
  const f = await fixture(t);
  await f.write('scripts/formcad-drawing-t12.mjs', 'fixture T12 verifier');
  const dependencies = ['scripts/formcad-inspect-print.py', 'scripts/formcad-inspect-drawing-svg.py',
    'scripts/formcad-inspect-drawing-dxf.py', 'tests/fixtures/drawing-t12.mjs', 'tests/fixtures/drawing-svg.mjs', 'tests/cad-corpus/fillet-shell.partmode.json'];
  for (const file of dependencies) {
    await mkdir(path.dirname(path.join(f.root, file)), { recursive: true });
    await f.write(file, 'fixture dependency ' + file);
  }
  const linkedSvg = length => ({ sha256: sha('PDF ' + length), svg: { matchingVectorLengthsMm: [length], pdfComparison: { sha256: sha('PDF ' + length) } },
    dxf: { matchingVectorLengthsMm: [length], pdfComparison: { sha256: sha('PDF ' + length) }, audit: { errors: [], fixes: [] } } });
  const report = { ...f.browser, schema: 'formcad.offline-drawing-t12/v1',
    verifier: { sha256: sha('fixture T12 verifier'), dependencies: dependencies.map(file => ({ path: file, sha256: sha('fixture dependency ' + file) })) },
    checks: { initial: { modelMm: 100, paperMm: 50, ...linkedSvg(50) }, edit: { modelMm: 150, paperMm: 75, ...linkedSvg(75) },
      tolerances: { cases: [{}, {}, {}, {}] }, isoPaperSizes: { cases: ['a0', 'a1', 'a2', 'a3', 'a4'].map(size => ({ size })) },
      manufacturingSymbols: {}, activeSvgSheet: {}, freshReopen: {}, staleReference: { rejected: true, dxfMessage: 'Persistent topology is stale', downloads: [] }, repairedReference: {},
      activeDxfSheet: {}, outputControls: {}, hollowSection: { sha256: sha('hollow PDF'), dxf: { sectionContourCounts: [2], pdfComparison: { sha256: sha('hollow PDF') }, audit: { errors: [], fixes: [] } } },
      sectionSvgClipping: { sha256: sha('PDF section'), svg: { clipCount: 3, browserRaster: { sha256: sha('browser PNG') }, pdfComparison: { sha256: sha('PDF section') } } } } };
  f.matrix.externalGates = [{ id: 'windows-chrome-offline-drawing-t12' }];
  f.inventory.reports = { 'windows-chrome-offline-drawing-t12': { path: 'reports/t12.json' } };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/t12.json', report);
  assert.equal((await f.external()).accepted, true);
  const removed = report.checks.isoPaperSizes.cases.pop(); await f.write('reports/t12.json', report);
  assert.equal((await f.external()).accepted, false);
  report.checks.isoPaperSizes.cases.push(removed);
  report.checks.hollowSection.dxf.sectionContourCounts = [1];
  await f.write('reports/t12.json', report);
  assert.match((await f.external()).results[0].reasons.join(), /inner boundaries/);
  report.checks.hollowSection.dxf.sectionContourCounts = [2];
  report.checks.edit.dxf.audit.fixes.push('reader repaired entity');
  await f.write('reports/t12.json', report);
  assert.match((await f.external()).results[0].reasons.join(), /DXF scale/);
  report.checks.edit.dxf.audit.fixes = [];
  report.checks.sectionSvgClipping.svg.browserRaster.sha256 = '';
  await f.write('reports/t12.json', report);
  assert.match((await f.external()).results[0].reasons.join(), /clipping evidence/);
  report.checks.sectionSvgClipping.svg.browserRaster.sha256 = sha('browser PNG');
  await f.write('reports/t12.json', report);
  await f.write('scripts/formcad-inspect-drawing-svg.py', 'changed verifier implementation');
  assert.match((await f.external()).results[0].reasons.join(), /verifier dependency/);
});

test('XCAF native readback binds metadata oracles, actual browser exports and unchanged shared resources', async t => {
  const f = await fixture(t);
  const ids = ['ap214-mm', 'ap242-mm', 'ap214-inch'];
  const dir = 'tests/fixtures/step-xcaf/';
  await mkdir(path.join(f.root, dir), { recursive: true });
  await f.write('scripts/offline-step-xcaf-smoke.mjs', 'fixture XCAF browser verifier');
  await f.write('scripts/formcad-step-xcaf-native.py', '# fixture XCAF native verifier');
  for (const id of ids) await f.write(dir + id + '.step', id + ' source');
  const fixtures = { cases: ids.map(id => ({ id, source: { sha256: sha(id + ' source') }, sourceUnits: id.endsWith('inch') ? 'in' : 'mm' })) };
  await f.write(dir + 'fixtures.json', fixtures);
  const dependencies = await Promise.all(['fixtures.json', ...ids.map(id => id + '.step')].map(async file => ({ path: dir + file, sha256: sha(await readFile(path.join(f.root, dir, file))) })));
  const browser = { schema: 'datumleaf.offline-step-xcaf/v1', ok: true, htmlSha256: f.browser.html.sha256,
    environment: f.browser.environment, verifier: { sha256: sha('fixture XCAF browser verifier'), dependencies },
    checks: Object.fromEntries(fixtures.cases.map(fixture => [fixture.id, { source: fixture.source, sourceUnits: fixture.sourceUnits,
      saved: { sha256: sha(fixture.id + ' saved') }, parts: 3, assemblies: 2, sharedResources: 3, exactResourcesUnchanged: true,
      importedBodies: Array(6).fill({}), reopenedBodies: Array(6).fill({}) }])),
    exports: ids.map(id => ({ id, file: { sha256: sha(id + ' export') } })), errors: [], networkRequests: [] };
  browser.checks.rejectMalformedPreservesProject = { currentDocumentUnchanged: true };
  await f.write('reports/xcaf-browser.json', browser);
  const native = { schema: 'datumleaf.step-xcaf-native/v1', stage: 'readback', ok: true,
    verifier: { sha256: sha('# fixture XCAF native verifier') }, fixtures: { sha256: dependencies[0].sha256 },
    environment: { cadquery: 'fixture', nativeOCP: 'fixture' }, htmlSha256: browser.htmlSha256,
    browserReport: { sha256: sha(await readFile(path.join(f.root, 'reports/xcaf-browser.json'))) },
    checks: Object.fromEntries(browser.exports.map(item => [item.id, { source: item.file, graph: { definitions: Array(5).fill({}), leaves: Array(6).fill({}) } }])) };
  f.matrix.externalGates.push({ id: 'independent-step-xcaf-cad' });
  f.inventory.reports['independent-step-xcaf-cad'] = { path: 'reports/xcaf-native.json', sourceReport: 'reports/xcaf-browser.json' };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/xcaf-native.json', native);
  assert.equal((await f.external()).accepted, true);
  native.checks['ap214-inch'].source = { sha256: sha('substituted export') };
  await f.write('reports/xcaf-native.json', native); assert.equal((await f.external()).accepted, false);
  native.checks['ap214-inch'].source = browser.exports[2].file;
  browser.checks['ap214-inch'].exactResourcesUnchanged = false;
  await f.write('reports/xcaf-browser.json', browser);
  native.browserReport.sha256 = sha(await readFile(path.join(f.root, 'reports/xcaf-browser.json')));
  await f.write('reports/xcaf-native.json', native); assert.equal((await f.external()).accepted, false);
  browser.checks['ap214-inch'].exactResourcesUnchanged = true;
  await f.write('reports/xcaf-browser.json', browser);
  native.browserReport.sha256 = sha(await readFile(path.join(f.root, 'reports/xcaf-browser.json')));
  native.fixtures.sha256 = sha('different native oracles');
  await f.write('reports/xcaf-native.json', native); assert.equal((await f.external()).accepted, false);
});

test('cross-machine transfer rejects same-host reopen and substituted source files', async t => {
  const f = await fixture(t);
  await f.write('scripts/offline-transfer-smoke.mjs', 'fixture transfer verifier');
  f.browser.environment.hostId = sha('source machine'); f.browser.environment.hostIdMethod = 'sha256-hostname-v1';
  f.browser.checks.portableProject = { projectSha256: sha('actual saved project'), documentSha256: sha('canonical project') };
  await f.write('reports/browser.json', f.browser);
  const report = { schema: 'datumleaf.offline-transfer/v1', ok: true, html: f.browser.html,
    verifier: { sha256: sha('fixture transfer verifier') },
    sourceReport: { sha256: sha(await readFile(path.join(f.root, 'reports/browser.json'))) },
    transferredProject: { sha256: f.browser.checks.portableProject.projectSha256 },
    sourceEnvironment: f.browser.environment,
    environment: { ...f.browser.environment, hostId: sha('target machine') },
    checks: { freshOfflineStartup: {}, transferredExactGeometry: {
      documentSha256: f.browser.checks.portableProject.documentSha256, exactResourcesUnchanged: true, embeddedResourceCount: 1,
      geometry: { valid: true, brepValid: true, solidCount: 1, volume: 150 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8 } },
      targetSave: { documentUnchanged: true, sha256: sha('target saved file') } }, errors: [], networkRequests: [] };
  f.matrix.externalGates.push({ id: 'windows-cross-machine-portability' });
  f.inventory.reports['windows-cross-machine-portability'] = { path: 'reports/transfer.json', sourceReport: 'reports/browser.json' };
  await f.write('reports/evidence.json', f.inventory); await f.write('reports/transfer.json', report);
  assert.equal((await f.external()).accepted, true);
  report.environment.hostId = f.browser.environment.hostId;
  await f.write('reports/transfer.json', report); assert.equal((await f.external()).accepted, false);
  report.environment.hostId = sha('target machine'); report.transferredProject.sha256 = sha('different project');
  await f.write('reports/transfer.json', report); assert.equal((await f.external()).accepted, false);
  report.transferredProject.sha256 = f.browser.checks.portableProject.projectSha256;
  report.checks.transferredExactGeometry.geometry.volume += 1;
  await f.write('reports/transfer.json', report); assert.equal((await f.external()).accepted, false);
});

test('representative-scale acceptance cannot be approved with a status or unrelated report', async t => {
  const f = await fixture(t);
  f.matrix.externalGates.push({ id: 'windows-representative-scale', status: 'verified' });
  f.inventory.reports['windows-representative-scale'] = { path: 'reports/browser.json' };
  await f.write('reports/evidence.json', f.inventory);
  const result = await f.external();
  assert.equal(result.accepted, false);
  assert.match(result.results[1].reasons.join(), /Unexpected representative scale report schema/);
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
  await f.write('scripts/formcad-inspect-print.py', 'fixture print inspector');
  f.matrix.externalGates = [{ id: 'chrome-offline-drawing-output', status: 'verified' }];
  const report = structuredClone(f.browser);
  report.schema = 'formcad.offline-output/v1';
  report.verifier.sha256 = sha('fixture print verifier');
  report.verifier.dependencies = [{ path: 'scripts/formcad-inspect-print.py', sha256: sha('fixture print inspector') }];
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
