import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { cpus, totalmem, freemem, platform, arch, release } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { createRepresentativeScaleProject, REPRESENTATIVE_SCALE_CASES } from '../tests/fixtures/representative-scale.mjs';
import { representativeScaleVerifiers, representativeScaleEvidenceErrors, representativeMemoryAssessment } from './representative-scale-report.mjs';
import { measurementDeadline } from './measurement-deadline.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  if (!['--executable', '--channel', '--html', '--report', '--mode', '--case', '--gpu', '--headless', '--cycles', '--duration-minutes', '--memory-budget-mib', '--load-timeout-ms'].includes(process.argv[index]) || !process.argv[index + 1]) throw new Error('Usage: node scripts/formcad-representative-browser.mjs --mode baseline|full [--case all|equipment-10x100|equipment-100x1000|equipment-100x10000|equipment-1000x10000] [--executable PATH | --channel chrome|msedge] [--gpu auto|software] [--headless true|false] [--cycles N] [--duration-minutes N] [--memory-budget-mib N] [--load-timeout-ms N] [--html PATH] [--report PATH]');
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const mode = options.mode || 'baseline';
assert(['baseline', 'full'].includes(mode));
const gpu = options.gpu || 'auto';
assert(['auto', 'software'].includes(gpu));
assert(!options.headless || ['true', 'false'].includes(options.headless));
const cycles = Number(options.cycles ?? (mode === 'full' ? 20 : 1));
const durationMinutes = Number(options['duration-minutes'] ?? (mode === 'full' ? 30 : 0.1));
const memoryBudgetBytes = Number(options['memory-budget-mib'] ?? Math.floor(Math.min(8192, totalmem() / 1024 ** 2 * 0.65, freemem() / 1024 ** 2 * 0.7))) * 1024 ** 2;
const loadTimeout = Number(options['load-timeout-ms'] ?? 300_000);
assert(Number.isInteger(cycles) && cycles >= 0 && cycles <= 100);
assert(Number.isFinite(durationMinutes) && durationMinutes >= 0 && durationMinutes <= 180);
assert(Number.isFinite(memoryBudgetBytes) && memoryBudgetBytes >= 256 * 1024 ** 2);
assert(Number.isInteger(loadTimeout) && loadTimeout >= 10_000 && loadTimeout <= 900_000);
const chosen = options.case || (mode === 'full' ? 'all' : 'equipment-10x100');
const cases = REPRESENTATIVE_SCALE_CASES.filter((entry) => chosen === 'all' ? entry.required : entry.id === chosen);
assert(cases.length > 0);
if (mode === 'full') assert(chosen === 'all' && cycles >= 20 && durationMinutes >= 30, 'Full evidence requires all reference cases, 20 cycles, and a 30-minute soak.');
const stressCase = mode === 'full' ? 'equipment-1000x10000' : cases.at(-1).id;
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report || 'reports/representative-scale/' + mode + '.json');
const artifacts = dirname(reportPath);
await mkdir(artifacts, { recursive: true });
const digest = (value) => createHash('sha256').update(value).digest('hex');
const html = await readFile(htmlPath);
const browserExecutable = options.executable || options.channel || process.env.FORMCAD_CHROMIUM || '/tmp/chromium';
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const args = ['--disable-dev-shm-usage'];
if (gpu === 'software') args.push('--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader');
if (platform() === 'linux') args.push('--no-sandbox');
const runFile = promisify(execFile);
const pause = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));
const percentile = (values, fraction) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] : null; };
const report = {
  schema: 'datumleaf.representative-scale/v1', mode, ok: false, status: 'running', startedAt: new Date().toISOString(),
  html: { path: relative(root, htmlPath).replaceAll('\\', '/'), bytes: html.length, sha256: digest(html) },
  verifiers: await representativeScaleVerifiers(root),
  environment: { node: process.version, platform: platform(), architecture: arch(), osRelease: release(), browserExecutable, browserChannel,
    protocol: 'file:', offline: true, freshContextPerCase: true, freshBrowserPerCase: true, viewport: { width: 1920, height: 1080 }, requestedGpuMode: gpu, headless: options.headless !== 'false', args, hardware: { cpuModel: cpus()[0]?.model || 'unavailable', logicalCpus: cpus().length, totalMemoryBytes: totalmem(), initialFreeMemoryBytes: freemem() } },
  coldTimingDefinition: 'Fresh browser launch + HTML navigation/initial app boot + file input/open/exact rebuild/first full-resolution rendered frame. Fixture generation and measurement-only hardware/memory probes are excluded.',
  settings: { cycles, durationMinutes, memoryBudgetBytes, loadTimeoutMs: loadTimeout, stressCase },
  acceptance: { performanceTargetsConfirmed: false, certified: false, proposal: { coldMs: 60000, selectionP95Ms: 150, observedRenderIntervalP95Ms: 33.3 }, meaning: 'Functional correctness and complete measurements; proposed thresholds require hardware baseline review.' },
  memoryScope: { node: 'automation process RSS/heap, separate from the CAD browser', browser: 'current Chromium browser process tree, summed private bytes and working sets; working sets may count shared pages more than once', page: 'main-thread V8 heap at settled checkpoints, including every open and clear; independent browser process sampling every 5 seconds throughout', wasm: 'included in containing process private memory; not separately attributed', excluded: ['GPU VRAM', 'other user browser instances'], peak: 'sampled high-water values, not an allocation-traced absolute peak' },
  limitations: ['Locally authored nominal equipment, not vendor-certified manufacturing models.', 'All occurrences are fixed; this does not measure a 10,000-body coupled mate solve.', 'Rendered frame intervals observe completed renderSerial submissions, not GPU completion timestamps.', 'Open/clear cycles preserve the product undo semantics. Retained memory requires baseline review.'],
  cases: [], pageErrors: [], consoleErrors: [], httpRequests: [], crashes: [],
};
let browser;
let browserCdp;
let activePage;
let activeCase;
let closing = false;
let fatalReject;
let fatalPromise;
let saving = Promise.resolve();
const save = () => { const bytes = JSON.stringify(report, null, 2) + '\n'; saving = saving.then(() => writeFile(reportPath, bytes)); return saving; };
const step = async (name) => { activeCase.step = name; console.log(JSON.stringify({ case: activeCase.id, step: name, at: new Date().toISOString() })); await save(); };
const guard = (promise) => Promise.race([promise, fatalPromise]);
function fatal(error) { if (!report.failure) { report.failure = { case: activeCase?.id, message: String(error) }; save().catch(() => {}); fatalReject(error); } }

