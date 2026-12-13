import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--html', '--report', '--executable', '--channel'].includes(key) && process.argv[index + 1]);
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const output = resolve(root, options.report || 'reports/offline-planar-face/report.json');
await mkdir(dirname(output), { recursive: true });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const fixturePath = 'tests/fixtures/external-boss-plate.step';
const browserExecutable = options.channel || options.executable || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/iu.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/iu.test(browserExecutable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-planar-face/v1', ok: false, checks: {}, exports: [],
  verifier: { path: 'scripts/offline-planar-face-smoke.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))),
    dependencies: [{ path: fixturePath, sha256: digest(await readFile(resolve(root, fixturePath))) }] },
  htmlSha256: digest(await readFile(htmlPath)),
  environment: { browserExecutable, browserChannel, platform: process.platform, headless: true, protocol: 'file:', offline: true, freshContext: true },
  errors: [], networkRequests: [] };
const baseVolume = 100 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8 + 20 * 16 * 4;
const volume = angle => baseVolume - 60 * 8 ** 2 * Math.tan(angle * Math.PI / 180) / 2;
const near = (actual, expected, tolerance = 2e-5) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
let browser, context, page;
const field = name => page.locator(`#bw-v5-command [name="${name}"]`);
async function state() {
  return page.evaluate(() => ({ document: JSON.parse(window.__bwStudio.docJson()), revision: window.__bwStudio.documentRevision(),
    undoDepth: window.__bwStudio.undoDepth(), redoDepth: window.__bwStudio.redoDepth() }));
}
async function open() {
  await context?.close();
  context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', request => { if (/^https?:/iu.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle'
    && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision(), null, { timeout: 90000 });
}
async function exact(angle) {
  await page.waitForFunction(expected => {
    const studio = window.__bwStudio, body = studio?.bodyResults()[0];
    return studio?.mode().kind === 'idle' && studio.appliedRevision() === studio.documentRevision()
      && body?.geometry?.valid && Math.abs(body.geometry.volume - expected) < 2e-5;
  }, volume(angle), { timeout: 90000 });
  const result = await page.evaluate(() => ({ errors: window.__bwStudio.errors(), triangles: window.__bwStudio.triCount(),
    bodies: window.__bwStudio.bodyResults().map(body => ({ bodyId: body.bodyId, geometry: body.geometry, error: body.error, lastValid: body.lastValid })) }));
  assert.deepEqual(result.errors, []); assert.equal(result.bodies.length, 1); assert(result.triangles > 0);
  const body = result.bodies[0], geometry = body.geometry, tangent = Math.tan(angle * Math.PI / 180);
  assert(geometry.valid && geometry.brepValid && !body.error && !body.lastValid);
  assert.equal(geometry.solidCount, 1); assert.equal(geometry.faceCount, 15); near(geometry.volume, volume(angle));
  const moments = [-60 * (50 * tangent * 8 ** 2 / 2 - tangent ** 2 * 8 ** 3 / 6), 0,
    (48000 - 4 * Math.PI * 3 ** 2 * 8) * 4 + 1280 * 10 - 60 * tangent * 8 ** 3 / 3];
  geometry.centerOfMass.forEach((value, index) => near(value, moments[index] / volume(angle), 1e-7));
  geometry.bounds.flat().forEach((value, index) => near(value, [-50, -30, 0, 50 + Math.max(0, -8 * tangent), 30, 12][index]));
  return { angle, ...geometry, triangles: result.triangles };
}
async function openDraft() {
  await page.locator('[data-workspace="solid"]').click();
  await page.locator('[data-v5-command="draft"]').click();
  await page.waitForFunction(() => document.getElementById('bw-v5-command').open);
  await field('neutralPlaneDatumId').selectOption('datum-origin-xy');
  const faces = await field('topology').locator('option').evaluateAll(elements => elements
    .filter(element => /centre 50, 0, 4 · normal 1, 0, 0/u.test(element.textContent)).map(element => element.value));
  assert.equal(faces.length, 1, 'The right planar face must have one visible geometric choice: ' + await field('topology').textContent());
  await field('topology').selectOption(faces[0]);
}
async function apply(angle) {
  await field('angle').fill(String(angle)); await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(() => !document.getElementById('bw-v5-command').open
    || document.getElementById('bw-v5-command-error').textContent.length > 0, null, { timeout: 90000 });
  assert.equal(await page.locator('#bw-v5-command-error').textContent(), '');
  assert.equal(await page.locator('#bw-v5-command').evaluate(element => element.open), false);
  return exact(angle);
}
async function edit() {
  const document = (await state()).document;
  const feature = document.partDefinitions.find(part => part.id === document.rootDocument.partId).features.find(item => item.type === 'draft');
  assert(feature); await page.locator(`#bw-history [data-edit="${feature.id}"]`).click();
  await page.waitForFunction(() => document.getElementById('bw-v5-command').open);
  return feature.id;
}
async function download(selector, filename) {
  const pending = page.waitForEvent('download', { timeout: 120000 }); await page.locator(selector).click(); const item = await pending;
  assert.equal(await item.failure(), null); const path = resolve(dirname(output), filename); await item.saveAs(path); return path;
}
async function exportStep(filename, angle) {
  await page.locator('[data-workspace="output"]').click();
  const path = await download('[data-command-target="bw-export-step"]:visible', filename);
  const bytes = await readFile(path); assert.match(bytes.toString(), /MANIFOLD_SOLID_BREP/u);
  report.exports.push({ filename, angle, sha256: digest(bytes) }); return path;
}
try {
  browser = await chromium.launch({ headless: true,
    ...(options.channel ? { channel: options.channel } : { executablePath: browserExecutable }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version(); await open(); report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await page.locator('#bw-open-file').setInputFiles(resolve(root, fixturePath));
  await exact(0);
  if ((await state()).document.rootDocument.kind === 'assembly') {
    await page.locator('[data-occurrence-id] [data-occurrence-action="select"]').first().click();
    await page.locator('[data-occurrence-context="edit"]').click();
    await page.waitForFunction(() => JSON.parse(window.__bwStudio.docJson()).rootDocument.kind === 'part');
  }
  report.checks.importedGeometry = await exact(0);
  await page.locator('[data-body-id] [data-body-action="select"]').first().click();
  const before = await state(); await openDraft(); await field('angle').fill('10');
  await page.locator('#bw-v5-command-cancel').click(); assert.deepEqual(await state(), before);
  report.checks.cancelPreservesProject = { activeDocumentUnchanged: true };
  await openDraft(); await field('angle').fill('0'); await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(() => document.getElementById('bw-v5-command-error').textContent.length > 0);
  assert.deepEqual(await state(), before);
  report.checks.invalidAngle = { activeDocumentUnchanged: true, message: await page.locator('#bw-v5-command-error').textContent() };
  await page.locator('#bw-v5-command-cancel').click(); await openDraft(); report.checks.positiveFive = await apply(5);
  await exportStep('positive-five.step', 5);
  const featureId = await edit(); report.checks.editedTen = await apply(10); await exportStep('edited-ten.step', 10);
  await page.locator('#bw-undo').click(); await exact(5); await page.locator('#bw-redo').click(); await exact(10);
  report.checks.undoRedo = { stableFeatureId: featureId, restoredAngle: 10 };
  assert.equal(await edit(), featureId); report.checks.negativeFive = await apply(-5);
  const finalDocument = (await state()).document;
  const projectPath = await download('#bw-save-file', 'planar-face-ui.mcad');
  assert.deepEqual(JSON.parse(await readFile(projectPath, 'utf8')), finalDocument);
  const stepPath = await exportStep('negative-five.step', -5);
  await page.screenshot({ path: resolve(dirname(output), 'planar-face-ui.png') });
  await open(); await page.locator('#bw-open-file').setInputFiles(projectPath);
  report.checks.freshContextReopen = await exact(-5); assert.deepEqual((await state()).document, finalDocument);
  await open(); await page.locator('#bw-open-file').setInputFiles(stepPath); report.checks.browserStepReadback = await exact(-5);
  report.checks.savedArtifacts = { projectSha256: digest(await readFile(projectPath)), stepSha256: digest(await readFile(stepPath)) };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error.stack };
  if (page) {
    report.failure.live = await page.evaluate(() => ({ command: document.getElementById('bw-v5-command-error')?.textContent,
      message: document.getElementById('bw-studio-msg')?.textContent, errors: window.__bwStudio?.errors(), mode: window.__bwStudio?.mode() })).catch(() => null);
    await page.screenshot({ path: resolve(dirname(output), 'failure.png') }).catch(() => {});
  }
} finally { await browser?.close(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), failure: report.failure }));
if (!report.ok) process.exitCode = 1;
