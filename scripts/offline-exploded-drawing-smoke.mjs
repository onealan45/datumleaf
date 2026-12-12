import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createExplodedDrawingProject, DRAWING_MOVING_OCCURRENCE, DRAWING_MOVING_BODY } from '../tests/fixtures/exploded-drawing.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--html', '--report', '--executable', '--channel'].includes(key) && process.argv[index + 1],
    'Use --executable PATH or --channel chrome|msedge, optionally --html PATH --report PATH.');
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report || 'reports/offline-exploded-drawing/report.json'), output = dirname(reportPath);
await mkdir(output, { recursive: true });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const executable = options.executable || process.env.PUPPETEER_EXECUTABLE_PATH || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const dependencies = ['tests/fixtures/exploded-drawing.mjs', 'tests/fixtures/measurement-ui.mjs',
  'tests/assembly-runtime/two-part-constrained.partmode.json'];
const report = { schema: 'datumleaf.offline-exploded-drawing/v1', ok: false, startedAt: new Date().toISOString(),
  verifier: { path: 'scripts/offline-exploded-drawing-smoke.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(dependencies.map(async path => ({ path, sha256: sha256(await readFile(resolve(root, path))) }))) },
  htmlSha256: sha256(await readFile(htmlPath)),
  environment: { platform: process.platform, node: process.version, browserExecutable: options.channel || executable,
    browserChannel, protocol: 'file:', offline: true, headless: true, freshContext: true },
  tolerances: { exactCoordinateMm: 1e-6, projectedViewBoxMm: 5e-6 },
  checks: {}, downloads: [], errors: [], networkRequests: [] };
const near = (actual, expected, label, tolerance = 1e-6) =>
  assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' != ' + expected);
const geometryHash = drawing => sha256(JSON.stringify(drawing.views.map(view => ({ id: view.view,
  box: view.viewBox, visible: view.visible, hidden: view.hidden }))));
const rootAssembly = project => project.assemblyDefinitions.find(entry => entry.id === project.rootDocument.assemblyId);
let browser, context, page;
const state = () => page.evaluate(() => ({ document: JSON.parse(window.__bwStudio.docJson()),
  canonicalHash: window.__bwStudio.canonicalHash(), revision: window.__bwStudio.documentRevision(),
  bodies: window.__bwStudio.bodyResults().map(body => ({ bodyId: body.bodyId, geometry: body.geometry,
    error: body.error, lastValid: Boolean(body.lastValid) })) }));