async function windowsHardware() {
  const command = '$cpu=@(Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors);$gpu=@(Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,AdapterRAM);$os=Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber,TotalVisibleMemorySize;@{cpu=$cpu;gpuAdapters=$gpu;os=$os}|ConvertTo-Json -Depth 5 -Compress';
  const { stdout } = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { timeout: 15000 });
  return JSON.parse(stdout.trim());
}
async function processMemory(attempt = 0) {
  const { processInfo } = await measurementDeadline(browserCdp.send('SystemInfo.getProcessInfo'), 5000, 'Browser process list');
  const ids = processInfo.map((entry) => Number(entry.id)).filter((id) => Number.isInteger(id) && id > 0);
  let processes = [];
  if (platform() === 'win32') {
    const command = '$rows=@(Get-Process -Id ' + ids.join(',') + ' -ErrorAction SilentlyContinue | Select-Object Id,@{n="privateBytes";e={$_.PrivateMemorySize64}},@{n="workingSetBytes";e={$_.WorkingSet64}}); ConvertTo-Json -InputObject $rows -Compress; exit 0';
    const { stdout } = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { timeout: 10000 });
    const decoded = JSON.parse(stdout.trim() || '[]');
    processes = (Array.isArray(decoded) ? decoded : [decoded]).map((entry) => ({ id: entry.Id, type: processInfo.find((item) => Number(item.id) === entry.Id)?.type || 'unknown', privateBytes: entry.privateBytes, workingSetBytes: entry.workingSetBytes }));
  } else {
    for (const entry of processInfo) {
      try { const content = await readFile('/proc/' + Number(entry.id) + '/smaps_rollup', 'utf8'); const kb = (key) => Number(content.match(new RegExp('^' + key + ':\\s+(\\d+)', 'm'))?.[1] || 0); processes.push({ id: Number(entry.id), type: entry.type, privateBytes: (kb('Private_Clean') + kb('Private_Dirty')) * 1024, workingSetBytes: kb('Rss') * 1024 }); }
      catch (error) { processes.push({ id: Number(entry.id), type: entry.type, error: String(error) }); }
    }
  }
  // A process can exit between CDP enumeration and the OS query. Require a
  // measurement for every process that is still live; never silently omit it.
  const current = await measurementDeadline(browserCdp.send('SystemInfo.getProcessInfo'), 5000, 'Live browser process list');
  const liveIds = current.processInfo.map(entry => Number(entry.id));
  const missingPids = liveIds.filter(id => !processes.some(entry => entry.id === id && !entry.error));
  if (missingPids.length && attempt === 0) return processMemory(1);
  assert.equal(missingPids.length, 0, 'A live browser process has no measured memory row.');
  assert(processes.some((entry) => entry.type === 'browser' && entry.privateBytes > 0) && processes.some((entry) => entry.type === 'renderer' && entry.privateBytes > 0), 'Memory sample lost the browser or every renderer process.');
  processes = processes.filter(entry => !entry.error);
  return { processes, missingPids, privateBytes: processes.reduce((sum, entry) => sum + entry.privateBytes, 0), workingSetBytes: processes.reduce((sum, entry) => sum + entry.workingSetBytes, 0) };
}

