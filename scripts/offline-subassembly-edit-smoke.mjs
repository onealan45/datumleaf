import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { createStudioBom } from '../src/static/studio-bom.js';
import { createSubassemblyEditProject, subassemblyOracle, SUBASSEMBLY_IDS as ids } from '../tests/fixtures/subassembly-edit.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  assert(['--html', '--report', '--channel', '--executable'].includes(process.argv[i]) && process.argv[i + 1]);
  options[process.argv[i].slice(2)] = process.argv[i + 1];
}
assert(!(options.channel && options.executable));
const html = resolve(root, options.html || 'dist/Datumleaf.html');
const output = resolve(root, options.report || 'reports/offline-subassembly-edit/report.json'), directory = dirname(output);
await mkdir(directory, { recursive: true });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const source = JSON.parse(await readFile(resolve(root, 'tests/assembly-runtime/two-part-constrained.partmode.json'), 'utf8'));
const fixture = createSubassemblyEditProject(source), fixturePath = resolve(directory, 'nested-assembly.mcad');
await writeFile(fixturePath, JSON.stringify(fixture) + '\n');
const dependencies = ['tests/fixtures/subassembly-edit.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json',
  'src/static/studio-bom.js', 'src/static/studio-v5-runtime-document.js', 'src/static/studio-model-tree.js'];
const browserExecutable = options.channel || options.executable || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-subassembly-edit/v1', ok: false,
  verifier: { path: 'scripts/offline-subassembly-edit-smoke.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(dependencies.map(async path => ({ path, sha256: digest(await readFile(resolve(root, path))) }))) },
  htmlSha256: digest(await readFile(html)),
  environment: { platform: process.platform, browserExecutable, browserChannel, protocol: 'file:', offline: true, headless: true, freshContext: true },
  tolerances: { volumeMm3: 1e-7 }, checks: {}, errors: [], networkRequests: [] };
let browser, context, page;
const snapshot = () => page.evaluate(() => ({ document: JSON.parse(window.__bwStudio.docJson()),
  revision: window.__bwStudio.documentRevision(), canonicalHash: window.__bwStudio.canonicalHash(),
  selectedBodyId: window.__bwStudio.selectedBodyId(), selectedOccurrenceId: window.__bwStudio.selectedOccurrenceId(),
  bodies: window.__bwStudio.bodyResults().map(body => ({ bodyId: body.bodyId, geometry: body.geometry,
    visible: body.visible, error: body.error, lastValid: Boolean(body.lastValid), occurrenceInstance: body.occurrenceInstance })) }));
