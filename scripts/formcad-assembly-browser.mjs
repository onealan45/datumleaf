import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i];
  if (!['--executable', '--channel', '--report', '--html', '--gpu', '--case'].includes(key) || !process.argv[i + 1]) {
    throw new Error('Usage: node scripts/formcad-assembly-browser.mjs [--executable PATH | --channel chrome|msedge] [--gpu hardware|software] [--report PATH] [--html PATH] [--case all|boxes|diverse|equipment|boxes-1x10000]');
  }
  options[key.slice(2)] = process.argv[i + 1];
}
assert(!(options.executable && options.channel), 'Select executable or channel.');
const gpu = options.gpu || 'software';
assert(['hardware', 'software'].includes(gpu));
const caseFilter = options.case || 'all';
assert(['all', 'boxes', 'diverse', 'equipment', 'boxes-1x10000'].includes(caseFilter));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report || 'reports/formcad-browser-scale/results.json');
const artifactRoot = dirname(reportPath);
await mkdir(artifactRoot, { recursive: true });
const html = await readFile(htmlPath);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const args = ['--disable-dev-shm-usage'];
if (gpu === 'software') args.push('--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader');
if (process.platform === 'linux') args.push('--no-sandbox');
const report = {
  schema: 'formcad.assembly-browser/v1', ok: false, timestamp: new Date().toISOString(),
  environment: { platform: process.platform, architecture: process.arch, requestedGpuMode: gpu, args, protocol: 'file:', freshContextPerCase: true, offline: true, viewport: { width: 1920, height: 1080 } },
  html: { path: htmlPath, bytes: html.length, sha256: sha256(html) },
  cases: [], pageErrors: [], consoleErrors: [], httpRequests: [],
  limitations: [
    'The 10,000-instance cases are synthetic rectangular solids, not 10,000 independently detailed machine parts.',
    'FPS uses completed application render submissions during real pointer orbit; it is not an idle requestAnimationFrame frequency or GPU timestamp measurement.',
    'Software interaction can use bounds LOD; the report records its actual state and triangle count separately.',
    'Memory is sampled main-thread JS heap plus explicit geometry/instance buffers; it excludes worker WASM heap and is not whole-machine peak RAM.',
    'A functional pass does not establish a hardware-independent frame-rate target, Windows certification, or complete T01-T16 acceptance.',
  ],
};
const cases = [
  { id: 'boxes-1x10000', group: 'boxes', path: 'tests/formcad-scale-1x10000.partmode.json', bodies: 10000, definitions: 1, geometry: 'synthetic boxes, one unique source mesh' },
  { id: 'boxes-100x10000', group: 'boxes', path: 'tests/formcad-scale-100x10000.partmode.json', bodies: 10000, definitions: 100, geometry: 'synthetic boxes, 100 distinct extrusion heights' },
  { id: 'boxes-1000x10000', group: 'diverse', path: 'tests/formcad-scale-1000x10000.partmode.json', bodies: 10000, definitions: 1000, geometry: 'synthetic boxes, 1,000 distinct extrusion heights' },
  { id: 'automation-cell', group: 'equipment', path: 'examples/automation-cell.mcad', bodies: 57, definitions: 17, geometry: 'locally authored equipment, slots/holes/cylinders/fasteners' },
  { id: 'process-equipment', group: 'equipment', path: 'examples/process-equipment.mcad', bodies: 129, definitions: 25, geometry: 'locally authored hollow process chambers and equipment' },
].filter((entry) => caseFilter === 'all' || entry.group === caseFilter || entry.id === caseFilter);

let browser;
let activePage;
let activeCase;
const saveReport = async () => writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const rootOccurrence = (project, index) => project.assemblyDefinitions.find((entry) => entry.id === project.rootDocument.assemblyId).occurrences[index];
const percentile = (values, percent) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.max(0, Math.ceil(sorted.length * percent) - 1)] : null;
};
const step = async (name) => {
  activeCase.step = name;
  console.log(JSON.stringify({ case: activeCase.id, step: name }));
  await saveReport();
};

async function screenshot(page, name) {
  const path = resolve(artifactRoot, name + '.png');
  await page.screenshot({ path, fullPage: false, timeout: 60000 });
  return path;
}

async function settled(page, expectedProjectId, previousRevision = -1) {
  await page.waitForFunction(({ projectId, revision }) => {
    const studio = window.__bwStudio;
    return studio?.projectId() === projectId && studio.mode().kind === 'idle' &&
      studio.appliedRevision() === studio.documentRevision() && studio.appliedRevision() > revision &&
      studio.renderBodyCount() > 0;
  }, { projectId: expectedProjectId, revision: previousRevision }, { timeout: 240000 });
}

