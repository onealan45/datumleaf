import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';
import { canonicalStudioV5Project, createEmptyStudioV5RuntimePartProject, studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { decodeStudioProjectFile, encodeStudioProjectFile, STUDIO_PROJECT_FILE_FORMAT } from '../src/static/studio-project-file.js';

const root = resolve(import.meta.dirname, '..'), options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--html', '--report', '--channel', '--executable'].includes(process.argv[index]));
  assert(process.argv[index + 1]); options[process.argv[index].slice(2)] = process.argv[index + 1];
}
const html = resolve(root, options.html || 'dist/Datumleaf.html');
const output = resolve(root, options.report || 'reports/offline-lightweight-project/report.json');
await mkdir(dirname(output), { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const { project, manifest } = createRepresentativeScaleProject(5, 10);
const fixture = resolve(dirname(output), 'legacy-source.mcad');
await writeFile(fixture, JSON.stringify(project));
const sourcePaths = ['tests/fixtures/representative-scale.mjs', 'src/static/studio-project-file.js', 'src/static/studio-lightweight-preview.js'];
const report = { schema: 'datumleaf.offline-lightweight-project/v1', ok: false,
  htmlSha256: hash(await readFile(html)), verifier: { path: 'scripts/offline-lightweight-project.mjs', sha256: hash(await readFile(import.meta.filename)), dependencies: [] },
  fixtureSha256: hash(await readFile(fixture)), environment: { platform: process.platform, protocol: 'file:', offline: true, freshContext: true, headless: true },
  checks: {}, errors: [], networkRequests: [] };
for (const path of sourcePaths) report.verifier.dependencies.push({ path, sha256: hash(await readFile(resolve(root, path))) });
let browser, context, page;
const snapshot = () => page.evaluate(() => ({ readiness: window.__bwStudio.geometryReadiness(),
  projectId: window.__bwStudio.projectId(), hash: window.__bwStudio.canonicalHash(), document: window.__bwStudio.docJson(),
  revision: window.__bwStudio.documentRevision(), applied: window.__bwStudio.appliedRevision(),
  worker: window.__bwStudio.kernelWorkerActive(), generation: window.__bwStudio.kernelGeneration(), mode: window.__bwStudio.mode().kind,
  exactBodies: window.__bwStudio.bodyResults().length, errors: window.__bwStudio.errors() }));
async function freshPage() {
  await context?.close();
  context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(60_000);
  page.on('pageerror', error => report.errors.push(String(error)));
  await page.goto(pathToFileURL(html).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle');
  return page;
}
async function exact() {
  await page.waitForFunction(() => window.__bwStudio.geometryReadiness().mode === 'exact' && window.__bwStudio.bodyResults().length === 10);
  const bodies = await page.evaluate(() => window.__bwStudio.bodyResults());
  for (const body of bodies) {
    const expected = manifest.definitions.find(entry => entry.partId === body.occurrenceInstance.definition.partId).expectedVolumeMm3;
    assert(body.geometry.valid && body.geometry.brepValid && !body.error && !body.lastValid);
    assert(Math.abs(body.geometry.volume - expected) < 1e-5);
  }
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
}
async function cancelControlLayout() {
  const layout = await page.evaluate(() => {
    const control = document.getElementById('bw-kernel-operation-cancel');
    const preview = document.getElementById('bw-lightweight-status');
    const operation = document.getElementById('bw-kernel-operation');
    const rect = element => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; };
    const button = rect(control), lightweightPanel = rect(preview), kernelPanel = rect(operation), workspace = rect(document.getElementById('bw-studio'));
    const targets = [[.5, .5], [.15, .15], [.85, .15], [.15, .85], [.85, .85]].map(([x, y]) => {
      const target = document.elementFromPoint(button.x + button.width * x, button.y + button.height * y);
      return { x, y, ownPointerTarget: target === control || control.contains(target), hitId: target?.id || null };
    });
    return { viewport: { width: innerWidth, height: innerHeight }, lightweightPanel, kernelPanel, button, workspace, targets,
      overlapArea: Math.max(0, Math.min(lightweightPanel.right, kernelPanel.right) - Math.max(lightweightPanel.x, kernelPanel.x))
        * Math.max(0, Math.min(lightweightPanel.bottom, kernelPanel.bottom) - Math.max(lightweightPanel.y, kernelPanel.y)),
      horizontalOverflow: Math.max(preview.scrollWidth - preview.clientWidth, operation.scrollWidth - operation.clientWidth),
      enabled: !control.disabled && !control.hidden && !control.closest('[inert]'),
      sameFlowHost: preview.parentNode === operation.parentNode && preview.parentNode.id === 'bw-geometry-status' };
  });
  assert.equal(layout.sameFlowHost, true);
  assert.equal(layout.overlapArea, 0, 'The preview and native-operation panels must reserve separate layout space.');
  assert.equal(layout.enabled, true);
  assert(layout.button.width > 0 && layout.button.height > 0);
  assert(layout.button.x >= Math.max(0, layout.workspace.x) && layout.button.y >= Math.max(0, layout.workspace.y)
    && layout.button.right <= Math.min(layout.viewport.width, layout.workspace.right)
    && layout.button.bottom <= Math.min(layout.viewport.height, layout.workspace.bottom), 'The entire cancellation control must remain inside the visible workspace.');
  assert(layout.horizontalOverflow <= 1, 'A long body name must not expand a status panel outside its available width.');
  assert(layout.targets.every(target => target.ownPointerTarget), 'The cancellation control must own its center and four inset pointer targets.');
  return layout;
}
try {
  const executable = options.executable || (options.channel ? undefined : process.env.CHROME_PATH || puppeteer.executablePath());
  browser = await chromium.launch({ headless: true, ...(executable ? { executablePath: executable } : { channel: options.channel }) });
  report.environment.browserChannel = options.channel || process.env.FORMCAD_CHANNEL || 'explicit-executable';
  report.environment.browserExecutable = executable || options.channel;
  report.environment.browser = browser.version();
  await freshPage();
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await page.locator('#bw-open-file').setInputFiles(fixture);
  await exact();
  const before = await snapshot();
  assert(await page.locator('#bw-save-lightweight svg').isVisible(), 'The compact save-with-preview control needs a visible icon.');
  assert(await page.locator('#bw-save-lightweight').getAttribute('aria-label'));
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-lightweight').click()]);
  const saved = resolve(dirname(output), 'saved-preview.mcad');
  await download.saveAs(saved);
  const savedBytes = await readFile(saved);
  const envelope = JSON.parse(savedBytes.toString('utf8'));
  assert.equal(envelope.format, STUDIO_PROJECT_FILE_FORMAT);
  const decoded = await decodeStudioProjectFile(new Uint8Array(savedBytes));
  assert.equal(decoded.preview.templates.length, 5);
  assert.equal(decoded.preview.bodies.length, 10);
  assert.equal(studioV5CanonicalHash(decoded.document), before.hash);
  assert.deepEqual(canonicalStudioV5Project(decoded.document), canonicalStudioV5Project(project));
  report.checks.actualSavedPreview = { bytes: savedBytes.length, sha256: hash(savedBytes), sourceTemplates: 5, runtimeBodies: 10, canonicalHashUnchanged: true, independentExactVolumes: 10 };

  const priorTopologyCount = await page.evaluate(() => window.__bwStudio.topologyInventoryForTest().length);
  assert(priorTopologyCount > 0, 'Prime the actual topology cache in the exact document.');
  const scheduledGeneration = await page.evaluate(() => {
    window.__bwStudio.delayNextKernelRestart(5000);
    window.__bwStudio.failKernelForTest();
    return window.__bwStudio.kernelGeneration();
  });
  await page.locator('#bw-open-file').setInputFiles(saved);
  await page.waitForFunction(() => window.__bwStudio.geometryReadiness().mode === 'lightweight');
  const sameTabTeardown = await page.evaluate(() => window.__bwStudio.meshTeardownStateForTest());
  assert.deepEqual(sameTabTeardown, { topologyEntries: 0, selectionOverlays: 0, sectionCapObjects: 0, exactBodyMeshes: 0, exactEdgeLines: 0 });
  report.checks.sameTabExactToPreview = { priorTopologyCount, actualTeardown: sameTabTeardown };
  await page.waitForTimeout(5500);
  const afterRestartWindow = await snapshot();
  assert.equal(afterRestartWindow.worker, false);
  assert.equal(afterRestartWindow.generation, scheduledGeneration);
  assert.equal(afterRestartWindow.readiness.mode, 'lightweight');
  assert.equal(afterRestartWindow.exactBodies, 0);
  report.checks.staleRestartRefused = { actualWorkerFailureScheduled: true, staleTimerWindowMs: 5500, noNativeStartup: true, previewPreserved: true };

  await freshPage();
  const fresh = await snapshot();
  await page.locator('#bw-open-file').setInputFiles(saved);
  await page.waitForFunction(id => window.__bwStudio.projectId() === id && window.__bwStudio.geometryReadiness().mode === 'lightweight', project.projectId);
  await page.locator('#bw-lightweight-status').waitFor({ state: 'visible' });
  const preview = await snapshot();
  assert.equal(preview.hash, before.hash);
  assert.equal(preview.applied, fresh.applied, 'Preview must not advance an exact applied revision.');
  assert(preview.applied < preview.revision);
  assert.equal(preview.worker, false, 'Lightweight open must not start a full native rebuild.');
  assert.equal(preview.exactBodies, 0);
  assert.equal(preview.readiness.exactGeometry, false);
  assert.deepEqual(preview.readiness.preview, { bodies: 10, templates: 5, drawObjects: 5, exactTopologyEntries: 0 });
  const renderedHit = await page.evaluate(() => window.__bwStudio.previewRenderedHitForTest());
  assert(renderedHit, 'A real visible native-mesh surface must occupy a non-background framebuffer pixel.');
  assert(renderedHit.ndc.every(value => value >= -1 && value <= 1), 'The actual ray intersection must lie inside all three clipping dimensions.');
  assert(renderedHit.difference > 12 && renderedHit.pixel[3] > 0);
  await page.mouse.click(renderedHit.x, renderedHit.y);
  await page.waitForFunction(id => window.__bwStudio.geometryReadiness().selectedPreviewBodyId === id, renderedHit.bodyId);
  assert.equal((await snapshot()).applied, preview.applied);
  await page.screenshot({ path: resolve(dirname(output), 'lightweight-preview.png') });
  report.checks.freshOfflineLightweightOpen = { noKernelStarted: true, noExactBodiesOrTopology: true, appliedRevisionUnchanged: true, canonicalHashUnchanged: true };
  report.checks.visiblePreviewAndPointer = { renderedHit, input: 'real pointer click', selectedBodyId: (await snapshot()).readiness.selectedPreviewBodyId,
    noExactPromotion: true, compactSaveIconVisible: true };

  async function holdRealScopedReply() {
    const hit = await page.evaluate(() => window.__bwStudio.previewRenderedHitForTest());
    assert(hit); await page.mouse.click(hit.x, hit.y);
    await page.waitForFunction(id => window.__bwStudio.geometryReadiness().selectedPreviewBodyId === id, hit.bodyId);
    await page.evaluate(() => window.__bwStudio.delayNextKernelReply(5000));
    await page.locator('#bw-lightweight-load-part').click();
    await page.waitForFunction(() => window.__bwStudio.scopedKernelPendingForTest().some(entry => entry.terminalReceived));
    const pending = await page.evaluate(() => window.__bwStudio.scopedKernelPendingForTest());
    assert.equal(pending.length, 1); assert(pending[0].progress && pending[0].terminalReceived);
    const state = await snapshot();
    assert.equal(state.readiness.hydrating, true); assert.equal(state.readiness.selectedScope, null);
    assert.equal(state.readiness.exactGeometry, false); assert.equal(state.applied, preview.applied);
    return { pending: pending[0], state, hit };
  }
  const cancelPending = await holdRealScopedReply();
  const desktopCancelLayout = await cancelControlLayout();
  await page.locator('#bw-kernel-operation-cancel').click();
  await page.waitForFunction(() => !window.__bwStudio.kernelWorkerActive() && !window.__bwStudio.geometryReadiness().hydrating);
  const cancelledScope = await snapshot();
  assert.equal(cancelledScope.document, preview.document); assert.equal(cancelledScope.applied, preview.applied);
  assert.equal(cancelledScope.readiness.selectedScope, null); assert.equal(cancelledScope.exactBodies, 0);
  await page.waitForTimeout(5500);
  const afterScopedCancel = await snapshot();
  assert.equal(afterScopedCancel.worker, false); assert.equal(afterScopedCancel.generation, cancelledScope.generation);
  assert.equal(afterScopedCancel.applied, preview.applied); assert.equal(afterScopedCancel.readiness.selectedScope, null);
  assert.equal(afterScopedCancel.readiness.mode, 'lightweight');
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.scopedKernelPendingForTest()), []);
  report.checks.scopedInFlightCancel = { input: 'real pointer, Load selected part, Cancel', phase: 'real native terminal received; host delivery pending',
    nativeTerminalObserved: true, progress: cancelPending.pending.progress, delayedDeliveryMs: 5000, staleWindowMs: 5500,
    workerTerminated: true, noPublishedScope: true, documentPreserved: true, appliedRevisionUnchanged: true, noAutomaticRestart: true };

  const reopenPending = await holdRealScopedReply();
  await page.locator('#bw-open-file').setInputFiles(saved);
  await page.waitForFunction(revision => window.__bwStudio.documentRevision() > revision && window.__bwStudio.geometryReadiness().mode === 'lightweight', reopenPending.state.revision);
  const replacement = await snapshot();
  const replacementStatus = await page.locator('#bw-studio-msg').textContent();
  assert.equal(replacement.worker, false); assert.equal(replacement.readiness.selectedScope, null);
  assert.equal(replacement.hash, preview.hash); assert.equal(replacement.applied, preview.applied);
  await page.waitForTimeout(5500);
  const afterScopedReopen = await snapshot();
  assert.deepEqual(afterScopedReopen, replacement);
  assert.equal(await page.locator('#bw-studio-msg').textContent(), replacementStatus);
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.scopedKernelPendingForTest()), []);
  report.checks.scopedDelayedReopen = { input: 'real pointer, Load selected part, file reopen', nativeTerminalObserved: true,
    delayedDeliveryMs: 5000, staleWindowMs: 5500, sameCanonicalHash: true, newerRevisionPreserved: true,
    nativeWorkerTerminated: true, noLateScopePromotion: true, noPendingOperation: true, currentStatusPreserved: true };

  // Keep the geometry unchanged while giving the selected body's persisted
  // name its full supported length. Decode a real project file; do not fake the
  // banner text or bypass ordinary pointer hit testing.
  const longBodyName = ('PrecisionEquipmentBody_超長設備零件名稱_').repeat(8).slice(0, 200);
  assert.equal(longBodyName.length, 200);
  const longDocument = structuredClone(decoded.document);
  longDocument.projectId += '-long-body-name';
  for (const part of longDocument.partDefinitions) for (const body of part.bodies) body.name = longBodyName;
  const longPreview = { ...decoded.preview, documentHash: studioV5CanonicalHash(longDocument),
    bodies: decoded.preview.bodies.map(body => ({ ...body, bodyName: longBodyName })) };
  const longFile = await encodeStudioProjectFile(longDocument, { preview: longPreview });
  assert.equal(longFile.previewIncluded, true); assert.deepEqual(longFile.warnings, []);
  const decodedLongFile = await decodeStudioProjectFile(longFile.bytes);
  assert.deepEqual(decodedLongFile.warnings, []);
  assert(decodedLongFile.preview.bodies.every(body => body.bodyName === longBodyName));
  const longPath = resolve(dirname(output), 'long-body-name-preview.mcad');
  await writeFile(longPath, longFile.bytes);
  await page.setViewportSize({ width: 640, height: 900 });
  await page.locator('#bw-open-file').setInputFiles(longPath);
  await page.waitForFunction(hash => window.__bwStudio.canonicalHash() === hash
    && window.__bwStudio.geometryReadiness().mode === 'lightweight', longFile.documentHash);
  const narrowPending = await holdRealScopedReply();
  const narrowCancelLayout = await cancelControlLayout();
  const persistedName = JSON.parse(narrowPending.state.document).partDefinitions
    .find(part => part.id === narrowPending.hit.partId).bodies.find(body => body.id === decodedLongFile.preview.bodies.find(body => body.bodyId === narrowPending.hit.bodyId).sourceBodyId).name;
  assert.equal(persistedName, longBodyName);
  assert((await page.locator('#bw-lightweight-message').textContent()).includes(persistedName));
  await page.screenshot({ path: resolve(dirname(output), 'narrow-cancel-controls.png') });
  await page.locator('#bw-kernel-operation-cancel').click();
  await page.waitForFunction(() => !window.__bwStudio.kernelWorkerActive() && !window.__bwStudio.geometryReadiness().hydrating);
  const narrowCancelled = await snapshot();
  assert.equal(narrowCancelled.document, narrowPending.state.document); assert.equal(narrowCancelled.applied, preview.applied);
  assert.equal(narrowCancelled.readiness.selectedScope, null); assert.equal(narrowCancelled.exactBodies, 0);
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.scopedKernelPendingForTest()), []);
  report.checks.cancelControlsReachable = { input: 'ordinary pointer click', nativeTerminalObserved: true,
    desktop: desktopCancelLayout, narrow: narrowCancelLayout, persistedBodyNameLength: persistedName.length,
    persistedNameVisible: true, longNameProject: { filename: 'long-body-name-preview.mcad', sha256: hash(longFile.bytes), bytes: longFile.bytes.length },
    noForcedClick: true, narrowCancellationTerminatedWorker: true, documentPreserved: true, noPublishedScope: true };
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('#bw-open-file').setInputFiles(saved);
  await page.waitForFunction(hash => window.__bwStudio.canonicalHash() === hash
    && window.__bwStudio.geometryReadiness().mode === 'lightweight', preview.hash);

  const retryHit = await page.evaluate(id => window.__bwStudio.previewRenderedHitForTest(id), renderedHit.bodyId);
  assert(retryHit); await page.mouse.click(retryHit.x, retryHit.y);
  await page.waitForFunction(id => window.__bwStudio.geometryReadiness().selectedPreviewBodyId === id, renderedHit.bodyId);

  await page.locator('#bw-lightweight-load-part').click();
  await page.waitForFunction(() => window.__bwStudio.geometryReadiness().selectedScope?.exactGeometry === true && !window.__bwStudio.geometryReadiness().hydrating);
  const selected = await snapshot(), scope = selected.readiness.selectedScope;
  assert.equal(scope.partId, renderedHit.partId); assert.equal(scope.documentHash, preview.hash);
  assert(scope.occurrencePaths.some(path => JSON.stringify(path) === JSON.stringify(renderedHit.occurrencePath)));
  assert.equal(selected.readiness.mode, 'lightweight'); assert.equal(selected.readiness.exactGeometry, false);
  assert.equal(selected.applied, preview.applied); assert.equal(selected.hash, preview.hash); assert.equal(selected.exactBodies, 0);
  assert.deepEqual(selected.readiness.evaluatedPartIds, [renderedHit.partId]);
  const localVolume = scope.localBodies.reduce((sum, body) => sum + body.geometry.volume, 0);
  const expectedVolume = manifest.definitions.find(entry => entry.partId === renderedHit.partId).expectedVolumeMm3;
  assert(Math.abs(localVolume - expectedVolume) < 1e-5);
  const scopedMemory = await page.evaluate(() => window.__bwStudio.kernelMemoryForTest());
  assert.equal(scopedMemory.retainedShapeEntries, 0); assert.equal(scopedMemory.retainedHydratedVariants, 1);
  assert.equal(await page.evaluate(() => window.__bwStudio.topologyInventoryForTest().length), 0);
  assert(await page.evaluate(id => window.__bwStudio.previewRenderedHitForTest(id), renderedHit.bodyId));
  await page.locator('#bw-lightweight-part-details').waitFor({ state: 'visible' });
  await page.screenshot({ path: resolve(dirname(output), 'selected-exact-part.png') });
  report.checks.selectedPartHydration = { input: 'real surface pointer and Load selected part button', partId: renderedHit.partId,
    occurrencePath: renderedHit.occurrencePath, actualLocalVolumeMm3: localVolume, expectedLocalVolumeMm3: expectedVolume,
    nativeMemory: scopedMemory, onlySelectedDefinitionEvaluated: true, fullDocumentStillPreview: true,
    globalTopologyEmpty: true, appliedRevisionUnchanged: true, canonicalHashUnchanged: true };

  // Reopening the same identity/hash is still a new live request lifetime.
  // The previous scoped native owner and its authority must both disappear.
  await page.locator('#bw-open-file').setInputFiles(saved);
  await page.waitForFunction(revision => window.__bwStudio.documentRevision() > revision && window.__bwStudio.geometryReadiness().mode === 'lightweight', selected.revision);
  const replacedScope = await snapshot();
  assert.equal(replacedScope.worker, false); assert.equal(replacedScope.readiness.selectedScope, null);
  assert.equal(replacedScope.readiness.retainedVariantCount, 0); assert.equal(replacedScope.applied, preview.applied);
  report.checks.scopedAuthorityInvalidatedByReopen = { sameCanonicalHash: replacedScope.hash === selected.hash, nativeWorkerTerminated: true,
    noRetainedScope: true, noGlobalExactPromotion: true };

  await page.evaluate(() => window.__bwStudio.delayNextKernelReply(5000));
  await page.locator('#bw-lightweight-load-exact').click();
  await page.locator('#bw-kernel-operation-cancel').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.getElementById('bw-kernel-operation-status').textContent.includes(' / '));
  await page.locator('#bw-kernel-operation-cancel').click();
  await page.waitForFunction(() => !window.__bwStudio.kernelWorkerActive() && window.__bwStudio.geometryReadiness().mode === 'lightweight');
  const cancelled = await snapshot();
  assert.equal(cancelled.document, preview.document);
  assert.equal(cancelled.applied, preview.applied);
  assert.equal(cancelled.exactBodies, 0);
  assert.equal(cancelled.readiness.preview.bodies, 10);
  await page.waitForTimeout(5500);
  const delayed = await snapshot();
  assert.equal(delayed.document, cancelled.document);
  assert.equal(delayed.applied, cancelled.applied);
  assert.equal(delayed.worker, false);
  assert.equal(delayed.generation, cancelled.generation);
  report.checks.cancelExactUpgrade = { previewPreserved: true, documentPreserved: true, noFalseExactSettlement: true, staleReplyWindowMs: 5500, noAutomaticRestart: true };
  await page.locator('#bw-lightweight-load-exact').click();
  await exact();
  const upgraded = await snapshot();
  assert.equal(upgraded.hash, preview.hash);
  assert.equal(upgraded.readiness.preview, null);
  assert.equal(upgraded.applied, upgraded.revision);
  report.checks.exactUpgrade = { independentVolumeOracles: 10, exactBodies: 10, previewReleased: true, documentPreserved: true };

  await freshPage();
  await page.locator('#bw-open-file').setInputFiles(saved);
  await page.waitForFunction(() => window.__bwStudio.geometryReadiness().mode === 'lightweight');
  const barrierHit = await page.evaluate(() => window.__bwStudio.previewRenderedHitForTest());
  assert(barrierHit); await page.mouse.click(barrierHit.x, barrierHit.y);
  await page.waitForFunction(id => window.__bwStudio.geometryReadiness().selectedPreviewBodyId === id, barrierHit.bodyId);
  await page.locator('#bw-lightweight-load-part').click();
  await page.waitForFunction(() => window.__bwStudio.geometryReadiness().selectedScope?.exactGeometry === true && !window.__bwStudio.geometryReadiness().hydrating);
  assert.equal((await snapshot()).readiness.exactGeometry, false);
  const settlement = await page.evaluate(() => window.__bwStudio.latestDocumentSettlementForTest());
  await exact();
  assert.equal(settlement.status, 'settled');
  assert.equal(settlement.kernel.exactGeometry, true);
  report.checks.existingExactSettlementBarrier = { nativeUpgradeRequired: true, selectedScopeInsufficientForGlobalBarrier: true,
    exactGeometry: true, canonicalHashUnchanged: (await snapshot()).hash === before.hash };

  const damaged = structuredClone(envelope);
  damaged.preview.documentHash = '0'.repeat(64);
  const damagedPath = resolve(dirname(output), 'stale-preview.mcad');
  await writeFile(damagedPath, JSON.stringify(damaged));
  const beforeDamagedRevision = (await snapshot()).revision;
  await page.locator('#bw-open-file').setInputFiles(damagedPath);
  await page.waitForFunction(revision => window.__bwStudio.documentRevision() > revision, beforeDamagedRevision);
  await exact();
  assert.equal((await snapshot()).hash, before.hash);
  const normalized = structuredClone(envelope);
  normalized.document.projectId += '-normalized';
  normalized.document.name = 'Normalized lightweight acceptance';
  normalized.document.partDefinitions[0].metadata.activeBodyId = null;
  normalized.preview.documentHash = studioV5CanonicalHash(normalized.document);
  const normalizedPath = resolve(dirname(output), 'normalized-preview.mcad');
  await writeFile(normalizedPath, JSON.stringify(normalized));
  await page.locator('#bw-open-file').setInputFiles(normalizedPath);
  await page.waitForFunction(id => window.__bwStudio.projectId() === id, normalized.document.projectId);
  await exact();
  const normalizedState = await snapshot();
  const normalizedDocument = JSON.parse(normalizedState.document);
  assert(normalizedDocument.partDefinitions[0].metadata.activeBodyId);
  assert.notEqual(normalizedState.hash, normalized.preview.documentHash);
  assert.equal(normalizedState.readiness.preview, null);
  report.checks.normalizedCacheDiscard = { editableProjectActivated: true, activeBodyReconciled: true, stalePreviewDiscarded: true, exactBodyCount: 10 };
  const invalid = structuredClone(envelope); invalid.document.partDefinitions = [];
  const invalidPath = resolve(dirname(output), 'invalid-document.mcad');
  await writeFile(invalidPath, JSON.stringify(invalid));
  const stable = await snapshot();
  await page.locator('#bw-open-file').setInputFiles(invalidPath);
  await page.waitForFunction(() => document.getElementById('bw-studio-msg').textContent.includes('Could not open project'));
  assert.deepEqual(await snapshot(), stable);
  report.checks.invalidInputs = { staleCacheDiscardedAndExactRebuilt: true, invalidCanonicalRejectedBeforeMutation: true };
  const emptyProject = canonicalStudioV5Project(createEmptyStudioV5RuntimePartProject({ projectId: 'preview-clear-cycle', name: 'Empty preview lifecycle state' }));
  const emptyPath = resolve(dirname(output), 'empty-cycle.mcad');
  await writeFile(emptyPath, JSON.stringify(emptyProject));
  const gpuState = () => page.evaluate(() => { window.__bwStudio.framePresentationForTest(); const s = window.__bwStudio.sceneInstancingState();
    return { geometries: s.geometries, textures: s.textures, framebufferTriangles: s.renderedTriangles,
      workerActive: window.__bwStudio.kernelWorkerActive(), topologyEntries: window.__bwStudio.topologyInventoryForTest().length }; });
  async function openPreviewCycle() {
    await page.locator('#bw-open-file').setInputFiles(saved);
    await page.waitForFunction(id => window.__bwStudio.projectId() === id && window.__bwStudio.geometryReadiness().mode === 'lightweight', project.projectId);
    assert(await page.evaluate(() => window.__bwStudio.previewRenderedHitForTest()));
    return gpuState();
  }
  async function clearPreviewCycle() {
    await page.locator('#bw-open-file').setInputFiles(emptyPath);
    await page.waitForFunction(id => window.__bwStudio.projectId() === id && window.__bwStudio.geometryReadiness().mode === 'exact'
      && window.__bwStudio.bodyResults().length === 0, emptyProject.projectId);
    return gpuState();
  }
  // Warm the blank document's grid/environment once before counting real
  // WebGL renderer resources through twenty same-page open/clear cycles.
  await openPreviewCycle(); const baseline = await clearPreviewCycle(), samples = [];
  for (let cycle = 1; cycle <= 20; cycle++) {
    const opened = await openPreviewCycle(), cleared = await clearPreviewCycle();
    assert.equal(opened.workerActive, false); assert.equal(cleared.workerActive, false);
    assert.equal(opened.topologyEntries, 0); assert.equal(cleared.topologyEntries, 0);
    assert(opened.geometries >= baseline.geometries + 5);
    assert.equal(cleared.geometries, baseline.geometries); assert.equal(cleared.textures, baseline.textures);
    samples.push({ cycle, opened, cleared });
  }
  report.checks.samePageWebGlLifetime = { cycles: 20, baseline, samples, actualRenderedWebGlResources: true,
    nativeWorkerCyclesClaim: false, GPUByteBudgetClaim: false, noRetainedPreviewGeometry: true };
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.networkRequests, []);
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error?.message || error), stack: error?.stack };
  if (page) { report.failure.snapshot = await snapshot().catch(() => null); await page.screenshot({ path: resolve(dirname(output), 'failure.png') }).catch(() => {}); }
  process.exitCode = 1;
} finally {
  await browser?.close();
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), failure: report.failure?.message, report: output }));
}
