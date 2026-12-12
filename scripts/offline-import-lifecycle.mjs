import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';

const root = resolve(import.meta.dirname, '..'), options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  assert(['--html', '--report', '--executable', '--channel'].includes(process.argv[i]) && process.argv[i + 1]);
  options[process.argv[i].slice(2)] = process.argv[i + 1];
}
assert(!(options.channel && options.executable));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const html = resolve(root, options.html || 'dist/Datumleaf.html');
const output = resolve(root, options.report || 'reports/offline-import-lifecycle/report.json');
const dependencies = ['tests/fixtures/representative-scale.mjs', 'tests/fixtures/step-xcaf/ap214-mm.step', 'tests/fixtures/iges/solid-mm.igs', 'tests/assembly-runtime/two-part-constrained.partmode.json'];
await mkdir(dirname(output), { recursive: true });
const fixture = createRepresentativeScaleProject(5, 10);
const executable = options.executable || options.channel || puppeteer.executablePath();
const channel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-import-lifecycle/v1', ok: false,
  htmlSha256: sha256(await readFile(html)),
  verifier: { path: 'scripts/offline-import-lifecycle.mjs', sha256: sha256(await readFile(import.meta.filename)),
    dependencies: await Promise.all(dependencies.map(async path => ({ path, sha256: sha256(await readFile(resolve(root, path))) }))) },
  environment: { platform: process.platform, node: process.version, protocol: 'file:', offline: true, freshContext: true,
    headless: true, browserExecutable: executable, browserChannel: channel },
  checks: {}, errors: [], networkRequests: [] };