async function state(page) {
  return page.evaluate(() => {
    const studio = window.__bwStudio;
    const bodies = studio.bodyResults();
    const geometryErrors = bodies.filter((body) => body.error || body.lastValid || !body.geometry?.valid || !body.geometry?.brepValid || body.geometry?.solidCount !== 1 || !(body.geometry?.volume > 0));
    return {
      projectId: studio.projectId(), revision: studio.appliedRevision(), bodyCount: bodies.length,
      exactValidBodies: bodies.length - geometryErrors.length,
      geometryErrors: geometryErrors.map((body) => ({ bodyId: body.bodyId, error: body.error, lastValid: body.lastValid, geometry: body.geometry })),
      errors: studio.errors(), visibleBodies: studio.visibleBodyIds().length,
      triangles: studio.triCount(), sourceGeometryCount: studio.renderGeometryCount(),
      geometryBufferBytes: studio.renderBufferBytes(), instancing: studio.sceneInstancingState(),
      resolution: studio.renderResolutionState(), interactiveTriangles: studio.sceneInteractiveTriangleCount(),
      selectedBodyId: studio.selectedBodyId(), selectedOccurrenceId: studio.selectedOccurrenceId(),
      cameraDirection: studio.cameraDir(),
    };
  });
}

async function memory(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((entry) => [entry.name, entry.value]));
  const dom = await cdp.send('Memory.getDOMCounters');
  await cdp.detach();
  return { mainThreadJsHeapUsedBytes: metrics.JSHeapUsedSize, mainThreadJsHeapTotalBytes: metrics.JSHeapTotalSize, documents: dom.documents, nodes: dom.nodes, listeners: dom.jsEventListeners, measuredAt: 'after case interaction; no forced GC; not peak process memory' };
}

async function orbitMeasure(page) {
  // Start away from the polar singularity. A closed pointer path can return
  // to the same direction after rotating, so endpoint equality is not a
  // valid no-motion oracle; measure changes on completed rendered frames.
  await page.locator('[data-view="iso"]:visible').click();
  await page.locator('[data-nav-mode="orbit"]:visible').click();
  const canvas = page.locator('#bw-studio > canvas').first();
  const box = await canvas.boundingBox();
  assert(box && box.width > 0 && box.height > 0, 'Visible CAD canvas is required.');
  const center = { x: box.x + box.width * 0.57, y: box.y + box.height * 0.53 };
  const pointerTargetIsCanvas = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y) === document.querySelector('#bw-studio > canvas'), center);
  assert(pointerTargetIsCanvas, 'The orbit start point is covered by another element.');
  await page.mouse.move(center.x, center.y);
  await page.mouse.down({ button: 'left' });
  const start = await page.evaluate(() => {
    const start = { time: performance.now(), serial: window.__bwStudio.sceneInstancingState().renderSerial, direction: window.__bwStudio.cameraDir() };
    const probe = window.__formcadRenderProbe = { active: true, lastTime: null, lastSerial: start.serial, intervals: [], coalescedObservations: 0, maxDirectionDisplacement: 0, directionSamples: [] };
    const observe = (time) => {
      if (!probe.active) return;
      const serial = window.__bwStudio.sceneInstancingState().renderSerial;
      if (serial !== probe.lastSerial) {
        if (probe.lastTime !== null) probe.intervals.push(time - probe.lastTime);
        if (serial - probe.lastSerial > 1) probe.coalescedObservations++;
        const direction = window.__bwStudio.cameraDir();
        probe.maxDirectionDisplacement = Math.max(probe.maxDirectionDisplacement, Math.hypot(...direction.map((value, index) => value - start.direction[index])));
        probe.directionSamples.push({ elapsedMs: time - start.time, serial, direction });
        probe.lastTime = time; probe.lastSerial = serial;
      }
      requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
    return start;
  });
  const deadline = performance.now() + 4000;
  let inputMoves = 0;
  while (performance.now() < deadline) {
    inputMoves++;
    const phase = inputMoves * 0.13;
    await page.mouse.move(center.x + Math.sin(phase) * 100, center.y + Math.cos(phase) * 55);
    await sleep(12);
  }
  const end = await page.evaluate(() => {
    window.__formcadRenderProbe.active = false;
    return { time: performance.now(), serial: window.__bwStudio.sceneInstancingState().renderSerial, direction: window.__bwStudio.cameraDir(), instancing: window.__bwStudio.sceneInstancingState(), resolution: window.__bwStudio.renderResolutionState(), interactiveTriangles: window.__bwStudio.sceneInteractiveTriangleCount(), completionIntervalsMs: window.__formcadRenderProbe.intervals, coalescedRenderObservations: window.__formcadRenderProbe.coalescedObservations, maxDirectionDisplacement: window.__formcadRenderProbe.maxDirectionDisplacement, directionSamples: window.__formcadRenderProbe.directionSamples };
  });
  await page.mouse.up({ button: 'left' });
  const elapsedMs = end.time - start.time;
  const frames = end.serial - start.serial;
  activeCase.orbitEvidence = { start, end, inputMoves, pointerTargetIsCanvas, endpointDirectionDisplacement: Math.hypot(...end.direction.map((value, index) => value - start.direction[index])) };
  await saveReport();
  assert(frames > 0, 'The renderer did not submit frames during orbit.');
  assert(end.maxDirectionDisplacement > 1e-4, 'Pointer orbit did not change camera orientation on any observed rendered frame.');
  const p95ObservedRenderIntervalMs = percentile(end.completionIntervalsMs, 0.95);
  return { input: 'Playwright real pointer drag from the UI-selected isometric view', durationMs: elapsedMs, pointerMoves: inputMoves, completedSceneRenders: frames, averageSubmittedRenderFps: frames * 1000 / elapsedMs, p95ObservedRenderIntervalMs, renderIntervalTargetMs: 33.3, observedRenderIntervalTargetMet: end.coalescedRenderObservations === 0 && p95ObservedRenderIntervalMs !== null && p95ObservedRenderIntervalMs <= 33.3, measurement: 'rAF observes changes in completed application renderSerial; unchanged rAF callbacks are excluded', duringGesture: end, gpuTimingMeasured: false };
}

