import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createStudioBom } from '../src/static/studio-bom.js';
import { EQUIPMENT_OUTPUT_DEPENDENCIES, equipmentOutputProjection } from './equipment-output-projection.mjs';
import { watchEquipmentDownload } from './equipment-download-watch.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--html', '--report', '--source', '--executable', '--channel'].includes(key) && process.argv[index + 1]);
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const sourcePath = resolve(root, options.source || 'tests/fixtures/equipment-workflow/equipment-ap242-mm.step');
const reportPath = resolve(root, options.report || 'reports/offline-equipment-workflow/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const sha256 = value => createHash('sha256').update(value).digest('hex');
const sourceSha256 = sha256(await readFile(sourcePath));
const manifestPath = resolve(dirname(sourcePath), 'fixtures.json');
const manifestBytes = await readFile(manifestPath);
const sourceManifest = JSON.parse(manifestBytes.toString('utf8'));
const sourceOracle = sourceManifest.cases.find(item => item.source.sha256 === sourceSha256);
assert(sourceOracle, 'The native source oracle must identify this exact STEP file');
const expectedBodyCount = sourceOracle.graph.leaves.length;
const redQuantity = sourceOracle.graph.leaves.filter(item => item.name === 'Red block 紅色塊').length;
const blueQuantity = sourceOracle.graph.leaves.filter(item => item.name === 'Blue bracket 藍支座').length;
assert.equal(sourceOracle.graph.leaves.filter(item => item.name === 'Green pin 綠插銷').length, 1);
const expectedInitialBom = [...new Set(sourceOracle.graph.leaves.map(item => item.name))]
  .map(name => [sourceManifest.engineeringPartNumbers[name], sourceOracle.graph.leaves.filter(item => item.name === name).length]).sort();
assert(expectedInitialBom.every(([pn]) => pn));
const expectedFinalBom = expectedInitialBom.filter(([pn]) => pn !== 'EQ-PIN-303').map(([pn, quantity]) => [pn, quantity + (pn === 'EQ-BKT-202' ? 1 : 0)]);
const browserExecutable = options.channel || options.executable || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-equipment-workflow/v1', ok: false,
  verifier: { path: 'scripts/offline-equipment-workflow.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))),
    dependencies: [
      { path: relative(root, sourcePath).replaceAll('\\', '/'), sha256: sourceSha256 },
      { path: relative(root, manifestPath).replaceAll('\\', '/'), sha256: sha256(manifestBytes) },
      ...await Promise.all(EQUIPMENT_OUTPUT_DEPENDENCIES.map(async path => ({ path, sha256: sha256(await readFile(resolve(root, path))) }))),
    ] },
  htmlSha256: sha256(await readFile(htmlPath)), sourceSha256, exactInstances: expectedBodyCount,
  environment: { platform: process.platform, node: process.version, browserExecutable, browserChannel,
    protocol: 'file:', offline: true, headless: true, freshContext: true },
  checks: {}, states: [], errors: [], networkRequests: [],
  limitations: ['Synthetic equipment uses repeated shared module definitions; this functional workflow does not replace latency and memory performance gates.',
    'Engineering PNs are authored through the visible BOM editor; source PRODUCT.id is not imported as a PN.',
    'Drawing delivery is SVG with Unicode names and BOM; direct PDF retains its existing unsupported-glyph rejection.'] };
const close = (actual, expected, label) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < 2e-5,
  `${label}: ${actual} differs from ${expected}`);
