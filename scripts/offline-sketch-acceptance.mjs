import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { sketchAcceptanceProject } from './formcad-sketch-acceptance.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--executable', '--channel', '--html', '--report'].includes(process.argv[index]) && process.argv[index + 1]);
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html'), reportPath = resolve(root, options.report || 'reports/offline-sketch/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const executable = options.executable || options.channel || puppeteer.executablePath();
const channel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-sketch/v1', ok: false, htmlSha256: sha256(await readFile(htmlPath)),
  verifier: { path: 'scripts/offline-sketch-acceptance.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, protocol: 'file:', freshContext: true, offline: true, headless: true, browserExecutable: executable, browserChannel: channel },
  fixtureOrigin: 'Typed sketch creation from an empty part, independently solved and rebuilt by formcad-sketch-acceptance.mjs; dimension and conflict edits use visible browser controls.',
  checks: {}, errors: [], networkRequests: [] };
const initial = sketchAcceptanceProject(), fixturePath = resolve(dirname(reportPath), 'sketch-original.mcad');
await writeFile(fixturePath, JSON.stringify(initial) + '\n');
let browser, page;
async function freshPage() {
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1440, height: 960 } });
  const active = await context.newPage();
  active.on('pageerror', error => report.errors.push(String(error)));
  active.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  active.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  await active.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await active.waitForFunction(() => { const s = window.__bwStudio; return s?.mode().kind === 'idle' && s.documentRevision() > 0 && s.appliedRevision() === s.documentRevision(); }, null, { timeout: 60000 });
  return active;
}
async function settled(width) {
  await page.waitForFunction(expected => { const s = window.__bwStudio, d = JSON.parse(s.docJson()); return d.projectId === 'prd-four-circle-sketch' && d.parameters.find(p => p.name === 'plate_width')?.value === expected && s.appliedRevision() === s.documentRevision() && s.mode().kind === 'idle'; }, width, { timeout: 60000 });
  const state = await page.evaluate(() => ({ document: window.__bwStudio.docJson(), errors: window.__bwStudio.errors(), bodies: window.__bwStudio.bodyResults().map(b => ({ geometry: b.geometry, lastValid: b.lastValid, error: b.error })) }));
  assert.deepEqual(state.errors, []); assert.equal(state.bodies.length, 1);
  const b = state.bodies[0]; assert(b.geometry.valid && b.geometry.brepValid && !b.lastValid && !b.error);
  assert(Math.abs(b.geometry.volume - (width * 60 - 4 * Math.PI * 9) * 8) < 1e-6);
  return state;
}
try {
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: options.executable || puppeteer.executablePath() }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version(); page = await freshPage(); report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await page.locator('#bw-open-file').setInputFiles(fixturePath);
  let state = await settled(100); report.checks.initial = { volume: state.bodies[0].geometry.volume, fourCircularHoles: true };
  const index = JSON.parse(state.document).parameters.findIndex(p => p.name === 'plate_width');
  await page.locator(`[data-pval="${index}"]`).fill('150'); await page.locator(`[data-pval="${index}"]`).press('Tab');
  state = await settled(150); report.checks.widthEdit = { width: 150, volume: state.bodies[0].geometry.volume };
  await page.locator('[data-workspace="sketch"]').click(); await page.locator('#bw-sketch-reuse-open').click();
  await page.locator('#bw-sketch-reuse-sketch').selectOption('plate-profile'); await page.locator('#bw-sketch-reuse-edit-members').click();
  await page.waitForFunction(() => window.__bwStudio.sketchVisualState()?.memberTarget?.id === 'plate-profile' && window.__bwStudio.sketchVisualState().visible);
  const visual = await page.evaluate(() => window.__bwStudio.sketchVisualState());
  assert.equal(visual.solverStatus, 'ok'); assert.equal(visual.dof, 0); assert.equal(visual.pill.hidden, false);
  report.checks.fullyConstrained = { dof: visual.dof, status: visual.solverStatus, statusText: visual.pill.text };
  const draft = await page.evaluate(() => JSON.stringify(window.__bwStudio.sketchDraftForTest()));
  await page.locator('#bw-sk-constraint-kind').selectOption('horizontalDistance');
  await page.locator('[data-cfield="a"]').selectOption('p0'); await page.locator('[data-cfield="b"]').selectOption('p1');
  await page.locator('[data-cvalue]').fill('125'); await page.locator('#bw-sk-constraint-add').click();
  await page.locator('#bw-sk-constraint-error').waitFor({ state: 'visible' });
  const message = await page.locator('#bw-sk-constraint-error').innerText(); assert.match(message, /solve|conflict|inconsistent/i);
  assert.equal(await page.evaluate(() => JSON.stringify(window.__bwStudio.sketchDraftForTest())), draft);
  assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), state.document);
  report.checks.contradiction = { rejectedWidth: 125, message, draftUnchanged: true, activeDocumentUnchanged: true };
  await page.screenshot({ path: resolve(dirname(reportPath), 'contradictory-dimension.png') });
  await page.locator('#bw-sk-cancel').click(); await page.locator('#bw-sketch-reuse-close').click();
  const after = await settled(150); assert.deepEqual(after.bodies, state.bodies);
  report.checks.lastValid = { exactGeometryUnchanged: true, volume: after.bodies[0].geometry.volume };
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
  const savedPath = resolve(dirname(reportPath), 'sketch-resized.mcad'); await download.saveAs(savedPath);
  await page.context().close(); page = await freshPage(); await page.locator('#bw-open-file').setInputFiles(savedPath);
  const reopened = await settled(150); assert.equal(reopened.document, state.document); assert.deepEqual(reopened.bodies, state.bodies);
  report.checks.freshReopen = { canonicalDocumentUnchanged: true, exactGeometryUnchanged: true, projectSha256: sha256(await readFile(savedPath)) };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  if (page) await page.screenshot({ path: resolve(dirname(reportPath), 'failure.png') }).catch(() => {});
} finally { await browser?.close(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
