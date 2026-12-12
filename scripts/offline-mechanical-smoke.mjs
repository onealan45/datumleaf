import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { PerspectiveCamera, Vector3 } from '../src/static/vendor/three.core.min.js';
import { canonicalStudioV5Project } from '../src/static/studio-v5-runtime-document.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index]; assert(['--html', '--report', '--identity', '--slider', '--executable', '--channel'].includes(key) && process.argv[index + 1]);
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const html = resolve(root, options.html || 'dist/Datumleaf.html');
const output = resolve(root, options.report || 'reports/offline-mechanical/report.json');
await mkdir(dirname(output), { recursive: true });
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const browserExecutable = options.channel || options.executable || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-mechanical/v1', ok: false,
  verifier: { path: 'scripts/offline-mechanical-smoke.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) },
  environment: { browserExecutable, browserChannel, platform: process.platform, protocol: 'file:', offline: true, freshContext: true, headless: true },
  htmlSha256: sha256(await readFile(html)), checks: {}, errors: [], networkRequests: [] };
let browser, page;
const document = () => page.evaluate(() => JSON.parse(window.__bwStudio.docJson()));
const rootAssembly = (project) => project.assemblyDefinitions.find((entry) => entry.id === project.rootDocument.assemblyId);
async function settled() {
  await page.waitForFunction(() => { const studio = window.__bwStudio; return studio?.mode().kind === 'idle' && studio.appliedRevision() === studio.documentRevision(); }, null, { timeout: 120_000 });
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
}
async function openFile(path) {
  if (page) await page.context().close();
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', (request) => { if (/^https?:/iu.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(45_000);
  page.on('pageerror', (error) => report.errors.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(html).href, { waitUntil: 'domcontentloaded' }); await settled();
  const projectId = JSON.parse(await readFile(path, 'utf8')).projectId;
  await page.locator('#bw-open-file').setInputFiles(path);
  await page.waitForFunction((id) => window.__bwStudio.projectId() === id, projectId); await settled();
}
async function volumes(expected) {
  await page.waitForFunction((values) => { const studio = window.__bwStudio, bodies = studio.bodyResults();
    return studio.mode().kind === 'idle' && studio.appliedRevision() === studio.documentRevision() && bodies.length === values.length
      && values.every(([id, volume]) => { const body = bodies.find((entry) => entry.occurrenceInstance?.occurrenceId === id);
        return body?.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.lastValid && !body.error && Math.abs(body.geometry.volume - volume) < 1e-6; });
  }, expected, { timeout: 120_000 });
  return page.evaluate(() => ({ bodies: window.__bwStudio.bodyResults().map((body) => ({ id: body.occurrenceInstance?.occurrenceId, volume: body.geometry.volume, bounds: body.geometry.bounds })) }));
}
async function select(id) { await page.locator(`[data-occurrence-id="${id}"] > [data-occurrence-action="select"]`).click(); }
async function command(name) { await page.locator('[data-workspace="assembly"]').click(); await page.locator(`[data-assembly-command="${name}"]:visible`).first().click(); }
async function applyCommand() {
  const preview = page.locator('#bw-v5-command-preview');
  if (await preview.isVisible()) { await preview.click(); await page.waitForFunction(() => !document.getElementById('bw-v5-command-apply').disabled); }
  await page.locator('#bw-v5-command-apply').click(); await page.waitForFunction(() => !document.getElementById('bw-v5-command').open); await settled();
}
async function height(id, value) {
  await select(id); await command('edit-context'); await applyCommand();
  const current = await document(), part = current.partDefinitions.find((entry) => entry.id === current.rootDocument.partId);
  assert(part); const feature = part.features.find((entry) => entry.type === 'extrude');
  await page.locator(`[data-edit="${feature.id}"]`).click(); await page.locator('#bw-sk-op-h').fill(String(value));
  await page.locator('#bw-sk-op-h').press('Tab'); await page.locator('#bw-sk-apply').click(); await settled();
  await command('exit-context'); await applyCommand();
}
async function save(name) {
  const [item] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
  assert.equal(await item.failure(), null); const path = resolve(dirname(output), name); await item.saveAs(path); return path;
}
async function transform(station, accepted = true) {
  await select('moving'); await command('transform');
  const before = await document();
  const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, station, 1];
  await page.locator('#bw-v5-command-form [name="matrix"]').fill(matrix.join(', '));
  await page.locator('#bw-v5-command-form [name="matrix"]').press('Tab');
  if (accepted) await applyCommand();
  else {
    await page.locator(await page.locator('#bw-v5-command-preview').isVisible() ? '#bw-v5-command-preview' : '#bw-v5-command-apply').click();
    await page.waitForFunction(() => document.getElementById('bw-v5-command-error')?.textContent.trim().length > 0);
    assert.deepEqual(await document(), before); await page.locator('#bw-v5-command-cancel').click();
  }
}
async function inspectPair(mode, hash) {
  await page.locator('[data-inspection-command="' + mode + '"]:visible').click();
  await page.waitForFunction(({ mode, hash }) => {
    const result = window.__bwStudio.inspectionResult();
    return result?.mode === mode && result.effectiveDocumentHash === hash;
  }, { mode, hash });
  const result = await page.evaluate(() => window.__bwStudio.inspectionResult());
  assert.deepEqual(result.errors, []);
  assert.equal(result.bodyCount, 2);
  assert.equal(result.aggregate.valid, true);
  assert.equal(await page.evaluate(() => window.__bwStudio.canonicalHash()), hash);
  return result.pairs;
}