async function processSample(label) {
  const browserProcesses = await processMemory();
  // Keep process measurements even when the page cannot answer. Checking the
  // browser budget must not depend on a responsive renderer or CDP attachment.
  const sample = { elapsedMs: performance.now() - activeCase.started, label, node: process.memoryUsage(),
    pageHeap: null, browserProcesses, application: null, freeHostMemoryBytes: freemem() };
  activeCase.memory.samples.push(sample);
  if (browserProcesses.privateBytes > memoryBudgetBytes) { activeCase.memory.budgetExceeded = true; fatal(new Error('Browser private memory exceeded the configured ' + memoryBudgetBytes + '-byte budget.')); }
  return sample;
}
async function memorySnapshot(page, label) {
  const sample = await processSample(label);
  try {
    const cdp = await measurementDeadline(page.context().newCDPSession(page), 5000, 'Memory CDP session');
    try { const result = await measurementDeadline(cdp.send('Runtime.getHeapUsage'), 5000, 'Renderer heap'); sample.pageHeap = { usedBytes: result.usedSize, totalBytes: result.totalSize, backingStorageBytes: result.backingStorageSize ?? null }; }
    finally { await measurementDeadline(cdp.detach(), 5000, 'Memory CDP detach').catch(() => {}); }
    sample.application = await measurementDeadline(page.evaluate(() => { const studio = window.__bwStudio; return studio ? { projectId: studio.projectId(), documentRevision: studio.documentRevision(), appliedRevision: studio.appliedRevision(), renderedBodies: studio.renderBodyCount(), kernelGeneration: studio.kernelGeneration(), kernelRestartCount: studio.kernelRestartCount(), kernelActive: studio.kernelWorkerActive(), operation: document.getElementById('bw-kernel-operation-status')?.textContent, message: document.getElementById('bw-studio-msg')?.textContent } : null; }), 5000, 'Application state');
  } catch (error) { sample.pageMeasurementError = String(error); throw error; }
  finally { if (sample.pageMeasurementError) await save(); }
  return sample;
}
function memoryMonitor() {
  let stopped = false;
  let pending = null;
  const timer = setInterval(() => {
    if (stopped || pending) return;
    const stepName = activeCase.step;
    // A timer can land in the middle of a synchronous import or forced GC.
    // The OS budget must remain observable independently of the page thread.
    pending = processSample(stepName).then(() => {
      if (activeCase.memory.samples.length % 6 === 0) return save();
    }).catch(error => {
      // One missing measurement already invalidates the entire run.
      clearInterval(timer);
      activeCase.memory.samplingErrors.push(String(error));
      fatal(new Error(stepName + ': ' + error.message, { cause: error }));
    }).finally(() => { pending = null; });
  }, 5000);
  return async () => { stopped = true; clearInterval(timer); if (pending) await measurementDeadline(pending, 30_000, 'Memory monitor shutdown').catch(error => { activeCase.memory.samplingErrors.push(String(error)); }); };
}
async function settle(page, projectId, previous = -1, empty = false) {
  await guard(page.waitForFunction(({ id, prior, empty }) => {
    const studio = window.__bwStudio;
    const failure = window.__representativeMessages?.find((entry) => entry.projectId === id && entry.revision > prior && /CAD kernel (?:failed|did not respond)|worker stopped/i.test(entry.text));
    if (failure) throw new Error(failure.text);
    return studio?.projectId() === id && studio.mode().kind === 'idle' && studio.documentRevision() > prior && studio.appliedRevision() === studio.documentRevision() && (empty ? studio.renderBodyCount() === 0 : studio.renderBodyCount() > 0);
  }, { id: projectId, prior: previous, empty }, { timeout: loadTimeout }));
}
async function canonicalHash(page) {
  return page.evaluate(async () => { const bytes = new TextEncoder().encode(window.__bwStudio.docJson()); const hash = await crypto.subtle.digest('SHA-256', bytes); return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join(''); });
}
async function inspectGeometry(page, manifest) {
  return page.evaluate((manifest) => {
    const studio = window.__bwStudio; const bodies = studio.bodyResults();
    const expected = new Map(manifest.definitions.map((entry) => [entry.partId, entry]));
    const unique = new Map(); const familyRows = new Map(); const geometryErrors = [];
    let occurrenceFaceCount = 0; let volumeChecks = 0;
    for (const body of bodies) {
      const definition = expected.get(body.occurrenceInstance?.definition?.partId); const geometry = body.geometry;
      const error = body.error || body.lastValid || !geometry?.valid || !geometry?.brepValid || geometry?.solidCount !== 1 || !definition || Math.abs(geometry.volume - definition.expectedVolumeMm3) > Math.max(1e-5, definition.expectedVolumeMm3 * 1e-8);
      if (error) { geometryErrors.push({ bodyId: body.bodyId, error: body.error, lastValid: body.lastValid, geometry, expectedVolume: definition?.expectedVolumeMm3 }); continue; }
      volumeChecks++; occurrenceFaceCount += geometry.faceCount;
      if (!unique.has(definition.partId)) unique.set(definition.partId, geometry.faceCount);
      if (!familyRows.has(definition.family)) familyRows.set(definition.family, { family: definition.family, occurrences: 0, faceCount: 0, definitionIds: new Set() });
      const row = familyRows.get(definition.family); row.occurrences++; row.faceCount += geometry.faceCount; row.definitionIds.add(definition.partId);
    }
    return { bodyCount: bodies.length, exactValidBodies: bodies.length - geometryErrors.length, volumeChecks, uniqueVolumeChecks: unique.size, errors: studio.errors(), geometryErrors, visibleBodies: studio.visibleBodyIds().length, occurrenceFaceCount, uniqueSourceFaceCount: [...unique.values()].reduce((sum, value) => sum + value, 0), families: [...familyRows.values()].map((row) => ({ ...row, definitions: row.definitionIds.size, definitionIds: undefined })), triangles: studio.triCount(), sourceGeometryCount: studio.renderGeometryCount(), geometryBufferBytes: studio.renderBufferBytes(), instancing: studio.sceneInstancingState(), resolution: studio.renderResolutionState() };
  }, manifest);
}
async function selectionMeasure(page, project, manifest, count) {
  await page.locator('[data-workspace="view"]').click();
  await page.locator('[data-view="top"]:visible').click();
  await page.locator('#bw-selection-filter').selectOption('body');
  const rootAssembly = project.assemblyDefinitions.find((entry) => entry.id === project.rootDocument.assemblyId);
  const tree = [];
  for (let index = 0; index < count; index++) {
    const id = rootAssembly.occurrences[index % rootAssembly.occurrences.length].id;
    const locateStart = performance.now();
    await page.locator('#bw-tree-search').fill(id);
    const select = page.locator('[data-occurrence-id="' + id + '"] [data-occurrence-action="select"]');
    await select.scrollIntoViewIfNeeded();
    const locationElapsedMs = performance.now() - locateStart;
    const serial = await page.evaluate(() => window.__bwStudio.sceneInstancingState().renderSerial);
    const begin = performance.now();
    await select.click();
    await page.waitForFunction(({ id, serial }) => window.__bwStudio.selectedOccurrenceId() === id && window.__bwStudio.sceneInstancingState().renderSerial > serial, { id, serial });
    tree.push({ occurrenceId: id, elapsedMs: performance.now() - begin, locationElapsedMs, confirmed: true });
  }
  await page.locator('#bw-tree-search-clear').click();
  const chamberIds = manifest.definitions.filter((entry) => entry.family === 'hollow-chamber').map((entry) => entry.partId);
  const targets = await page.evaluate(({ ids, count }) => window.__bwStudio.bodyResults().filter((body) => ids.includes(body.occurrenceInstance?.definition?.partId)).slice(0, count).map((body) => body.bodyId), { ids: chamberIds, count });
  const viewport = [];
  const canvas = await page.locator('#bw-studio > canvas').first().boundingBox();
  assert(canvas && targets.length > 0);
  for (let index = 0; index < count; index++) {
    const bodyId = targets[index % targets.length];
    const target = await page.evaluate((id) => ({ ndc: window.__bwStudio.ndcOfBodyCenter(id), serial: window.__bwStudio.sceneInstancingState().renderSerial }), bodyId);
    assert(target.ndc && target.ndc.every((value) => Math.abs(value) < 1), 'Target chamber is outside the view.');
    const begin = performance.now();
    await page.mouse.click(canvas.x + (target.ndc[0] + 1) * canvas.width / 2, canvas.y + (1 - target.ndc[1]) * canvas.height / 2);
    await page.waitForFunction(({ id, serial }) => window.__bwStudio.selectedBodyId() === id && window.__bwStudio.sceneInstancingState().renderSerial > serial, { id: bodyId, serial: target.serial });
    viewport.push({ bodyId, elapsedMs: performance.now() - begin, confirmed: true });
  }
  const summarize = (samples) => ({ samples, p95Ms: percentile(samples.map((entry) => entry.elapsedMs), 0.95), proposedTargetMs: 150, proposedTargetMet: percentile(samples.map((entry) => entry.elapsedMs), 0.95) <= 150 });
  return { tree: summarize(tree), viewport: summarize(viewport), measurement: 'Real UI tree clicks and viewport hits to observed completed renderSerial, including automation transport; nearest-rank p95. The same tree targets are found through the visible model-tree search and normal scroll before each timed click; locationElapsedMs records that preparation separately.' };
}

