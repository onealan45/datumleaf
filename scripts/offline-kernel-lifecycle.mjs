import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--html', '--report', '--executable', '--channel'].includes(process.argv[index]));
  assert(process.argv[index + 1]);
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const html = resolve(root, options.html || 'dist/Datumleaf.html');
const output = resolve(root, options.report || 'reports/offline-kernel-lifecycle/report.json');
await mkdir(dirname(output), { recursive: true });
const { project, manifest } = createRepresentativeScaleProject(5, 10);
const fixturePath = resolve(dirname(output), 'lifecycle-source.mcad');
await writeFile(fixturePath, JSON.stringify(project));
const report = { schema: 'datumleaf.offline-kernel-lifecycle/v1', ok: false,
  verifier: { path: 'scripts/offline-kernel-lifecycle.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))) },
  htmlSha256: hash(await readFile(html)), fixtureSha256: hash(await readFile(fixturePath)),
  environment: { platform: process.platform, protocol: 'file:', offline: true, freshContext: true, headless: true },
  checks: {}, errors: [], networkRequests: [] };
let browser, page;
const snapshot = () => page.evaluate(() => ({ document: window.__bwStudio.docJson(),
  revision: window.__bwStudio.documentRevision(), applied: window.__bwStudio.appliedRevision(),
  generation: window.__bwStudio.kernelGeneration(), restarts: window.__bwStudio.kernelRestartCount(),
  active: window.__bwStudio.kernelWorkerActive(), mode: window.__bwStudio.mode().kind,
  undo: window.__bwStudio.undoDepth(), redo: window.__bwStudio.redoDepth(),
  isolated: window.__bwStudio.isolatedKernelPendingForTest(),
  message: document.getElementById('bw-studio-msg').textContent,
}));
try {
  browser = await chromium.launch({ headless: true,
    ...(options.channel ? { channel: options.channel } : { executablePath: options.executable || puppeteer.executablePath() }),
    args: ['--enable-automation', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version();
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
  context.on('request', (request) => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (error) => report.errors.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(html).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle');
  // Delay only the terminal reply, after actual native geometry is built.
  // Cancellation must terminate that worker and reject the stale settlement.
  await page.evaluate(() => window.__bwStudio.delayNextKernelReply(5000));
  await page.locator('#bw-open-file').setInputFiles(fixturePath);
  await page.waitForFunction((id) => window.__bwStudio.projectId() === id, project.projectId);
  await page.locator('#bw-kernel-operation-cancel').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.getElementById('bw-kernel-operation-status').textContent.includes(' / '));
  const pending = await snapshot();
  assert(pending.applied < pending.revision);
  await page.locator('#bw-kernel-operation-cancel').click();
  await page.waitForFunction(() => !window.__bwStudio.kernelWorkerActive() && window.__bwStudio.mode().kind === 'idle');
  const cancelled = await snapshot();
  assert.equal(cancelled.document, pending.document);
  assert.equal(cancelled.revision, pending.revision);
  assert.equal(cancelled.applied, pending.applied);
  assert.equal(cancelled.undo, pending.undo);
  assert.equal(cancelled.redo, pending.redo);
  assert.equal(cancelled.restarts, pending.restarts);
  await page.waitForTimeout(5500);
  assert.deepEqual(await snapshot(), cancelled, 'Cancelled work must neither restart nor apply its delayed result.');
  assert(await page.locator('#bw-kernel-operation-retry').isVisible());
  const [saved] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
  const savedPath = resolve(dirname(output), 'cancelled-document.mcad');
  await saved.saveAs(savedPath);
  assert.deepEqual(JSON.parse(await readFile(savedPath, 'utf8')), JSON.parse(cancelled.document));
  report.checks.cancelRebuild = { documentPreserved: true, historyPreserved: true, noFalseSettlement: true,
    noAutomaticRestart: true, staleReplyWindowMs: 5500, savedSha256: hash(await readFile(savedPath)) };

  await page.locator('#bw-kernel-operation-retry').click();
  await page.waitForFunction(() => window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision()
    && window.__bwStudio.mode().kind === 'idle' && window.__bwStudio.bodyResults().length === 10);
  const retried = await snapshot();
  assert.equal(retried.document, cancelled.document);
  assert(retried.generation > cancelled.generation);
  const bodies = await page.evaluate(() => window.__bwStudio.bodyResults());
  for (const body of bodies) {
    const expected = manifest.definitions.find((entry) => entry.partId === body.occurrenceInstance.definition.partId).expectedVolumeMm3;
    assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.lastValid && !body.error);
    assert(Math.abs(body.geometry.volume - expected) < 1e-5);
  }
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
  report.checks.explicitRetry = { exactBodyCount: 10, allIndependentVolumesVerified: true, documentPreserved: true };

  await page.locator('[data-workspace="output"]').click();
  const downloads = [];
  page.on('download', (item) => downloads.push(item.suggestedFilename()));
  await page.locator('[data-command-target="bw-export-step"]:visible').click();
  await page.locator('#bw-kernel-operation-cancel').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.getElementById('bw-kernel-operation-status').textContent.includes(' / '));
  await page.locator('#bw-kernel-operation-cancel').click();
  await page.waitForFunction(() => window.__bwStudio.isolatedKernelPendingForTest() === 0);
  await page.waitForTimeout(5500);
  const exportCancelled = await snapshot();
  assert.equal(exportCancelled.document, retried.document);
  assert.equal(exportCancelled.applied, retried.applied);
  assert.equal(exportCancelled.generation, retried.generation);
  assert.equal(exportCancelled.active, true, 'Cancelling an export must retain the authoritative exact worker.');
  assert.deepEqual(downloads, [], 'Cancelled export must not download an artifact.');
  assert(!(await page.locator('#bw-kernel-operation').isVisible()));
  report.checks.cancelExport = { noDownload: true, documentPreserved: true, exactWorkerPreserved: true };
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.networkRequests, []);
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error.stack, live: page ? await snapshot().catch(() => null) : null };
} finally {
  await browser?.close();
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify(report));
if (!report.ok) process.exitCode = 1;
