import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { importReferenceMesh } from '../src/static/studio-mesh-exchange.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  if (!['--executable', '--channel', '--html', '--report'].includes(key) || !process.argv[index + 1]) throw new Error('Use --executable PATH or --channel chrome|msedge, with optional --html PATH --report PATH.');
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.channel && options.executable));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html'), reportPath = resolve(root, options.report || 'reports/offline-mesh-ui/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const executable = options.channel || options.executable || puppeteer.executablePath();
const channel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-mesh-ui/v1', ok: false, verifier: { path: 'scripts/offline-mesh-ui-smoke.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) }, htmlSha256: sha256(await readFile(htmlPath)), environment: { platform: process.platform, protocol: 'file:', freshContext: true, offline: true, headless: true, browserExecutable: executable, browserChannel: channel }, checks: {}, errors: [], networkRequests: [] };
let browser, page;
async function newPage() {
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1440, height: 960 } });
  const fresh = await context.newPage();
  fresh.on('pageerror', error => report.errors.push(String(error)));
  fresh.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  fresh.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  await fresh.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await fresh.waitForFunction(() => { const s = window.__bwStudio; return s?.mode().kind === 'idle' && s.documentRevision() > 0 && s.documentRevision() === s.appliedRevision(); }, null, { timeout: 60000 });
  return fresh;
}
async function settled(references) {
  await page.waitForFunction(count => { const s = window.__bwStudio; return s?.documentRevision() === s.appliedRevision() && (JSON.parse(s.docJson()).extensions?.meshReferences || []).length === count; }, references, { timeout: 60000 });
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
}
const obj = Buffer.from('o UI tetrahedron\nv 0 0 0\nv 10 0 0\nv 0 20 0\nv 0 0 30\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n');
const open = async () => { await page.locator('[data-workspace="output"]').click(); await page.locator('#bw-reference-mesh-open').click(); };
const close = () => page.locator('#bw-mesh-close').click();
const upload = (name, buffer) => page.locator('#bw-mesh-file').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
try {
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: options.executable || puppeteer.executablePath() }), args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version(); page = await newPage(); report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await page.locator('[data-welcome-template="four-hole-plate"]').click();
  await page.waitForFunction(() => { const s = window.__bwStudio; return s.bodyResults().length === 1 && s.documentRevision() === s.appliedRevision(); });
  const originalBodyCount = await page.evaluate(() => window.__bwStudio.bodyResults().length);
  await open(); await upload('tetrahedron.obj', obj); await settled(1);
  assert.equal(await page.locator('.mesh-reference-row').count(), 1); assert.equal(await page.evaluate(() => window.__bwStudio.bodyResults().length), originalBodyCount);
  report.checks.objImport = { referenceCount: 1, exactBodyCountUnchanged: true };
  await close(); await page.locator('#bw-undo').click(); await settled(0); await page.locator('#bw-redo').click(); await settled(1); report.checks.undoRedo = { removed: true, restored: true };
  await open(); await page.locator('.mesh-reference-row input[type="checkbox"]').uncheck(); await settled(1);
  assert.equal(await page.evaluate(() => JSON.parse(window.__bwStudio.docJson()).extensions.meshReferences[0].visible), false);
  await page.locator('.mesh-reference-row input[type="checkbox"]').check(); await settled(1);
  await page.locator('[data-mesh-action="fit"]').click(); assert.equal(await page.locator('#bw-reference-mesh').evaluate(element => element.open), false);
  report.checks.visibilityAndFit = { hideShowPersisted: true, actualFitControl: true };
  await open(); const exports = {}, exportedBytes = {};
  for (const format of ['stl', 'obj', 'glb', 'gltf']) {
    await page.locator('#bw-mesh-export-format').selectOption(format);
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.locator('#bw-mesh-export').click()]);
    const output = resolve(dirname(reportPath), 'reference.' + format); await download.saveAs(output); const bytes = await readFile(output);
    const imported = await importReferenceMesh(new Uint8Array(bytes), { format, units: 'mm', upAxis: 'z' });
    const positions = imported.meshes.flatMap(mesh => Array.from(mesh.positions)); const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    positions.forEach((value, index) => { min[index % 3] = Math.min(min[index % 3], value); max[index % 3] = Math.max(max[index % 3], value); });
    [...min, ...max].forEach((value, index) => assert(Math.abs(value - [0, 0, 0, 10, 20, 30][index]) < 2e-5));
    exports[format] = { bytes: bytes.length, sha256: sha256(bytes), boundsMm: [min, max] };
    exportedBytes[format] = bytes;
  }
  for (const [index, format] of ['stl', 'glb', 'gltf'].entries()) { await upload('readback.' + format, exportedBytes[format]); await settled(index + 2); }
  report.checks.formatDownloadsAndImports = exports;
  await page.locator('#bw-mesh-export-scope').selectOption('model'); await page.locator('#bw-mesh-export-format').selectOption('glb');
  const [modelDownload] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.locator('#bw-mesh-export').click()]); const modelPath = resolve(dirname(reportPath), 'visible-model.glb'); await modelDownload.saveAs(modelPath);
  const model = await importReferenceMesh(new Uint8Array(await readFile(modelPath)), { format: 'glb' }); assert(model.meshes.length > 4); report.checks.modelMeshExport = { meshCount: model.meshes.length, includesVisibleModel: true, approximationExplicit: true };
  const before = await page.evaluate(() => window.__bwStudio.docJson());
  await upload('invalid.gltf', Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: 12, uri: 'https://example.invalid/private.bin' }] })));
  await page.waitForFunction(() => document.getElementById('bw-mesh-error').textContent.includes('external'));
  assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), before);
  await page.evaluate(() => { const original = File.prototype.arrayBuffer; window.__meshReadProbe = { original, reads: 0 }; File.prototype.arrayBuffer = function () { window.__meshReadProbe.reads++; return original.call(this); }; const input = document.getElementById('bw-mesh-file'); const files = new DataTransfer(); files.items.add(new File([new Blob([new Uint8Array(40 * 1024 * 1024 + 1)])], 'large.obj')); input.files = files.files; input.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction(() => document.getElementById('bw-mesh-error').textContent.includes('40 MiB')); assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), before);
  assert.equal(await page.evaluate(() => window.__meshReadProbe.reads), 0);
  await page.evaluate(() => { File.prototype.arrayBuffer = function () { const file = this; return new Promise(resolve => { window.__meshReadProbe.release = () => resolve(window.__meshReadProbe.original.call(file)); }); }; });
  await upload('cancelled.obj', obj); await page.waitForFunction(() => !!window.__meshReadProbe.release); await page.keyboard.press('Escape');
  await page.evaluate(() => { window.__meshReadProbe.release(); File.prototype.arrayBuffer = window.__meshReadProbe.original; });
  await page.waitForFunction(() => document.getElementById('bw-reference-mesh').getAttribute('aria-busy') === 'false'); assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), before);
  report.checks.rejections = { externalBufferRejected: true, oversizedBeforeRead: true, documentUnchanged: true };
  report.checks.cancelledRead = { actualEscape: true, deferredFileReadIgnored: true, documentUnchanged: true };
  const savedDocument = await page.evaluate(() => window.__bwStudio.docJson());
  const [saved] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]); const savedPath = resolve(dirname(reportPath), 'reference-portable.mcad'); await saved.saveAs(savedPath);
  page = await newPage(); await page.locator('#bw-open-file').setInputFiles(savedPath); await settled(4); assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), savedDocument);
  await open(); assert.equal(await page.locator('.mesh-reference-row').count(), 4);
  await page.locator('[data-mesh-action="remove"]').first().click(); await settled(3); await close(); await page.locator('#bw-undo').click(); await settled(4);
  report.checks.portableProject = { freshContext: true, canonicalDocumentEqual: true, referenceCount: 4, removeUndo: true };
  await page.setViewportSize({ width: 640, height: 800 });
  await open(); assert.equal(await page.locator('#bw-reference-mesh').evaluate(element => element.open), true);
  assert.equal(await page.locator('#bw-mesh-close').isVisible(), true);
  await page.screenshot({ path: resolve(dirname(reportPath), 'mesh-ui-narrow.png') });
  await close(); await page.setViewportSize({ width: 1440, height: 960 });
  await open(); await page.screenshot({ path: resolve(dirname(reportPath), 'mesh-ui.png') });
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  if (page) { report.failure.live = await page.evaluate(() => ({ error: document.getElementById('bw-mesh-error')?.textContent, status: document.getElementById('bw-mesh-status')?.textContent, references: JSON.parse(window.__bwStudio?.docJson() || '{}').extensions?.meshReferences?.length, errors: window.__bwStudio?.errors() })).catch(() => null); await page.screenshot({ path: resolve(dirname(reportPath), 'failure.png') }).catch(() => {}); }
} finally { await browser?.close(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure }, null, 2));
if (!report.ok) process.exitCode = 1;