try {
  browser = await chromium.launch({ headless: true, args, ...(options.channel ? { channel: options.channel } : { executablePath: options.executable || process.env.FORMCAD_CHROMIUM || '/tmp/chromium' }) });
  report.environment.browser = browser.version();
  for (const entry of cases) {
    console.log(JSON.stringify({ status: 'starting', case: entry.id }));
    activeCase = { id: entry.id, geometry: entry.geometry, status: 'running', screenshots: [] };
    report.cases.push(activeCase);
    const fixturePath = resolve(root, entry.path);
    const bytes = await readFile(fixturePath);
    const project = JSON.parse(bytes.toString('utf8'));
    activeCase.fixture = { path: entry.path, sha256: sha256(bytes), bytes: bytes.length, definitions: project.partDefinitions.length, expectedBodies: entry.bodies };
    assert.equal(project.partDefinitions.length, entry.definitions);
    const context = await browser.newContext({ viewport: report.environment.viewport, offline: true, acceptDownloads: true });
    context.on('request', (request) => { if (/^https?:/i.test(request.url())) report.httpRequests.push(request.url()); });
    const page = activePage = await context.newPage();
    page.setDefaultTimeout(60000);
    page.on('pageerror', (error) => report.pageErrors.push({ case: entry.id, message: String(error) }));
    page.on('console', (message) => { if (message.type() === 'error') report.consoleErrors.push({ case: entry.id, message: message.text() }); });
    page.on('dialog', async (dialog) => { report.pageErrors.push({ case: entry.id, message: 'Unexpected ' + dialog.type() + ': ' + dialog.message() }); await dialog.dismiss(); });
    const start = performance.now();
    await step('startup');
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle', null, { timeout: 120000 });
    assert.equal(await page.evaluate(() => window.__FORMCAD_OFFLINE__), true);
    assert.equal(new URL(page.url()).protocol, 'file:');
    activeCase.startupMs = performance.now() - start;
    activeCase.webgl = await page.evaluate(() => {
      const canvas = document.querySelector('#bw-studio > canvas');
      const gl = canvas?.getContext('webgl2') || canvas?.getContext('webgl');
      if (!gl) return null;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      return { renderer, vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR), version: gl.getParameter(gl.VERSION), shadingLanguage: gl.getParameter(gl.SHADING_LANGUAGE_VERSION), softwareDetected: /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer), unmaskedInfoAvailable: Boolean(ext), userAgent: navigator.userAgent };
    });
    assert(activeCase.webgl, 'The CAD canvas did not expose an active WebGL context.');
    activeCase.hardwareRenderingObserved = activeCase.webgl.unmaskedInfoAvailable && !activeCase.webgl.softwareDetected;
    const loadStart = performance.now();
    await step('open-exact-rebuild');
    await page.locator('#bw-open-file').setInputFiles(fixturePath);
    await settled(page, project.projectId);
    await page.waitForFunction(() => window.__bwStudio.sceneInstancingState().renderedTriangles > 0);
    activeCase.openAndExactRebuildMs = performance.now() - loadStart;
    activeCase.coldStartTotalMs = activeCase.startupMs + activeCase.openAndExactRebuildMs;
    activeCase.coldOpenTargetMs = 60000;
    activeCase.coldOpenTargetMet = activeCase.coldStartTotalMs <= activeCase.coldOpenTargetMs;
    await step('inspect-loaded-geometry');
    activeCase.initial = await state(page);
    assert.deepEqual(activeCase.initial.errors, []);
    assert.deepEqual(activeCase.initial.geometryErrors, []);
    assert.equal(activeCase.initial.bodyCount, entry.bodies);
    assert.equal(activeCase.initial.visibleBodies, entry.bodies);
    assert.equal(activeCase.initial.sourceGeometryCount, entry.definitions);
    if (entry.group !== 'equipment') {
      assert.equal(activeCase.initial.instancing.instances, entry.bodies, 'All synthetic repeated bodies must use instancing.');
      // The source mesh and partGroup use CAD coordinates. The worker wire
      // transform is scene-space; the UI boundary must convert it back before
      // applying the CAD-to-scene parent rotation. Asymmetric Y placement
      // catches a visually plausible but incorrect double rotation.
      const probes = [0, Math.floor(entry.bodies / 2) + 50, entry.bodies - 1].map((index) => rootOccurrence(project, index));
      activeCase.cadPlacementChecks = await page.evaluate((expected) => {
        const s = window.__bwStudio;
        const results = s.bodyResults();
        return expected.map((occurrence) => {
          const result = results.find((body) => body.occurrenceInstance?.sourceOccurrenceId === occurrence.id);
          return { occurrenceId: occurrence.id, bodyId: result?.bodyId, expectedMatrix: occurrence.baseTransform, actualMatrix: result ? s.bodyDisplayState(result.bodyId)?.matrix : null };
        });
      }, probes);
      for (const check of activeCase.cadPlacementChecks) {
        assert(check.actualMatrix, 'Missing visible occurrence transform.');
        check.maximumElementError = Math.max(...check.actualMatrix.map((value, index) => Math.abs(value - check.expectedMatrix[index])));
        assert(check.maximumElementError < 1e-9, 'CAD occurrence placement was transformed into scene space twice: ' + check.occurrenceId);
      }
    }

    await step('fit-and-tree-selection');
    await page.locator('[data-workspace="view"]').click();
    await page.locator('[data-view="fit"]:visible').click();
    await page.waitForFunction(() => { const r = window.__bwStudio.renderResolutionState(); return r.currentPixelRatio === r.fullPixelRatio; });
    activeCase.screenshots.push(await screenshot(page, entry.id + '-fit'));
    const rootAssembly = project.assemblyDefinitions.find((assembly) => assembly.id === project.rootDocument.assemblyId);
    const selected = rootAssembly.occurrences[0].id;
    const row = page.locator('[data-occurrence-id]').filter({ has: page.locator('[data-occurrence-action="select"]') }).first();
    assert.equal(await row.getAttribute('data-occurrence-id'), selected);
    await row.locator('[data-occurrence-action="select"]').click();
    assert.equal(await page.evaluate(() => window.__bwStudio.selectedOccurrenceId()), selected);
    activeCase.treeSelection = { occurrenceId: selected, confirmed: true };
    const selectionSamples = [];
    for (let index = 0; index < 5; index++) {
      const occurrence = rootAssembly.occurrences[index % rootAssembly.occurrences.length];
      const beforeSerial = await page.evaluate(() => window.__bwStudio.sceneInstancingState().renderSerial);
      const begin = performance.now();
      await page.locator('[data-occurrence-id="' + occurrence.id + '"] [data-occurrence-action="select"]').click();
      await page.waitForFunction(({ id, serial }) => window.__bwStudio.selectedOccurrenceId() === id && window.__bwStudio.sceneInstancingState().renderSerial > serial, { id: occurrence.id, serial: beforeSerial });
      selectionSamples.push({ occurrenceId: occurrence.id, elapsedMs: performance.now() - begin });
    }
    activeCase.selectionLatency = { samples: selectionSamples, p95Ms: percentile(selectionSamples.map((sample) => sample.elapsedMs), 0.95), targetMs: 150, measurement: '5 real tree clicks to observed render completion, including automation transport/scroll overhead; nearest-rank p95' };
    activeCase.selectionLatency.observedTargetMet = activeCase.selectionLatency.p95Ms <= activeCase.selectionLatency.targetMs;
    const affected = await page.evaluate((id) => window.__bwStudio.bodyResults().filter((body) => body.occurrenceInstance?.occurrencePath?.[0] === id).length, selected);
    assert(affected > 0);
    let revision = await page.evaluate(() => window.__bwStudio.appliedRevision());
    const hideStart = performance.now();
    await step('hide-occurrence');
    await row.locator('[data-occurrence-action="visibility"]').click();
    await settled(page, project.projectId, revision);
    await page.waitForFunction((count) => window.__bwStudio.visibleBodyIds().length === count, entry.bodies - affected);
    activeCase.hide = { affectedBodies: affected, visibleBodies: await page.evaluate(() => window.__bwStudio.visibleBodyIds().length), elapsedMs: performance.now() - hideStart };
    revision = await page.evaluate(() => window.__bwStudio.appliedRevision());
    await step('restore-occurrence');
    await row.locator('[data-occurrence-action="visibility"]').click();
    await settled(page, project.projectId, revision);
    await page.waitForFunction((count) => window.__bwStudio.visibleBodyIds().length === count, entry.bodies);
    activeCase.show = { visibleBodies: await page.evaluate(() => window.__bwStudio.visibleBodyIds().length), confirmed: true };

    if (entry.group !== 'equipment') {
      await step('viewport-pick');
      await page.locator('[data-view="top"]:visible').click();
      await page.locator('#bw-selection-filter').selectOption('body');
      const target = await page.evaluate(() => {
        const s = window.__bwStudio;
        const ids = s.bodyIds();
        const bodyId = ids[Math.min(ids.length - 1, Math.floor(ids.length / 2) + 50)];
        return { bodyId, ndc: s.ndcOfBodyCenter(bodyId) };
      });
      assert(target.ndc && target.ndc.every((value) => Math.abs(value) < 1));
      const canvas = await page.locator('#bw-studio > canvas').first().boundingBox();
      await page.mouse.click(canvas.x + (target.ndc[0] + 1) * canvas.width / 2, canvas.y + (1 - target.ndc[1]) * canvas.height / 2);
      await page.waitForFunction((id) => window.__bwStudio.selectedBodyId() === id, target.bodyId);
      activeCase.viewportPick = { ...target, confirmed: true, method: 'real pointer hit on exact proxy mesh' };
    }
    await step('orbit-measure');
    activeCase.orbit = await orbitMeasure(page);
    await step('presentation-and-memory');
    await page.locator('[data-view="fit"]:visible').click();
    await page.waitForFunction(() => { const r = window.__bwStudio.renderResolutionState(); return r.currentPixelRatio === r.fullPixelRatio; });
    activeCase.presentation = await page.evaluate(() => window.__bwStudio.framePresentationForTest());
    assert(activeCase.presentation.modelPixelCount > 100, 'The canvas is unexpectedly empty.');
    activeCase.final = await state(page);
    assert.equal(activeCase.final.visibleBodies, entry.bodies);
    assert.deepEqual(activeCase.final.geometryErrors, []);
    activeCase.memory = await memory(page);
    activeCase.screenshots.push(await screenshot(page, entry.id + '-orbited'));
    activeCase.status = 'passed';
    console.log(JSON.stringify({ status: 'passed', case: entry.id, bodies: entry.bodies, renderer: activeCase.webgl.renderer, openMs: activeCase.openAndExactRebuildMs, fps: activeCase.orbit.averageSubmittedRenderFps, lod: activeCase.orbit.duringGesture.resolution.interactionLodActive, heapBytes: activeCase.memory.mainThreadJsHeapUsedBytes }));
    await saveReport();
    await context.close();
    activePage = null;
  }
  assert.deepEqual(report.httpRequests, [], 'The offline artifact attempted HTTP(S) resources.');
  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(report.consoleErrors, []);
  report.coldOpenTargetMet = report.cases.every((entry) => entry.coldOpenTargetMet);
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack, case: activeCase?.id };
  if (activeCase) activeCase.status = 'failed';
  if (activePage) {
    report.failure.live = await activePage.evaluate(() => ({ mode: window.__bwStudio?.mode(), message: document.getElementById('bw-studio-msg')?.textContent, projectId: window.__bwStudio?.projectId(), renderedBodies: window.__bwStudio?.renderBodyCount(), instancing: window.__bwStudio?.sceneInstancingState() })).catch(() => null);
    const shot = await screenshot(activePage, 'failure-' + (activeCase?.id || 'startup')).catch(() => null);
    if (shot) report.failure.screenshot = shot;
  }
} finally {
  await browser?.close();
  await saveReport();
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, cases: report.cases.map((entry) => ({ id: entry.id, status: entry.status })), failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