async function settled(prior = -1) {
  await page.waitForFunction(previous => {
    const studio = window.__bwStudio;
    return studio?.projectId() === 'exploded-drawing-acceptance' && studio.mode().kind === 'idle'
      && studio.documentRevision() > previous && studio.appliedRevision() === studio.documentRevision();
  }, prior, { timeout: 120000 });
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
  const result = await state();
  assert.equal(result.bodies.length, 2);
  assert(result.bodies.every(body => body.geometry?.valid && body.geometry?.brepValid && !body.error && !body.lastValid));
  return result;
}
async function open(path) {
  await context?.close();
  context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  // Read the native response consumed by the real download. Never replace a
  // worker request, response, canonical document, operation or geometry.
  await context.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', event => {
          if (event.data?.kind === 'drawing-result') window.__explodedDrawingObservation = event.data;
          if (event.data?.kind === 'rebuild-result') {
            window.__explodedNativeVertices ||= {};
            for (const body of event.data.bodies || []) if (body.mesh?.topologyVertices) {
              window.__explodedNativeVertices[body.bodyId] = structuredClone(body.mesh.topologyVertices);
            }
          }
        });
      }
    };
  });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle'
    && window.__bwStudio.documentRevision() > 0 && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision(), null, { timeout: 120000 });
  const prior = (await state()).revision;
  await page.locator('#bw-open-file').setInputFiles(path);
  return settled(prior);
}
async function openDrawing() {
  if (await page.locator('#bw-drawing-pdf').isVisible()) return;
  await page.locator('[data-workspace="output"]').click();
  await page.locator('[data-command-target="bw-export-pdf-open"]:visible').click();
  await page.locator('#bw-drawing-pdf').waitFor({ state: 'visible' });
}
async function closeDrawing() {
  if (await page.locator('#bw-drawing-pdf').isVisible()) await page.locator('#bw-drawing-pdf-close').click();
}
async function download(selector, name) {
  const [item] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.locator(selector).click()]);
  assert.equal(await item.failure(), null);
  const path = resolve(output, name); await item.saveAs(path); const bytes = await readFile(path);
  report.downloads.push({ name, bytes: bytes.length, sha256: sha256(bytes), suggestedFilename: item.suggestedFilename() });
  return { path, bytes, sha256: sha256(bytes) };
}
async function svg(name) {
  await openDrawing();
  const previous = await page.evaluate(() => window.__explodedDrawingObservation?.requestId);
  const artifact = await download('#bw-drawing-svg-download', name + '.svg');
  const observation = await page.evaluate(() => window.__explodedDrawingObservation);
  assert(observation && observation.requestId !== previous);
  assert.deepEqual(observation.errors, []);
  assert.equal(observation.manifest.exactProjectionEvidence.kind, 'occt-hlr-exact');
  const metadata = await page.evaluate(text => {
    const document = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (document.querySelector('parsererror')) throw new Error('Downloaded SVG is not valid XML.');
    return JSON.parse(document.getElementById('datumleaf-drawing-sheet').textContent);
  }, artifact.bytes.toString('utf8'));
  assert.deepEqual(metadata.drawingPose, observation.manifest.drawingPose);
  const widthMm = observation.views.find(view => view.view === 'front').viewBox[2];
  return { artifact, metadata, observation, widthMm, geometryHash: geometryHash(observation) };
}
async function clearance() {
  await closeDrawing(); await page.locator('[data-workspace="assembly"]').click();
  const checked = page.locator('[data-occurrence-export]:checked');
  while (await checked.count()) await checked.first().uncheck();
  for (const id of ['occurrence-base', DRAWING_MOVING_OCCURRENCE]) await page.locator('[data-occurrence-export="' + id + '"]').check();
  const before = await state();
  await page.locator('[data-inspection-command="clearance"]:visible').click();
  await page.waitForFunction(hash => {
    const result = window.__bwStudio.inspectionResult();
    return result?.mode === 'clearance' && result.effectiveDocumentHash === hash;
  }, before.canonicalHash, { timeout: 120000 });
  const result = await page.evaluate(() => window.__bwStudio.inspectionResult());
  assert.deepEqual(result.errors, []); near(result.pairs[0].minimumClearanceMm, 12, 'Physical clearance');
  assert.equal((await state()).canonicalHash, before.canonicalHash);
  return result.pairs[0].minimumClearanceMm;
}
async function parameter(name, value) {
  await closeDrawing();
  const id = await page.locator('#bw-params .param-row').evaluateAll((rows, name) =>
    rows.filter(row => row.querySelector('[data-pname]')?.value === name).map(row => row.dataset.parameterId), name);
  assert.equal(id.length, 1);
  const input = page.locator('#bw-params [data-parameter-id="' + id[0] + '"] [data-pval]');
  const before = await state(); await input.fill(String(value)); await input.press('Tab'); return settled(before.revision);
}
const dimension = metadata => metadata.sheet.drawingAnnotations.annotations.find(entry => entry.kind === 'associative-dimension');

