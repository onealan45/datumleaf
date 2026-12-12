import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';
import { canonicalStudioV5Project, prepareStudioV5RuntimeProject } from '../src/static/studio-v5-runtime-document.js';
import { saveStudioViewOrientation } from '../src/static/studio-view-states.js';

const root = resolve(import.meta.dirname, '..'), options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--html', '--report', '--channel', '--executable'].includes(process.argv[index]) && process.argv[index + 1]);
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
assert(!(options.channel && options.executable));
const output = resolve(root, options.report || 'reports/offline-model-tree/report.json');
const directory = dirname(output), html = resolve(root, options.html || 'dist/Datumleaf.html');
await mkdir(directory, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const browserExecutable = options.channel || options.executable || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge'
  : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-model-tree/v1', ok: false, htmlSha256: hash(await readFile(html)),
  verifier: { path: 'scripts/offline-model-tree-smoke.mjs', sha256: hash(await readFile(import.meta.filename)),
    dependencies: await Promise.all(['tests/fixtures/representative-scale.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json',
      'src/static/studio-model-tree.js', 'src/static/studio-view-states.js'].map(async path => ({ path, sha256: hash(await readFile(resolve(root, path))) }))) },
  environment: { platform: process.platform, node: process.version, protocol: 'file:', offline: true, headless: true,
    freshContext: true, browserChannel, browserExecutable },
  checks: {}, errors: [], networkRequests: [] };
const fixture = createRepresentativeScaleProject(10, 1000);
const assemblyPath = resolve(directory, 'tree-1000-occurrences.mcad');
await writeFile(assemblyPath, JSON.stringify(fixture.project));
const part = JSON.parse(await readFile(resolve(root, 'tests/assembly-runtime/two-part-constrained.partmode.json'), 'utf8'));
part.projectId = 'model-tree-part-search'; part.rootDocument = { kind: 'part', partId: 'part-base-block' };
const activePart = part.partDefinitions[0];
activePart.sketches.push({ id: 'search-maintenance-profile', name: 'Searchable maintenance profile',
  support: { ownerKind: 'datum', ownerId: 'datum-base-z', semanticPath: { role: 'support' }, signature: { role: 'support' } },
  entities: [{ id: 'search-profile-loop', kind: 'polyline', points: [[0, 0], [5, 0], [5, 5], [0, 5]] }],
  groups: [], constraints: [], extensions: { studioRole: 'profile' } });
const partProject = canonicalStudioV5Project(prepareStudioV5RuntimeProject(part));
const partPath = resolve(directory, 'tree-part-search.mcad'); await writeFile(partPath, JSON.stringify(partProject));
const savedCamera = { position: [37, 28, 91], target: [4, 3, -7], up: [0, 1, 0], projection: 'orthographic',
  orthographicHeight: 123.456, zoom: 1.25 };
const savedViewProject = saveStudioViewOrientation({ ...partProject, projectId: 'model-tree-saved-camera' },
  { id: 'saved-camera-control', name: 'Saved camera control', camera: savedCamera });
