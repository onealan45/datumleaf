import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createExternalHoleProject, externalHoleIds as ids } from '../tests/fixtures/external-hole-project.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  assert(['--html', '--report', '--executable', '--channel'].includes(process.argv[i]) && process.argv[i + 1], 'Usage: node scripts/offline-external-hole-smoke.mjs [--html PATH] [--report PATH] [--executable PATH | --channel chrome|msedge]');
  args[process.argv[i].slice(2)] = process.argv[i + 1];
}
assert(!(args.executable && args.channel));
const output = resolve(root, args.report || 'reports/external-holes/browser.json');
const htmlPath = resolve(root, args.html || 'dist/Datumleaf.html');
await mkdir(dirname(output), { recursive: true });
const digest = (value) => createHash('sha256').update(value).digest('hex');
const html = await readFile(htmlPath);
const fixture = resolve(dirname(output), 'before-external-link.mcad');
await writeFile(fixture, JSON.stringify(createExternalHoleProject({ projection: false })));
const browserExecutable = args.channel || args.executable || puppeteer.executablePath();
const browserChannel = args.channel || (/msedge(?:\.exe)?$/iu.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/iu.test(browserExecutable) ? 'chrome' : 'chromium');
const fixtureSource = 'tests/fixtures/external-hole-project.mjs';
const report = { schema: 'datumleaf.offline-external-holes/v1', ok: false, checks: {}, html: { sha256: digest(html), bytes: html.length },
  verifier: { path: 'scripts/offline-external-hole-smoke.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))),
    dependencies: [{ path: fixtureSource, sha256: digest(await readFile(resolve(root, fixtureSource))) }] },
  environment: { platform: process.platform, protocol: 'file:', offline: true, freshContext: true, headless: true, browserExecutable, browserChannel }, errors: [], networkRequests: [], screenshots: [],
  authoring: { fixture: 'Production applyCadTransaction API creates source holes and in-context bracket blank.', ui: 'Create/update/detach projection, cut, edit source parameters, undo/redo, save/download, and fresh offline reopen.' } };