async function settled(previous = -1) {
  await page.waitForFunction(prior => { const s = window.__bwStudio; return s?.mode().kind === 'idle'
    && s.documentRevision() > prior && s.appliedRevision() === s.documentRevision(); }, previous, { timeout: 90000 });
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
  return snapshot();
}
async function open(path) {
  await context?.close(); context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(html).href, { waitUntil: 'domcontentloaded' });
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await settled();
  const previous = (await snapshot()).revision; await page.locator('#bw-open-file').setInputFiles(path); return settled(previous);
}
function verify(state, replaced = false, atRoot = true) {
  const expected = subassemblyOracle(replaced, atRoot); assert.equal(state.bodies.length, expected.bodyCount);
  const spares = state.bodies.filter(body => body.occurrenceInstance.occurrencePath.at(-1) === ids.spare);
  assert.equal(spares.length, atRoot ? 2 : 1);
  assert(state.bodies.every(body => body.geometry?.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.error && !body.lastValid));
  for (const spare of spares) assert(Math.abs(spare.geometry.volume - expected.spareVolume) < 1e-7);
  const volume = state.bodies.reduce((sum, body) => sum + body.geometry.volume, 0);
  assert(Math.abs(volume - expected.totalVolume) < 1e-7);
  const bom = createStudioBom(state.document).flatRows.map(row => ({ partNumber: row.partNumber, quantity: row.quantity }));
  assert.deepEqual(bom, expected.bom);
  assert.deepEqual(state.document.partDefinitions, fixture.partDefinitions);
  for (const assembly of state.document.assemblyDefinitions) {
    const original = fixture.assemblyDefinitions.find(entry => entry.id === assembly.id);
    assert.deepEqual(assembly.mates, original.mates);
    assert.deepEqual(assembly.occurrences.map(({ definition, visible, ...entry }) => entry), original.occurrences.map(({ definition, visible, ...entry }) => entry));
  }
  return { exactBodies: state.bodies.length, totalVolume: volume, spareVolumes: spares.map(body => body.geometry.volume),
    bom, stableIdsAndPlacements: true, unchangedPartDefinitions: true, unchangedMates: true,
    mateCount: state.document.assemblyDefinitions.find(entry => entry.id === ids.leaf).mates.length };
}
async function clickAndSettle(selector) { const prior = (await snapshot()).revision; await page.locator(selector).click(); return settled(prior); }
const selectDirect = id => page.locator('[data-occurrence-id="' + id + '"] [data-occurrence-action="select"]').click();
async function returnToRoot() {
  const state = await clickAndSettle('#bw-shared-definition-return');
  assert.deepEqual(state.document.rootDocument, fixture.rootDocument);
  assert.equal(state.selectedBodyId, null, 'return must clear the former definition body selection');
  assert.equal(state.selectedOccurrenceId, null, 'return must clear the former definition occurrence selection');
  assert.equal(await page.locator('[data-occurrence-context="open-assembly"]').count(), 0);
  assert.equal(await page.locator('#bw-shared-definition-banner').isVisible(), false); return state;
}
async function replacementDialog() {
  await page.locator('[data-workspace="assembly"]').click(); await page.locator('[data-assembly-command="replace"]:visible').first().click();
  await page.locator('#bw-v5-command-fields [name="definition"]').selectOption('part:part-base-block');
}
try {
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: browserExecutable }),
    args: ['--enable-automation', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version(); let state = await open(fixturePath); report.checks.initial = verify(state);
  const target = state.bodies.find(body => body.occurrenceInstance.occurrencePath[0] === ids.left && body.occurrenceInstance.occurrencePath.at(-1) === ids.spare);
  assert.equal(target.occurrenceInstance.occurrencePath.length, 3);
  await page.locator('[data-runtime-occurrence-id=' + JSON.stringify(target.occurrenceInstance.occurrenceId) + '] [data-runtime-occurrence-action="select"]').click();
  state = await clickAndSettle('[data-occurrence-context="open-assembly"]');
  assert.deepEqual(state.document.rootDocument, { kind: 'assembly', assemblyId: ids.leaf });
  assert.equal(await page.locator('#bw-shared-definition-banner').isVisible(), true);
  assert.match(await page.locator('#bw-shared-definition-scope').innerText(), /linked instance|共用此定義/);
  const navigated = structuredClone(state.document); navigated.rootDocument = fixture.rootDocument; assert.deepEqual(navigated, fixture);
  report.checks.nestedLeafEntry = { pathDepth: 3, sharedScopeVisible: true, selectedOwner: ids.leaf, documentPreservedExceptActiveDefinition: true, ...verify(state, false, false) };
  state = await clickAndSettle('[data-occurrence-context="visibility"]');
  assert.equal(state.document.assemblyDefinitions.find(entry => entry.id === ids.leaf).occurrences.find(entry => entry.id === ids.spare).visible, false);
  state = await returnToRoot(); const hidden = state.bodies.filter(body => body.visible === false);
  assert.equal(hidden.length, 2); assert(hidden.every(body => body.occurrenceInstance.occurrencePath.at(-1) === ids.spare));
  report.checks.sharedVisibility = { hiddenInstances: 2, ...verify(state) };
  for (const [id, expectedAssembly] of [[ids.left, ids.middle], [ids.inner, ids.leaf]]) {
    const prior = state.revision; await page.locator('[data-occurrence-id="' + id + '"] [data-occurrence-action="select"]').dblclick();
    state = await settled(prior); assert.equal(state.document.rootDocument.assemblyId, expectedAssembly);
    assert.equal(state.selectedBodyId, null); assert.equal(state.selectedOccurrenceId, null);
    assert.equal(await page.locator('#bw-shared-definition-banner').isVisible(), true);
  }
  await selectDirect(ids.spare); state = await clickAndSettle('[data-occurrence-context="visibility"]');
  assert(state.bodies.every(body => body.visible !== false));
  report.checks.treeSubassemblyNavigation = { levelsOpened: 2, originalRootRetained: true, visibleBodies: 3, staleSelectionCleared: true };
  await selectDirect(ids.spare); const beforeReplace = await snapshot(); await replacementDialog();
  await page.locator('#bw-v5-command-cancel').click(); assert.equal((await snapshot()).canonicalHash, beforeReplace.canonicalHash);
  await replacementDialog();
  if (await page.locator('#bw-v5-command-preview').isVisible()) {
    await page.locator('#bw-v5-command-preview').click(); await page.waitForFunction(() => !document.getElementById('bw-v5-command-apply').disabled);
  }
  state = await clickAndSettle('#bw-v5-command-apply');
  report.checks.replacement = { cancelledDraftPreservedDocument: true, ...verify(state, true, false) };
  await page.locator('#bw-undo').click(); state = await settled(state.revision); verify(state, false, false);
  await page.locator('#bw-redo').click(); state = await settled(state.revision); verify(state, true, false);
  report.checks.undoRedo = { restoredOriginalSpareVolume: 1344, restoredReplacementSpareVolume: 1600, noLostMates: true };
  state = await returnToRoot(); report.checks.returnedRoot = { ...verify(state, true), staleSelectionCleared: true };
  await page.screenshot({ path: resolve(directory, 'nested-replacement-root.png') });
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
  assert.equal(await download.failure(), null); const filename = 'nested-replacement.mcad'; await download.saveAs(resolve(directory, filename));
  const saved = await readFile(resolve(directory, filename)); const expectedHash = studioV5CanonicalHash(state.document);
  state = await open(resolve(directory, filename)); assert.equal(state.canonicalHash, expectedHash);
  assert.equal(await page.locator('#bw-shared-definition-banner').isVisible(), false);
  report.checks.freshContextReopen = { file: { filename, bytes: saved.length, sha256: digest(saved) }, canonicalHash: state.canonicalHash,
    noStaleNavigationState: true, ...verify(state, true) };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = String(error.stack || error); process.exitCode = 1;
  report.failureState = await page?.evaluate(() => ({ command: document.getElementById('bw-v5-command')?.dataset.command,
    error: document.getElementById('bw-v5-command-error')?.textContent, mode: window.__bwStudio?.mode(), errors: window.__bwStudio?.errors() })).catch(() => null);
} finally {
  await browser?.close(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
}