let browser, page;
async function bounded(promise, milliseconds, message) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}
async function newPage() {
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  await context.addInitScript(() => {
    // Observe the actual response used by the visible download. This neither
    // replaces messages nor asks the kernel to regenerate a different drawing.
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', event => {
          const result = event.data;
          const trace = window.__equipmentDownloadTrace;
          if (trace?.armed) {
            if (result?.kind === 'kernel-status' && result.status === 'failed') trace.loadFailure = result.message;
            if (trace.request && result?.requestId === trace.request.requestId && result.projectId === trace.request.projectId
                && result.revision === trace.request.revision) {
              if (result.kind === 'kernel-progress') trace.progress = { kind: result.kind, requestId: result.requestId,
                projectId: result.projectId, revision: result.revision, sequence: result.sequence,
                phase: result.phase, completed: result.completed, total: result.total };
              else trace.terminal = { kind: result.kind, requestId: result.requestId, projectId: result.projectId,
                revision: result.revision, code: result.code, message: result.message,
                errors: Array.isArray(result.errors) ? result.errors.slice(0, 20) : result.errors };
            }
          }
          if (result?.kind !== 'drawing-result') return;
          const performance = result.manifest?.hlrPerformance;
          window.__equipmentDrawingObservation = {
            kind: result.kind, requestId: result.requestId, projectId: result.projectId,
            revision: result.revision, errors: result.errors, views: result.views,
            manifest: { exactProjectionEvidence: result.manifest?.exactProjectionEvidence,
              hlrPerformance: performance && Object.fromEntries(['exactBodyInstanceCount', 'visibleComponentCount',
                'placedCompoundEvidence', 'viewPathEvidence', 'projectionGroups', 'placementLedgerFingerprint']
                .map(key => [key, performance[key]])) },
          };
        });
      }
      postMessage(message, ...args) {
        const trace = window.__equipmentDownloadTrace;
        if (trace?.armed && message?.kind === 'drawing-v5') {
          trace.request = { kind: message.kind, requestId: message.requestId, projectId: message.projectId, revision: message.revision };
        }
        return super.postMessage(message, ...args);
      }
    };
  });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  const result = await context.newPage(); result.setDefaultTimeout(45000);
  result.on('pageerror', error => report.errors.push(String(error)));
  result.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await result.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await result.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle'
    && window.__bwStudio.documentRevision() > 0 && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision(), null, { timeout: 90000 });
  return result;
}
async function settled() {
  await page.waitForFunction(count => {
    const studio = window.__bwStudio;
    if (studio?.mode().kind !== 'idle' || studio.appliedRevision() !== studio.documentRevision()) return false;
    // bodyResults() deep-copies the entire assembly. Check one consistent snapshot.
    const bodies = studio.bodyResults();
    return bodies.length === count && bodies.every(body => !body.error && !body.lastValid && body.geometry?.valid);
  }, expectedBodyCount, { timeout: 180000 });
  const errors = await page.evaluate(() => window.__bwStudio.errors()); assert.deepEqual(errors, []);
}
async function closeBom() {
  await settled();
  const close = page.locator('#bw-bom-close');
  const tab = page.locator('#bw-bom-open');
  assert.equal(await tab.getAttribute('aria-expanded'), 'true');
  await close.click({ noWaitAfter: true });
  await page.waitForFunction(() => document.getElementById('bw-bom-workspace')?.hidden
    && document.getElementById('bw-bom-open')?.getAttribute('aria-expanded') === 'false');
  assert.equal(await close.isVisible(), false);
}
async function snapshot(label) {
  await settled();
  const result = await page.evaluate(() => {
    const studio = window.__bwStudio;
    return { project: JSON.parse(studio.docJson()), canonicalHash: studio.canonicalHash(), bodies: studio.bodyResults().map(body => ({
      bodyId: body.bodyId, sourceBodyId: body.sourceBodyId, occurrenceInstance: body.occurrenceInstance, geometry: body.geometry,
      display: studio.bodyDisplayState(body.bodyId) })) };
  });
  for (const body of result.bodies) assert(body.geometry.brepValid && body.geometry.solidCount === 1);
  report.states.push({ label, projectId: result.project.projectId, canonicalHash: result.canonicalHash, bodyCount: result.bodies.length });
  console.log(JSON.stringify({ stage: label, instances: expectedBodyCount }));
  return result;
}
async function selectOccurrence(id) {
  await page.locator(`[data-occurrence-id="${id}"] > [data-occurrence-action="select"]`).click();
}
async function applyDialog() {
  const preview = page.locator('#bw-v5-command-preview');
  if (await preview.isVisible()) {
    await preview.click();
    await page.waitForFunction(() => !document.querySelector('#bw-v5-command-apply').disabled
      || Boolean(document.querySelector('#bw-v5-command-error').textContent));
  }
  await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(() => !document.querySelector('#bw-v5-command').open
    || Boolean(document.querySelector('#bw-v5-command-error').textContent));
  assert.equal(await page.locator('#bw-v5-command-error').textContent(), '');
  await settled();
}
async function inspection(mode) {
  await page.locator(`[data-inspection-command="${mode}"]:visible`).click();
  await page.waitForFunction(wanted => window.__bwStudio.inspectionResult()?.mode === wanted, mode, { timeout: 120000 });
  const result = await page.evaluate(() => window.__bwStudio.inspectionResult());
  assert.deepEqual(result.errors, []); return result;
}
async function download(selector, filename) {
  const item = filename.endsWith('.svg') ? await drawingDownload(selector, filename)
    : (await Promise.all([page.waitForEvent('download', { timeout: 180000 }), page.locator(selector).click()]))[0];
  assert.equal(await item.failure(), null);
  const path = resolve(dirname(reportPath), filename); await item.saveAs(path);
  if (filename.endsWith('.svg')) {
    const hash = createHash('sha256'); let byteLength = 0;
    for await (const chunk of createReadStream(path)) { hash.update(chunk); byteLength += chunk.length; }
    return { path, bytes: null, byteLength, sha256: hash.digest('hex') };
  }
  const bytes = await readFile(path); return { path, bytes, sha256: sha256(bytes) };
}

