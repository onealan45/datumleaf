import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createStudioBom } from '../src/static/studio-bom.js';
import { createProjectUnitsFixtures, PROJECT_UNITS_ORACLE } from '../tests/fixtures/project-units.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--html', '--report', '--executable', '--channel'].includes(key) && process.argv[index + 1],
    'Use --executable PATH or --channel chrome|msedge, optionally --html PATH --report PATH.');
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report || 'reports/offline-project-units/report.json'), output = dirname(reportPath);
await mkdir(output, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const executable = options.executable || process.env.PUPPETEER_EXECUTABLE_PATH || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const dependencies = ['tests/fixtures/project-units.mjs', 'tests/fixtures/measurement-ui.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json',
  'src/static/studio-bom.js', 'src/static/studio-v5-runtime-document.js', 'src/static/studio-v5-inspection.js'];
const report = { schema: 'datumleaf.offline-project-units/v1', ok: false, startedAt: new Date().toISOString(),
  verifier: { path: 'scripts/offline-project-units-smoke.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(dependencies.map(async path => ({ path, sha256: hash(await readFile(resolve(root, path))) }))) },
  htmlSha256: hash(await readFile(htmlPath)), environment: { platform: process.platform, node: process.version,
    browserExecutable: options.channel || executable, browserChannel, protocol: 'file:', offline: true, headless: true, freshContext: true },
  checks: {}, exports: [], downloads: [], errors: [], networkRequests: [] };
const near = (actual, expected, label, tolerance = 1e-6) => assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' != ' + expected);
let browser, context, page, scope;
const field = name => page.locator('#bw-v5-command-fields [name="' + name + '"]');
const state = () => page.evaluate(() => ({ document: JSON.parse(window.__bwStudio.docJson()), canonicalHash: window.__bwStudio.canonicalHash(),
  revision: window.__bwStudio.documentRevision(), bodies: window.__bwStudio.bodyResults().map(body => ({ bodyId: body.bodyId,
    geometry: body.geometry, error: body.error, lastValid: Boolean(body.lastValid) })) }));
async function settled(previous = -1) {
  await page.waitForFunction(({ previous, scope }) => {
    const studio = window.__bwStudio;
    return studio?.projectId() === 'project-units-' + scope && studio.mode().kind === 'idle'
      && studio.documentRevision() > previous && studio.appliedRevision() === studio.documentRevision();
  }, { previous, scope }, { timeout: 120000 });
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
  const result = await state(); assert.equal(result.bodies.length, scope === 'part' ? 1 : 2);
  assert(result.bodies.every(body => body.geometry?.valid && body.geometry?.brepValid && !body.lastValid && !body.error));
  return result;
}
async function open(path) {
  await context?.close();
  context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle' && window.__bwStudio.documentRevision() > 0
    && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision(), null, { timeout: 120000 });
  const previous = (await state()).revision; await page.locator('#bw-open-file').setInputFiles(path);
  await settled(previous);
  await page.locator('[data-workspace="' + (scope === 'part' ? 'solid' : 'assembly') + '"]').click();
  return state();
}
async function inspection() {
  const before = await state();
  await page.locator('[data-inspection-command="measurements"]:visible').click();
  return inspectionResult(before.canonicalHash);
}
async function inspectionResult(canonicalHash) {
  await page.waitForFunction(hash => {
    const result = window.__bwStudio.inspectionResult();
    return result?.mode === 'measurements' && result.effectiveDocumentHash === hash;
  }, canonicalHash, { timeout: 120000 });
  const result = await page.evaluate(() => window.__bwStudio.inspectionResult()); assert.deepEqual(result.errors, []);
  return result;
}
async function selectBase() {
  if (scope === 'part') await page.locator('[data-body-id="body-base-block"] [data-body-action="select"]').click();
  else await page.locator('[data-occurrence-id="occurrence-base"] > [data-occurrence-action="select"]').click();
}
async function addMeasurement(kind, name, predicate) {
  await selectBase(); await page.locator('[data-inspection-command="measure"]:visible').click();
  await page.locator('#bw-v5-command').waitFor({ state: 'visible' });
  await field('name').fill(name); await field('measurementKind').selectOption(kind);
  const choices = await page.evaluate(() => document.getElementById('bw-v5-command').__measurementChoices);
  const matches = choices.map((reference, index) => ({ reference, index })).filter(entry => predicate(entry.reference));
  assert.equal(matches.length, 1, 'One exact visible reference must match ' + name);
  await field('reference0').selectOption(String(matches[0].index));
  const before = await state(); await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(() => !document.getElementById('bw-v5-command').open || Boolean(document.getElementById('bw-v5-command-error').textContent));
  assert.equal(await page.locator('#bw-v5-command-error').textContent(), ''); await settled(before.revision);
}
function assertCanonicalReadouts(result, units, chinese) {
  const oracle = PROJECT_UNITS_ORACLE[scope], aggregate = result.aggregate;
  near(aggregate.volumeMm3, oracle.volumeMm3, 'Exact aggregate volume'); near(aggregate.surfaceAreaMm2, oracle.surfaceAreaMm2, 'Exact aggregate area');
  near(aggregate.massKg, oracle.massKg, 'Exact mass', 1e-10);
  aggregate.centerOfMassMm.forEach((value, index) => near(value, oracle.centerMm[index], 'Exact center'));
  const length = result.measurementResults.find(item => item.name === 'Unit length');
  const coordinates = result.measurementResults.find(item => item.name === 'Unit coordinates');
  assert(length?.valid && coordinates?.valid); near(length.value, 8, 'Exact edge length remains mm');
  assert.equal(length.unit, 'mm'); assert.equal(coordinates.unit, 'mm');
  coordinates.value.forEach((value, index) => near(value, [-10, -5, 8][index], 'Exact coordinates remain mm'));
  const factor = units === 'in' ? 25.4 : 1, digits = units === 'in' ? 6 : 3;
  const text = (value, exponent = 1) => (value / factor ** exponent).toFixed(digits);
  return { volume: (chinese ? '體積 · ' : 'Volume: ') + text(oracle.volumeMm3, 3) + ' ' + units + '³',
    area: (chinese ? '表面積 · ' : 'Surface area: ') + text(oracle.surfaceAreaMm2, 2) + ' ' + units + '²',
    mass: (chinese ? '質量 · ' : 'Mass: ') + oracle.massKg.toFixed(6) + ' kg',
    center: (chinese ? '重心 · ' : 'Center of mass: ') + oracle.centerMm.map(value => text(value)).join(', ') + ' ' + units,
    length: 'Unit length: ' + text(8) + ' ' + units,
    coordinates: 'Unit coordinates: ' + [-10, -5, 8].map(value => text(value)).join(' × ') + ' ' + units };
}
async function verifyVisible(result, units) {
  const expected = assertCanonicalReadouts(result, units, (await page.locator('html').getAttribute('lang')) !== 'en');
  const visible = await page.locator('#bw-context').innerText();
  for (const text of Object.values(expected)) assert(visible.includes(text), 'Missing converted readout: ' + text + '\n' + visible);
  assert.equal(await page.locator('#bw-project-units').inputValue(), units);
  assert.match(await page.locator('#bw-project-input-units').textContent(), /mm.*°/);
  return expected;
}
async function download(selector, filename) {
  const [item] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.locator(selector).click()]);
  assert.equal(await item.failure(), null); const path = resolve(output, filename); await item.saveAs(path);
  const bytes = await readFile(path), evidence = { path: filename, sha256: hash(bytes), bytes: bytes.length };
  report.downloads.push(evidence); return { ...evidence, absolutePath: path, bytes };
}