try {
  browser = await chromium.launch({ ...(options.channel ? { channel: options.channel } : { executablePath: executable }), headless: true,
    args: process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [] });
  report.environment.browserVersion = browser.version();
  const fixture = createExplodedDrawingProject(JSON.parse(await readFile(resolve(root, dependencies[2]), 'utf8')), { savedView: false });
  const fixturePath = resolve(output, 'source.mcad'); await writeFile(fixturePath, JSON.stringify(fixture) + '\n');
  const initialState = await open(fixturePath);
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  const originalClearance = await clearance();
  const assembled = await svg('assembled'); near(assembled.widthMm, 44, 'Assembled width', 5e-6);
  assert.equal(assembled.metadata.drawingPose.kind, 'assembled');

  await closeDrawing(); await page.locator('[data-workspace="assembly"]').click();
  const checked = page.locator('[data-occurrence-export]:checked');
  while (await checked.count()) await checked.first().uncheck();
  await page.locator('[data-occurrence-id="' + DRAWING_MOVING_OCCURRENCE + '"] > [data-occurrence-action="select"]').click();
  await page.locator('[data-inspection-command="explode"]:visible').click();
  await page.locator('#bw-v5-command').waitFor({ state: 'visible' });
  for (const [name, value] of Object.entries({ name: 'Service separation', x: 100, y: 0, z: 0 })) {
    await page.locator('#bw-v5-command-fields [name="' + name + '"]').fill(String(value));
  }
  const beforeCreate = await state(); await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(() => !document.getElementById('bw-v5-command').open || Boolean(document.getElementById('bw-v5-command-error').textContent));
  assert.equal(await page.locator('#bw-v5-command-error').textContent(), '');
  const created = await settled(beforeCreate.revision), savedView = rootAssembly(created.document).explodedViews[0];
  assert.equal(savedView.name, 'Service separation'); assert.equal(savedView.steps[0].deltaTransform[12], 100);
  assert.equal(rootAssembly(created.document).metadata.activeExplodedViewId, savedView.id);
  assert.deepEqual(created.bodies, initialState.bodies);
  const displayOnly = await svg('active-display-assembled-drawing');
  assert.equal(displayOnly.geometryHash, assembled.geometryHash);
  report.checks.visibleSavedExplodedView = { id: savedView.id, translationMm: [100, 0, 0], active3dDisplay: true,
    independentAssembledDrawingHash: displayOnly.geometryHash };
  console.log(JSON.stringify({ stage: 'created-saved-view' }));

  // Capture exact named vertices from the displayed native body. Author their
  // association in the visible engineering-drawing form, without document edits.
  await openDrawing();
  const vertices = await page.evaluate(bodyId => window.__explodedNativeVertices[bodyId], DRAWING_MOVING_BODY);
  assert(vertices.length === 8 && vertices.every(vertex => vertex.name), 'Native box vertices retain their exact persistent topology names');
  const references = [0, 14].map(z => {
    const matches = vertices.filter(vertex => vertex.name && Math.abs(vertex.sig.p[0] + 6) < 1e-6
      && Math.abs(vertex.sig.p[1] + 4) < 1e-6 && Math.abs(vertex.sig.p[2] - z) < 1e-6);
    assert.equal(matches.length, 1); return { bodyId: DRAWING_MOVING_BODY, topologyKind: 'vertex', name: matches[0].name };
  });
  await page.locator('#bw-drawing-associative-dimension-type').selectOption('distance');
  await page.locator('#bw-drawing-associative-dimension-view').selectOption('front');
  await page.locator('#bw-drawing-associative-dimension-references').fill(references.map(ref => [ref.bodyId, ref.topologyKind, ref.name].join('|')).join('\n'));
  await page.locator('#bw-drawing-associative-dimension-label').fill('40,45');
  const beforeDimension = await state(); await page.locator('#bw-drawing-associative-dimension-add').click();
  const dimensionState = await settled(beforeDimension.revision);
  const authoredDimension = dimensionState.document.extensions.drawingAnnotations.annotations.find(entry => entry.kind === 'associative-dimension');
  assert.deepEqual(authoredDimension.references, references);
  await page.locator('#bw-drawing-pose').selectOption(savedView.id);
  let posedState = await settled(dimensionState.revision);
  assert.equal(posedState.document.extensions.drawingPose.explodedViewId, savedView.id);
  assert.deepEqual(rootAssembly(posedState.document).occurrences, rootAssembly(initialState.document).occurrences);
  assert.deepEqual(rootAssembly(posedState.document).mates, rootAssembly(initialState.document).mates);
  assert.deepEqual(posedState.bodies, initialState.bodies);
  const exploded = await svg('exploded'); near(exploded.widthMm, 144, 'Exploded width', 5e-6);
  const baseBalloon = assembled.observation.manifest.annotations.balloons.find(entry => entry.instanceId === DRAWING_MOVING_OCCURRENCE);
  const posedBalloon = exploded.observation.manifest.annotations.balloons.find(entry => entry.instanceId === DRAWING_MOVING_OCCURRENCE);
  near(posedBalloon.anchor[0] - baseBalloon.anchor[0], 100, 'Balloon follows exact exploded projection');
  assert.equal(posedBalloon.evidence.kind, 'occt-brep-camera-support');
  assert.deepEqual(exploded.observation.manifest.bom, assembled.observation.manifest.bom);
  near(dimension(exploded.metadata).resolvedValue, 14, 'Initial persistent dimension');
  dimension(exploded.metadata).anchors.forEach(point => near(point[0], 122, 'Dimension follows drawing pose'));
  report.checks.exactExplodedOutput = { widthMm: exploded.widthMm, drawingPose: exploded.metadata.drawingPose,
    assembledBalloon: baseBalloon.anchor, explodedBalloon: posedBalloon.anchor,
    dimension: dimension(exploded.metadata), physicalGeometryUnchanged: true, bomUnchanged: true };
  await closeDrawing(); await page.locator('#bw-undo').click();
  const undone = await settled(posedState.revision); assert.equal(undone.document.extensions.drawingPose, undefined);
  await page.locator('#bw-redo').click(); posedState = await settled(undone.revision);
  assert.equal(posedState.document.extensions.drawingPose.explodedViewId, savedView.id);
  report.checks.undoRedo = { restoredPoseId: savedView.id };
  const posedClearance = await clearance(); near(posedClearance, originalClearance, 'Drawing pose leaves physical measurement unchanged');
  console.log(JSON.stringify({ stage: 'verified-exploded-output' }));

  const editedState = await parameter('moving_height', 20.123456789);
  const movingBody = editedState.bodies.find(body => body.bodyId === DRAWING_MOVING_BODY);
  near(movingBody.geometry.volume, 12 * 8 * 20.123456789, 'Updated physical volume');
  near(movingBody.geometry.bounds[0][0], 22, 'Physical minimum X stays assembled');
  near(movingBody.geometry.bounds[1][0], 34, 'Physical maximum X stays assembled');
  assert.deepEqual(editedState.document.extensions.drawingAnnotations.annotations.find(entry => entry.id === authoredDimension.id).references, references);
  const edited = await svg('upstream-edited'); near(edited.widthMm, 144, 'Edited exploded width', 5e-6);
  near(dimension(edited.metadata).resolvedValue, 20.123456789, 'Associative dimension updates from actual upstream UI edit');
  dimension(edited.metadata).anchors.forEach(point => near(point[0], 122, 'Updated dimension follows drawing pose'));
  assert.notEqual(edited.artifact.sha256, exploded.artifact.sha256);
  await openDrawing();
  const pdf = await download('#bw-drawing-pdf-download', 'upstream-edited.pdf');
  assert.equal(pdf.bytes.subarray(0, 5).toString(), '%PDF-');
  const pdfObservation = await page.evaluate(() => window.__explodedDrawingObservation);
  assert.equal(geometryHash(pdfObservation), edited.geometryHash);
  assert.equal(pdfObservation.manifest.drawingPose.explodedViewId, savedView.id);
  report.checks.upstreamAssociation = { volumeMm3: movingBody.geometry.volume, exactDimensionMm: dimension(edited.metadata).resolvedValue,
    persistentReferences: references, svgSha256: edited.artifact.sha256, pdfSha256: pdf.sha256 };
  near(await clearance(), 12, 'Edited exploded drawing still uses physical clearance');
  const saved = await download('#bw-save-file', 'exploded-assembly.mcad');
  const savedProject = JSON.parse(saved.bytes.toString('utf8'));
  assert.equal(savedProject.extensions.drawingPose.explodedViewId, savedView.id);
  const reopenedState = await open(saved.path); assert.deepEqual(reopenedState.bodies, editedState.bodies);
  const reopened = await svg('fresh-context-reopened');
  assert.equal(await page.locator('#bw-drawing-pose').inputValue(), savedView.id);
  assert.equal(reopened.geometryHash, edited.geometryHash); assert.equal(reopened.artifact.sha256, edited.artifact.sha256);
  near(dimension(reopened.metadata).resolvedValue, 20.123456789, 'Fresh-context saved association');
  report.checks.freshContextReopen = { canonicalFileSha256: saved.sha256, drawingGeometryHash: reopened.geometryHash,
    exactDimensionMm: dimension(reopened.metadata).resolvedValue, svgSha256: reopened.artifact.sha256 };
  await page.screenshot({ path: resolve(output, 'exploded-drawing-reopened.png'), fullPage: true });
  console.log(JSON.stringify({ stage: 'verified-fresh-context-reopen' }));

  // Delete the saved view through its actual design-tree command. A drawing
  // that still references it must refuse output until the user selects a pose.
  await closeDrawing(); await page.locator('[data-workspace="assembly"]').click();
  const beforeDelete = await state();
  await page.locator('[data-inspection-kind="explode"][data-inspection-id="' + savedView.id + '"] [data-inspection-action="delete"]').click();
  const deleted = await settled(beforeDelete.revision);
  assert.equal(rootAssembly(deleted.document).explodedViews.length, 0);
  assert.equal(deleted.document.extensions.drawingPose.explodedViewId, savedView.id);
  await openDrawing(); assert.equal(await page.locator('#bw-drawing-pose-error').isVisible(), true);
  assert.match(await page.locator('#bw-drawing-pose-error').textContent(), /missing|ambiguous/i);
  const refusedDownloads = []; const trackRefused = item => refusedDownloads.push(item.suggestedFilename());
  page.on('download', trackRefused);
  await page.locator('#bw-drawing-svg-download').click();
  await page.locator('#bw-drawing-pdf-output-error').waitFor({ state: 'visible', timeout: 120000 });
  const refusal = await page.locator('#bw-drawing-pdf-output-error').textContent();
  assert.match(refusal, /missing|ambiguous/i);
  const refused = await page.evaluate(() => window.__explodedDrawingObservation);
  assert(refused.errors.length > 0); assert.equal(refused.views, null); assert.equal(refused.manifest, null);
  assert.deepEqual(refusedDownloads, []); page.off('download', trackRefused);
  assert.equal((await state()).canonicalHash, deleted.canonicalHash);
  report.checks.deletedReferenceRefused = { visibleDiagnostic: refusal, noProjection: true, noDownload: true, documentUnchanged: true };
  await page.locator('#bw-drawing-pose').selectOption(''); await settled(deleted.revision);
  assert.equal(await page.locator('#bw-drawing-pose-error').isVisible(), false);
  const repaired = await svg('explicit-assembled-repair'); near(repaired.widthMm, 44, 'Explicit assembled repair width', 5e-6);
  assert.equal(repaired.metadata.drawingPose.kind, 'assembled');
  near(dimension(repaired.metadata).resolvedValue, 20.123456789, 'Repaired associative dimension');
  dimension(repaired.metadata).anchors.forEach(point => near(point[0], 22, 'Repaired assembled dimension position'));
  report.checks.explicitAssembledRepair = { widthMm: repaired.widthMm, dimensionMm: dimension(repaired.metadata).resolvedValue };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error.stack };
  if (page) {
    try { report.failure.state = await state(); } catch {}
    try { report.failure.ui = await page.evaluate(() => ({ command: document.getElementById('bw-v5-command-error')?.textContent,
      drawing: document.getElementById('bw-drawing-pdf-output-error')?.textContent, pose: document.getElementById('bw-drawing-pose-error')?.textContent,
      observationErrors: window.__explodedDrawingObservation?.errors })); } catch {}
    try { await page.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }); } catch {}
  }
} finally {
  await browser?.close(); report.finishedAt = new Date().toISOString();
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