async function drawingDownload(selector, filename) {
  await page.evaluate(() => {
    window.__equipmentDownloadTrace = { armed: true, beforeStatus: document.getElementById('bw-studio-msg')?.textContent || '',
      beforeError: document.getElementById('bw-drawing-pdf-output-error')?.textContent || '' };
  });
  let stop = false, lastObservation, received;
  let rejectFailure;
  const failure = new Promise((_, reject) => { rejectFailure = reject; });
  const watch = watchEquipmentDownload(rejectFailure);
  const item = new Promise(resolveItem => { received = resolveItem; page.on('download', received); });
  const monitor = (async () => {
    try {
      while (!stop) {
        lastObservation = await page.evaluate(() => {
          const trace = window.__equipmentDownloadTrace || {};
          const status = document.getElementById('bw-studio-msg')?.textContent || '';
          const outputError = document.getElementById('bw-drawing-pdf-output-error')?.textContent || '';
          const uiError = outputError && outputError !== trace.beforeError ? outputError
            : status !== trace.beforeStatus && /^(?:SVG|PDF|Drawing).*(?:failed|cannot|does not fit)/i.test(status) ? status : null;
          return { request: trace.request, progress: trace.progress, terminal: trace.terminal,
            loadFailure: trace.loadFailure, uiError, status,
            operation: document.getElementById('bw-kernel-operation-status')?.textContent };
        });
        watch.observe(lastObservation);
        if (!stop) await new Promise(resolveDelay => setTimeout(resolveDelay, 250));
      }
    } catch (error) { if (!stop) rejectFailure(error); }
  })();
  const event = async () => { await page.locator(selector).click(); return item; };
  try {
    const result = await Promise.race([event(), failure]);
    (report.downloadWaits ||= []).push({ filename, status: 'downloaded', ...watch.summary() });
    return result;
  } catch (error) {
    (report.downloadWaits ||= []).push({ filename, status: 'failed', ...watch.summary(), lastObservation,
      failure: { code: error.code, message: String(error) } });
    throw error;
  } finally {
    stop = true; watch.finish(); page.off('download', received);
    // Do not await a pending evaluation after a frozen-page timeout; the outer
    // browser cleanup will close it. Its errors are already handled above.
    void monitor;
    await bounded(page.evaluate(() => { if (window.__equipmentDownloadTrace) window.__equipmentDownloadTrace.armed = false; }),
      1000, 'The drawing page did not respond during watch cleanup.').catch(() => {});
  }
}