async function inspectStation(station) {
  const { bodies } = await volumes([['ground', 1600], ['moving', 1344]]);
  for (const body of bodies) assert(Math.abs(body.bounds[0][2] - (body.id === 'moving' ? station : 50)) < 1e-5);
  assert.equal(await page.evaluate(() => window.__bwStudio.evaluationTrace().degreesOfFreedom.moving), 1);
  const hash = await page.evaluate(() => window.__bwStudio.canonicalHash());
  await page.locator('[data-workspace="assembly"]').click();
  for (const id of ['ground', 'moving']) await page.locator('[data-occurrence-export="' + id + '"]').check();
  const clearance = await inspectPair('clearance', hash);
  assert.equal(clearance.length, 1);
  const pairs = await inspectPair('interference', hash);
  assert(pairs.length <= 1);
  const gapMm = clearance[0].minimumClearanceMm;
  const overlapMm3 = pairs.reduce((sum, pair) => sum + pair.interferenceVolumeMm3, 0);
  // The 12 x 8 carriage spans [station, station + 14]. The stop spans [50, 58].
  assert(Math.abs(gapMm - Math.max(0, 36 - station, station - 58)) < 1e-6);
  assert(Math.abs(overlapMm3 - 96 * Math.max(0, Math.min(station + 14, 58) - Math.max(station, 50))) < 1e-6);
  await page.locator('[data-inspection-context="clear"]').click();
  return { station, hash, gapMm, overlapMm3 };
}

async function midstroke(slider) {
  const model = structuredClone(slider);
  model.projectId = 'datumleaf-midstroke';
  model.name = '滑台 0–100 mm 行程檢查';
  rootAssembly(model).occurrences.find(item => item.id === 'ground').baseTransform[14] = 50;
  model.partDefinitions[0].referenceGeometry.find(datum => datum.id === 'base-station').definition.origin[2] = -50;
  const source = resolve(dirname(output), 'Travel.mcad');
  await writeFile(source, JSON.stringify(canonicalStudioV5Project(model)) + '\n');
  await openFile(source);
  const samples = [await inspectStation(0)];
  for (const station of [35, 36, 37, 50, 57, 58, 59, 100, 50]) {
    await transform(station);
    samples.push(await inspectStation(station));
  }
  const saved = await save('Travel-50mm.mcad');
  await openFile(saved);
  assert.deepEqual(await inspectStation(50), samples.at(-1));
  await transform(0);
  assert.deepEqual(await inspectStation(0), samples[0]);
  return { samples, savedSha256: sha256(await readFile(saved)), reopenedAndReturned: true };
}

function ownedIds(value, ids = new Set()) {
  if (Array.isArray(value)) value.forEach((entry) => ownedIds(entry, ids));
  else if (value && typeof value === 'object') for (const [key, entry] of Object.entries(value)) { if (key === 'id') ids.add(entry); else ownedIds(entry, ids); }
  return ids;
}

