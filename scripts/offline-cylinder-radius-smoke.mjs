import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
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
const reportPath = resolve(root, options.report || 'reports/offline-cylinder-radius/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const browserExecutable = options.channel || options.executable || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const report = {
  schema: 'datumleaf.offline-cylinder-radius/v1', ok: false,
  verifier: { path: 'scripts/offline-cylinder-radius-smoke.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(['tests/fixtures/external-boss-plate.step', 'scripts/formcad-external-direct-edit.mjs']
      .map(async path => ({ path, sha256: sha256(await readFile(resolve(root, path))) }))) },
  environment: { browserExecutable, browserChannel, platform: process.platform, headless: true, protocol: 'file:', freshContext: true, offline: true },
  htmlSha256: sha256(await readFile(htmlPath)), checks: {}, errors: [], networkRequests: [],
};
const volume = (radius) => 100 * 60 * 8 - Math.PI * (3 * 3 ** 2 + radius ** 2) * 8 + 20 * 16 * 4;
const close = (actual, expected) => assert(Math.abs(actual - expected) < 2e-5, `${actual} differs from ${expected}`);
let browser, page;

async function createPage() {
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', (request) => { if (/^https?:/iu.test(request.url())) report.networkRequests.push(request.url()); });
  const result = await context.newPage();
  result.setDefaultTimeout(30_000);
  result.on('pageerror', (error) => report.errors.push(String(error)));
  result.on('console', (message) => { if (message.type() === 'error') report.errors.push(message.text()); });
  await result.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await result.waitForFunction(() => {
    const studio = window.__bwStudio;
    return studio?.mode().kind === 'idle' && studio.appliedRevision() === studio.documentRevision();
  }, null, { timeout: 90_000 });
  return result;
}
async function documentState() {
  return page.evaluate(() => ({ document: JSON.parse(window.__bwStudio.docJson()), revision: window.__bwStudio.documentRevision(),
    canonicalHash: window.__bwStudio.canonicalHash(), undoDepth: window.__bwStudio.undoDepth(), redoDepth: window.__bwStudio.redoDepth() }));
}
async function exact(radius) {
  await page.waitForFunction((expected) => {
    const studio = window.__bwStudio;
    const body = studio?.bodyResults()[0];
    return studio?.mode().kind === 'idle' && studio.appliedRevision() === studio.documentRevision()
      && body?.geometry?.valid && Math.abs(body.geometry.volume - expected) < 2e-5;
  }, volume(radius), { timeout: 90_000 });
  const state = await page.evaluate(() => ({ errors: window.__bwStudio.errors(), triangles: window.__bwStudio.triCount(),
    topology: window.__bwStudio.topologyInventoryForTest(),
    bodies: window.__bwStudio.bodyResults().map((body) => ({ bodyId: body.bodyId, error: body.error, lastValid: body.lastValid,
      geometry: body.geometry })) }));
  assert.deepEqual(state.errors, []); assert(state.triangles > 0); assert.equal(state.bodies.length, 1);
  const body = state.bodies[0];
  assert(!body.error && !body.lastValid && body.geometry.valid && body.geometry.brepValid);
  assert.equal(body.geometry.solidCount, 1); assert.equal(body.geometry.faceCount, 15);
  close(body.geometry.volume, volume(radius));
  body.geometry.bounds.flat().forEach((value, index) => close(value, [-50, -30, 0, 50, 30, 12][index]));
  const target = state.topology.filter((face) => face.topologySignature?.topologyKind === 'cylindrical-face'
    && Math.abs(face.topologySignature.a[0] - 40) < 1e-6 && Math.abs(face.topologySignature.a[1] - 20) < 1e-6);
  assert.equal(target.length, 1); close(target[0].topologySignature.r, radius);
  return { ...body.geometry, targetFace: target[0].stableId, radius, triangles: state.triangles };
}
async function openRadius() {
  await page.locator('[data-workspace="solid"]').click();
  await page.locator('#bw-change-radius-open').click();
  await page.waitForFunction(() => document.getElementById('bw-direct-edit').open === true);
  assert.equal(await page.locator('#bw-direct-edit-radius-row').isVisible(), true);
  assert.equal(await page.locator('#bw-direct-edit-distance-row').isVisible(), false);
  const selected = await page.locator('#bw-direct-edit-target-face option').evaluateAll((elements) =>
    elements.filter((element) => /axis 40, 20,/u.test(element.textContent)).map((element) => element.value));
  assert.equal(selected.length, 1, 'The hole has one visible, persistently named UI choice');
  await page.locator('#bw-direct-edit-target-face').selectOption(selected[0]);
}
async function applyRadius(radius) {
  await page.locator('#bw-direct-edit-radius').fill(String(radius));
  await page.locator('#bw-direct-edit-apply').click();
  await page.waitForFunction(() => !document.getElementById('bw-direct-edit').open
    || document.getElementById('bw-direct-edit-error').textContent.length > 0, null, { timeout: 90_000 });
}
async function download(selector, filename) {
  const [item] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
  assert.equal(await item.failure(), null);
  const path = resolve(dirname(reportPath), filename); await item.saveAs(path); return path;
}