async function captureObservedDrawing(path) {
  const observed = await bounded(page.evaluate(() => {
    if (!window.__equipmentDrawingObservation) throw new Error('Visible SVG download has no observed native result.');
    window.__equipmentDrawingTransfer = JSON.stringify(window.__equipmentDrawingObservation);
    return { characters: window.__equipmentDrawingTransfer.length, project: JSON.parse(window.__bwStudio.docJson()),
      revision: window.__bwStudio.documentRevision() };
  }), 90000, 'The actual native drawing could not be prepared for bounded evidence transfer.');
  assert(observed.characters > 0 && observed.characters <= 256 * 1024 * 1024, 'Observed native drawing exceeds the bounded evidence-transfer size.');
  const file = await open(path, 'w'), hash = createHash('sha256');
  let offset = 0, bytes = 0;
  const transferStarted = performance.now();
  try {
    while (offset < observed.characters) {
      assert(performance.now() - transferStarted < 90000, 'Native evidence transfer exceeded 90 seconds.');
      const part = await bounded(page.evaluate(start => {
        const text = window.__equipmentDrawingTransfer;
        let end = Math.min(text.length, start + 1024 * 1024);
        if (end < text.length && text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) end--;
        return { text: text.slice(start, end), next: end };
      }, offset), 5000, 'The native evidence transfer chunk did not arrive.');
      assert(part.next > offset && part.next <= observed.characters && part.text.length === part.next - offset);
      await file.writeFile(part.text, 'utf8'); hash.update(part.text); bytes += Buffer.byteLength(part.text); offset = part.next;
    }
    await file.writeFile('\n'); hash.update('\n'); bytes++;
  } finally {
    await file.close();
    await bounded(page.evaluate(() => { delete window.__equipmentDrawingTransfer; window.__equipmentDrawingObservation = null; }),
      1000, 'The page did not release its observed native transfer.').catch(() => {});
  }
  return { project: observed.project, revision: observed.revision, native: JSON.parse(await readFile(path, 'utf8')),
    identity: { file: basename(path), bytes, sha256: hash.digest('hex') } };
}
function volumes(snapshot, partId, expected, count) {
  const bodies = snapshot.bodies.filter(body => body.occurrenceInstance.definition.partId === partId);
  assert.equal(bodies.length, count); bodies.forEach(body => close(body.geometry.volume, expected, body.bodyId + ' volume'));
}

