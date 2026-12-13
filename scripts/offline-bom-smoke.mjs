import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createBomProject } from '../tests/fixtures/bom-project.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  if (!['--html', '--report', '--executable', '--channel'].includes(process.argv[i]) || !process.argv[i + 1]) throw new Error('Usage: node scripts/offline-bom-smoke.mjs [--html PATH] [--report PATH] [--executable PATH | --channel chrome|msedge]');
  options[process.argv[i].slice(2)] = process.argv[i + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const output = resolve(root, options.report || 'reports/bom/browser.json');
const artifacts = dirname(output);
await mkdir(artifacts, { recursive: true });
const digest = (value) => createHash('sha256').update(value).digest('hex');
const html = await readFile(htmlPath);
const project = createBomProject();
const fixture = resolve(artifacts, 't13-fixture.mcad');
await writeFile(fixture, JSON.stringify(project));
const [screw, nut] = project.partDefinitions;
const report = { ok: false, schema: 'datumleaf.offline-bom/v1', html: { sha256: digest(html), bytes: html.length }, verifier: { path: 'scripts/offline-bom-smoke.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))) }, environment: { platform: process.platform, protocol: 'file:', offline: true, freshContext: true, headless: true }, checks: {}, pageErrors: [], externalRequests: [], screenshots: [] };
report.htmlSha256 = report.html.sha256;
report.errors = report.pageErrors;
report.networkRequests = report.externalRequests;
report.environment.browserExecutable = options.channel || options.executable || puppeteer.executablePath();
report.environment.browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(report.environment.browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(report.environment.browserExecutable) ? 'chrome' : 'chromium');
let browser;
let context;
let page;
const doc = () => page.evaluate(() => JSON.parse(window.__bwStudio.docJson()));
const revision = () => page.evaluate(() => window.__bwStudio.documentRevision());
async function settled(previous = -1) {
  await page.waitForFunction((prior) => {
    const studio = window.__bwStudio;
    return studio && studio.mode().kind === 'idle' && studio.documentRevision() > prior && studio.appliedRevision() === studio.documentRevision();
  }, previous, { timeout: 60_000 });
  const state = await page.evaluate(() => ({ errors: window.__bwStudio.errors(), bodies: window.__bwStudio.bodyResults().map((entry) => ({ valid: entry.geometry?.brepValid, lastValid: entry.lastValid, solidCount: entry.geometry?.solidCount })) }));
  assert.deepEqual(state.errors, []);
  assert(state.bodies.length > 0 && state.bodies.every((entry) => entry.valid === true && !entry.lastValid && entry.solidCount === 1), 'The current document requires fresh, valid exact solids.');
  return state;
}
async function change(action) { const before = await revision(); await action(); return settled(before); }
async function quantity(expected) { await page.waitForFunction((value) => document.querySelector('#bw-bom-summary')?.dataset.quantity === String(value), expected); }
async function load(path) { const before = await revision(); await page.locator('#bw-open-file').setInputFiles(path); await settled(before); }
async function download(action, name) { const pending = page.waitForEvent('download'); await action(); const item = await pending; const path = resolve(artifacts, name); await item.saveAs(path); return path; }
async function screenshot(name) { const path = resolve(artifacts, name); await page.screenshot({ path }); report.screenshots.push(path); }
async function occurrence(assemblyId, occurrenceId) { await page.locator('#bw-bom-occurrence').selectOption(JSON.stringify([assemblyId, occurrenceId])); }
try {
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: options.executable || puppeteer.executablePath() }), args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version();
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, offline: true, acceptDownloads: true });
  context.on('request', (request) => { if (/^https?:/i.test(request.url())) report.externalRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(30_000);
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  page.on('dialog', async (dialog) => { report.pageErrors.push('Unexpected dialog: ' + dialog.message()); await dialog.dismiss(); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await page.waitForFunction(() => window.__bwStudio?.documentRevision() > 0 && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision());
  await load(fixture);
  await page.locator('#bw-bom-open').click();
  await quantity(8);
  assert.equal(await page.locator('#bw-bom-table tbody tr').count(), 1);
  await page.locator('#bw-bom-view').selectOption('hierarchy');
  assert.deepEqual(await page.locator('#bw-bom-table tbody tr[data-kind="part"]').evaluateAll((rows) => rows.map((row) => Number(row.dataset.quantity))), [4, 4]);
  await screenshot('bom-hierarchy.png');
  report.checks.moduleExpansion = { flat: 8, hierarchy: [4, 4], exactBodies: (await settled()).bodies.length };

  await page.locator('#bw-bom-view').selectOption('flat');
  await page.locator('#bw-bom-table .bom-row-select').first().click();
  for (const [key, value] of Object.entries({ name: '固定螺絲', partNumber: 'SCREW-RENAMED', material: 'Stainless steel', manufacturerModel: 'ACME-SCREW', classification: 'Fastener' })) await page.locator('#bw-bom-' + key).fill(value);
  await page.locator('#bw-bom-custom [data-property-value]').first().fill('passivated');
  await page.locator('#bw-bom-add-property').click();
  const rating = page.locator('.bom-custom-row').last();
  await rating.locator('[data-property-name]').fill('rating'); await rating.locator('select').selectOption('number'); await rating.locator('[data-property-value]').fill('not-a-number');
  const beforeInvalid = await doc(); const invalidRevision = await revision();
  await page.locator('#bw-bom-properties button[type="submit"]').click();
  await page.locator('#bw-bom-error').waitFor({ state: 'visible' });
  assert.deepEqual(await doc(), beforeInvalid); assert.equal(await revision(), invalidRevision);
  await rating.locator('[data-property-value]').fill('8.8');
  await change(() => page.locator('#bw-bom-properties button[type="submit"]').click());
  let current = await doc();
  assert.equal(current.partDefinitions[0].id, screw.id); assert.equal(current.partDefinitions[0].metadata.partNumber, 'SCREW-RENAMED'); assert.equal(current.partDefinitions[0].metadata.properties.rating, 8.8);
  assert.deepEqual(current.assemblyDefinitions.map((entry) => entry.mates), project.assemblyDefinitions.map((entry) => entry.mates));
  await quantity(8);
  await change(() => page.locator('#bw-undo').click()); assert.equal((await doc()).partDefinitions[0].metadata.partNumber, screw.metadata.partNumber);
  await change(() => page.locator('#bw-redo').click()); assert.equal((await doc()).partDefinitions[0].metadata.partNumber, 'SCREW-RENAMED');
  await page.locator('#bw-bom-search').fill('passivated'); assert.equal(await page.locator('#bw-bom-table tbody tr').count(), 1);
  await page.locator('#bw-bom-search').fill('nonexistent-property'); assert.equal(await page.locator('#bw-bom-table tbody tr').count(), 0);
  await page.locator('#bw-bom-search').fill('');
  report.checks.properties = { renamed: true, stableDefinitionId: true, matesPreserved: true, typedCustomProperty: 8.8, invalidPropertyRejectedWithoutMutation: true, undoRedo: true, searchCustomProperty: true };

  await occurrence('bom-root', 'bom-module-right');
  let state = await change(() => page.locator('#bw-bom-reference').check()); await quantity(4); assert.equal(state.bodies.length, 8);
  await change(() => page.locator('#bw-bom-reference').uncheck()); await quantity(8);
  state = await change(() => page.locator('#bw-bom-suppressed').check()); await quantity(4); assert.equal(state.bodies.length, 4);
  await change(() => page.locator('#bw-bom-suppressed').uncheck()); await quantity(8);
  await occurrence('bom-module', 'bom-screw-4');
  await change(() => page.locator('#bw-bom-reference').check()); await quantity(6);
  const beforeSave = await doc();
  const saved = await download(() => page.locator('#bw-save-file').click(), 't13-saved.mcad');
  assert.deepEqual(JSON.parse(await readFile(saved, 'utf8')), beforeSave);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__bwStudio?.documentRevision() > 0 && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision());
  await load(saved); await page.locator('#bw-bom-open').click(); await quantity(6);
  assert.deepEqual(await doc(), beforeSave);
  report.checks.exclusionsAndSave = { referenceModuleQuantity: 4, referenceGeometryBodies: 8, suppressedQuantity: 4, suppressedGeometryBodies: 4, sharedReferenceQuantity: 6, canonicalFileRoundTrip: true };
  await occurrence('bom-module', 'bom-screw-4'); await change(() => page.locator('#bw-bom-reference').uncheck()); await quantity(8);

  await page.locator('#bw-bom-definition').selectOption(JSON.stringify(['part', nut.id]));
  await page.locator('#bw-bom-partNumber').fill('SCREW-RENAMED');
  await change(() => page.locator('#bw-bom-properties button[type="submit"]').click());
  assert.equal(await page.locator('#bw-bom-diagnostics [data-code="BOM_PN_CONFLICT"]').count(), 1);
  await page.locator('#bw-bom-close').click();
  await page.locator('[data-occurrence-id="bom-module-right"] [data-occurrence-action="select"]').click();
  await page.locator('[role="tab"][data-workspace="assembly"]').click();
  await page.locator('[data-assembly-command="replace"]').click();
  await page.locator('#bw-v5-command [name="definition"]').selectOption('part:' + nut.id);
  await change(() => page.locator('#bw-v5-command-apply').click());
  current = await doc(); assert.equal(current.assemblyDefinitions[0].occurrences[1].id, 'bom-module-right'); assert.equal(current.assemblyDefinitions[0].occurrences[1].definition.partId, nut.id);
  await page.locator('#bw-bom-open').click(); await quantity(5);
  assert.deepEqual((await page.locator('#bw-bom-table tbody tr').evaluateAll((rows) => rows.map((row) => Number(row.dataset.quantity)))).sort((a, b) => a - b), [1, 4]);
  assert.equal(await page.locator('#bw-bom-diagnostics [data-code="BOM_PN_CONFLICT"]').count(), 1);
  const csvPath = await download(() => page.locator('#bw-bom-csv').click(), 't13-bom.csv');
  const csv = await readFile(csvPath, 'utf8'); assert(csv.includes(screw.id) && csv.includes(nut.id) && csv.includes('ACME-SCREW') && csv.includes('"4"') && csv.includes('"1"'));
  await screenshot('bom-pn-conflict.png');
  report.checks.replacementAndPnCollision = { separateRows: [1, 4], duplicatePnDiagnosed: true, unusedDuplicatePnDiagnosed: true, occurrenceIdPreserved: true, actualUiReplacement: true, csvDownloaded: true };
  await page.locator('#bw-bom-table .bom-row-select').first().click();
  const focusedId = await page.locator('#bw-bom-id').inputValue();
  await page.locator('#bw-bom-focus').click();
  assert.equal(await page.locator('#bw-bom-workspace').isVisible(), false);
  await page.locator('#bw-bom-open').click(); assert.equal(await page.locator('#bw-bom-id').inputValue(), focusedId);
  report.checks.modelLink = { bomToModel: true, modelToBom: true };
  await page.setViewportSize({ width: 640, height: 900 });
  assert(await page.locator('#bw-bom-close').isVisible());
  const panelBounds = await page.locator('#bw-bom-workspace').boundingBox(); assert(panelBounds.width <= 640);
  await screenshot('bom-narrow.png');
  report.checks.narrowWorkspace = { width: panelBounds.width };
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.externalRequests, []);
  report.ok = true;
} catch (error) {
  report.error = String(error?.stack || error);
  if (page) { report.uiError = await page.locator('#bw-bom-error').textContent().catch(() => null); await screenshot('bom-failure.png').catch(() => {}); }
  throw error;
} finally {
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  await context?.close(); await browser?.close();
  console.log(JSON.stringify({ ok: report.ok, checks: report.checks, output, error: report.error }, null, 2));
}