async function orbitMeasure(page, duration = 4000) {
  await page.locator('[data-view="iso"]:visible').click(); await page.locator('[data-nav-mode="orbit"]:visible').click();
  const box = await page.locator('#bw-studio > canvas').first().boundingBox();
  assert(box && box.width > 0 && box.height > 0);
  const point = { x: box.x + box.width * 0.57, y: box.y + box.height * 0.53 };
  assert(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y) === document.querySelector('#bw-studio > canvas'), point));
  await page.mouse.move(point.x, point.y); await page.mouse.down();
  const start = await page.evaluate(() => {
    const initial = { time: performance.now(), serial: window.__bwStudio.sceneInstancingState().renderSerial, direction: window.__bwStudio.cameraDir() };
    const probe = window.__representativeOrbit = { active: true, lastTime: null, lastSerial: initial.serial, intervals: [], coalesced: 0, maxDirectionDisplacement: 0 };
    function observe(time) {
      if (!probe.active) return;
      const serial = window.__bwStudio.sceneInstancingState().renderSerial;
      if (serial !== probe.lastSerial) {
        if (probe.lastTime !== null) probe.intervals.push(time - probe.lastTime);
        if (serial - probe.lastSerial > 1) probe.coalesced++;
        probe.maxDirectionDisplacement = Math.max(probe.maxDirectionDisplacement, Math.hypot(...window.__bwStudio.cameraDir().map((value, index) => value - initial.direction[index])));
        probe.lastTime = time; probe.lastSerial = serial;
      }
      requestAnimationFrame(observe);
    }
    requestAnimationFrame(observe); return initial;
  });
  const deadline = performance.now() + duration;
  let moves = 0;
  while (performance.now() < deadline) { moves++; await guard(page.mouse.move(point.x + Math.sin(moves * 0.13) * 100, point.y + Math.cos(moves * 0.13) * 55)); await pause(12); }
  const end = await page.evaluate(() => { const probe = window.__representativeOrbit; probe.active = false; return { time: performance.now(), visibility: document.visibilityState, focused: document.hasFocus(), serial: window.__bwStudio.sceneInstancingState().renderSerial, ...probe, resolution: window.__bwStudio.renderResolutionState(), instancing: window.__bwStudio.sceneInstancingState(), interactiveTriangles: window.__bwStudio.sceneInteractiveTriangleCount() }; });
  await page.mouse.up();
  assert(end.serial > start.serial && end.maxDirectionDisplacement > 1e-4 && end.intervals.length > 0, 'The pointer gesture did not produce rendered camera motion.');
  const durationMs = end.time - start.time;
  return { input: 'real pointer drag', visibility: end.visibility, focused: end.focused, durationMs, pointerMoves: moves, completedSceneRenders: end.serial - start.serial, averageSubmittedRenderFps: (end.serial - start.serial) * 1000 / durationMs, completionIntervalsMs: end.intervals, p95ObservedRenderIntervalMs: percentile(end.intervals, 0.95), coalescedObservations: end.coalesced, maxDirectionDisplacement: end.maxDirectionDisplacement, proposedTargetMs: 33.3, proposedTargetMet: end.coalesced === 0 && percentile(end.intervals, 0.95) <= 33.3, resolution: end.resolution, instancing: end.instancing, interactiveTriangles: end.interactiveTriangles, gpuCompletionTiming: false };
}