try {
  browser = await chromium.launch({ headless: true,
    ...(options.channel ? { channel: options.channel } : { executablePath: browserExecutable }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version(); page = await newPage(); report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await page.locator('#bw-open-file').setInputFiles(sourcePath);
  await page.waitForFunction(expected => JSON.parse(window.__bwStudio.docJson()).metadata?.sourceSha256 === expected, report.sourceSha256, { timeout: 120000 });
  const imported = await snapshot('nativeStepImport');
  const rootAssembly = imported.project.assemblyDefinitions.find(item => item.id === imported.project.rootDocument.assemblyId);
  const red = imported.project.partDefinitions.find(part => part.name === 'Red block 紅色塊');
  const blue = imported.project.partDefinitions.find(part => part.name === 'Blue bracket 藍支座');
  const green = imported.project.partDefinitions.find(part => part.name === 'Green pin 綠插銷');
  const left = rootAssembly.occurrences.find(item => item.name === 'module left');
  const gold = rootAssembly.occurrences.find(item => item.name === 'block gold override');
  const pin = rootAssembly.occurrences.find(item => item.name === 'pin centre');
  assert(red && blue && green && left && gold && pin);
  volumes(imported, red.id, 6000, redQuantity); volumes(imported, blue.id, 1536, blueQuantity); volumes(imported, green.id, 225 * Math.PI, 1);
  const nativeOccurrences = new Map(imported.project.assemblyDefinitions.flatMap(assembly => assembly.occurrences).map(item => [item.id, item.name]));
  const nativeLeaves = new Map(sourceOracle.graph.leaves.map(item => [JSON.stringify(item.path), item]));
  const matchedNativePaths = new Set();
  for (const body of imported.bodies) {
    const expected = nativeLeaves.get(JSON.stringify(body.occurrenceInstance.occurrencePath.map(id => nativeOccurrences.get(id))));
    assert(expected, 'Every rendered body must map to its native hierarchy path');
    assert(!matchedNativePaths.has(JSON.stringify(expected.path)), 'An imported native occurrence was duplicated');
    matchedNativePaths.add(JSON.stringify(expected.path)); body.nativePath = expected.path;
    close(body.geometry.volume, expected.geometry.volume, body.bodyId + ' native volume');
    body.geometry.bounds.flat().forEach((value, index) => close(value, expected.geometry.bounds.flat()[index], body.bodyId + ' native bounds'));
  }
  assert.equal(matchedNativePaths.size, sourceOracle.graph.leaves.length);
  report.checks.import = { projectId: imported.project.projectId, parts: imported.project.partDefinitions.length,
    assemblies: imported.project.assemblyDefinitions.length, bodies: imported.bodies, everyNativeInstanceBoundsAndVolumeMatched: true };

  await page.locator('#bw-bom-open').click();
  for (const part of imported.project.partDefinitions) {
    const pn = sourceManifest.engineeringPartNumbers[part.name];
    assert(pn);
    await page.locator(`#bw-bom-table [data-definition-id="${part.id}"] .bom-row-select`).click();
    await page.locator('#bw-bom-partNumber').fill(pn);
    const before = await page.evaluate(() => window.__bwStudio.documentRevision());
    await page.locator('#bw-bom-properties [type="submit"]').click();
    assert.equal(await page.locator('#bw-bom-error').textContent(), '');
    await page.waitForFunction(previous => {
      const studio = window.__bwStudio;
      return studio.documentRevision() > previous && studio.appliedRevision() === studio.documentRevision()
        && studio.mode().kind === 'idle';
    }, before, { timeout: 180000 });
    const committed = await page.evaluate(id => JSON.parse(window.__bwStudio.docJson())
      .partDefinitions.find(part => part.id === id)?.metadata?.partNumber, part.id);
    assert.equal(committed, pn);
  }
  await page.locator('#bw-bom-search').fill('EQ-BLK-101');
  assert.equal(await page.locator('#bw-bom-table tbody tr').count(), 1);
  assert.equal(await page.locator('#bw-bom-table tbody tr').getAttribute('data-definition-id'), red.id);
  assert.equal(await page.locator('#bw-bom-table tbody tr .bom-quantity').textContent(), String(redQuantity));
  await page.screenshot({ path: resolve(dirname(reportPath), 'pn-search.png') });
  await page.locator('#bw-bom-search').fill(''); await closeBom();
  const authored = await snapshot('authorPNsAndSearch');
  assert.deepEqual(createStudioBom(authored.project).flatRows.map(row => [row.partNumber, row.quantity]).sort(), expectedInitialBom);
  report.checks.pnSearch = { query: 'EQ-BLK-101', matchingDefinition: red.id, quantity: redQuantity,
    rows: createStudioBom(authored.project).flatRows };

  await page.locator('[data-workspace="assembly"]').click(); await selectOccurrence(left.id);
  const beforeIsolate = await page.evaluate(() => window.__bwStudio.docJson());
  await page.locator('[data-occurrence-context="isolate"]').click();
  const isolated = await page.evaluate(() => window.__bwStudio.visibleBodyIds());
  assert.equal(isolated.length, 2);
  assert(isolated.every(id => imported.bodies.find(body => body.bodyId === id)?.occurrenceInstance.occurrencePath[0] === left.id));
  await page.screenshot({ path: resolve(dirname(reportPath), 'isolated-module.png') });
  await page.locator('[data-occurrence-context="isolate"]').click();
  assert.equal((await page.evaluate(() => window.__bwStudio.visibleBodyIds())).length, expectedBodyCount);
  assert.equal(await page.evaluate(() => window.__bwStudio.docJson()), beforeIsolate);
  report.checks.isolation = { renderedBodyIds: isolated, restoredBodies: expectedBodyCount, projectUnchanged: true };
  await page.locator('[data-inspection-command="section"]:visible').click();
  await page.locator('#bw-v5-command-fields [name="name"]').fill('Module service section');
  await page.locator('#bw-v5-command-fields [name="offset"]').fill('100');
  await page.locator('#bw-v5-command-fields [name="scopeOccurrenceId"]').fill(left.id);
  await applyDialog();
  const sectioned = await snapshot('scopedSection');
  assert.equal(sectioned.bodies.filter(body => body.display.clippingPlanes > 0).length, 2);
  assert.deepEqual(sectioned.bodies.map(body => body.geometry), authored.bodies.map(body => body.geometry));
  await page.screenshot({ path: resolve(dirname(reportPath), 'scoped-section.png') });
  await selectOccurrence(left.id); await page.locator('[data-inspection-command="measure"]:visible').click();
  await page.locator('#bw-v5-command-fields [name="name"]').fill('Module interface clearance');
  await page.locator('#bw-v5-command-fields [name="measurementKind"]').selectOption('minimum-clearance');
  await applyDialog();
  const measured = await inspection('measurements');
  assert.equal(measured.measurementResults.length, 1); assert.equal(measured.measurementResults[0].valid, true);
  close(measured.measurementResults[0].value, Math.sqrt(674), 'Saved exact clearance');
  report.checks.sectionAndMeasurement = { scopedBodies: 2, geometryUnchanged: true, result: measured.measurementResults[0] };

  await page.locator('[data-inspection-context="clear"]').click(); await selectOccurrence(gold.id);
  await page.locator('[data-occurrence-context="edit"]').click();
  await settled();
  assert.equal(await page.evaluate(() => JSON.parse(window.__bwStudio.docJson()).rootDocument.kind), 'part');
  await page.locator('[data-workspace="solid"]').click(); await page.locator('#bw-direct-push-pull-open').click();
  const face = await page.locator('#bw-direct-edit-target-face').evaluate(select => {
    const choices = select.__directEditFaceChoices || [];
    const index = choices.findIndex(item => item.reference?.sig?.n?.[2] > 0.999 && Math.abs(item.reference.sig.p[2] - 30) < 1e-6);
    return index < 0 ? null : { value: String(index), reference: choices[index].reference, label: select.options[index].textContent };
  });
  assert(face && face.label.includes(face.reference.name));
  await page.locator('#bw-direct-edit-target-face').selectOption(face.value);
  await page.locator('#bw-direct-edit-name').fill('Service clearance: extend block 2 mm');
  await page.locator('#bw-direct-edit-distance').fill('2');
  await page.locator('#bw-direct-edit-apply').click();
  await page.waitForFunction(() => !document.querySelector('#bw-direct-edit').open || Boolean(document.querySelector('#bw-direct-edit-error').textContent), null, { timeout: 120000 });
  assert.equal(await page.locator('#bw-direct-edit-error').textContent(), '');
  await settled(); await page.locator('[data-workspace="assembly"]').click();
  await page.locator('#bw-edit-context-banner [data-assembly-command="exit-context"]').click(); await applyDialog();
  const edited = await snapshot('directEditSharedImportedPart'); volumes(edited, red.id, 6400, redQuantity);
  assert.deepEqual(edited.project.resources, imported.project.resources);
  report.checks.directEdit = { operation: 'push-pull', face: face.reference, distanceMm: 2,
    finalVolumeMm3: 6400, changedSharedInstances: redQuantity, originalResourcesUnchanged: true };
  await selectOccurrence(pin.id); await page.locator('[data-assembly-command="replace"]:visible').click();
  await page.locator('#bw-v5-command-fields [name="definition"]').selectOption('part:' + blue.id); await applyDialog();
  const replaced = await snapshot('replaceComponent'); volumes(replaced, blue.id, 1536, blueQuantity + 1); volumes(replaced, red.id, 6400, redQuantity);
  const replacementOccurrence = replaced.project.assemblyDefinitions.find(item => item.id === rootAssembly.id).occurrences.find(item => item.id === pin.id);
  assert.deepEqual(replacementOccurrence.baseTransform, pin.baseTransform); assert.equal(replacementOccurrence.id, pin.id);
  const finalBom = createStudioBom(replaced.project);
  assert.deepEqual(finalBom.flatRows.map(row => [row.partNumber, row.quantity]).sort(), expectedFinalBom);
  report.checks.replace = { occurrenceIdPreserved: true, placementPreserved: true, bom: finalBom.flatRows };
  await selectOccurrence(left.id); const clearance = await inspection('clearance');
  assert.equal(clearance.pairs.length, 1); close(clearance.pairs[0].minimumClearanceMm, Math.sqrt(674), 'Post-edit exact clearance');
  await page.locator('[data-inspection-context="clear"]').click();
  await page.locator('canvas[aria-label="3D modeling canvas"]').click({ position: { x: 20, y: 20 } });
  const interference = await inspection('interference'); assert.equal(interference.bodyCount, expectedBodyCount);
  assert(interference.pairs.every(pair => pair.interferenceVolumeMm3 < 1e-7));
  report.checks.clearanceAndInterference = { clearance: clearance.pairs[0], allBodies: interference.bodyCount,
    exactPairs: interference.pairs, broadPhasePairs: interference.broadPhasePairs, exactPairClassCount: interference.exactPairClassCount, noInterference: true };
  await page.locator('[data-inspection-context="clear"]').click();

  await page.locator('[data-workspace="output"]').click();
  await page.locator('[data-command-target="bw-export-pdf-open"]:visible').click();
  await page.locator('#bw-drawing-book-initialize').click(); await settled();
  await page.locator('#bw-drawing-sheet-name').fill('Equipment service revision A');
  await page.locator('#bw-drawing-sheet-template').selectOption('iso-a3-landscape');
  await page.locator('#bw-drawing-sheet-apply').click(); await settled();
  await page.locator('#bw-drawing-pdf-close').click();
  await page.evaluate(() => { window.__equipmentDrawingObservation = null; });
  const svg = await download('[data-command-target="bw-export-drawing"]:visible', 'equipment-service.svg');
  const nativePath = resolve(dirname(reportPath), 'equipment-native-projection.json');
  const observed = await captureObservedDrawing(nativePath);
  const expectedNames = new Map(Object.entries(sourceManifest.engineeringPartNumbers).map(([name, pn]) => [pn, name]));
  const projection = equipmentOutputProjection(observed.native, observed.project, observed.revision, expectedBodyCount,
    expectedFinalBom.map(([partNumber, quantity]) => ({ partNumber, quantity, name: expectedNames.get(partNumber) })), observed.identity);
  const projectionPath = resolve(dirname(reportPath), 'equipment-sheet-projection.json');
  await writeFile(projectionPath, JSON.stringify(projection, null, 2) + '\n');
  await page.locator('#bw-bom-open').click();
  assert.equal(await page.locator('#bw-bom-table tbody tr').count(), expectedFinalBom.length);
  const csv = await download('#bw-bom-csv', 'equipment-bom.csv');
  const inspectionPath = resolve(dirname(reportPath), 'equipment-output-inspection.json');
  await promisify(execFile)(process.env.FORMCAD_PDF_PYTHON || 'python', [resolve(root, 'scripts/formcad-inspect-equipment-output.py'),
    '--svg', svg.path, '--csv', csv.path, '--native', nativePath, '--projection', projectionPath, '--report', inspectionPath],
  { timeout: 240000, maxBuffer: 1024 * 1024, encoding: 'utf8' });
  const inspectionBytes = await readFile(inspectionPath);
  const outputInspection = JSON.parse(inspectionBytes.toString('utf8')); assert.equal(outputInspection.ok, true, outputInspection.failure);
  assert.equal(outputInspection.svg.sha256, svg.sha256); assert.equal(outputInspection.csv.sha256, csv.sha256);
  assert.deepEqual(outputInspection.csvRows.rows.map(row => [row.partNumber, row.quantity]).sort(), expectedFinalBom);
  const sheet = outputInspection.drawing.sheetManifest;
  assert.equal(sheet.schema, 'datumleaf.drawing-sheet-svg/v1');
  assert.equal(sheet.exactProjectionEvidence.kind, 'occt-hlr-exact');
  assert.equal(sheet.sheet.name, 'Equipment service revision A');
  assert.deepEqual([sheet.sheet.format.widthMm, sheet.sheet.format.heightMm], [420, 297]);
  for (const [pn] of expectedFinalBom) assert(outputInspection.drawing.sheetText.includes(pn));
  assert(outputInspection.drawing.sheetText.includes('紅色塊') && outputInspection.drawing.sheetText.includes('藍支座'));
  await closeBom();
  report.checks.drawingAndBom = { svgSha256: svg.sha256, csvSha256: csv.sha256, sheet: sheet.sheet,
    exactProjectionEvidence: sheet.exactProjectionEvidence,
    unicodeNamesPreserved: true, quantities: finalBom.flatRows,
    outputInspection: { file: basename(inspectionPath), sha256: sha256(inspectionBytes), result: outputInspection } };
  const finalState = await snapshot('drawingAndBomExport');
  const exact = await page.evaluate(() => window.__bwStudio.exactBodyResultsForTest()); assert.deepEqual(exact.errors, []);
  const saved = await download('#bw-save-file', 'equipment-complete.mcad');
  assert.deepEqual(JSON.parse(saved.bytes.toString()), finalState.project);
  await page.screenshot({ path: resolve(dirname(reportPath), 'completed-equipment.png') });
  await page.context().close(); page = await newPage(); await page.locator('#bw-open-file').setInputFiles(saved.path);
  await page.waitForFunction(id => window.__bwStudio.projectId() === id, imported.project.projectId, { timeout: 120000 });
  const reopened = await snapshot('freshContextReopen'); assert.deepEqual(reopened.project, finalState.project);
  volumes(reopened, red.id, 6400, redQuantity); volumes(reopened, blue.id, 1536, blueQuantity + 1);
  const reopenedExact = await page.evaluate(() => window.__bwStudio.exactBodyResultsForTest()); assert.deepEqual(reopenedExact.errors, []);
  assert.deepEqual(reopenedExact.bodies.map(body => body.exactBrep), exact.bodies.map(body => body.exactBrep));
  await page.locator('[data-workspace="assembly"]').click();
  const restoredMeasurement = await inspection('measurements'); close(restoredMeasurement.measurementResults[0].value, Math.sqrt(674), 'Reopened exact measurement');
  assert.equal(new Set(report.states.map(state => state.projectId)).size, 1);
  report.checks.reopen = { sameProjectThroughEveryStage: true, projectSha256: saved.sha256, exactGeometryUnchanged: true,
    restoredMeasurement: restoredMeasurement.measurementResults[0], sectionBodies: reopened.bodies.filter(body => body.display.clippingPlanes > 0).length };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  if (page && !page.isClosed()) {
    report.failure.live = await bounded(page.evaluate(() => ({ status: document.querySelector('#bw-studio-msg')?.textContent,
      commandError: document.querySelector('#bw-v5-command-error')?.textContent,
      directEditError: document.querySelector('#bw-direct-edit-error')?.textContent,
      errors: window.__bwStudio?.errors(), projectId: window.__bwStudio?.projectId(),
      revision: window.__bwStudio?.documentRevision(), applied: window.__bwStudio?.appliedRevision(),
      bomHidden: document.querySelector('#bw-bom-workspace')?.hidden,
      bomExpanded: document.querySelector('#bw-bom-open')?.getAttribute('aria-expanded'),
      bomError: document.querySelector('#bw-bom-error')?.textContent,
      focus: document.activeElement?.id })), 5000, 'The failed page did not return diagnostics.').catch(() => null);
    await page.screenshot({ path: resolve(dirname(reportPath), 'failure.png'), timeout: 5000 }).catch(() => {});
  }
} finally { await browser?.close(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), report: reportPath, failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