try {
  browser = await chromium.launch({ headless: true,
    ...(options.channel ? { channel: options.channel } : { executablePath: browserExecutable }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version();
  page = await createPage(); report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await page.locator('#bw-open-file').setInputFiles(resolve(root, 'tests/fixtures/external-boss-plate.step'));
  await page.waitForFunction(() => {
    const document = JSON.parse(window.__bwStudio.docJson());
    return document.partDefinitions?.some((part) => part.features.some((feature) => feature.type === 'imported-step'));
  }, null, { timeout: 120_000 });
  await exact(3);
  if ((await documentState()).document.rootDocument.kind === 'assembly') {
    await page.locator('[data-occurrence-id] [data-occurrence-action="select"]').first().click();
    await page.locator('[data-occurrence-context="edit"]').click();
    await page.waitForFunction(() => JSON.parse(window.__bwStudio.docJson()).rootDocument.kind === 'part');
  }
  report.checks.importedGeometry = await exact(3);
  const before = await documentState();
  await openRadius(); await page.locator('#bw-direct-edit-radius').fill('4');
  await page.locator('#bw-direct-edit-cancel').click();
  assert.deepEqual(await documentState(), before); report.checks.cancelPreservesProject = { activeDocumentUnchanged: true };
  await openRadius(); await applyRadius(12);
  assert.match(await page.locator('#bw-direct-edit-error').textContent(), /available clearance/iu);
  assert.deepEqual(await documentState(), before); report.checks.refusalPreservesProject = { activeDocumentUnchanged: true, oversizedRadiusRejected: true };
  await applyRadius(4);
  assert.equal(await page.locator('#bw-direct-edit-error').textContent(), '');
  report.checks.radiusThreeToFour = await exact(4);
  const edited = (await documentState()).document;
  const part = edited.partDefinitions.find((entry) => entry.id === edited.rootDocument.partId);
  assert.deepEqual(part.features.map((feature) => feature.type), ['imported-step', 'direct-edit']);
  assert.equal(part.features[1].operation, 'change-radius'); assert.equal(part.features[1].radius, 4);
  await page.locator('#bw-undo').click(); report.checks.undo = await exact(3);
  await page.locator('#bw-redo').click(); report.checks.redo = await exact(4);
  await page.locator(`#bw-history [data-edit="${part.features[1].id}"]`).click();
  assert.equal(await page.locator('#bw-direct-edit-radius').inputValue(), '4');
  await applyRadius('2 + 0.5'); report.checks.radiusUpdateAddsMaterial = await exact(2.5);
  assert.equal((await documentState()).document.partDefinitions.find((entry) => entry.id === part.id).features[1].radius, '2 + 0.5');
  await page.locator('#bw-undo').click(); await exact(4);
  const savedDocument = (await documentState()).document;
  const projectPath = await download('#bw-save-file', 'radius-ui.mcad');
  assert.deepEqual(JSON.parse(await readFile(projectPath, 'utf8')), savedDocument);
  await page.locator('[data-workspace="output"]').click();
  const stepPath = await download('[data-command-target="bw-export-step"]:visible', 'radius-ui.step');
  assert.match(await readFile(stepPath, 'utf8'), /MANIFOLD_SOLID_BREP/u);
  page = await createPage(); await page.locator('#bw-open-file').setInputFiles(projectPath);
  report.checks.freshContextProjectReopen = await exact(4);
  assert.deepEqual((await documentState()).document, savedDocument);
  const screenshot = resolve(dirname(reportPath), 'radius-ui.png');
  await page.screenshot({ path: screenshot }); report.screenshot = screenshot;
  page = await createPage(); await page.locator('#bw-open-file').setInputFiles(stepPath);
  report.checks.browserStepReadback = await exact(4);
  report.checks.savedArtifacts = { projectSha256: sha256(await readFile(projectPath)), stepSha256: sha256(await readFile(stepPath)) };
  // Replay all four edits in the single-file kernel, then export from the UI.
  const directory = dirname(reportPath);
  execFileSync(process.execPath, [resolve(root, 'scripts/formcad-external-direct-edit.mjs'),
    '--report', resolve(directory, 'history.json')], { timeout: 180_000 });
  const history = resolve(directory, 'external-edited.mcad');
  page = await createPage();
  await page.locator('#bw-open-file').setInputFiles(history);
  const expected = 105 * 60 * 8 - Math.PI * (3 * 3 ** 2 + 4 ** 2) * 8 - 20 * 6 * 8;
  await page.waitForFunction(value => {
    const s = window.__bwStudio;
    return s.mode().kind === 'idle' && s.appliedRevision() === s.documentRevision()
      && Math.abs(s.bodyResults()[0]?.geometry?.volume - value) < 2e-5;
  }, expected, { timeout: 90000 });
  const bodies = await page.evaluate(() => window.__bwStudio.bodyResults());
  assert.equal(bodies.length, 1);
  const [{ geometry, error, lastValid }] = bodies;
  assert(!error && !lastValid && geometry.brepValid && geometry.valid && geometry.solidCount === 1);
  assert.deepEqual((await documentState()).document, JSON.parse(await readFile(history)));
  await page.locator('[data-workspace="output"]').click();
  const finalStep = await download('[data-command-target="bw-export-step"]:visible', 'cumulative.step');
  report.checks.cumulative = { geometry, historySha256: sha256(await readFile(history)), stepSha256: sha256(await readFile(finalStep)) };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []);
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  if (page) {
    report.failure.live = await page.evaluate(() => ({ message: document.getElementById('bw-studio-msg')?.textContent,
      error: document.getElementById('bw-direct-edit-error')?.textContent, mode: window.__bwStudio?.mode(),
      errors: window.__bwStudio?.errors(), text: document.body.innerText.slice(-2500) })).catch(() => null);
    await page.screenshot({ path: resolve(dirname(reportPath), 'failure.png') }).catch(() => {});
  }
} finally {
  await browser?.close(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message, live: report.failure?.live }, null, 2));
if (!report.ok) process.exitCode = 1;