try {
  const identity = JSON.parse(await readFile(resolve(root, options.identity || 'reports/prd-assembly-identity/shared-independent.mcad'), 'utf8'));
  identity.partDefinitions = identity.partDefinitions.filter((part) => part.id !== 'part-independent-block');
  identity.assemblyDefinitions[0].occurrences[1].definition.partId = 'part-moving-block';
  identity.projectId = 'prd-shared-ui';
  const identityFile = resolve(dirname(output), 'shared-ui-source.mcad'); await writeFile(identityFile, JSON.stringify(canonicalStudioV5Project(identity)));
  const slider = JSON.parse(await readFile(resolve(root, options.slider || 'reports/prd-mechanism/slider-0-100.mcad'), 'utf8'));
  slider.assemblyDefinitions[0].occurrences.find((entry) => entry.id === 'moving').baseTransform[14] = 0;
  const sliderFile = resolve(dirname(output), 'slider-ui-source.mcad'); await writeFile(sliderFile, JSON.stringify(canonicalStudioV5Project(slider)));
  report.fixtureSha256 = { identity: sha256(await readFile(identityFile)), slider: sha256(await readFile(sliderFile)) };
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: browserExecutable }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version(); await openFile(identityFile); report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await volumes([['instance-left', 1728], ['instance-right', 1728]]);
  await page.locator('#bw-bom-open').click(); await page.locator('[data-definition-id="part-moving-block"] .bom-row-select').click();
  await page.locator('#bw-bom-name').fill('Shared UI block'); await page.locator('#bw-bom-partNumber').fill('UI-BLOCK-003');
  await page.locator('#bw-bom-properties [type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#bw-bom-table tbody')?.textContent.includes('UI-BLOCK-003'));
  assert.equal(await page.locator('#bw-bom-table tbody tr').count(), 1);
  assert.equal(await page.locator('#bw-bom-table tbody tr').getAttribute('data-quantity'), '2');
  await page.locator('#bw-bom-close').click(); await height('instance-left', 20);
  report.checks.sharedEdit = await volumes([['instance-left', 1920], ['instance-right', 1920]]);
  const shared = await document(), source = shared.partDefinitions.find((entry) => entry.id === 'part-moving-block');
  assert.equal(source.name, 'Shared UI block'); assert.equal(source.metadata.partNumber, 'UI-BLOCK-003');
  await select('instance-right'); await command('independent');
  await page.locator('#bw-v5-command-fields [name="name"]').fill('Independent UI block'); await applyCommand();
  const independent = await document(), right = rootAssembly(independent).occurrences.find((entry) => entry.id === 'instance-right');
  const copied = independent.partDefinitions.find((entry) => entry.id === right.definition.partId);
  assert(copied.id !== source.id); assert.equal(copied.metadata.partNumber, 'UI-BLOCK-003-COPY-1');
  assert([...ownedIds(copied)].every((id) => !ownedIds(source).has(id)));
  assert.deepEqual(independent.partDefinitions.find((part) => part.id === source.id), source);
  await height('instance-right', 24); report.checks.independentEdit = await volumes([['instance-left', 1920], ['instance-right', 2304]]);
  await page.locator('#bw-bom-open').click(); assert.equal(await page.locator('#bw-bom-table tbody tr').count(), 2);
  assert.equal(await page.locator('#bw-bom-diagnostics').textContent(), ''); await page.locator('#bw-bom-close').click();
  const independentFile = await save('independent-ui.mcad'); await openFile(independentFile);
  report.checks.independentReopen = await volumes([['instance-left', 1920], ['instance-right', 2304]]);
  const beforeReplacement = rootAssembly(await document()).occurrences.find((entry) => entry.id === 'instance-right');
  await select('instance-right'); await command('replace');
  await page.locator('#bw-v5-command-fields [name="definition"]').selectOption('part:part-base-block'); await applyCommand();
  report.checks.replacement = await volumes([['instance-left', 1920], ['instance-right', 1600]]);
  const afterReplacement = rootAssembly(await document()).occurrences.find((entry) => entry.id === 'instance-right');
  assert.equal(afterReplacement.id, beforeReplacement.id); assert.deepEqual(afterReplacement.baseTransform, beforeReplacement.baseTransform);
  await save('replacement-ui.mcad');

  await openFile(sliderFile); await volumes([['ground', 1600], ['moving', 1344]]);
  assert.equal(await page.evaluate(() => window.__bwStudio.evaluationTrace().degreesOfFreedom.moving), 1);
  assert.match(await page.locator('[data-occurrence-id="moving"] > [data-occurrence-action="select"]').textContent(), /1 DOF/u);
  await select('moving'); await command('transform');
  const cameraState = await page.evaluate(async () => {
    const connection = await window.__bwStudio.connectAgentForTest({ clientLabel: 'Read-only pointer geometry', mode: 'scoped-auto-commit',
      permissionContext: { granted: ['project.read', 'ui.read'], operationKinds: [], maxCommits: 0 } });
    try { return (await window.partmodeAgent.requestTool(connection.connectionToken, 'cad_ui', { action: 'snapshot' }, 'mechanism-pointer-read')).viewport.camera; }
    finally { window.partmodeAgent.disconnect(connection.connectionToken); }
  });
  const canvas = await page.locator('canvas[aria-label="3D modeling canvas"]').boundingBox();
  const camera = new PerspectiveCamera(45, canvas.width / canvas.height, 0.5, 8000);
  camera.position.fromArray(cameraState.position); camera.up.fromArray(cameraState.up); camera.lookAt(new Vector3(...cameraState.target));
  camera.updateMatrixWorld(); camera.updateProjectionMatrix();
  const project = (point) => { const ndc = new Vector3(...point).project(camera); return { x: canvas.x + (ndc.x + 1) * canvas.width / 2, y: canvas.y + (1 - ndc.y) * canvas.height / 2 }; };
  const origin = project([0, 0, 0]), axis = project([0, 1, 0]);
  const length = Math.hypot(axis.x - origin.x, axis.y - origin.y), dx = (axis.x - origin.x) / length, dy = (axis.y - origin.y) / length;
  let start;
  for (const distance of [28, 36, 44, 20, 52]) {
    const point = { x: origin.x + dx * distance, y: origin.y + dy * distance };
    await page.mouse.move(point.x, point.y);
    if (await page.evaluate(() => window.__bwStudio.gizmoState().axis === 'Z')) { start = point; break; }
  }
  assert(start, 'The actual Z translation handle must be pointer hit-testable');
  await page.mouse.down(); assert.equal(await page.evaluate(() => window.__bwStudio.gizmoState().dragging), true);
  await page.mouse.move(start.x + dx * 48, start.y + dy * 48, { steps: 12 }); await page.mouse.up();
  const pointerMatrix = (await page.locator('#bw-v5-command-fields [name="matrix"]').inputValue()).split(',').map(Number);
  assert(pointerMatrix[14] > 0 && pointerMatrix[14] < 100, 'Pointer drag from the lower stop must move inward');
  await applyCommand(); const moved = rootAssembly(await document()).occurrences.find((entry) => entry.id === 'moving').baseTransform[14];
  assert.equal(moved, pointerMatrix[14]); report.checks.pointerInwardFromStop = { fromMm: 0, toMm: moved };
  const stations = [];
  for (const station of [100, 75, 0]) {
    await transform(station); await volumes([['ground', 1600], ['moving', 1344]]);
    const trace = await page.evaluate(() => window.__bwStudio.evaluationTrace()); assert.equal(trace.degreesOfFreedom.moving, 1);
    const current = await document(); assert.equal(rootAssembly(current).occurrences.find((entry) => entry.id === 'moving').baseTransform[14], station);
    stations.push(station);
  }
  await transform(-1, false); await transform(101, false); report.checks.limitedStationControls = { stations, rejected: [-1, 101], remainingDof: 1 };
  const sliderSaved = await save('slider-ui.mcad'); await openFile(sliderSaved); await volumes([['ground', 1600], ['moving', 1344]]);
  assert.equal(await page.evaluate(() => window.__bwStudio.evaluationTrace().degreesOfFreedom.moving), 1); report.checks.sliderReopen = { remainingDof: 1 };
  await page.screenshot({ path: resolve(dirname(output), 'slider-ui.png') });
  report.checks.midstroke = await midstroke(slider);
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  if (page) { report.failure.live = await page.evaluate(() => ({ message: document.getElementById('bw-studio-msg')?.textContent,
    commandError: document.getElementById('bw-v5-command-error')?.textContent, mode: window.__bwStudio?.mode(), errors: window.__bwStudio?.errors() })).catch(() => null);
    await page.screenshot({ path: resolve(dirname(output), 'failure.png') }).catch(() => {}); }
} finally { await browser?.close(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: output, checks: Object.keys(report.checks), failure: report.failure }, null, 2));
if (!report.ok) process.exitCode = 1;
