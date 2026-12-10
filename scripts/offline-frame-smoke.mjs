import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createStudioV5RuntimePartProject } from '../src/static/studio-v5-runtime-document.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index]; assert(['--html', '--report', '--fixture', '--executable', '--channel', '--section'].includes(key) && process.argv[index + 1]);
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
assert(options.section === undefined || ['t-slot', 'tube'].includes(options.section));
const tube = options.section === 'tube';
const profile = tube ? { family: 'rectangular-tube', preset: 'rect-tube-40x40x2', area: 304 } : { family: 't-slot-extrusion', preset: 't-slot-40x40-solid', area: 1096 };
const html = resolve(root, options.html || 'dist/Datumleaf.html');
const fixture = resolve(root, options.fixture || (tube ? 'reports/prd-tube-frame/frame-original.mcad' : 'reports/prd-frame/frame-original.mcad'));
const output = resolve(root, options.report || 'reports/offline-frame/report.json');
await mkdir(dirname(output), { recursive: true });
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const browserExecutable = options.channel || options.executable || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-frame/v1', ok: false,
  verifier: { path: 'scripts/offline-frame-smoke.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) },
  environment: { browserExecutable, browserChannel, platform: process.platform, protocol: 'file:', offline: true, freshContext: true, headless: true },
  htmlSha256: sha256(await readFile(html)), fixtureSha256: sha256(await readFile(fixture)), profile, checks: {}, errors: [], networkRequests: [] };
let browser, page;
async function newPage() {
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', (request) => { if (/^https?:/iu.test(request.url())) report.networkRequests.push(request.url()); });
  const result = await context.newPage(); result.setDefaultTimeout(45_000);
  result.on('pageerror', (error) => report.errors.push(String(error)));
  result.on('console', (message) => { if (message.type() === 'error') report.errors.push(message.text()); });
  await result.goto(pathToFileURL(html).href, { waitUntil: 'domcontentloaded' });
  await result.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle' && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision(), null, { timeout: 90_000 });
  return result;
}
async function exactVolumes(expected) {
  await page.waitForFunction((volumes) => {
    const studio = window.__bwStudio;
    const bodies = studio?.bodyResults() || [];
    return studio?.mode().kind === 'idle' && studio.appliedRevision() === studio.documentRevision()
      && bodies.length === volumes.length && bodies.every((body, index) => body.geometry?.valid && !body.lastValid
        && Math.abs(body.geometry.volume - volumes[index]) < 2e-5);
  }, expected, { timeout: 120_000 });
  const result = await page.evaluate(() => ({ errors: window.__bwStudio.errors(), bodies: window.__bwStudio.bodyResults().map((body) => ({
    bodyId: body.bodyId, geometry: body.geometry, lastValid: body.lastValid, error: body.error })) }));
  assert.deepEqual(result.errors, []); assert(result.bodies.every((body) => !body.error && !body.lastValid && body.geometry.brepValid && body.geometry.solidCount === 1));
  return { bodies: result.bodies };
}
const frameVolumes = (width, height) => [width, height, width, height].map((length) => profile.area * (length - 40));
async function download(selector, filename) {
  const [item] = await Promise.all([page.waitForEvent('download', { timeout: 180_000 }), page.locator(selector).click()]);
  assert.equal(await item.failure(), null); const path = resolve(dirname(output), filename); await item.saveAs(path); return path;
}

try {
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: browserExecutable }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version(); page = await newPage(); report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  const blank = createStudioV5RuntimePartProject({ projectId: 'frame-ui-path', name: 'Single frame path', units: 'mm', parameters: [], features: [] });
  const pathProject = applyCadTransaction(blank, { transactionId: 'frame-ui-path', expectedRevision: 0, atomic: true, label: 'Prepare fixture',
    operations: [{ kind: 'sketch.path.create', input: { id: 'frame-ui-path', name: '120 mm frame skeleton', curveKind: 'polyline', points: [[0, 0, 0], [120, 0, 0]] } }] }).project;
  const pathFile = resolve(dirname(output), 'path-only.mcad'); await writeFile(pathFile, JSON.stringify(pathProject));
  await page.locator('#bw-open-file').setInputFiles(pathFile);
  await page.waitForFunction(() => window.__bwStudio.projectId() === 'frame-ui-path' && window.__bwStudio.mode().kind === 'idle');
  await page.locator('[data-workspace="solid"]').click(); await page.locator('#bw-structural-member-open').click();
  await page.locator('#bw-structural-member-family').selectOption(profile.family);
  await page.locator('#bw-structural-member-preset').selectOption(profile.preset);
  assert.match(await page.locator('#bw-structural-member-summary').textContent(), tube ? /hollow.*8 exact profile edges.*304/u : /solid center, no bore.*36 exact profile edges/u);
  assert.match(await page.locator('#bw-structural-member-source').textContent(), /unstandardized nominal design aid/u);
  await page.locator('#bw-structural-member-apply').click(); report.checks.visibleCatalogCreation = await exactVolumes([profile.area * 120]);
  page = await newPage(); await page.locator('#bw-open-file').setInputFiles(fixture);
  report.checks.importedFrame = await exactVolumes(frameVolumes(800, 600));
  const original = await page.evaluate(() => JSON.parse(window.__bwStudio.docJson()));
  for (const [name, value, width, height] of [['frame_width', 900, 900, 600], ['frame_height', 700, 900, 700]]) {
    const index = await page.evaluate((parameter) => JSON.parse(window.__bwStudio.docJson()).parameters.findIndex((entry) => entry.name === parameter), name);
    assert(index >= 0); const input = page.locator(`[data-pval="${index}"]`); await input.fill(String(value)); await input.press('Tab');
    report.checks[name] = await exactVolumes(frameVolumes(width, height));
  }
  const edited = await page.evaluate(() => JSON.parse(window.__bwStudio.docJson()));
  assert.deepEqual(edited.partDefinitions[0].featureOrder, original.partDefinitions[0].featureOrder);
  assert.deepEqual(edited.extensions.drawingTables, original.extensions.drawingTables);
  const projectPath = await download('#bw-save-file', 'frame-ui.mcad'); assert.deepEqual(JSON.parse(await readFile(projectPath, 'utf8')), edited);
  await page.locator('[data-workspace="output"]').click(); await page.locator('[data-command-target="bw-export-pdf-open"]:visible').click();
  const pdfPath = await download('#bw-drawing-pdf-download', 'frame-ui.pdf'); const pdf = await readFile(pdfPath); assert(pdf.subarray(0, 8).toString().startsWith('%PDF-1.'));
  report.checks.actualPdfDownload = { bytes: pdf.length, sha256: sha256(pdf) };
  page = await newPage(); await page.locator('#bw-open-file').setInputFiles(projectPath);
  report.checks.freshContextReopen = await exactVolumes(frameVolumes(900, 700));
  assert.deepEqual(await page.evaluate(() => JSON.parse(window.__bwStudio.docJson())), edited);
  await page.screenshot({ path: resolve(dirname(output), 'frame-ui.png') });
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  if (page) {
    report.failure.live = await page.evaluate(() => ({ message: document.getElementById('bw-studio-msg')?.textContent,
      error: document.getElementById('bw-structural-member-error')?.textContent, errors: window.__bwStudio?.errors() })).catch(() => null);
    await page.screenshot({ path: resolve(dirname(output), 'failure.png') }).catch(() => {});
  }
} finally { await browser?.close(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: output, checks: Object.keys(report.checks), failure: report.failure }, null, 2));
if (!report.ok) process.exitCode = 1;