try {
  browser = await chromium.launch({ ...(options.channel ? { channel: options.channel } : { executablePath: executable }), headless: true,
    args: process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [] });
  report.environment.browserVersion = browser.version();
  const fixtures = createProjectUnitsFixtures(JSON.parse(await readFile(resolve(root, dependencies[2]), 'utf8')));
  for (const current of ['part', 'assembly']) {
    scope = current; const fixturePath = resolve(output, scope + '-source.mcad');
    await writeFile(fixturePath, JSON.stringify(fixtures[scope]) + '\n');
    await open(fixturePath); report.environment.userAgent ||= await page.evaluate(() => navigator.userAgent);
    const at = (point, expected) => point?.length === expected.length && point.every((value, index) => Math.abs(value - expected[index]) < 1e-6);
    await addMeasurement('edge-length', 'Unit length', ref => ref.topologySignature.kind === 'edge'
      && at(ref.topologySignature.p, [-10, -5, 4]) && Math.abs(ref.topologySignature.l - 8) < 1e-6);
    await addMeasurement('coordinate', 'Unit coordinates', ref => ref.topologySignature.kind === 'vertex' && at(ref.topologySignature.p, [-10, -5, 8]));
    const millimetres = await inspection(), before = await state(), beforeBom = createStudioBom(before.document);
    const mmText = await verifyVisible(millimetres, 'mm');
    await page.locator('#bw-project-units').selectOption('in');
    const inches = await settled(before.revision);
    const expectedCanonical = structuredClone(before.document); expectedCanonical.units = 'in';
    assert.deepEqual(inches.document, expectedCanonical); assert.deepEqual(inches.bodies, before.bodies);
    assert.deepEqual(createStudioBom(inches.document), beforeBom);
    const inchResult = await inspectionResult(inches.canonicalHash), inchText = await verifyVisible(inchResult, 'in');
    assert.deepEqual(inchResult.aggregate, millimetres.aggregate); assert.deepEqual(inchResult.measurementResults, millimetres.measurementResults);
    await page.locator('#bw-undo').click(); const undone = await settled(inches.revision);
    assert.equal(undone.document.units, 'mm'); assert.deepEqual(undone.document, before.document);
    await verifyVisible(await inspection(), 'mm');
    await page.locator('#bw-redo').click(); const redone = await settled(undone.revision);
    assert.equal(redone.document.units, 'in'); assert.deepEqual(redone.document, inches.document);
    await verifyVisible(await inspection(), 'in');
    const saved = await download('#bw-save-file', scope + '-inches.mcad');
    const savedProject = JSON.parse(saved.bytes.toString('utf8')); assert.equal(savedProject.units, 'in');
    const reopened = await open(saved.absolutePath); assert.deepEqual(reopened.bodies, before.bodies);
    const reopenedReadouts = await verifyVisible(await inspection(), 'in');
    assert.deepEqual(reopenedReadouts, inchText);
    if (scope === 'assembly') {
      for (const id of ['occurrence-base', 'occurrence-moving']) await page.locator('[data-occurrence-export="' + id + '"]').check();
    } else await selectBase();
    await page.locator('[data-workspace="output"]').click();
    const exported = await download('[data-command-target="bw-export-step"]:visible', scope + '-inches.step');
    assert.match(exported.bytes.toString('utf8'), /SI_UNIT\(\.MILLI\.,\.METRE\.\)/);
    report.exports.push({ scope, path: exported.path, sha256: exported.sha256 });
    report.checks[scope] = { canonicalOnlyUnitsChanged: true, physicalGeometryUnchanged: true, densityMassAndBomUnchanged: true,
      physicalBodies: inches.bodies, bom: beforeBom.flatRows, originalReadouts: mmText, inchReadouts: inchText, exactProperties: inchResult.aggregate,
      undoRedo: true, freshContextReopen: true, savedSha256: saved.sha256, stepSha256: exported.sha256 };
    console.log(JSON.stringify({ stage: scope + '-units-complete' }));
  }
  const beforeInvalid = await state(), invalid = structuredClone(beforeInvalid.document); invalid.units = 'furlong';
  const invalidPath = resolve(output, 'unknown-units.mcad'); await writeFile(invalidPath, JSON.stringify(invalid) + '\n');
  await page.locator('#bw-open-file').setInputFiles(invalidPath);
  await page.waitForFunction(() => /units must be mm or in/i.test(document.getElementById('bw-studio-msg').textContent));
  assert.equal((await state()).canonicalHash, beforeInvalid.canonicalHash);
  report.checks.unknownUnitsRejected = { diagnostic: await page.locator('#bw-studio-msg').textContent(), documentUnchanged: true };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error.stack };
  if (page) {
    try { report.failure.state = await state(); report.failure.visibleInspection = await page.locator('#bw-context').innerText(); } catch {}
    try { await page.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }); } catch {}
  }
} finally {
  await browser?.close(); report.finishedAt = new Date().toISOString(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