const savedViewPath = resolve(directory, 'tree-saved-camera.mcad'); await writeFile(savedViewPath, JSON.stringify(savedViewProject));
let browser, context, page;
async function open(path, projectId, bodyCount, beforeSettlement = null) {
  await context?.close();
  context = await browser.newContext({ offline: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(html).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle'
    && window.__bwStudio.documentRevision() > 0 && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision(), null, { timeout: 120000 });
  await page.locator('#bw-open-file').setInputFiles(path);
  if (beforeSettlement) await beforeSettlement();
  await page.waitForFunction(({ projectId, bodyCount }) => { const studio = window.__bwStudio;
    return studio.projectId() === projectId && studio.mode().kind === 'idle' && studio.appliedRevision() === studio.documentRevision()
      && studio.renderBodyCount() === bodyCount; }, { projectId, bodyCount }, { timeout: 120000 });
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
}
const search = () => page.locator('#bw-tree-search');
const rootRow = id => page.locator('[data-occurrence-id="' + id + '"]');
const leafRow = id => page.locator('[data-runtime-occurrence-id="' + id + '"]');
const cameraSnapshot = () => page.evaluate(() => window.__bwStudio.viewportCameraForTest());
const cameraPose = camera => Object.fromEntries(['position', 'target', 'up', 'projection', 'fov', 'zoom', 'orthographicHeight']
  .filter(key => camera[key] !== undefined).map(key => [key, camera[key]]));
function sameCamera(actual, expected) {
  const left = cameraPose(actual), right = cameraPose(expected);
  assert.deepEqual(Object.keys(left).sort(), Object.keys(right).sort());
  for (const key of Object.keys(left)) {
    if (typeof left[key] === 'string') assert.equal(left[key], right[key]);
    else for (const [index, value] of [left[key]].flat().entries()) {
      assert(Math.abs(value - [right[key]].flat()[index]) < 1e-8, 'The chosen camera changed: ' + key);
    }
  }
}
const matrixPoint = (matrix, point) => [0, 1, 2, 3].map(row => point.reduce((sum, value, column) => sum + matrix[column * 4 + row] * value, 0));
function projectedBounds(camera) {
  const points = [];
  for (const x of [camera.bounds[0][0], camera.bounds[1][0]]) for (const y of [camera.bounds[0][1], camera.bounds[1][1]]) {
    for (const z of [camera.bounds[0][2], camera.bounds[1][2]]) {
      const clip = matrixPoint(camera.projectionMatrix, matrixPoint(camera.viewMatrix, [x, z, -y, 1]));
      assert(clip[3] > 0); points.push(clip.slice(0, 3).map(value => value / clip[3]));
    }
  }
  return points;
}
async function clearSearch() { await page.locator('#bw-tree-search-clear').click(); }
async function selected(id, bodyId) {
  await page.waitForFunction(({ id, bodyId }) => window.__bwStudio.selectedOccurrenceId() === id
    && window.__bwStudio.selectedBodyId() === bodyId, { id, bodyId });
}
async function bounded() {
  const state = await page.evaluate(() => { const tree = document.getElementById('bw-assembly-tree'), panel = document.getElementById('bw-tree');
    const minimumRowHeight = matchMedia('(pointer: coarse), (max-width: 860px)').matches ? 44 : 28;
    return { windowed: tree.dataset.windowed, logicalRows: Number(tree.dataset.rowCount), mountedRows: tree.querySelectorAll('[data-tree-key]').length,
      minimumRowHeight, capacity: Math.ceil(panel.clientHeight / minimumRowHeight) + 13,
      scrollTop: panel.scrollTop, scrollHeight: panel.scrollHeight, viewportHeight: panel.clientHeight }; });
  assert.equal(state.windowed, 'true'); assert(state.mountedRows > 0 && state.mountedRows <= state.capacity, JSON.stringify(state));
  return state;
}
try {
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: browserExecutable }),
    args: process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [] });
  report.environment.browser = browser.version();
  await open(assemblyPath, fixture.project.projectId, 1000);
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  const beforeHash = await page.evaluate(() => window.__bwStudio.canonicalHash());
  const firstCamera = await cameraSnapshot(), corners = projectedBounds(firstCamera);
  assert.equal(firstCamera.viewId, 'fit');
  assert(corners.length === 8 && corners.flat().every(value => Number.isFinite(value) && Math.abs(value) < 1),
    'All actual assembly bounds must be in the first exact-open camera frustum without a Fit click.');
  report.checks.firstOpenFraming = { camera: firstCamera, projectedCorners: corners, input: 'ordinary file picker; no view navigation' };
  const bodies = await page.evaluate(() => window.__bwStudio.bodyResults());
  const expected = new Map(fixture.manifest.definitions.map(entry => [entry.partId, entry.expectedVolumeMm3]));
  for (const body of bodies) {
    const volume = expected.get(body.occurrenceInstance?.definition?.partId);
    assert(!body.error && !body.lastValid && body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1);
    assert(Math.abs(body.geometry.volume - volume) <= Math.max(1e-5, volume * 1e-8));
  }
  const firstRoot = 'rep-module-occ-0';
  const first = bodies.find(body => body.occurrenceInstance?.occurrencePath?.[0] === firstRoot);
  const last = bodies.at(-1), lastId = last.occurrenceInstance.occurrenceId;
  const initial = await bounded(); assert.equal(initial.logicalRows, 1100); assert(initial.mountedRows < initial.logicalRows);
  assert.equal(await leafRow(lastId).count(), 0, 'The far-away occurrence must initially be absent from DOM.');
  report.checks.initialWindow = { ...initial, analyticVolumeChecks: bodies.length, allAnalyticVolumes: true, absentOffscreenRow: true };
  await page.screenshot({ path: resolve(directory, 'tree-window.png') });

  const display = id => page.evaluate(bodyId => window.__bwStudio.bodyDisplayState(bodyId), id);
  const originalFirst = await display(first.bodyId);
  const originalLast = await display(last.bodyId);
  await rootRow(firstRoot).locator('[data-occurrence-action="select"]').click();
  assert.deepEqual(await display(first.bodyId), { ...originalFirst, color: '#67b7f0' });
  assert.deepEqual(await display(last.bodyId), originalLast);
  await rootRow(firstRoot).locator('[data-occurrence-action="expand"]').click();
  assert.equal(await rootRow(firstRoot).getAttribute('aria-expanded'), 'false');
  const collapsedRows = Number(await page.locator('#bw-assembly-tree').getAttribute('data-row-count'));
  assert.equal(collapsedRows, 1090);
  const hiddenChild = bodies.find(body => body.occurrenceInstance?.occurrencePath?.[0] === firstRoot && body.bodyId !== first.bodyId);
  const hiddenId = hiddenChild.occurrenceInstance.occurrenceId;
  await search().fill(hiddenId);
  await leafRow(hiddenId).locator('[data-runtime-occurrence-action="select"]').click();
  await selected(hiddenId, hiddenChild.bodyId);
  const searchedSelection = await page.evaluate(() => ({ selectedBodyId: window.__bwStudio.selectedBodyId(),
    selectedOccurrenceId: window.__bwStudio.selectedOccurrenceId() }));
  await leafRow(hiddenId).locator('[data-occurrence-export]').check();
  await clearSearch();
  assert.equal(await rootRow(firstRoot).getAttribute('aria-expanded'), 'false');
  assert.equal(Number(await page.locator('#bw-assembly-tree').getAttribute('data-row-count')), collapsedRows);
  await search().fill(hiddenId);
  assert.equal(await leafRow(hiddenId).locator('[data-occurrence-export]').isChecked(), true, 'Export choice must survive unmount and remount.');
  await leafRow(hiddenId).locator('[data-occurrence-export]').uncheck();
  await clearSearch();
  report.checks.searchCollapsedAndExport = { bodyId: hiddenChild.bodyId, runtimeOccurrenceId: hiddenId,
    ...searchedSelection, collapsedRows, originalExpansionRestored: true, exportChoiceRetainedAcrossUnmount: true };

  await search().fill(lastId);
  await leafRow(lastId).locator('[data-runtime-occurrence-action="select"]').click();
  await selected(lastId, last.bodyId); await bounded();
  assert.deepEqual(await display(first.bodyId), originalFirst);
  assert.deepEqual(await display(last.bodyId), { ...originalLast, color: '#67b7f0' });
  assert.notEqual((await display(hiddenChild.bodyId)).color, '#67b7f0');
  await page.screenshot({ path: resolve(directory, 'tree-search-last.png') });
  await clearSearch();
  await rootRow(firstRoot).locator('[data-occurrence-action="select"]').focus();
  await page.keyboard.press('End');
  await page.waitForFunction(id => document.activeElement?.dataset.runtimeOccurrenceId === id, lastId);
  const atEnd = await bounded(); assert(atEnd.scrollTop > atEnd.viewportHeight);
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
  const previous = bodies.at(-2); await selected(previous.occurrenceInstance.occurrenceId, previous.bodyId);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  assert.equal(await rootRow(firstRoot).getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await rootRow(firstRoot).getAttribute('aria-expanded'), 'false');
  await page.keyboard.press('End');
  report.checks.keyboardAcrossWindows = { lastBodyId: last.bodyId, previousBodyId: previous.bodyId, atEnd, homeAndExpansion: true };

  await page.locator('#bw-bom-open').click();
  const firstPartId = first.occurrenceInstance.definition.partId;
  await page.locator('#bw-bom-search').fill(firstPartId);
  await page.locator('#bw-bom-table [data-definition-id="' + firstPartId + '"] .bom-row-select').first().click();
  await page.locator('#bw-bom-focus').click();
  await selected(first.occurrenceInstance.occurrenceId, first.bodyId);
  await leafRow(first.occurrenceInstance.occurrenceId).waitFor({ state: 'visible' });
  assert.equal(await leafRow(first.occurrenceInstance.occurrenceId).getAttribute('aria-selected'), 'true');
  report.checks.bomReveal = { bodyId: first.bodyId, runtimeOccurrenceId: first.occurrenceInstance.occurrenceId, ...(await bounded()) };

  await page.locator('[data-workspace="view"]').click();
  await page.locator('[data-view="top"]:visible').click();
  await page.locator('#bw-selection-filter').selectOption('body');
  const chamber = [...bodies].reverse().find(body => fixture.manifest.definitions.find(entry => entry.partId === body.occurrenceInstance.definition.partId)?.family === 'hollow-chamber');
  const ndc = await page.evaluate(id => window.__bwStudio.ndcOfBodyCenter(id), chamber.bodyId);
  const canvas = await page.locator('#bw-studio > canvas').boundingBox();
  assert(canvas && ndc.every(value => Math.abs(value) < 1));
  await page.mouse.click(canvas.x + (ndc[0] + 1) * canvas.width / 2, canvas.y + (1 - ndc[1]) * canvas.height / 2);
  await selected(chamber.occurrenceInstance.occurrenceId, chamber.bodyId);
  await leafRow(chamber.occurrenceInstance.occurrenceId).waitFor({ state: 'visible' });
  report.checks.viewportReveal = { bodyId: chamber.bodyId, ...(await bounded()) };
  await page.evaluate(id => { const tree = document.getElementById('bw-assembly-tree');
    window.__treeReadProbe = { row: tree.querySelector('[data-runtime-occurrence-id="' + id + '"]'), mutations: 0 };
    window.__treeReadObserver = new MutationObserver(records => { window.__treeReadProbe.mutations += records.filter(record => record.type === 'childList').length; });
    window.__treeReadObserver.observe(tree, { childList: true, subtree: true }); }, chamber.occurrenceInstance.occurrenceId);
  await leafRow(chamber.occurrenceInstance.occurrenceId).locator('[data-runtime-occurrence-action="select"]').click();
  const retained = await page.evaluate(id => { window.__treeReadObserver.disconnect(); return {
    sameRow: window.__treeReadProbe.row === document.querySelector('[data-runtime-occurrence-id="' + id + '"]'),
    mutations: window.__treeReadProbe.mutations }; }, chamber.occurrenceInstance.occurrenceId);
  assert.deepEqual(retained, { sameRow: true, mutations: 0 }); report.checks.selectionRetainsRows = retained;
  const afterHash = await page.evaluate(() => window.__bwStudio.canonicalHash());
  assert.equal(afterHash, beforeHash);
  report.checks.assemblyDocumentUnchanged = { beforeHash, afterHash };

  await page.locator('[data-workspace="assembly"]').click();
  const setDisplay = async mode => {
    await page.locator('[data-display-mode="' + mode + '"]:visible').click();
    await page.waitForFunction(({ bodyId, mode }) => {
      const s = window.__bwStudio;
      return s.mode().kind === 'idle' && s.appliedRevision() === s.documentRevision()
        && s.bodyDisplayState(bodyId)?.displayMode === mode;
    }, { bodyId: first.bodyId, mode }, { timeout: 90000 });
    return page.evaluate(id => window.__bwStudio.bodyDisplayState(id), first.bodyId);
  };
  const ghost = await setDisplay('ghost');
  assert(ghost.transparent && ghost.opacity > 0 && ghost.opacity < 1);
  assert.equal((await setDisplay('shaded-edges')).transparent, false);

  await open(partPath, partProject.projectId, 1);
  const partHash = await page.evaluate(() => window.__bwStudio.canonicalHash());
  const partQueries = [
    ['Base block extrude', '#bw-history > [data-sel="feature-base-extrude"]'],
    ['Base block solid', '#bw-bodies > [data-body-id="body-base-block"]'],
    ['Searchable maintenance profile', '[data-sketch-id="search-maintenance-profile"]'],
    ['datum-base-x', '[data-datum-id="datum-base-x"]'],
  ];
  for (const [query, selector] of partQueries) { await search().fill(query); await page.locator(selector).waitFor({ state: 'visible' });
    assert.equal(await page.locator(selector).getAttribute('data-tree-search-hidden'), null); }
  await search().fill('no-such-model-entity');
  assert.equal(await page.locator('#bw-tree-search-status').textContent(), '0 matches');
  await clearSearch(); assert.equal(await page.locator('[data-tree-search-hidden="true"]').count(), 0);
  report.checks.partFeatureBodySketchDatumSearch = { queries: partQueries.map(([query]) => query), emptyAndClear: true };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#bw-mtab-history').click();
  await search().waitFor({ state: 'visible' }); await search().fill('datum-base-x');
  await page.locator('[data-datum-id="datum-base-x"]').waitFor({ state: 'visible' });
  const mobileLabel = await page.locator('[data-datum-id="datum-base-x"] [data-datum-action="select"] > span').evaluate(element => {
    const label = element.getBoundingClientRect(), panel = document.getElementById('bw-tree').getBoundingClientRect();
    return { text: element.textContent, width: label.width, height: label.height, panelWidth: panel.width };
  });
  assert(mobileLabel.width >= mobileLabel.panelWidth * 0.6 && mobileLabel.height <= 24,
    'The visible datum name must use the row width instead of wrapping inside an icon-sized column.');
  await page.screenshot({ path: resolve(directory, 'tree-mobile-part.png') });
  assert.equal(await page.evaluate(() => window.__bwStudio.canonicalHash()), partHash);
  report.checks.mobilePartSearch = { width: 390, height: 844, documentUnchanged: true, label: mobileLabel };

  await page.setViewportSize({ width: 1440, height: 900 });
  await search().fill('');
  await page.locator('[data-workspace="view"]').click();
  const model = page.locator('#bw-studio > canvas');
  const drag = async (left, top, right, bottom) => {
    await page.mouse.move(left, top);
    await page.mouse.down();
    await page.mouse.move(right, bottom, { steps: 6 });
    await page.mouse.up();
  };
  const projection = page.locator('#bw-camera-projection');
  const lenses = [];
  for (const lens of ['orthographic', 'perspective']) {
    await projection.selectOption(lens);
    lenses.push((await cameraSnapshot()).projection);
    assert.equal(lenses.at(-1), lens);
  }
  const directions = [];
  for (const view of ['front', 'top', 'right', 'iso']) {
    await page.locator('[data-view="' + view + '"]:visible').first().click();
    const current = await cameraSnapshot();
    assert.equal(current.viewId, view);
    directions.push(await page.evaluate(() => window.__bwStudio.cameraDir()));
  }
  assert.equal(new Set(directions.map(direction => JSON.stringify(direction))).size, 4);
  const rect = await model.boundingBox();
  const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
  await page.locator('[data-nav-mode="pan"]:visible').first().click();
  const original = await cameraSnapshot();
  await drag(cx, cy, cx + 40, cy + 25);
  const moved = await cameraSnapshot();
  assert.notDeepEqual(moved.target, original.target);
  await page.mouse.wheel(0, -200);
  await page.waitForFunction(position => window.__bwStudio.viewportCameraForTest().position.some((v, i) =>
    Math.abs(v - position[i]) > 1e-5), moved.position);
  const zoomed = await cameraSnapshot();
  await page.locator('[data-view="fit"]:visible').first().click();
  const centered = await page.evaluate(() => window.__bwStudio.ndcOfBodyCenter('body-base-block'));
  assert(centered.every(n => Math.abs(n) < 0.01));
  const filters = ['component', 'face', 'edge', 'vertex', 'body'];
  for (const filter of filters) {
    await page.locator('#bw-selection-filter').selectOption(filter);
    assert.equal(await page.evaluate(() => window.__bwStudio.selectionFilter()), filter);
  }
  await page.locator('#bw-box-select').click();
  await drag(rect.x + 12, rect.y + 45, rect.x + rect.width - 12, rect.y + rect.height - 45);
  const boxSelected = await page.evaluate(() => window.__bwStudio.selectedBodyId());
  assert.equal(boxSelected, 'body-base-block');
  assert.match(await page.locator('#bw-studio-msg').textContent(), /Window selected 1 item/);
  report.checks.viewportTools = { lenses, directions, filters, centered, transparentOpacity: ghost.opacity, boxSelected,
    originalTarget: original.target, movedTarget: moved.target, beforeZoom: moved.position, afterZoom: zoomed.position };

  let manualCamera;
  await open(assemblyPath, fixture.project.projectId, 1000, async () => {
    await page.waitForFunction(id => window.__bwStudio.projectId() === id && window.__bwStudio.mode().kind === 'rebuilding', fixture.project.projectId);
    await page.locator('[data-cube-view="right"]').click();
    manualCamera = await cameraSnapshot();
    assert.equal(await page.evaluate(() => window.__bwStudio.mode().kind), 'rebuilding', 'The manual view must occur before exact settlement.');
  });
  const afterManualSettlement = await cameraSnapshot(); sameCamera(afterManualSettlement, manualCamera);
  assert.equal(afterManualSettlement.viewId, 'right');
  const manualDocumentHash = await page.evaluate(() => window.__bwStudio.canonicalHash());
  await search().fill(firstRoot);
  for (const visible of [false, true]) {
    const revision = await page.evaluate(() => window.__bwStudio.documentRevision());
    await rootRow(firstRoot).locator('[data-occurrence-action="visibility"]').click();
    await page.waitForFunction(revision => { const studio = window.__bwStudio; return studio.documentRevision() > revision
      && studio.appliedRevision() === studio.documentRevision() && studio.mode().kind === 'idle'; }, revision);
    assert.equal(await page.evaluate(id => window.__bwStudio.bodyResults().filter(body => body.occurrenceInstance?.occurrencePath?.[0] === id)
      .every(body => body.visible !== false), firstRoot), visible);
    sameCamera(await cameraSnapshot(), manualCamera);
  }
  assert.equal(await page.evaluate(() => window.__bwStudio.canonicalHash()), manualDocumentHash);
  report.checks.manualViewPreserved = { input: 'actual Right view cube click during exact rebuild', modeAtInput: 'rebuilding',
    beforeSettlement: cameraPose(manualCamera), afterSettlement: cameraPose(afterManualSettlement), afterEdits: cameraPose(await cameraSnapshot()),
    visibilityRoundTrip: true, canonicalDocumentUnchanged: true };

  await open(savedViewPath, savedViewProject.projectId, 1);
  const restoredCamera = await cameraSnapshot(); sameCamera(restoredCamera, savedCamera);
  assert.equal(restoredCamera.viewId, 'saved:saved-camera-control');
  report.checks.savedViewPreserved = { expected: savedCamera, actual: cameraPose(restoredCamera), viewId: restoredCamera.viewId, freshContext: true };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []);
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error.stack };
  if (page) { await page.screenshot({ path: resolve(directory, 'failure.png') }).catch(() => {});
    report.failure.state = await page.evaluate(() => ({ errors: window.__bwStudio?.errors(),
      mode: window.__bwStudio?.mode(), search: document.getElementById('bw-tree-search')?.value,
      tree: document.getElementById('bw-assembly-tree')?.outerHTML.slice(0, 8000) })).catch(() => null); }
  process.exitCode = 1;
} finally { await browser?.close(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: output, checks: Object.keys(report.checks), failure: report.failure?.message }));
