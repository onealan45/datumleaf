import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createStudioV5RuntimePartProject } from '../src/static/studio-v5-runtime-document.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  if (!['--executable', '--channel', '--html', '--report'].includes(key) || !process.argv[index + 1]) throw new Error('Use --executable PATH or --channel chrome|msedge, optionally --html PATH --report PATH.');
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report || 'reports/offline-sheetmetal-ui/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const sha256 = value => createHash('sha256').update(value).digest('hex');
const executable = options.channel || options.executable || puppeteer.executablePath();
const channel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const report = {
  schema: 'formcad.offline-sheetmetal-ui/v1', ok: false,
  verifier: { path: 'scripts/offline-sheetmetal-ui-smoke.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) },
  htmlSha256: sha256(await readFile(htmlPath)),
  environment: { platform: process.platform, protocol: 'file:', freshContext: true, offline: true, headless: true, browserExecutable: executable, browserChannel: channel },
  checks: {}, errors: [], networkRequests: [],
};
const blank = createStudioV5RuntimePartProject({ projectId: 'sheet-ui-input', name: '鈑金角度驗證', units: 'mm', parameters: [], features: [] });
const fixture = applyCadTransaction(blank, { transactionId: 'create-profile', label: 'Create profile', expectedRevision: 0, atomic: true, operations: [
  { kind: 'datum.create', input: { id: 'sheet-plane', name: '基板平面', datumKind: 'plane', definition: { mode: 'principal', origin: [0, 0, 0], normal: [0, 0, 1], xDirection: [1, 0, 0] } } },
  { kind: 'sketch.profile.create', input: { id: 'sheet-profile', name: '100×60 輪廓', planeDatumId: 'sheet-plane', curveKind: 'polyline', points: [[0, 0], [100, 0], [100, 60], [0, 60]] } },
] }).project;
const near = (actual, expected) => assert(Math.abs(actual - expected) < 1e-4, `${actual} differs from ${expected}`);
const foldedVolume = degrees => 6000 + 100 * (degrees * Math.PI / 360 * (3 ** 2 - 2 ** 2) + 20);
let browser, page;
async function newPage() {
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  const fresh = await context.newPage();
  fresh.on('pageerror', error => report.errors.push(String(error)));
  fresh.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await fresh.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await fresh.waitForFunction(() => { const s = window.__bwStudio; return s?.mode().kind === 'idle' && s.documentRevision() > 0 && s.appliedRevision() === s.documentRevision(); }, null, { timeout: 60000 });
  return fresh;
}
async function settled(count, expectedVolume = null) {
  await page.waitForFunction(({ count, expectedVolume }) => {
    const s = window.__bwStudio;
    return s?.mode().kind === 'idle' && s.documentRevision() === s.appliedRevision() && s.bodyResults().length === count
      && (expectedVolume === null || s.bodyResults().some(body => Math.abs((body.geometry?.volume || 0) - expectedVolume) < 1e-4));
  }, { count, expectedVolume }, { timeout: 60000 });
  const state = await page.evaluate(() => ({ errors: window.__bwStudio.errors(), document: JSON.parse(window.__bwStudio.docJson()), bodies: window.__bwStudio.bodyResults().map(body => ({ bodyId: body.bodyId, geometry: body.geometry })) }));
  assert.deepEqual(state.errors, []);
  for (const body of state.bodies) assert.equal(body.geometry.valid, true);
  return state;
}
const fill = async (name, value) => page.locator('#bw-sheet-metal-form [name="' + name + '"]').fill(String(value));
try {
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: options.executable || puppeteer.executablePath() }), args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version();
  page = await newPage(); report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await page.locator('#bw-open-file').setInputFiles({ name: 'sheet-profile.mcad', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) });
  await page.waitForFunction(() => JSON.parse(window.__bwStudio.docJson()).projectId === 'sheet-ui-input'); await settled(0);
  const beforeBase = await page.evaluate(() => window.__bwStudio.docJson());
  await page.locator('#formcad-flat-open').click();
  assert.match(await page.locator('#bw-studio-msg').textContent(), /建立基板/);
  assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), beforeBase);
  report.checks.noBase = { refused: true, documentPreserved: true };
  await page.locator('#bw-sheet-metal-open').click(); await fill('name', '基板'); await fill('thickness', 1); await fill('bendRadius', 2); await fill('kFactor', 0.4);
  await page.locator('#bw-sheet-metal-apply').click(); const base = await settled(1, 6000);
  const baseId = base.document.partDefinitions[0].features[0].id; report.checks.baseFlange = { volumeMm3: base.bodies[0].geometry.volume };
  await page.locator('#bw-sheet-metal-open').click(); await page.locator('#bw-sheet-metal-kind').selectOption('edge-flange');
  await page.locator('#bw-sheet-metal-base').selectOption(baseId); await page.locator('#bw-sheet-metal-segment').selectOption('0');
  await fill('name', '45° 翻邊'); await fill('edgeBendRadius', 2); await fill('edgeKFactor', 0.4); await fill('flangeLength', 20); await fill('bendAngleDegrees', 45);
  await page.locator('#bw-sheet-metal-apply').click(); const angled = await settled(1, foldedVolume(45));
  const edge = angled.document.partDefinitions[0].features.find(feature => feature.extensions?.sheetMetal?.kind === 'edge-flange');
  assert.equal(edge.extensions.sheetMetal.bendAngleDegrees, 45); report.checks.angle45 = { exactVolumeMm3: angled.bodies[0].geometry.volume, expectedVolumeMm3: foldedVolume(45), storedDegrees: 45 };
  await page.locator('[data-edit="' + edge.id + '"]').click(); assert.equal(await page.locator('[name="bendAngleDegrees"]').inputValue(), '45');
  await fill('bendAngleDegrees', 120); await page.locator('#bw-sheet-metal-apply').click(); const edited = await settled(1, foldedVolume(120));
  report.checks.editAngle = { degrees: 120, volumeMm3: edited.bodies[0].geometry.volume };
  await page.locator('#bw-undo').click(); await settled(1, foldedVolume(45)); await page.locator('#bw-redo').click(); await settled(1, foldedVolume(120)); report.checks.undoRedo = { restored45: true, restored120: true };
  await page.locator('[data-edit="' + edge.id + '"]').click(); const beforeInvalid = await page.evaluate(() => window.__bwStudio.docJson());
  await fill('bendAngleDegrees', 180); await page.locator('#bw-sheet-metal-apply').click();
  assert.equal(await page.locator('[name="bendAngleDegrees"]').evaluate(element => element.validity.rangeOverflow), true);
  assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), beforeInvalid); await page.locator('#bw-sheet-metal-cancel').click(); report.checks.invalidAngle = { rejected: 180, documentPreserved: true };
  await page.locator('#formcad-flat-open').click(); await page.locator('#formcad-flat-apply').click();
  const allowance = 120 * Math.PI / 180 * 2.4; const expectedFlat = 6000 + 100 * (20 + allowance);
  const flat = await settled(2, expectedFlat); const flatFeature = flat.document.partDefinitions[0].features.find(feature => feature.extensions?.sheetMetal?.kind === 'flat-pattern');
  const flatBodyId = flat.document.partDefinitions[0].bodies.find(body => body.createdByFeatureId === flatFeature.id).id;
  near(flat.bodies.find(body => body.bodyId === flatBodyId).geometry.volume, expectedFlat); report.checks.flatPattern = { degrees: 120, neutralAllowanceMm: allowance, volumeMm3: flat.bodies.find(body => body.bodyId === flatBodyId).geometry.volume };
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#formcad-flat-dxf').click()]); const dxfPath = resolve(dirname(reportPath), 'angle120-flat.dxf'); await download.saveAs(dxfPath);
  const lines = (await readFile(dxfPath, 'utf8')).trimEnd().split(/\r?\n/); const entities = []; let current = null;
  for (let index = 0; index < lines.length; index += 2) { const code = Number(lines[index]); const value = lines[index + 1]; if (code === 0) { if (current) entities.push(current); current = { type: value, groups: {} }; } else if (current) current.groups[code] = value; }
  const centers = entities.filter(entity => entity.type === 'LINE' && entity.groups[8] === 'FC-BEND-UP'); assert.equal(centers.length, 1);
  near(Number(centers[0].groups[10]), 0); near(Number(centers[0].groups[11]), 100); near(Number(centers[0].groups[20]), -allowance / 2); near(Number(centers[0].groups[21]), -allowance / 2);
  report.checks.dxfBendLines = { count: centers.length, centerYMm: Number(centers[0].groups[20]), sha256: sha256(await readFile(dxfPath)) };
  await page.locator('#formcad-flat-folded').click(); await settled(2);
  const savedDocument = await page.evaluate(() => window.__bwStudio.docJson()); const [saved] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]); const savedPath = resolve(dirname(reportPath), 'angle120.mcad'); await saved.saveAs(savedPath);
  page = await newPage(); await page.locator('#bw-open-file').setInputFiles(savedPath); await settled(2, expectedFlat); assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), savedDocument);
  report.checks.projectRoundTrip = { canonicalDocumentEqual: true, bodyCount: 2, degrees: 120, sha256: sha256(await readFile(savedPath)) };
  await page.screenshot({ path: resolve(dirname(reportPath), 'sheetmetal-ui.png') });
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  if (page) { report.failure.live = await page.evaluate(() => ({ message: document.getElementById('bw-studio-msg')?.textContent, error: document.getElementById('bw-sheet-metal-error')?.textContent, errors: window.__bwStudio?.errors(), mode: window.__bwStudio?.mode() })).catch(() => null); await page.screenshot({ path: resolve(dirname(reportPath), 'failure.png') }).catch(() => {}); }
} finally { await browser?.close(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure }, null, 2));
if (!report.ok) process.exitCode = 1;