async function capture(page, name) { const path = resolve(artifacts, name + '.png'); await page.screenshot({ path, timeout: 60000 }); return path; }
async function openProject(page, path, project) {
  await guard(measurementDeadline((async () => {
    const revision = await page.evaluate(() => window.__bwStudio.documentRevision());
    await page.locator('#bw-open-file').setInputFiles(path);
    await settle(page, project.projectId, revision);
  })(), loadTimeout, 'Complete project open'));
}
async function soak(page, durationMs) {
  const begin = performance.now(); const samples = [];
  const result = activeCase.soak = { durationMs: 0, activeOrbitMs: 0, trustedPointerEvents: 0, maximumTrustedInputGapMs: 0, samples };
  await page.evaluate(() => { window.__representativeInputs = { pointerEvents: 0, lastTime: performance.now(), maximumGap: 0 }; });
  let activeOrbitMs = 0;
  while (performance.now() - begin < durationMs) {
    // Spend the soak dragging the model rather than repeatedly resetting the view.
    const orbit = await orbitMeasure(page, Math.min(15000, Math.max(3000, durationMs - (performance.now() - begin))));
    activeOrbitMs += orbit.durationMs;
    samples.push({ elapsedMs: performance.now() - begin, ...orbit });
    result.durationMs = performance.now() - begin; result.activeOrbitMs = activeOrbitMs;
    if (samples.length % 4 === 0) {
      await memorySnapshot(page, 'soak-orbit-complete');
      console.log(JSON.stringify({ case: activeCase.id, soakElapsedMs: performance.now() - begin,
        samples: samples.length, activeOrbitMs, visibility: orbit.visibility, focused: orbit.focused,
        p95ObservedRenderIntervalMs: orbit.p95ObservedRenderIntervalMs }));
      await save();
    }
  }
  const input = await page.evaluate(() => window.__representativeInputs);
  Object.assign(result, { durationMs: performance.now() - begin, activeOrbitMs, trustedPointerEvents: input.pointerEvents, maximumTrustedInputGapMs: input.maximumGap });
  if (mode === 'full') {
    assert(result.activeOrbitMs >= result.durationMs * 0.6 && result.trustedPointerEvents >= 600
      && result.maximumTrustedInputGapMs <= 30000, 'Continuous interaction did not meet the full soak requirements.');
  }
  return result;
}
async function openCloseCycles(page, fixturePath, project, expectedHash, count) {
  const samples = [];
  for (let index = 0; index < count; index++) {
    await step('open-close-cycle-' + (index + 1));
    const begin = performance.now(); await openProject(page, fixturePath, project);
    const hash = await canonicalHash(page); assert.equal(hash, expectedHash);
    await memorySnapshot(page, 'cycle-' + (index + 1) + '-open');
    const openBodies = await page.evaluate(() => window.__bwStudio.renderBodyCount());
    const openKernelGeneration = await page.evaluate(() => window.__bwStudio.kernelGeneration());
    const revision = await page.evaluate(() => window.__bwStudio.documentRevision());
    await page.locator('#bw-clear').click(); await page.locator('#bw-clear-confirm').click();
    await settle(page, project.projectId, revision, true);
    const closedBodies = await page.evaluate(() => window.__bwStudio.renderBodyCount());
    const releasedKernel = await guard(page.evaluate(() => window.__bwStudio.kernelMemoryForTest()));
    assert.equal(releasedKernel.retainedShapeEntries, 0, 'UI clear did not release retained source BReps.');
    const closedKernelGeneration = await page.evaluate(() => window.__bwStudio.kernelGeneration());
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.collectGarbage'); await cdp.detach();
    const afterCloseMemory = await memorySnapshot(page, 'cycle-' + (index + 1) + '-after-clear-main-thread-GC');
    samples.push({ index: index + 1, elapsedMs: performance.now() - begin, openBodies, closedBodies, dataPreserved: hash === expectedHash, openKernelGeneration, closedKernelGeneration, releasedKernel, afterCloseMemory });
    activeCase.openCloseCycles.samples = samples; await save();
  }
  const values = samples.map((entry) => entry.afterCloseMemory.browserProcesses.privateBytes);
  return { method: 'file input open; UI Clear with confirmation; same application page; product-managed worker lifecycle', samples, memoryRetention: { assessment: 'measurements-require-baseline-review', firstPrivateBytes: values[0] ?? null, lastPrivateBytes: values.at(-1) ?? null, changeBytes: values.length ? values.at(-1) - values[0] : null, postWarmupValues: values.slice(Math.min(5, Math.floor(values.length / 3))), note: 'Source BRep release is acknowledged before sampling; main-thread GC is requested. Worker generations record product-managed compaction. WASM allocator capacity and the undo snapshot remain in browser process memory.' } };
}

