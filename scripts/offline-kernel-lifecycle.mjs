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
  projectId: window.__bwStudio.projectId(), hash: window.__bwStudio.canonicalHash(),
  revision: window.__bwStudio.documentRevision(), applied: window.__bwStudio.appliedRevision(),
  generation: window.__bwStudio.kernelGeneration(), restarts: window.__bwStudio.kernelRestartCount(),
  active: window.__bwStudio.kernelWorkerActive(), mode: window.__bwStudio.mode().kind,
  undo: window.__bwStudio.undoDepth(), redo: window.__bwStudio.redoDepth(),
  isolated: window.__bwStudio.isolatedKernelPendingForTest(),
  isolatedTerminal: window.__bwStudio.isolatedKernelTerminalPendingForTest(),
  message: document.getElementById('bw-studio-msg').textContent,
}));
const settled = () => page.waitForFunction(() => window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision()
  && window.__bwStudio.mode().kind === 'idle' && window.__bwStudio.bodyResults().length === 10);
async function beginDelayedOutput(control) {
  await page.evaluate(() => window.__bwStudio.delayNextIsolatedKernelReply(5000));
  await page.locator(control).click();
  // Observe a real terminal result before delaying its host settlement. This
  // exercises cancellation after native work without depending on CPU speed.
  await page.waitForFunction(() => window.__bwStudio.isolatedKernelTerminalPendingForTest() === 1);
  assert.equal((await snapshot()).isolated, 1);
}
async function cancelHitTarget() {
  const control = page.locator('#bw-kernel-operation-cancel');
  await control.scrollIntoViewIfNeeded();
  const hit = await control.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return { ownsCenter: target === element || element.contains(target),
      modalId: element.closest('dialog:modal')?.id || null,
      outsideApp: !element.closest('.cadstudio-app'),
      appLocked: document.querySelector('.cadstudio-app').inert };
  });
  assert.equal(hit.ownsCenter, true, 'Cancel operation must be reachable by an ordinary pointer.');
  return hit;
}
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
  await beginDelayedOutput('[data-command-target="bw-export-step"]:visible');
  await page.locator('#bw-kernel-operation-cancel').waitFor({ state: 'visible' });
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
  report.checks.cancelExport = { realTerminalReceived: true, noDownload: true, documentPreserved: true, exactWorkerPreserved: true };

  const replacement = structuredClone(project);
  replacement.projectId += '-replacement';
  replacement.name = 'Replacement lifecycle equipment';
  const replacementPath = resolve(dirname(output), 'lifecycle-replacement.mcad');
  await writeFile(replacementPath, JSON.stringify(replacement));
  await beginDelayedOutput('[data-command-target="bw-export-step"]:visible');
  await page.locator('#bw-open-file').setInputFiles(replacementPath);
  await page.waitForFunction((id) => window.__bwStudio.projectId() === id, replacement.projectId);
  await settled();
  const replaced = await snapshot();
  assert.deepEqual(JSON.parse(replaced.document), replacement);
  assert.equal(replaced.isolated, 0, 'Replacing the project must terminate its old isolated export immediately.');
  assert.equal(replaced.isolatedTerminal, 0);
  await page.waitForTimeout(5500);
  assert.deepEqual(downloads, [], 'An old project export must never download after its replacement.');
  assert.equal((await snapshot()).document, replaced.document);
  report.checks.staleProjectExport = { realTerminalReceived: true, oldWorkerTerminated: true,
    noDownload: true, replacementPreserved: true, replacementProjectId: replaced.projectId };

  await beginDelayedOutput('[data-command-target="bw-export-drawing"]:visible');
  await page.evaluate(() => {
    window.__bwStudio.commitHumanOperationsForTest('Rename while drawing is pending', [
      { kind: 'project.rename', input: { name: 'Newer lifecycle equipment revision' } },
    ]);
  });
  await settled();
  const renamed = await snapshot();
  assert.equal(renamed.projectId, replaced.projectId);
  assert(renamed.revision > replaced.revision);
  assert.notEqual(renamed.hash, replaced.hash);
  assert.equal(renamed.isolated, 0, 'A document mutation must terminate an outdated drawing immediately.');
  await page.waitForTimeout(5500);
  assert.deepEqual(downloads, [], 'The prior revision drawing must not download under the current project title.');
  assert.equal((await snapshot()).document, renamed.document);
  report.checks.staleRevisionDrawing = { realTerminalReceived: true, mutation: 'production project.rename',
    projectUnchanged: true, revisionAndHashChanged: true, oldWorkerTerminated: true, noDownload: true };

  const modalCases = [];
  for (const closeFirst of [false, true]) {
    await page.locator('[data-command-target="bw-export-pdf-open"]:visible').click();
    await page.waitForFunction(() => document.getElementById('bw-drawing-pdf').matches(':modal'));
    await beginDelayedOutput('#bw-drawing-pdf-download');
    const inModal = await cancelHitTarget();
    assert.equal(inModal.modalId, 'bw-drawing-pdf');
    if (closeFirst) {
      await page.locator('#bw-drawing-pdf-close').click();
      await page.waitForFunction(() => !document.getElementById('bw-kernel-operation').closest('dialog'));
      assert.equal((await cancelHitTarget()).modalId, null);
    }
    await page.locator('#bw-kernel-operation-cancel').click();
    await page.waitForFunction(() => window.__bwStudio.isolatedKernelPendingForTest() === 0);
    await page.waitForTimeout(5500);
    const after = await snapshot();
    assert.equal(after.document, renamed.document);
    assert.equal(after.applied, renamed.applied);
    assert.equal(after.generation, renamed.generation);
    assert.equal(after.active, true);
    assert.deepEqual(downloads, [], 'A cancelled modal drawing must not download.');
    if (!closeFirst) await page.locator('#bw-drawing-pdf-close').click();
    modalCases.push({ closeBeforeCancel: closeFirst, realTerminalReceived: true, pointerHitTestable: true,
      noDownload: true, exactWorkerPreserved: true });
  }
  report.checks.modalCancellation = modalCases;

  const detached = await page.evaluate(async () => {
    const studio = window.__bwStudio, before = studio.docJson(), beforeHash = studio.canonicalHash();
    const connection = await studio.connectAgentForTest({
      clientLabel: 'Current detached preview lifecycle', uiProfile: 'partmode.cad.visible-projection/v1',
      mode: 'preview-required', permissionContext: {
        granted: ['project.read', 'project.edit', 'ui.read', 'ui.command-draft', 'ui.present-preview'],
        operationKinds: ['project.rename'], maxCommits: 0,
      },
    });
    try {
      const preview = await window.partmodeAgent.requestTool(connection.connectionToken, 'cad_preview', {
        transaction: { transactionId: 'lifecycle-detached', label: 'Detached name candidate', atomic: true,
          expectedRevision: studio.commandRevision(),
          operations: [{ kind: 'project.rename', input: { name: 'Uncommitted detached preview candidate' } }],
        },
      }, 'lifecycle-detached-preview');
      return { documentPreserved: studio.docJson() === before, liveHash: beforeHash,
        candidateHash: preview.changeSet.documentHashAfter, visible: preview.visible,
        exact: preview.validation.exactGeometry && preview.evidence.exactGeometry,
        renderedBodyCount: studio.detachedPreviewForTest().renderedBodyCount };
    } finally { studio.disconnectAgentForTest(connection.connectionToken); }
  });
  assert.equal(detached.documentPreserved, true);
  assert.notEqual(detached.liveHash, detached.candidateHash, 'This must exercise a genuinely different candidate document.');
  assert.equal(detached.visible, true); assert.equal(detached.exact, true); assert.equal(detached.renderedBodyCount, 10);
  assert.equal((await snapshot()).isolated, 0);
  report.checks.currentDetachedPreview = detached;

  await page.evaluate(async () => {
    const studio = window.__bwStudio, agent = window.partmodeAgent;
    const connection = await studio.connectAgentForTest({
      clientLabel: 'Cancel exact agent settlement', uiProfile: 'partmode.cad.visible-projection/v1',
      mode: 'scoped-auto-commit', permissionContext: {
        granted: ['project.read', 'project.edit', 'ui.read', 'ui.command-draft', 'ui.present-preview'],
        operationKinds: ['project.rename'], maxCommits: 1,
      },
    });
    try {
      const preview = await agent.requestTool(connection.connectionToken, 'cad_preview', {
        transaction: { transactionId: 'lifecycle-inert', label: 'Agent rename before cancellation', atomic: true,
          expectedRevision: studio.commandRevision(),
          operations: [{ kind: 'project.rename', input: { name: 'Committed document with cancelled settlement' } }],
        },
      }, 'lifecycle-inert-preview');
      if (!preview.validation.exactGeometry || !preview.evidence.exactGeometry || !preview.visible) {
        throw new Error('The commit must start from an exact visible preview.');
      }
      studio.delayNextKernelReply(5000);
      window.__lifecycleCommit = { state: 'pending' };
      agent.requestTool(connection.connectionToken, 'cad_commit', {
        previewId: preview.previewId, expectedRevision: preview.baseRevision,
      }, 'lifecycle-inert-commit').then(
        (result) => { window.__lifecycleCommit = { state: 'resolved', result }; },
        (error) => { window.__lifecycleCommit = { state: 'rejected', code: error.code, details: error.details }; },
      ).finally(() => studio.disconnectAgentForTest(connection.connectionToken));
    } catch (error) {
      studio.disconnectAgentForTest(connection.connectionToken);
      throw error;
    }
  });
  await page.waitForFunction(() => window.__bwStudio.agentCommitSettlementLockedForTest()
    && document.querySelector('.cadstudio-app').inert
    && window.__bwStudio.appliedRevision() < window.__bwStudio.documentRevision()
    && !document.getElementById('bw-kernel-operation').hidden);
  const locked = await snapshot();
  assert(locked.applied < locked.revision);
  assert.equal(JSON.parse(locked.document).name, 'Committed document with cancelled settlement');
  assert.equal(locked.undo, renamed.undo + 1);
  const lockedHit = await cancelHitTarget();
  assert.equal(lockedHit.appLocked, true);
  assert.equal(lockedHit.outsideApp, true);
  assert.equal(lockedHit.modalId, null);
  await page.locator('#bw-kernel-operation-cancel').click();
  await page.waitForFunction(() => window.__lifecycleCommit.state !== 'pending'
    && !window.__bwStudio.agentCommitSettlementLockedForTest()
    && !window.__bwStudio.kernelWorkerActive());
  const commitFailure = await page.evaluate(() => window.__lifecycleCommit);
  assert.equal(commitFailure.state, 'rejected', 'An interrupted exact settlement must never report commit success.');
  assert.equal(commitFailure.code, 'COMMIT_SETTLEMENT_FAILED');
  assert.equal(commitFailure.details.commitApplied, true);
  const lockedCancelled = await snapshot();
  assert.equal(lockedCancelled.document, locked.document);
  assert.equal(lockedCancelled.undo, locked.undo);
  assert.equal(lockedCancelled.applied, locked.applied);
  assert.equal(lockedCancelled.restarts, locked.restarts);
  await page.waitForTimeout(5500);
  assert.deepEqual(await snapshot(), lockedCancelled, 'Cancellation must not restart or settle the interrupted commit later.');
  await page.locator('#bw-kernel-operation-retry').click();
  await settled();
  assert.equal((await snapshot()).document, locked.document);
  for (const body of await page.evaluate(() => window.__bwStudio.bodyResults())) {
    const expected = manifest.definitions.find((entry) => entry.partId === body.occurrenceInstance.definition.partId).expectedVolumeMm3;
    assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.lastValid && !body.error);
    assert(Math.abs(body.geometry.volume - expected) < 1e-5);
  }
  report.checks.inertCommitCancellation = { pointerHitTestable: true, otherControlsRemainLocked: true,
    rejectedCode: commitFailure.code, commitApplied: true, documentAndHistoryPreserved: true,
    noFalseSettlement: true, noAutomaticRestart: true, explicitRetryExactBodies: 10, independentVolumesVerified: true };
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
