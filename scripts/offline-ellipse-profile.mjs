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
const html = resolve(root, options.html || 'dist/Datumleaf.html'), reportPath = resolve(root, options.report || 'reports/offline-ellipse/report.json');
const fixtures = resolve(root, options.fixtures || 'reports/ellipse-profile');
await mkdir(dirname(reportPath), { recursive: true });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const executable = options.executable || options.channel || puppeteer.executablePath();
const channel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-ellipse/v1', ok: false, htmlSha256: digest(await readFile(html)),
  verifier: { path: 'scripts/offline-ellipse-profile.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, browserChannel: channel, browserExecutable: executable, protocol: 'file:', offline: true, freshContext: true, headless: true },
  fixtureOrigin: 'Empty parametric project and plate; ellipse creation, editing, undo/redo, rejection and persistence use visible controls.',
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
  await page.waitForFunction(id => window.__bwStudio.projectId() === id, JSON.parse(await readFile(path, 'utf8')).projectId); await settled();
}
async function geometry(volume) {
  await page.waitForFunction(wanted => { const s = window.__bwStudio, bodies = s.bodyResults(); return s.mode().kind === 'idle' && s.documentRevision() === s.appliedRevision()
    && bodies.length === 1 && Math.abs(bodies[0].geometry?.volume - wanted) < 1e-6; }, volume, { timeout: 120000 });
  await settled();
  const body = await page.evaluate(() => {
    const s = window.__bwStudio, body = s.bodyResults()[0];
    return { bodyId: body.bodyId, geometry: body.geometry, error: body.error, lastValid: body.lastValid,
      names: s.topologyInventoryForTest().filter(entry => entry.owner?.id === body.bodyId && entry.topologySignature?.kind === 'face').map(entry => entry.stableId).sort() };
  });
  assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.error && !body.lastValid);
  assert.equal(body.names.length, body.geometry.faceCount); return body;
}
const field = name => page.locator('#bw-v5-command-form [name="' + name + '"]');
async function command() { await page.locator('[data-workspace="solid"]').click(); await page.locator('[data-v5-command="ellipse"]').click(); }
async function apply() { await page.locator('#bw-v5-command-apply').click(); await page.waitForFunction(() => !document.getElementById('bw-v5-command').open); await settled(); }
async function edit() {
  const id = await page.evaluate(() => JSON.parse(window.__bwStudio.docJson()).partDefinitions[0].features.find(feature => feature.sketch?.shapes?.[0]?.kind === 'ellipse').id);
  await page.locator('[data-edit="' + id + '"]').click(); return id;
}
async function save(filename) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.locator('#bw-save-file').click()]);
  assert.equal(await download.failure(), null); const path = resolve(dirname(reportPath), filename); await download.saveAs(path); return path;
}
try {
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: executable }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version(); await open(resolve(fixtures, 'ellipse-empty.mcad'));
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await command();
  for (const [key, value] of Object.entries({ name: 'Parametric ellipse', x: '5', y: '-3', z: '7', rx: 'radius_x', ry: 'radius_y', rotation: '30', height: 'depth' })) await field(key).fill(value);
  await apply();
  const expected = Math.PI * 20 * 10 * 8, initial = await geometry(expected);
  assert.equal(initial.geometry.faceCount, 3); report.checks.visibleCreate = initial;
  const index = await page.evaluate(() => JSON.parse(window.__bwStudio.docJson()).parameters.findIndex(parameter => parameter.name === 'radius_x'));
  await page.locator(`[data-pval="${index}"]`).fill('30'); await page.locator(`[data-pval="${index}"]`).press('Tab');
  const resized = await geometry(expected * 1.5); assert.deepEqual(resized.names, initial.names); report.checks.parameterEdit = resized;
  const featureId = await edit(); await field('plane').selectOption('YZ'); await field('rotation').fill('45'); await field('height').fill('12'); await apply();
  const changed = await geometry(expected * 1.5 * 1.5);
  assert(Math.abs(changed.geometry.bounds[0][0] - 7) < 1e-6 && Math.abs(changed.geometry.bounds[1][0] - 19) < 1e-6);
  assert.deepEqual(changed.names, initial.names); report.checks.visibleEdit = { featureId, ...changed };
  await page.locator('#bw-undo').click(); await geometry(expected * 1.5); await page.locator('#bw-redo').click(); await geometry(expected * 2.25);
  report.checks.undoRedo = { stableFeatureId: featureId, restoredVolume: expected * 2.25 };
  const canonical = await page.evaluate(() => window.__bwStudio.docJson()); await edit(); await field('rx').fill('0'); await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(() => document.getElementById('bw-v5-command-error').textContent.includes('positive'));
  assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), canonical);
  report.checks.invalidRadius = { activeDocumentUnchanged: true, message: await page.locator('#bw-v5-command-error').innerText() };
  await page.locator('#bw-v5-command-cancel').click(); const saved = await save('ellipse-ui.mcad'); await open(saved);
  assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), canonical); assert.deepEqual(await geometry(expected * 2.25), changed);
  report.checks.freshReopen = { canonicalDocumentUnchanged: true, geometryUnchanged: true, projectSha256: digest(await readFile(saved)) };
  await open(resolve(fixtures, 'ellipse-cut-source.mcad')); await geometry(48000); await command();
  await field('ellipseOperation').selectOption('cut'); await field('rotation').fill('30'); await field('through').check(); await apply();
  report.checks.visibleThroughCut = await geometry(48000 - expected);
  await page.screenshot({ path: resolve(dirname(reportPath), 'ellipse-cut.png') }); await save('ellipse-cut-ui.mcad');
  await edit();
  await field('profilePattern').selectOption('circular');
  await field('x').fill('23'); await field('rx').fill('10'); await field('ry').fill('5'); await field('rotation').fill('0');
  await apply();
  report.checks.circularCut = await geometry(48000 - 2 * Math.PI * 10 * 5 * 8);
  await edit(); assert.equal(await field('profilePattern').inputValue(), 'circular');
  await field('profilePattern').selectOption('none'); await apply();
  report.checks.singleCutRestored = await geometry(48000 - Math.PI * 10 * 5 * 8);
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
