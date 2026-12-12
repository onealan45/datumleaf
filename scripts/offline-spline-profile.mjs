import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--executable', '--channel', '--html', '--report', '--fixtures'].includes(process.argv[index]) && process.argv[index + 1]);
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const html = resolve(root, options.html || 'dist/Datumleaf.html'), reportPath = resolve(root, options.report || 'reports/offline-spline/report.json');
const fixtures = resolve(root, options.fixtures || 'reports/spline-profile');
await mkdir(dirname(reportPath), { recursive: true });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const executable = options.executable || options.channel || puppeteer.executablePath();
const channel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-spline/v1', ok: false, htmlSha256: digest(await readFile(html)),
  verifier: { path: 'scripts/offline-spline-profile.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, browserChannel: channel, browserExecutable: executable, protocol: 'file:', offline: true, freshContext: true, headless: true },
  fixtureOrigin: 'Typed constrained spline; solid and cut creation, parameter editing, and persistence use visible browser controls.',
  checks: {}, errors: [], networkRequests: [] };
let browser, page;
async function settled() {
  await page.waitForFunction(() => { const s = window.__bwStudio; return s?.mode().kind === 'idle' && s.documentRevision() > 0 && s.documentRevision() === s.appliedRevision(); }, null, { timeout: 120000 });
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
}
async function open(path) {
  await page?.context().close();
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1440, height: 960 } });
  page = await context.newPage(); page.setDefaultTimeout(45000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  page.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  await page.goto(pathToFileURL(html).href, { waitUntil: 'domcontentloaded' }); await settled();
  await page.locator('#bw-open-file').setInputFiles(path);
  const wanted = JSON.parse(await readFile(path, 'utf8')).projectId;
  await page.waitForFunction(id => window.__bwStudio.projectId() === id, wanted); await settled();
}
async function geometry(expected) {
  await page.waitForFunction(volume => { const s = window.__bwStudio, bodies = s.bodyResults(); return s.mode().kind === 'idle' && s.documentRevision() === s.appliedRevision()
    && bodies.length === 1 && Math.abs(bodies[0].geometry?.volume - volume) < 1e-6; }, expected, { timeout: 120000 });
  await settled();
  const body = await page.evaluate(() => {
    const s = window.__bwStudio, b = s.bodyResults()[0], inventory = s.topologyInventoryForTest().filter(entry => entry.owner?.id === b.bodyId);
    const counts = {};
    for (const [kind, plural] of [['face', 'Faces'], ['edge', 'Edges'], ['vertex', 'Vertices']]) {
      counts[plural.toLowerCase()] = b.geometry[kind + 'Count'];
      counts['named' + plural] = inventory.filter(entry => entry.topologySignature?.kind === kind).length;
    }
    return { geometry: b.geometry, error: b.error, lastValid: b.lastValid, counts,
      faces: inventory.filter(entry => entry.topologySignature?.kind === 'face').map(entry => entry.stableId).sort() };
  });
  assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.error && !body.lastValid);
  for (const kind of ['Faces', 'Edges', 'Vertices']) assert.equal(body.counts[kind.toLowerCase()], body.counts['named' + kind]);
  return body;
}
async function linkedCommand(kind) {
  await page.locator('[data-workspace="solid"]').click(); await page.locator('#bw-sketch-reuse-open').click();
  await page.locator('#bw-sketch-reuse-sketch').selectOption('spline-profile');
  await page.locator('#bw-sketch-reuse-' + kind).click();
  await page.locator('#bw-v5-command-form [name="height"]').fill('spline_depth');
}
async function apply() {
  await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(() => !document.getElementById('bw-v5-command').open); await settled();
}
async function parameter(name, value) {
  const index = await page.evaluate(key => JSON.parse(window.__bwStudio.docJson()).parameters.findIndex(p => p.name === key), name);
  assert(index >= 0); const field = page.locator(`[data-pval="${index}"]`); await field.fill(String(value)); await field.press('Tab');
}
async function download(selector, filename) {
  const [item] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.locator(selector).click()]);
  assert.equal(await item.failure(), null); const path = resolve(dirname(reportPath), filename); await item.saveAs(path); return path;
}
try {
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: executable }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version(); await open(resolve(fixtures, 'spline-sketch.mcad'));
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  assert.equal(await page.evaluate(() => window.__bwStudio.bodyResults().length), 0);
  await linkedCommand('extrude'); await apply();
  const initial = await geometry(20 * 10 * 41 / 30 * 8); assert.equal(initial.counts.faces, 6);
  report.checks.visibleExtrude = initial;
  await parameter('spline_width', 30); const widened = await geometry(3280);
  assert.deepEqual(widened.faces, initial.faces); report.checks.knotParameterEdit = widened;
  await parameter('spline_depth', 12); const deep = await geometry(4920);
  assert.deepEqual(deep.faces, initial.faces); report.checks.depthParameterEdit = deep;
  await page.locator('#bw-undo').click(); await geometry(3280); await page.locator('#bw-redo').click(); await geometry(4920);
  report.checks.undoRedo = { volumes: [3280, 4920], persistentFaceNamesRetained: true };
  await page.locator('#bw-sketch-reuse-open').click(); await page.locator('#bw-sketch-reuse-edit-members').click();
  await page.waitForFunction(() => window.__bwStudio.sketchVisualState()?.visible === true);
  const visual = await page.evaluate(() => window.__bwStudio.sketchVisualState());
  assert.equal(visual.solverStatus, 'ok', JSON.stringify(visual.pill)); assert.equal(visual.dof, 0);
  report.checks.fullyConstrained = { dof: visual.dof, statusText: visual.pill.text };
  await page.locator('#bw-sk-cancel').click(); await page.locator('#bw-sketch-reuse-close').click();
  const canonical = await page.evaluate(() => window.__bwStudio.docJson());
  const saved = await download('#bw-save-file', 'spline-ui.mcad'); await open(saved);
  assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), canonical);
  assert.deepEqual(await geometry(4920), deep);
  report.checks.freshReopen = { canonicalDocumentUnchanged: true, geometryUnchanged: true, projectSha256: digest(await readFile(saved)) };
  await linkedCommand('extrude'); await page.locator('#bw-v5-command-form [name="height"]').fill('0');
  await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(() => document.getElementById('bw-v5-command-error').textContent.includes('positive'));
  assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), canonical);
  report.checks.invalidDepth = { message: await page.locator('#bw-v5-command-error').innerText(), activeDocumentUnchanged: true };
  await page.locator('#bw-v5-command-cancel').click();
  await open(resolve(fixtures, 'spline-cut-source.mcad')); await geometry(19200);
  await linkedCommand('cut'); await page.locator('#bw-v5-command-form [name="through"]').check(); await apply();
  report.checks.visibleThroughCut = await geometry(19200 - 6560 / 3);
  await page.screenshot({ path: resolve(dirname(reportPath), 'spline-cut.png') });
  await download('#bw-save-file', 'spline-cut-ui.mcad');
  await page.locator('#bw-undo').click(); await geometry(19200);
  await linkedCommand('cut'); await page.locator('#bw-v5-command-form [name="through"]').check();
  await page.locator('[name="profilePattern"]').selectOption('linear');
  await page.locator('[name="profileX"]').fill('-26');
  await apply();
  report.checks.patternedThroughCut = await geometry(19200 - 2 * 6560 / 3);
  const repeated = await download('#bw-save-file', 'spline-array.mcad');
  await open(repeated);
  assert.deepEqual(await geometry(19200 - 2 * 6560 / 3), report.checks.patternedThroughCut);
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  if (page) {
    report.failure.live = await page.evaluate(() => ({ command: document.getElementById('bw-v5-command-error')?.textContent, errors: window.__bwStudio?.errors(), mode: window.__bwStudio?.mode() })).catch(() => null);
    await page.screenshot({ path: resolve(dirname(reportPath), 'failure.png') }).catch(() => {});
  }
} finally { await browser?.close(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), failure: report.failure }));
if (!report.ok) process.exitCode = 1;