try {
  if (platform() === 'win32') report.environment.hardware.windows = await windowsHardware();
  for (const entry of cases) {
    fatalPromise = new Promise((_, reject) => { fatalReject = reject; }); fatalPromise.catch(() => {});
    activeCase = { id: entry.id, status: 'running', started: performance.now(), memory: { budgetBytes: memoryBudgetBytes, budgetExceeded: false, samples: [], samplingErrors: [] }, screenshots: [] };
    report.cases.push(activeCase);
    await step('generate-rich-equipment-fixture');
    const { project, manifest } = createRepresentativeScaleProject(entry.definitions, entry.occurrences);
    const canonical = JSON.stringify(project); const expectedHash = digest(canonical);
    const fixturePath = resolve(artifacts, entry.id + '.mcad'); const bytes = canonical + '\n';
    await writeFile(fixturePath, bytes);
    activeCase.fixture = { path: relative(root, fixturePath).replaceAll('\\', '/'), sha256: digest(bytes), bytes: Buffer.byteLength(bytes), definitions: entry.definitions, occurrences: entry.occurrences, uniqueGeometrySignatures: manifest.uniqueGeometrySignatures, hierarchyDepth: manifest.hierarchyDepth, activeMates: 0, families: manifest.families };
    await writeFile(resolve(artifacts, entry.id + '-definitions.json'), JSON.stringify(manifest, null, 2) + '\n');
    const launchStart = performance.now(); closing = false;
    browser = await chromium.launch({ headless: report.environment.headless, args, ...(options.channel ? { channel: options.channel } : { executablePath: options.executable || process.env.FORMCAD_CHROMIUM || '/tmp/chromium' }) });
    activeCase.browserLaunchMs = performance.now() - launchStart;
    report.environment.browser = browser.version();
    browserCdp = await browser.newBrowserCDPSession();
    activeCase.chromiumGpuInfo = (await browserCdp.send('SystemInfo.getInfo')).gpu;
    browser.on('disconnected', () => { if (!closing) { report.crashes.push({ case: activeCase?.id, kind: 'browser-disconnected' }); fatal(new Error('Browser disconnected before verification completed.')); } });
    const context = await browser.newContext({ viewport: report.environment.viewport, offline: true, acceptDownloads: true });
    context.on('request', (request) => { if (/^https?:/i.test(request.url())) report.httpRequests.push({ case: entry.id, url: request.url() }); });
    activeCase.nativeReceipts = [];
    const receiptCase = activeCase;
    await context.exposeBinding('__representativeNativeReceipt', async (_source, receipt) => {
      // Persist small observations before expensive main-thread projection.
      // This listener does not alter requests, responses or CAD readiness.
      receiptCase.nativeReceipts.push({ ...receipt, observedAt: new Date().toISOString() });
      if (receiptCase.nativeReceipts.length > 128) receiptCase.nativeReceipts.shift();
      await save();
    });
    await context.addInitScript(() => {
      const NativeWorker = window.Worker;
      window.Worker = class extends NativeWorker {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', event => {
            const value = event.data;
            if (value?.kind !== 'rebuild-result') return;
            const requestId = value.requestId;
            const receipt = { phase: 'native-result-before-product-listener', elapsedMs: performance.now(),
              requestId: value.requestId, projectId: value.projectId, revision: value.revision,
              bodyCount: value.bodies?.length ?? 0, sourceMeshCount: value.bodies?.filter(body => body.mesh).length ?? 0,
              errorCount: value.errors?.length ?? 0,
              invalidBodies: value.bodies?.filter(body => body.error || body.lastValid || !body.geometry?.valid || !body.geometry?.brepValid).length ?? 0 };
            window.__representativeNativeReceipt(receipt).catch(() => {});
            setTimeout(() => {
              const studio = window.__bwStudio;
              window.__representativeNativeReceipt({ phase: 'next-main-thread-task', elapsedMs: performance.now(),
                requestId, projectId: studio?.projectId(), revision: studio?.documentRevision(),
                appliedRevision: studio?.appliedRevision(), renderedBodies: studio?.renderBodyCount(),
                kernelGeneration: studio?.kernelGeneration() }).catch(() => {});
            }, 0);
          });
        }
      };
      for (const type of ['pointerdown', 'pointermove', 'pointerup']) document.addEventListener(type, (event) => { const audit = window.__representativeInputs; if (audit && event.isTrusted) { const now = performance.now(); audit.pointerEvents++; audit.maximumGap = Math.max(audit.maximumGap, now - audit.lastTime); audit.lastTime = now; } }, { capture: true, passive: true });
      window.__representativeMessages = [];
      document.addEventListener('DOMContentLoaded', () => {
        const target = document.getElementById('bw-studio-msg'); if (!target) return;
        const record = () => { const text = target.textContent || ''; const entries = window.__representativeMessages; if (entries.at(-1)?.text === text) return; entries.push({ elapsedMs: performance.now(), text, projectId: window.__bwStudio?.projectId(), revision: window.__bwStudio?.documentRevision(), kernelRestartCount: window.__bwStudio?.kernelRestartCount() }); if (entries.length > 256) entries.shift(); };
        new MutationObserver(record).observe(target, { childList: true, characterData: true, subtree: true }); record();
      }, { once: true });
    });
    const page = activePage = await context.newPage(); page.setDefaultTimeout(60000);
    page.on('pageerror', (error) => report.pageErrors.push({ case: entry.id, message: String(error) }));
    page.on('console', (message) => { if (message.type() === 'error') report.consoleErrors.push({ case: entry.id, message: message.text() }); });
    page.on('crash', () => { report.crashes.push({ case: entry.id, kind: 'page-crash' }); fatal(new Error('CAD page crashed.')); });
    page.on('close', () => { if (!closing) { report.crashes.push({ case: entry.id, kind: 'page-closed-before-completion' }); fatal(new Error('CAD page closed before verification completed.')); } });
    page.on('dialog', async (dialog) => { report.pageErrors.push({ case: entry.id, message: 'Unexpected dialog: ' + dialog.message() }); await dialog.dismiss(); });
    const stopMonitor = memoryMonitor();
    try {
      await step('cold-start'); const start = performance.now();
      await guard(page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded', timeout: loadTimeout }));
      await guard(page.waitForFunction(() => { const s = window.__bwStudio; return s?.mode().kind === 'idle' && s.documentRevision() > 0 && s.appliedRevision() === s.documentRevision(); }, null, { timeout: loadTimeout }));
      assert.equal(await page.evaluate(() => window.__FORMCAD_OFFLINE__), true);
      report.environment.userAgent ||= await page.evaluate(() => navigator.userAgent);
      activeCase.startupMs = performance.now() - start;
      await memorySnapshot(page, 'before-project-open');
      activeCase.webgl = await page.evaluate(() => { const canvas = document.querySelector('#bw-studio > canvas'); const gl = canvas.getContext('webgl2') || canvas.getContext('webgl'); const extension = gl.getExtension('WEBGL_debug_renderer_info'); const renderer = gl.getParameter(extension ? extension.UNMASKED_RENDERER_WEBGL : gl.RENDERER); return { renderer, vendor: gl.getParameter(extension ? extension.UNMASKED_VENDOR_WEBGL : gl.VENDOR), version: gl.getParameter(gl.VERSION), unmaskedInfoAvailable: Boolean(extension), softwareDetected: /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer) }; });
      activeCase.hardwareRenderingObserved = activeCase.webgl.unmaskedInfoAvailable && !activeCase.webgl.softwareDetected;
      await step('open-and-exact-rebuild'); const openStart = performance.now();
      await openProject(page, fixturePath, project);
      await page.waitForFunction(() => { const studio = window.__bwStudio; const resolution = studio.renderResolutionState(); return studio.sceneInstancingState().renderedTriangles > 0 && resolution.currentPixelRatio === resolution.fullPixelRatio && !resolution.interactionLodActive; });
      activeCase.openAndExactRebuildMs = performance.now() - openStart;
      activeCase.coldStartTotalMs = activeCase.browserLaunchMs + activeCase.startupMs + activeCase.openAndExactRebuildMs;
      activeCase.proposedColdTargetMet = activeCase.coldStartTotalMs <= 60000;
      await step('exact-geometry-and-analytic-volumes'); activeCase.initial = await inspectGeometry(page, manifest);
      assert.deepEqual(activeCase.initial.errors, []); assert.deepEqual(activeCase.initial.geometryErrors, []);
      assert.equal(activeCase.initial.bodyCount, entry.occurrences); assert.equal(activeCase.initial.sourceGeometryCount, entry.definitions);
      activeCase.documentIntegrity = { initialCanonicalSha256: await canonicalHash(page) }; assert.equal(activeCase.documentIntegrity.initialCanonicalSha256, expectedHash);
      await memorySnapshot(page, 'initial-exact-model');
      await step('tree-and-viewport-selection'); activeCase.selectionLatency = await selectionMeasure(page, project, manifest, 20);
      await step('visibility-round-trip');
      const first = project.assemblyDefinitions.find((item) => item.id === project.rootDocument.assemblyId).occurrences[0].id;
      await page.locator('#bw-tree-search').fill(first);
      await page.locator('[data-occurrence-id="' + first + '"] [data-occurrence-action="visibility"]').scrollIntoViewIfNeeded();
      const affected = await page.evaluate((id) => window.__bwStudio.bodyResults().filter((body) => body.occurrenceInstance?.occurrencePath?.[0] === id).length, first);
      let revision = await page.evaluate(() => window.__bwStudio.documentRevision());
      await page.locator('[data-occurrence-id="' + first + '"] [data-occurrence-action="visibility"]').click(); await settle(page, project.projectId, revision);
      const hidden = await page.evaluate(() => window.__bwStudio.visibleBodyIds().length); assert.equal(hidden, entry.occurrences - affected);
      revision = await page.evaluate(() => window.__bwStudio.documentRevision());
      await page.locator('[data-occurrence-id="' + first + '"] [data-occurrence-action="visibility"]').click(); await settle(page, project.projectId, revision);
      activeCase.hideRestore = { affectedBodies: affected, hiddenBodies: hidden, restoredBodies: await page.evaluate(() => window.__bwStudio.visibleBodyIds().length) }; assert.equal(activeCase.hideRestore.restoredBodies, entry.occurrences);
      await page.locator('#bw-tree-search-clear').click();
      await step('completed-render-orbit'); activeCase.orbit = await orbitMeasure(page);
      await page.locator('[data-view="fit"]:visible').click();
      activeCase.screenshots.push(await capture(page, entry.id + '-loaded'));
      if (entry.id === stressCase) {
        await step('continuous-ui-soak'); activeCase.soak = await soak(page, durationMinutes * 60_000);
        activeCase.openCloseCycles = { method: 'file input open; UI Clear with confirmation; same application page; product-managed worker lifecycle', samples: [] };
        activeCase.openCloseCycles = await openCloseCycles(page, fixturePath, project, expectedHash, cycles);
        if (cycles > 0) await openProject(page, fixturePath, project);
      }
      activeCase.documentIntegrity.finalCanonicalSha256 = await canonicalHash(page); assert.equal(activeCase.documentIntegrity.finalCanonicalSha256, expectedHash);
      await step('final-memory-and-data'); await memorySnapshot(page, 'final-open-project');
      activeCase.final = await inspectGeometry(page, manifest); assert.deepEqual(activeCase.final.geometryErrors, []); assert.equal(activeCase.final.bodyCount, entry.occurrences);
      activeCase.memory.assessment = representativeMemoryAssessment(activeCase);
      activeCase.status = 'completed'; activeCase.elapsedMs = performance.now() - activeCase.started;
      await save();
    } catch (error) {
      activeCase.failure = { message: String(error), live: await measurementDeadline(page.evaluate(() => ({ mode: window.__bwStudio?.mode(), message: document.getElementById('bw-studio-msg')?.textContent, projectId: window.__bwStudio?.projectId(), renderedBodies: window.__bwStudio?.renderBodyCount(), kernelRestartCount: window.__bwStudio?.kernelRestartCount(), messages: window.__representativeMessages })), 5000, 'Failure diagnostics').catch(() => null) };
      activeCase.failure.screenshot = await capture(page, 'failure-' + entry.id).catch(() => null);
      throw error;
    } finally {
      await save();
      await stopMonitor();
      closing = true;
      await measurementDeadline(context.close(), 10_000, 'Browser context cleanup').catch(error => { report.cleanupErrors ||= []; report.cleanupErrors.push(String(error)); });
      activePage = null;
      await measurementDeadline(browser.close(), 10_000, 'Browser cleanup').catch(error => { report.cleanupErrors ||= []; report.cleanupErrors.push(String(error)); });
    }
    if (report.failure) throw new Error(report.failure.message);
  }
  assert.deepEqual(report.httpRequests, []); assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []); assert.deepEqual(report.crashes, []);
  report.status = 'completed'; report.ok = true;
  const validation = await representativeScaleEvidenceErrors(root, report, { requireFull: mode === 'full', htmlSha256: digest(html) });
  assert.deepEqual(validation, []);
} catch (error) {
  report.ok = false; report.status = 'failed'; report.failure = { ...report.failure, case: activeCase?.id, message: String(error), stack: error?.stack };
  if (activeCase) activeCase.status = 'failed';
  if (activePage) report.failure.screenshot = await capture(activePage, 'failure').catch(() => null);
} finally {
  closing = true;
  if (browser) await measurementDeadline(browser.close(), 10_000, 'Final browser cleanup').catch(error => { report.cleanupErrors ||= []; report.cleanupErrors.push(String(error)); });
  if (report.cleanupErrors?.length) { report.ok = false; report.status = 'failed'; }
  report.finishedAt = new Date().toISOString(); await save();
}
console.log(JSON.stringify({ ok: report.ok, mode, report: reportPath, cases: report.cases.map(({ id, status }) => ({ id, status })), failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