let browser, page;
const snapshot = () => page.evaluate(() => {
  const s = window.__bwStudio;
  return { document: s.docJson(), projectId: s.projectId(), hash: s.canonicalHash(), revision: s.documentRevision(),
    applied: s.appliedRevision(), commandRevision: s.commandRevision(), undo: s.undoDepth(), redo: s.redoDepth(), undoLabels: s.undoLabels(), generation: s.kernelGeneration(),
    restarts: s.kernelRestartCount(), active: s.kernelWorkerActive(), pending: s.importKernelPendingForTest(),
    bodies: s.bodyResults().map(b => ({ bodyId: b.bodyId, geometry: b.geometry, error: b.error, lastValid: b.lastValid })) };
});
const settled = id => page.waitForFunction(expected => {
  const s = window.__bwStudio;
  return s.projectId() === expected && s.kernelWorkerActive() && s.mode().kind === 'idle'
    && s.documentRevision() === s.appliedRevision() && s.bodyResults().length === 10;
}, id);
function preserved(actual, expected, sameKernelRevision = true) {
  for (const key of ['document', 'projectId', 'hash', 'commandRevision', 'undo', 'redo', 'undoLabels', 'bodies', ...(sameKernelRevision ? ['revision', 'applied'] : [])]) {
    assert.deepEqual(actual[key], expected[key], 'An uncommitted import changed the existing ' + key);
  }
}
function exactVolumes(state) {
  for (const body of state.bodies) {
    assert(body.geometry?.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.error && !body.lastValid);
  }
  const actual = state.bodies.map(b => b.geometry.volume).sort((a, b) => a - b);
  const expected = fixture.manifest.definitions.flatMap(d => [d.expectedVolumeMm3, d.expectedVolumeMm3]).sort((a, b) => a - b);
  actual.forEach((value, i) => assert(Math.abs(value - expected[i]) < 1e-5));
  return actual;
}
async function holdNativeImport(file, format) {
  await page.evaluate(() => window.__bwStudio.delayNextKernelReply(5000));
  await page.locator('#bw-open-file').setInputFiles(file);
  await page.waitForFunction(() => window.__bwStudio.importKernelPendingForTest().some(p => p.terminalReceived));
  const pending = (await snapshot()).pending;
  assert.equal(pending.length, 1);
  const receipt = pending[0].receipt;
  assert.equal(pending[0].requestKind, 'import-' + format + '-v5');
  assert.equal(receipt.kind, 'import-result'); assert.equal(receipt.sourceFormat, format);
  assert.equal(receipt.sourceSha256, sha256(await readFile(file)));
  assert(Number.isInteger(receipt.partCount) && receipt.partCount > 0);
  assert(Number.isInteger(receipt.bodyCount) && receipt.bodyCount > 0);
  return pending[0];
}
try {
  browser = await chromium.launch({ headless: true,
    ...(options.channel ? { channel: options.channel } : { executablePath: executable }),
    args: ['--enable-automation', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version();
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(60_000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(html).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle');
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  for (const [format, relative] of [['step', dependencies[1]], ['iges', dependencies[2]]]) {
    const project = structuredClone(fixture.project);
    project.projectId += '-' + format;
    const path = resolve(dirname(output), format + '-existing.mcad');
    await writeFile(path, JSON.stringify(project));
    await page.locator('#bw-open-file').setInputFiles(path); await settled(project.projectId);
    await page.evaluate(() => window.__bwStudio.commitHumanOperationsForTest('Name the retained import document', [
      { kind: 'project.rename', input: { name: 'Existing document with recoverable history' } },
    ]));
    await settled(project.projectId);
    const before = await snapshot(); exactVolumes(before); assert(before.undo > 0);
    const pending = await holdNativeImport(resolve(root, relative), format);
    preserved(await snapshot(), before);
    const cancel = page.locator('#bw-kernel-operation-cancel');
    await cancel.scrollIntoViewIfNeeded();
    const ownsCenter = await cancel.evaluate(element => {
      const r = element.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return hit === element || element.contains(hit);
    });
    assert(ownsCenter, 'Cancel must be reachable through the real pointer target.');
    await cancel.click();
    await page.waitForFunction(() => !window.__bwStudio.kernelWorkerActive() && window.__bwStudio.importKernelPendingForTest().length === 0);
    const cancelled = await snapshot(); preserved(cancelled, before);
    await page.waitForTimeout(5500);
    assert.deepEqual(await snapshot(), cancelled, 'The delayed native import must neither replace the document nor restart its worker.');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
    const savedPath = resolve(dirname(output), format + '-cancelled.mcad'); await download.saveAs(savedPath);
    const savedBytes = await readFile(savedPath); assert.deepEqual(JSON.parse(savedBytes), JSON.parse(before.document));
    await page.locator('#bw-kernel-operation-retry').click();
    await page.waitForFunction(old => window.__bwStudio.kernelGeneration() > old, cancelled.generation);
    await settled(project.projectId);
    const retried = await snapshot(); preserved(retried, before, false);
    assert(retried.revision > before.revision && retried.applied === retried.revision);
    const volumes = exactVolumes(retried);
    report.checks[format + 'Cancel'] = { input: 'ordinary file picker and Cancel pointer', nativeTerminal: pending,
      ownsCancelCenter: true, delayMs: 5000, staleWindowMs: 5500, documentAndHistoryPreserved: true,
      undoDepth: before.undo, geometryPreserved: true, noAutomaticRestart: true,
      existingDocumentHash: before.hash, saved: { file: format + '-cancelled.mcad', bytes: savedBytes.length, sha256: sha256(savedBytes) },
      explicitRetry: { exactBodyCount: 10, independentVolumes: volumes, generationAdvanced: retried.generation > cancelled.generation } };

    // Inject the active watchdog callback after a genuine native reply arrives.
    // Keep the real delayed delivery and retry paths on the browser clock.
    for (const [reason, deadlineMs] of [['Idle', 90_000], ['Total', 900_000]]) {
      const original = await snapshot();
      await page.evaluate(ms => {
        const schedule = window.setTimeout, cancel = window.clearTimeout;
        const timers = new Map();
        window.setTimeout = function (fn, delay, ...args) {
          const id = schedule(fn, delay, ...args);
          if (delay === ms) timers.set(id, () => fn(...args));
          return id;
        };
        window.clearTimeout = function (id) { timers.delete(id); cancel(id); };
        window.expireImportWatchdog = () => {
          window.setTimeout = schedule;
          window.clearTimeout = cancel;
          delete window.expireImportWatchdog;
          if (timers.size !== 1) throw new Error('Expected exactly one active import deadline, found ' + timers.size);
          timers.values().next().value();
        };
      }, deadlineMs);
      const nativeTerminal = await holdNativeImport(resolve(root, relative), format);
      await page.evaluate(() => window.expireImportWatchdog());
      await page.waitForFunction(() => !window.__bwStudio.kernelWorkerActive() && !window.__bwStudio.importKernelPendingForTest().length);
      const expired = await snapshot();
      preserved(expired, original);
      await page.waitForTimeout(5500);
      assert.deepEqual(await snapshot(), expired, 'A timed-out native import must not apply a late reply or restart.');
      await page.locator('#bw-kernel-operation-retry').click();
      await page.waitForFunction(old => window.__bwStudio.kernelGeneration() > old, expired.generation);
      await settled(project.projectId);
      const recovered = await snapshot();
      preserved(recovered, original, false);
      assert(recovered.revision > original.revision && recovered.applied === recovered.revision);
      report.checks[format + reason + 'Timeout'] = {
        nativeTerminal, deadlineMs, injection: 'active-watchdog-callback', staleWindowMs: 5500,
        existingDocumentHash: original.hash, historyAndGeometryPreserved: true, noAutomaticRestart: true,
        explicitRetryVolumes: exactVolumes(recovered),
      };
    }

    const replacedPending = await holdNativeImport(resolve(root, relative), format);
    const replacement = structuredClone(project); replacement.projectId += '-newer'; replacement.name = 'Newer selected file';
    const replacementPath = resolve(dirname(output), format + '-replacement.mcad');
    await writeFile(replacementPath, JSON.stringify(replacement));
    await page.locator('#bw-open-file').setInputFiles(replacementPath); await settled(replacement.projectId);
    const newer = await snapshot(); assert.deepEqual(JSON.parse(newer.document), replacement); exactVolumes(newer);
    assert.deepEqual(newer.pending, []);
    await page.waitForTimeout(5500);
    assert.deepEqual(await snapshot(), newer, 'An old native import must not overwrite a newer file selection.');
    report.checks[format + 'Replacement'] = { nativeTerminal: replacedPending, staleWindowMs: 5500,
      oldWorkerTerminated: true, newerProjectPreserved: true, newerProjectId: newer.projectId, newerDocumentHash: newer.hash };
  }
  // The default solver can move at most 100 mm per iteration. This offset
  // cannot close within 60 iterations, even though the constraint is valid.
  const assembly = JSON.parse(await readFile(resolve(root, dependencies[3]), 'utf8'));
  const definition = assembly.assemblyDefinitions[0];
  const moving = definition.occurrences.find(item => item.id === 'occurrence-moving');
  moving.baseTransform[14] = 100_000;
  definition.mates = definition.mates.filter(mate => mate.id === 'mate-corner-z');
  Object.assign(definition.mates[0], { kind: 'distance', value: 0 });
  const failedPath = resolve(dirname(output), 'nonconvergent.mcad');
  await writeFile(failedPath, JSON.stringify(assembly));
  await page.locator('#bw-open-file').setInputFiles(failedPath);
  await page.waitForFunction(id => {
    const s = window.__bwStudio;
    return s.projectId() === id && s.appliedRevision() === s.documentRevision()
      && s.kernelDiagnosticsForTest().errors.some(error => error.code === 'ASSEMBLY_CONVERGENCE_FAILED');
  }, assembly.projectId);
  const diagnostic = await page.evaluate(() => window.__bwStudio.kernelDiagnosticsForTest().errors
    .find(error => error.code === 'ASSEMBLY_CONVERGENCE_FAILED'));
  assert.equal(diagnostic.solutionAccepted, false);
  assert.equal(diagnostic.reason, 'iteration-limit');
  assert.equal(diagnostic.iterations, diagnostic.iterationLimit);
  assert(diagnostic.residual > 90000);
  const [recovery] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
  const saved = resolve(dirname(output), 'solver-recovery.mcad');
  await recovery.saveAs(saved);
  const bytes = await readFile(saved);
  const recovered = JSON.parse(bytes);
  assert.deepEqual(recovered, JSON.parse((await snapshot()).document));
  assert.deepEqual(recovered.assemblyDefinitions[0].occurrences.find(o => o.id === moving.id).baseTransform, moving.baseTransform);
  assert.deepEqual(recovered.assemblyDefinitions[0].mates, definition.mates);
  report.checks.solverFailure = { diagnostic, savedSha256: sha256(bytes), inputTransformPreserved: true };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = String(error.stack || error); process.exitCode = 1;
  if (page) { try { await page.screenshot({ path: resolve(dirname(output), 'failure.png') }); report.lastState = await snapshot(); } catch {} }
} finally {
  await browser?.close(); await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ok: report.ok, report: output, checks: Object.keys(report.checks), failure: report.failure }));
}
