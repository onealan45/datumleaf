import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createG7AutomationPlan, G7_AUTOMATION_IDS as ids } from '../tests/fixtures/g7-automation.mjs';
import { studioV5TranslationMatrix } from '../src/static/studio-v5-assembly.js';
import { createStudioBom } from '../src/static/studio-bom.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--html', '--report', '--channel', '--executable'].includes(process.argv[index]) && process.argv[index + 1],
    'Usage: node scripts/offline-g7-automation.mjs [--html PATH] [--report PATH] [--channel chrome|msedge | --executable PATH]');
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
assert(!(options.channel && options.executable));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const output = resolve(root, options.report || 'reports/g7-automation/browser.json');
const artifacts = dirname(output);
await mkdir(artifacts, { recursive: true });
const exactRequestTimeoutMs = 180_000;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const near = (actual, expected, label, tolerance = 1e-6) => assert(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
async function dependencies() {
  const visited = new Set(), pending = ['scripts/offline-g7-automation.mjs', 'scripts/formcad-inspect-print.py'];
  while (pending.length) {
    const path = pending.pop(); if (visited.has(path)) continue; visited.add(path);
    if (!/\.[cm]?js$/u.test(path)) continue;
    const source = await readFile(resolve(root, path), 'utf8');
    for (const match of source.matchAll(/(?:from\s*|import\s*)['"](\.{1,2}\/[^'"]+)['"]/gu)) {
      const next = relative(root, resolve(root, dirname(path), match[1])).replaceAll('\\', '/');
      assert(!next.startsWith('../'), 'Fixture dependency escaped repository.'); pending.push(next);
    }
  }
  visited.delete('scripts/offline-g7-automation.mjs');
  return Promise.all([...visited].sort().map(async (path) => ({ path, sha256: digest(await readFile(resolve(root, path))) })));
}
const html = await readFile(htmlPath);
const pdfPython = process.env.FORMCAD_PDF_PYTHON || 'python';
const executablePath = options.channel ? undefined : options.executable || process.env.PUPPETEER_EXECUTABLE_PATH || puppeteer.executablePath();
const browserArgs = ['--enable-automation', ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])];
const report = { schema: 'datumleaf.offline-g7-automation/v1', ok: false, startedAt: new Date().toISOString(),
  htmlSha256: digest(html), html: { path: htmlPath, bytes: html.length, sha256: digest(html) },
  verifier: { path: 'scripts/offline-g7-automation.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))), dependencies: await dependencies() },
  environment: { platform: process.platform, architecture: process.arch, node: process.version, protocol: 'file:', offline: true, freshContext: true,
    browserChannel: options.channel || (/msedge(?:\.exe)?$/iu.test(executablePath) ? 'msedge' : /chrome(?:\.exe)?$/iu.test(executablePath) ? 'chrome' : 'chromium'),
    browserExecutable: executablePath || options.channel, headless: true, browserArgs, exactRequestTimeoutMs, viewport: { width: 1600, height: 1100 } },
  authoring: { api: 'From one empty project, production cad_preview/cad_commit builds frame, enclosure, parts, catalog insertions, in-context external holes, mates and drawings. Every preview must be exact and every commit settled.',
    ui: 'Real parameter inputs; tree selection; camera pointer drag; constrained Move/rotate station fields; BOM property edit and CSV download; drawing PDF downloads; project download; new offline context reopen and source edit.' },
  stages: [], checks: {}, progress: [], downloads: [], screenshots: [], errors: [], networkRequests: [],
  limitations: ['Five sampled exact carriage poses do not prove continuous collision freedom.', 'Catalog equipment is a fictional nominal installation model, not machine safety or manufacturing certification.', 'Part and assembly drawings are exported while their respective document is active; the saved drawing book contains the final assembly sheet.'] };
const plan = createG7AutomationPlan(); report.expected = plan.expected;
const blankPath = resolve(artifacts, 'g7-initial-blank.mcad');
await writeFile(blankPath, JSON.stringify(plan.initialProject) + '\n');
let browser, context, page;
async function checkpoint(phase, status, details = {}) {
  report.currentPhase = phase;
  const entry = { phase, status, at: new Date().toISOString(), ...details };
  report.progress.push(entry);
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(entry));
}
async function exactRequest(label, callback, argument) {
  let timer;
  try {
    return await Promise.race([
      page.evaluate(callback, argument),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + ' exceeded the ' + exactRequestTimeoutMs + ' ms exact-request deadline.')), exactRequestTimeoutMs); }),
    ]);
  } finally { clearTimeout(timer); }
}
const document = () => page.evaluate(() => JSON.parse(window.__bwStudio.docJson()));
const revision = () => page.evaluate(() => window.__bwStudio.documentRevision());
async function settled(previous = -1, expected = 32) {
  const readiness = await page.waitForFunction(({ prior, projectId }) => {
    const s = window.__bwStudio;
    if (s?.projectId() !== projectId || s.documentRevision() <= prior || s.mode().kind !== 'idle') return false;
    const diagnostics = s.kernelDiagnosticsForTest?.() || { errors: [], warnings: [] };
    if (diagnostics.errors.length || s.appliedRevision() !== s.documentRevision()) {
      return { status: 'failed', revision: s.documentRevision(), applied: s.appliedRevision(),
        diagnostics, message: document.getElementById('bw-studio-msg')?.textContent || '' };
    }
    return { status: 'settled' };
  }, { prior: previous, projectId: ids.project }, { timeout: 180_000 });
  const outcome = await readiness.jsonValue(); await readiness.dispose();
  if (outcome.status === 'failed') {
    report.failedSettlement = outcome;
    throw new Error('Exact rebuild failed before settlement: ' + JSON.stringify(outcome));
  }
  if (expected) await page.waitForFunction(() => window.__bwStudio.sceneInstancingState().renderedTriangles > 0);
  const state = await page.evaluate(() => ({ revision: window.__bwStudio.documentRevision(), errors: window.__bwStudio.errors(),
    canonicalHash: window.__bwStudio.canonicalHash(), document: JSON.parse(window.__bwStudio.docJson()),
    bodies: window.__bwStudio.bodyResults().map((body) => ({ bodyId: body.bodyId, sourceBodyId: body.sourceBodyId, occurrenceInstance: body.occurrenceInstance,
      geometry: body.geometry, lastValid: body.lastValid, error: body.error })),
    bracketFaces: window.__bwStudio.topologyInventoryForTest().filter((entry) => entry.owner?.id?.endsWith('body-g7-bracket-base') && entry.topologySignature?.kind === 'face'),
    scene: window.__bwStudio.sceneInstancingState(), trace: window.__bwStudio.evaluationTrace() }));
  assert.deepEqual(state.errors, []); assert.equal(state.bodies.length, expected);
  assert(state.bodies.every((body) => body.geometry?.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.lastValid && !body.error));
  for (const body of state.bodies.filter((body) => body.occurrenceInstance?.definition?.partId === ids.bolt)) {
    near(body.geometry.volume, 108 * Math.PI + 200 * Math.sqrt(3), 'M6x12 catalog screw exact volume');
    const nested = body.occurrenceInstance.occurrencePath.includes(ids.carriage + '-occ');
    near(body.geometry.bounds[0][2], nested ? 756 : 735, 'M6x12 screw tip station');
    near(body.geometry.bounds[1][2], nested ? 772 : 751, 'M6x12 screw head station');
  }
  if (expected) assert(state.scene.renderedTriangles > 0, 'The exact model must also reach the rendered scene.');
  return state;
}
async function open(path, expected) {
  context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: report.environment.viewport });
  context.on('request', (request) => { if (/^https?:/iu.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(30_000);
  page.on('pageerror', (error) => report.errors.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') report.errors.push(message.text()); });
  page.on('dialog', async (dialog) => { report.errors.push('Unexpected dialog: ' + dialog.message()); await dialog.dismiss(); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle' && window.__bwStudio.documentRevision() > 0 && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision(), null, { timeout: 120_000 });
  assert.equal(await page.evaluate(() => window.__FORMCAD_OFFLINE__), true);
  const previous = await revision(); await page.locator('#bw-open-file').setInputFiles(path);
  return settled(previous, expected);
}
async function commit(operations, label, expected) {
  const previous = await revision();
  const receipt = await exactRequest('Exact authoring ' + label, async ({ operations, label }) => {
    const studio = window.__bwStudio, agent = window.partmodeAgent;
    const connection = await studio.connectAgentForTest({ clientLabel: 'G7 cumulative equipment acceptance', mode: 'scoped-auto-commit',
      permissionContext: { granted: ['project.read', 'project.edit', 'ui.read', 'ui.command-draft', 'ui.present-preview'], operationKinds: [...new Set(operations.map((op) => op.kind))], maxCommits: 1 } });
    try {
      const transaction = { transactionId: 'g7-' + label, label, expectedRevision: studio.commandRevision(), atomic: true, operations };
      const preview = await agent.requestTool(connection.connectionToken, 'cad_preview', { transaction }, 'g7-preview-' + label);
      if (!preview.validation?.valid || !preview.validation?.exactGeometry || !preview.evidence?.exactGeometry) throw new Error('G7 exact preview failed: ' + JSON.stringify(preview));
      const result = await agent.requestTool(connection.connectionToken, 'cad_commit', { previewId: preview.previewId, expectedRevision: preview.baseRevision }, 'g7-commit-' + label);
      return { previewId: preview.previewId, validation: preview.validation, commitReceipt: result.commitReceipt, settlement: result.settlement, revision: result.revision };
    } finally { agent.disconnect(connection.connectionToken); }
  }, { operations, label });
  assert(receipt.commitReceipt); assert.equal(receipt.settlement?.status, 'settled');
  return { receipt, state: await settled(previous, expected) };
}
async function parameter(name, value, expected = 32) {
  const current = await document(), index = current.parameters.findIndex((item) => item.name === name); assert(index >= 0);
  const previous = await revision(), input = page.locator(`[data-pval="${index}"]`);
  await input.fill(String(value)); await input.press('Tab'); return settled(previous, expected);
}
function linkedGeometry(state, radius) {
  const part = state.document.partDefinitions.find((part) => part.id === ids.bracket);
  const sketch = part.sketches.find((sketch) => sketch.id === ids.projected);
  assert(sketch.extensions?.externalProjection); assert.deepEqual(sketch.constrained.entities, []); assert(!sketch.extensions.externalProjectionEvidence);
  const body = state.bodies.find((body) => body.sourceBodyId === 'body-g7-bracket-base' || body.bodyId === 'body-g7-bracket-base'); assert(body);
  const expected = 100 * 60 * 6 + 100 * 6 * 80 - Math.PI * 6.25 ** 2 * 6 - 4 * Math.PI * radius ** 2 * 6;
  near(body.geometry.volume, expected, 'Associative bracket exact volume');
  const axes = state.bracketFaces.map((face) => face.topologySignature).filter((sig) => sig.topologyKind === 'cylindrical-face' && Math.abs(sig.r - radius) < 1e-6 && Math.abs(sig.d[2]) > 1 - 1e-6);
  assert.equal(axes.length, 4, 'Four actual named BRep cylinder axes must reach the visible scene.');
  const pitchX = state.document.parameters.find((parameter) => parameter.name === 'mount_pitch_x').value;
  for (const x of [-pitchX / 2, pitchX / 2]) for (const y of [-18, 18]) assert.equal(axes.filter((axis) => Math.hypot(axis.a[0] - x, axis.a[1] - y) < 1e-6).length, 1);
  return { volumeMm3: body.geometry.volume, expectedVolumeMm3: expected, exactCylinderAxes: axes, source: sketch.extensions.externalProjection.source, referencesOnlyPersisted: true };
}
async function screenshot(name) { const path = resolve(artifacts, name); await page.screenshot({ path }); report.screenshots.push({ path, sha256: digest(await readFile(path)) }); }
async function download(selector, name) {
  const [item] = await Promise.all([page.waitForEvent('download', { timeout: 180_000 }), page.locator(selector).click()]);
  assert.equal(await item.failure(), null);
  const path = resolve(artifacts, name); await item.saveAs(path); const bytes = await readFile(path);
  report.downloads.push({ path, bytes: bytes.length, sha256: digest(bytes) }); return path;
}
async function pdf(name, text, segmentMm = null) {
  await checkpoint('drawing/' + name, 'started');
  await page.locator('[data-workspace="output"]').click(); await page.locator('[data-command-target="bw-export-pdf-open"]:visible').click();
  await page.locator('#bw-drawing-pdf').waitFor({ state: 'visible' });
  await screenshot(name + '.png');
  const path = await download('#bw-drawing-pdf-download', name + '.pdf');
  await page.waitForFunction(() => !document.getElementById('bw-drawing-pdf').open);
  const inspectionPath = resolve(artifacts, name + '-inspection.json');
  const command = [resolve(root, 'scripts/formcad-inspect-print.py'), '--pdf', path, '--report', inspectionPath, '--pages', '1'];
  for (const value of text) command.push('--expect-text', value);
  if (segmentMm != null) command.push('--expected-mm-segment', String(segmentMm));
  const child = spawnSync(pdfPython, command, { encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' }, timeout: 30_000, maxBuffer: 1_000_000 });
  assert.equal(child.status, 0, String(child.error || child.stderr || child.stdout));
  const inspected = JSON.parse(await readFile(inspectionPath, 'utf8')); assert.equal(inspected.ok, true);
  near(inspected.pages[0].sizeMm[0], 420, 'A3 width', 0.002); near(inspected.pages[0].sizeMm[1], 297, 'A3 height', 0.002);
  assert(inspected.pages[0].vectorLineCount > 50);
  await checkpoint('drawing/' + name, 'completed', { pdfSha256: inspected.pdf.sha256 });
  return { path, sha256: inspected.pdf.sha256, inspection: { path: inspectionPath, sha256: digest(await readFile(inspectionPath)) },
    sizeMm: inspected.pages[0].sizeMm, vectorLineCount: inspected.pages[0].vectorLineCount, matchingVectorLengthsMm: inspected.pages[0].matchingVectorLengthsMm };
}
async function interference(expectClear = true, phase = 'exact-interference') {
  await checkpoint(phase, 'started');
  const result = await exactRequest(phase, async () => {
    const agent = window.partmodeAgent, connection = await window.__bwStudio.connectAgentForTest({ clientLabel: 'G7 exact interference', mode: 'scoped-auto-commit',
      permissionContext: { granted: ['project.read', 'ui.read'], operationKinds: [], maxCommits: 0 } });
    try { return (await agent.requestTool(connection.connectionToken, 'cad_query', { query: { kind: 'assembly.interference', scope: 'visible-model' }, presentation: 'silent' }, 'g7-interference')).result; }
    finally { agent.disconnect(connection.connectionToken); }
  });
  assert.equal(result.exactGeometry, true); assert.equal(result.aggregate.valid, true); assert.equal(result.scope.bodyIds.length, 32);
  const overlap = result.pairs.reduce((sum, pair) => sum + pair.interferenceVolumeMm3, 0);
  if (expectClear) near(overlap, 0, 'Sampled exact assembly interference');
  await checkpoint(phase, 'completed', { bodyCount: result.scope.bodyIds.length, overlapMm3: overlap });
  return { bodyCount: result.scope.bodyIds.length, documentHash: result.documentHash, pairCount: result.pairs.length, overlapMm3: overlap,
    positivePairs: result.pairs.filter((pair) => pair.interferenceVolumeMm3 > 1e-6) };
}
async function moveStation(station, accepted = true) {
  await checkpoint('stroke/' + station, 'started', { expectedAccepted: accepted });
  const before = await document(), previous = await revision();
  await page.locator('[data-occurrence-id="g7-carriage-occ"] > [data-occurrence-action="select"]').click();
  await page.locator('[role="tab"][data-workspace="assembly"]').click(); await page.locator('[data-assembly-command="transform"]').click();
  await page.locator('#bw-v5-command-fields [name="matrix"]').fill(studioV5TranslationMatrix([400, 300 + station, 748]).join(','));
  await page.locator('#bw-v5-command-fields [name="matrix"]').press('Tab');
  const preview = page.locator('#bw-v5-command-preview');
  if (!accepted) {
    await (await preview.isVisible() ? preview : page.locator('#bw-v5-command-apply')).click();
    await page.waitForFunction(() => Boolean(document.querySelector('#bw-v5-command-error')?.textContent));
    assert.deepEqual(await document(), before); assert.equal(await revision(), previous);
    await page.locator('#bw-v5-command-cancel').click();
    await checkpoint('stroke/' + station, 'completed', { rejectedBeforeMutation: true });
    return { station, rejectedBeforeMutation: true };
  }
  if (await preview.isVisible()) { await preview.click(); await page.waitForFunction(() => !document.getElementById('bw-v5-command-apply').disabled); }
  await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(() => !document.getElementById('bw-v5-command').open);
  const state = await settled(previous); assert.equal(state.trace.degreesOfFreedom['g7-carriage-occ'], 1);
  const occurrence = state.document.assemblyDefinitions.find((assembly) => assembly.id === ids.root).occurrences.find((occurrence) => occurrence.id === 'g7-carriage-occ');
  near(occurrence.baseTransform[13], 300 + station, 'UI carriage station', 1e-5);
  const exactInterference = await interference(true, 'stroke/' + station + '/interference');
  await checkpoint('stroke/' + station, 'completed', { exactBodies: state.bodies.length });
  return { station, degreesOfFreedom: 1, exactBodies: state.bodies.length, interference: exactInterference };
}
try {
  await checkpoint('initialization', 'started');
  const inspector = spawnSync(pdfPython, ['-c', 'import json,sys,fitz; print(json.dumps({"executable":sys.executable,"python":sys.version,"pymupdf":fitz.version[0]}))'],
    { encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' }, timeout: 30_000, maxBuffer: 1_000_000 });
  assert.equal(inspector.status, 0, 'PDF inspection dependency unavailable: ' + String(inspector.error || inspector.stderr || inspector.stdout));
  report.environment.pdfInspector = JSON.parse(inspector.stdout);
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath }), args: browserArgs });
  report.environment.browser = browser.version();
  const browserSession = await browser.newBrowserCDPSession();
  try {
    const command = await browserSession.send('Browser.getBrowserCommandLine');
    assert(command.arguments?.[0], 'The launched browser must expose its actual executable.');
    report.environment.browserExecutable = command.arguments[0];
  } finally { await browserSession.detach(); }
  let state = await open(blankPath, 0); report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  assert.deepEqual(state.document, plan.initialProject); assert.equal(state.document.partDefinitions[0].features.length, 0);
  await checkpoint('initialization', 'completed');
  for (const stage of plan.stages) {
    await checkpoint('authoring/' + stage.id, 'started');
    let receipt = null;
    if (stage.id === 'source-change') {
      await parameter('mount_pitch_x', 64); state = await parameter('mount_hole_radius', 4);
    } else { const applied = await commit(stage.operations, stage.id, stage.evidence.expectedBodies); receipt = applied.receipt; state = applied.state; }
    assert.deepEqual(state.document, stage.project, stage.id + ' cumulative document equals production fixture command result');
    const entry = { id: stage.id, title: stage.title, operationCount: stage.operations.length, method: stage.id === 'source-change' ? 'visible parameter inputs' : 'cad_preview + cad_commit',
      documentSha256: digest(JSON.stringify(state.document)), exactBodies: state.bodies.length, renderedTriangles: state.scene.renderedTriangles, receipt };
    if (stage.id === 'context-bracket') report.checks.initialExternalHoles = linkedGeometry(state, 3.5);
    if (stage.id === 'source-change') {
      report.checks.changedExternalHoles = linkedGeometry(state, 4);
      const previous = state.revision; await page.locator('#bw-undo').click(); linkedGeometry(await settled(previous), 3.5);
      const undone = await revision(); await page.locator('#bw-redo').click(); state = await settled(undone); linkedGeometry(state, 4);
      assert.deepEqual(state.document, stage.project); report.checks.sourceUndoRedo = true;
    }
    if (stage.evidence.drawing === 'part') entry.drawing = await pdf('g7-bracket-detail', ['G7 associative bracket', '6 mm', 'Scale 1:2'], 50);
    if (stage.evidence.drawing === 'assembly') entry.drawing = { deferredUntilBomPropertyEdit: true };
    report.stages.push(entry);
    await checkpoint('authoring/' + stage.id, 'completed', { exactBodies: state.bodies.length, method: entry.method });
  }
  await checkpoint('pointer-orbit', 'started');
  await page.locator('[role="tab"][data-workspace="view"]').click();
  await page.locator('[data-view="iso"]:visible').click(); await page.locator('[data-nav-mode="orbit"]:visible').click();
  const beforeOrbit = await page.evaluate(() => ({ direction: window.__bwStudio.cameraDir(), serial: window.__bwStudio.sceneInstancingState().renderSerial }));
  const canvas = await page.locator('#bw-studio > canvas').first().boundingBox(); assert(canvas);
  const point = { x: canvas.x + canvas.width * 0.57, y: canvas.y + canvas.height * 0.53 };
  assert(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y) === document.querySelector('#bw-studio > canvas'), point));
  await page.mouse.move(point.x, point.y); await page.mouse.down(); await page.mouse.move(point.x + 100, point.y + 60, { steps: 24 }); await page.mouse.up();
  await page.waitForFunction((before) => {
    const s = window.__bwStudio;
    return s.sceneInstancingState().renderSerial > before.serial && Math.hypot(...s.cameraDir().map((value, index) => value - before.direction[index])) > 1e-4;
  }, beforeOrbit);
  const afterOrbit = await page.evaluate(() => ({ direction: window.__bwStudio.cameraDir(), serial: window.__bwStudio.sceneInstancingState().renderSerial }));
  assert(afterOrbit.serial > beforeOrbit.serial); assert(Math.hypot(...afterOrbit.direction.map((value, index) => value - beforeOrbit.direction[index])) > 1e-4);
  report.checks.pointerOrbit = { trustedMouseDrag: true, before: beforeOrbit, after: afterOrbit };
  await checkpoint('pointer-orbit', 'completed');
  const stations = []; for (const station of [-100, -50, 0, 50, 100]) stations.push(await moveStation(station));
  report.checks.strokeAndInterference = { stations, rejected: [await moveStation(-101, false), await moveStation(101, false)], continuousCollisionProof: false };
  await moveStation(0);
  await checkpoint('interference-positive-control', 'started');
  const cleanDocument = await document();
  await commit([{ kind: 'component.update', input: { occurrenceId: ids.sensor + '-occ', patch: { baseTransform: studioV5TranslationMatrix([400, 300, 753]) } } }], 'intentional-sensor-collision', 32);
  const collided = await interference(false, 'interference-positive-control/collision');
  const positive = collided.positivePairs.find((pair) => [pair.leftOccurrencePath, pair.rightOccurrencePath].some((path) => path.includes(ids.sensor + '-occ'))
    && [pair.leftOccurrencePath, pair.rightOccurrencePath].some((path) => path.includes(ids.carriage + '-occ')));
  assert(positive); near(positive.interferenceVolumeMm3, Math.PI * 1640, 'Deliberate sensor/carriage overlap', 1e-5);
  const collisionRevision = await revision(); await page.locator('#bw-undo').click(); await settled(collisionRevision);
  assert.deepEqual(await document(), cleanDocument);
  report.checks.interferencePositiveControl = { ...positive, expectedVolumeMm3: Math.PI * 1640, visibleUndoRestoredDocument: true, restored: await interference(true, 'interference-positive-control/restored') };
  await checkpoint('interference-positive-control', 'completed');
  await screenshot('g7-complete-equipment.png');
  await checkpoint('bom-and-assembly-drawing', 'started');
  await page.locator('#bw-bom-open').click(); await page.waitForFunction(() => document.querySelector('#bw-bom-summary')?.dataset.quantity === '18');
  await page.locator('#bw-bom-definition').selectOption(JSON.stringify(['part', ids.bracket]));
  await page.locator('#bw-bom-partNumber').fill('DL-G7-BRACKET-001');
  const bomPrevious = await revision(); await page.locator('#bw-bom-properties button[type="submit"]').click(); state = await settled(bomPrevious);
  const bom = createStudioBom(state.document); assert.deepEqual(bom.diagnostics, []); assert.equal(bom.includedQuantity, 18); assert.equal(bom.flatRows.find((row) => row.partId === ids.bolt).quantity, 8);
  assert.equal(bom.flatRows.find((row) => row.partId === ids.bolt).partNumber, 'ISO4017-M6x12');
  const csvPath = await download('#bw-bom-csv', 'g7-automation-bom.csv');
  const csv = await readFile(csvPath, 'utf8'); assert(csv.includes('DL-G7-BRACKET-001') && csv.includes('ISO4017-M6x12') && csv.includes('"8"'));
  await screenshot('g7-automation-bom.png'); await page.locator('#bw-bom-close').click();
  report.stages.find((stage) => stage.id === 'assembly-drawing').drawing = await pdf('g7-total-assembly', ['G7 total assembly', 'ISO4017-M6x12', 'DL-G7-BRACKET-001']);
  report.checks.bom = { includedQuantity: 18, uniquePartDefinitions: 10, sharedScrewQuantity: 8, rows: bom.flatRows, csvPath, propertyEditedViaUi: true };
  await checkpoint('bom-and-assembly-drawing', 'completed');
  await checkpoint('save-and-fresh-offline-reopen', 'started');
  const savedDocument = await document(), savedPath = await download('#bw-save-file', 'g7-automation.mcad');
  assert.deepEqual(JSON.parse(await readFile(savedPath, 'utf8')), savedDocument);
  await context.close(); context = null;
  state = await open(savedPath, 32); assert.deepEqual(state.document, savedDocument); assert.deepEqual(createStudioBom(state.document), bom);
  const original = linkedGeometry(state, 4); const edited = linkedGeometry(await parameter('mount_hole_radius', 3.75), 3.75);
  await page.locator('#bw-bom-open').click(); await page.waitForFunction(() => document.querySelector('#bw-bom-summary')?.dataset.quantity === '18');
  assert.equal(await page.locator('#bw-bom-diagnostics').textContent(), ''); await page.locator('#bw-bom-close').click();
  report.checks.freshOfflineReopen = { savedPath, canonicalEquality: true, oldContextClosed: true, noRuntimeCacheReused: true, bomEquality: true, original, sourceEditedAfterReopen: edited };
  await screenshot('g7-reopened-source-edit.png');
  await checkpoint('save-and-fresh-offline-reopen', 'completed');
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), phase: report.currentPhase, stack: error.stack };
  if (page) {
    const live = await page.evaluate(() => {
      const s = window.__bwStudio; if (!s) return null;
      return { projectId: s.projectId(), revision: s.documentRevision(), applied: s.appliedRevision(),
        generation: s.kernelGeneration(), restarts: s.kernelRestartCount(), active: s.kernelWorkerActive(),
        hash: s.canonicalHash(), mode: s.mode().kind, diagnostics: s.kernelDiagnosticsForTest?.() || null,
        errors: s.errors(), message: document.getElementById('bw-studio-msg')?.textContent || '',
        commandError: document.getElementById('bw-v5-command-error')?.textContent || '',
        document: s.docJson(), bodies: s.bodyResults().map((body) => ({ bodyId: body.bodyId, sourceBodyId: body.sourceBodyId,
          occurrenceInstance: body.occurrenceInstance, error: body.error, lastValid: body.lastValid, geometry: body.geometry })) };
    }).catch(() => null);
    if (live) {
      const path = resolve(artifacts, 'g7-failure-document.mcad');
      await writeFile(path, live.document + '\n');
      report.failure.live = { ...live, document: { path, bytes: (await readFile(path)).length, sha256: digest(await readFile(path)) } };
    }
    await screenshot('g7-failure.png').catch(() => {});
  }
}
finally { report.completedAt = new Date().toISOString(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); await context?.close(); await browser?.close(); }
console.log(JSON.stringify({ ok: report.ok, output, stages: report.stages.map((stage) => stage.id), checks: Object.keys(report.checks), failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