let browser, context, page;
const documentState = () => page.evaluate(() => JSON.parse(window.__bwStudio.docJson()));
const revision = () => page.evaluate(() => window.__bwStudio.documentRevision());
async function settled(previous = -1) {
  await page.waitForFunction((prior) => {
    const s = window.__bwStudio;
    return s && s.documentRevision() > prior && s.mode().kind === 'idle' && s.appliedRevision() === s.documentRevision();
  }, previous, { timeout: 90_000 });
  const state = await page.evaluate(() => ({ errors: window.__bwStudio.errors(), bodies: window.__bwStudio.bodyResults().map((body) => ({ sourceBodyId: body.sourceBodyId, bodyId: body.bodyId, geometry: body.geometry, lastValid: body.lastValid })) }));
  assert.deepEqual(state.errors, []);
  assert.equal(state.bodies.length, 2);
  assert(state.bodies.every((body) => body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.lastValid));
  return state;
}
async function change(action) { const previous = await revision(); await action(); return settled(previous); }
async function parameter(name, value) {
  const current = await documentState();
  const index = current.parameters.findIndex((parameter) => parameter.name === name);
  assert(index >= 0);
  return change(async () => { const input = page.locator(`[data-pval="${index}"]`); await input.fill(String(value)); await input.press('Tab'); });
}
function bracket(state, radius) {
  const body = state.bodies.find((entry) => entry.sourceBodyId === 'body-bracket-base');
  assert(body);
  const volume = (120 * 80 - 2 * Math.PI * radius ** 2) * 6;
  assert(Math.abs(body.geometry.volume - volume) < 1e-6, 'Projected holes must produce the current exact cut volume.');
  return body.geometry;
}
async function startPage() {
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true, offline: true });
  context.on('request', (request) => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(30_000);
  page.on('pageerror', (error) => report.errors.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') report.errors.push(message.text()); });
  page.on('dialog', async (dialog) => { report.errors.push('Unexpected dialog: ' + dialog.message()); await dialog.dismiss(); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForFunction(() => window.__bwStudio?.documentRevision() > 0 && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision(), null, { timeout: 90_000 });
}
async function load(path) {
  const previous = await revision(); await page.locator('#bw-open-file').setInputFiles(path);
  await page.waitForFunction((id) => JSON.parse(window.__bwStudio.docJson()).projectId === id, ids.project);
  return settled(previous);
}
async function screenshot(name) { const path = resolve(dirname(output), name); await page.screenshot({ path }); report.screenshots.push(path); }
try {
  browser = await chromium.launch({ headless: true, ...(args.channel ? { channel: args.channel } : { executablePath: args.executable || puppeteer.executablePath() }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version();
  await startPage(); report.environment.userAgent = await page.evaluate(() => navigator.userAgent); await load(fixture);
  await page.locator('#bw-sketch-reuse-open').click();
  await page.locator('#bw-sketch-external-source').selectOption(JSON.stringify([[ids.sourceOccurrence], ids.sourceFeature]));
  await page.locator('#bw-sketch-external-members').selectOption(['rail-hole-a', 'rail-hole-b']);
  await page.locator('#bw-sketch-external-name').fill('Associative rail bracket holes');
  await change(() => page.locator('#bw-sketch-external-create').click());
  let current = await documentState();
  const linked = current.partDefinitions.find((part) => part.id === ids.targetPart).sketches.find((sketch) => sketch.extensions?.externalProjection);
  assert(linked); assert.deepEqual(linked.constrained.entities, []);
  assert.equal(await page.locator('#bw-sketch-reuse-edit-members').isDisabled(), true);
  assert((await page.locator('#bw-sketch-reuse-linked').inputValue()).includes('External'));
  await page.locator('#bw-sketch-reuse-cut').click();
  await page.locator('#bw-v5-command [name="through"]').check();
  const initial = bracket(await change(() => page.locator('#bw-v5-command-apply').click()), 3);
  report.checks.uiProjectionAndCut = { sketchId: linked.id, sourceCircleIds: linked.extensions.externalProjection.source.entityIds, referencesOnlyPersisted: true, readOnlyMembers: true, geometry: initial };

  await page.locator('#bw-sketch-reuse-open').click();
  await page.locator('#bw-sketch-reuse-sketch').selectOption(linked.id);
  await page.locator('#bw-sketch-external-plane').selectOption('YZ');
  const beforeInvalid = await documentState(); const invalidRevision = await revision();
  await page.locator('#bw-sketch-external-update').click();
  await page.waitForFunction(() => document.querySelector('#bw-sketch-reuse-error')?.textContent.includes('parallel'));
  assert.deepEqual(await documentState(), beforeInvalid); assert.equal(await revision(), invalidRevision);
  await page.locator('#bw-sketch-external-plane').selectOption('XY');
  await screenshot('external-link-dialog.png');
  await page.locator('#bw-sketch-reuse-close').click();
  await parameter('rail_hole_x', 30);
  const resized = bracket(await parameter('rail_hole_radius', 4), 4);
  assert.notDeepEqual(resized.centerOfMass, initial.centerOfMass);
  bracket(await change(() => page.locator('#bw-undo').click()), 3);
  bracket(await change(() => page.locator('#bw-redo').click()), 4);
  report.checks.sourceEditAndAtomicFailure = { geometry: resized, invalidPlaneRejectedBeforeMutation: true, actualParameterInputs: true, undoRedo: true };

  const beforeSave = await documentState();
  const pending = page.waitForEvent('download'); await page.locator('#bw-save-file').click(); const item = await pending;
  assert.equal(await item.failure(), null);
  const savedPath = resolve(dirname(output), 'ui-linked-bracket.mcad'); await item.saveAs(savedPath);
  assert.deepEqual(JSON.parse(await readFile(savedPath, 'utf8')), beforeSave);
  await context.close(); context = null; await startPage(); await load(savedPath);
  assert.deepEqual(await documentState(), beforeSave);
  const reopened = bracket(await parameter('rail_hole_radius', 3.5), 3.5);
  report.checks.freshOfflineReopen = { canonicalFileEquality: true, oldContextClosed: true, sourceChangeAfterReopen: true, geometry: reopened, savedPath, projectSha256: digest(await readFile(savedPath)) };

  await page.locator('#bw-sketch-reuse-open').click(); await page.locator('#bw-sketch-reuse-sketch').selectOption(linked.id);
  await change(() => page.locator('#bw-sketch-external-detach').click());
  current = await documentState();
  const detached = current.partDefinitions.find((part) => part.id === ids.targetPart).sketches.find((sketch) => sketch.id === linked.id);
  assert(!detached.extensions.externalProjection); assert.equal(detached.constrained.entities.filter((entry) => entry.kind === 'circle').length, 2);
  assert.equal(await page.locator('#bw-sketch-reuse-edit-members').isDisabled(), false);
  await page.locator('#bw-sketch-reuse-close').click();
  bracket(await parameter('rail_hole_radius', 3), 3.5);
  report.checks.detach = { independentCurrentGeometry: true, sourceEditNoLongerChangesTarget: true, membersEditable: true };
  await screenshot('external-link-model.png');
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []);
  report.ok = true;
} catch (error) {
  report.error = String(error?.stack || error);
  if (page) { report.uiError = await page.locator('#bw-sketch-reuse-error').textContent().catch(() => null); await screenshot('external-link-failure.png').catch(() => {}); }
} finally {
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  await context?.close(); await browser?.close();
}
console.log(JSON.stringify({ ok: report.ok, output, checks: Object.keys(report.checks), error: report.error, uiError: report.uiError }));
if (!report.ok) process.exitCode = 1;
