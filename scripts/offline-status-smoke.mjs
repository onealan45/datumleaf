import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--html', '--report', '--executable', '--channel'].includes(key) && process.argv[index + 1],
    'Use --executable PATH or --channel chrome|msedge, optionally --html PATH --report PATH.');
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report || 'reports/offline-status/report.json'), output = dirname(reportPath);
await mkdir(output, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const executable = options.executable || process.env.PUPPETEER_EXECUTABLE_PATH || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const sourcePath = 'tests/assembly-runtime/two-part-constrained.partmode.json';
const report = { schema: 'datumleaf.offline-status/v1', ok: false, startedAt: new Date().toISOString(),
  verifier: { path: 'scripts/offline-status-smoke.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))),
    dependencies: [{ path: sourcePath, sha256: hash(await readFile(resolve(root, sourcePath))) }] },
  htmlSha256: hash(await readFile(htmlPath)), environment: { platform: process.platform, node: process.version,
    browserExecutable: options.channel || executable, browserChannel, protocol: 'file:', offline: true, headless: true, freshContext: true },
  checks: {}, progress: [], downloads: [], errors: [], networkRequests: [] };
let browser, context, page;
const state = () => page.evaluate(() => {
  const studio = window.__bwStudio, element = id => {
    const node = document.getElementById(id); return { ...node.dataset, text: node.textContent };
  };
  return { document: JSON.parse(studio.docJson()), canonicalHash: studio.canonicalHash(), revision: studio.documentRevision(),
    appliedRevision: studio.appliedRevision(), trace: studio.evaluationTrace(), errors: studio.kernelDiagnosticsForTest().errors,
    selection: element('bw-status-selection'), constraints: element('bw-status-constraints'),
    kernel: element('bw-status-kernel'), file: element('bw-status-file') };
});
async function settled(previous = -1) {
  await page.waitForFunction(prior => {
    const studio = window.__bwStudio;
    return studio?.mode().kind === 'idle' && studio.documentRevision() > prior
      && studio.appliedRevision() === studio.documentRevision();
  }, previous, { timeout: 120000 });
  return state();
}
async function collectProgress() {
  if (page) report.progress.push(...await page.evaluate(() => window.__statusObservations || []));
}
async function fresh() {
  await collectProgress(); await context?.close();
  context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  await context.addInitScript(() => {
    window.__statusObservations = [];
    // Observe the real footer and its existing kernel progress source. No
    // canonical state, event, request, response or timing is replaced.
    document.addEventListener('DOMContentLoaded', () => {
      const element = document.getElementById('bw-status-kernel');
      new MutationObserver(() => {
        const record = { projectId: window.__bwStudio?.projectId(), ...element.dataset,
          text: element.textContent, sourceText: document.getElementById('bw-kernel-operation-status').textContent };
        const previous = window.__statusObservations.at(-1);
        if (JSON.stringify(previous) !== JSON.stringify(record)) window.__statusObservations.push(record);
      }).observe(element, { childList: true, characterData: true, attributes: true, subtree: true });
    }, { once: true });
  });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' }); await settled();
  report.environment.userAgent ||= await page.evaluate(() => navigator.userAgent);
}
async function upload(path, id) {
  const previous = (await state()).revision; await page.locator('#bw-open-file').setInputFiles(path);
  const current = await settled(previous); assert.equal(current.document.projectId, id);
  assert.equal(current.file.state, 'opened'); assert.equal(current.file.dirty, 'false'); return current;
}
async function writeFixture(name, project) {
  const path = resolve(output, name + '.mcad'); await writeFile(path, JSON.stringify(project) + '\n'); return path;
}
function assertSolver(current, dof, solverState) {
  assert.equal(current.trace.solverState, solverState);
  assert.equal(current.trace.solverComponents.reduce((sum, component) => sum + component.degreesOfFreedom, 0), dof);
  assert.equal(current.constraints.dof, String(dof)); assert.equal(current.constraints.state, solverState);
  assert.match(current.constraints.text, new RegExp('^' + dof + ' (?:DOF|自由度)$'));
  assert.equal(current.constraints.conflicts, '0'); assert.deepEqual(current.errors, []); assert.equal(current.kernel.state, 'idle');
}
async function blankClick() {
  const canvas = page.locator('#bw-studio canvas:visible').first(), bounds = await canvas.boundingBox(); assert(bounds);
  await page.mouse.click(bounds.x + 8, bounds.y + 8);
  await page.waitForFunction(() => document.getElementById('bw-status-selection').dataset.count === '0');
}
try {
  browser = await chromium.launch({ ...(options.channel ? { channel: options.channel } : { executablePath: executable }), headless: true,
    args: process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [] });
  report.environment.browserVersion = browser.version();
  const source = JSON.parse(await readFile(resolve(root, sourcePath), 'utf8'));
  const fixed = structuredClone(source); fixed.projectId = 'status-fixed'; fixed.name = 'Footer status acceptance';
  fixed.assemblyDefinitions[0].mates = []; for (const occurrence of fixed.assemblyDefinitions[0].occurrences) occurrence.fixed = true;
  const floating = structuredClone(fixed); floating.projectId = 'status-floating'; floating.assemblyDefinitions[0].occurrences[1].fixed = false;
  const coupled = structuredClone(source); coupled.projectId = 'status-coupled';
  for (const occurrence of coupled.assemblyDefinitions[0].occurrences) occurrence.fixed = false;
  const conflict = structuredClone(source); conflict.projectId = 'status-conflict';
  conflict.assemblyDefinitions[0].mates.push({ ...structuredClone(conflict.assemblyDefinitions[0].mates[0]),
    id: 'status-conflicting-distance', name: 'Conflicting 1 mm X offset', kind: 'distance', value: 1 });
  const part = structuredClone(fixed); part.projectId = 'status-part'; part.rootDocument = { kind: 'part', partId: 'part-base-block' };
  const files = {};
  for (const [name, project] of Object.entries({ fixed, floating, coupled, conflict, part })) files[name] = await writeFixture(name, project);
  await fresh(); const opened = await upload(files.fixed, fixed.projectId); assertSolver(opened, 0, 'fully-constrained');
  await page.locator('[data-workspace="assembly"]').click(); await blankClick();
  const beforeSelection = (await state()).canonicalHash;
  await page.locator('[data-occurrence-id="occurrence-moving"] > [data-occurrence-action="select"]').click();
  const selected = await state(); assert.equal(selected.selection.count, '1'); assert.equal(selected.canonicalHash, beforeSelection);
  await blankClick(); const cleared = await state(); assert.equal(cleared.selection.count, '0'); assert.equal(cleared.canonicalHash, beforeSelection);
  report.checks.selectionCount = { actualTreeClick: true, actualCanvasClear: true, selected: selected.selection, cleared: cleared.selection, documentUnchanged: true };
  await page.locator('#bw-project-units').selectOption('in'); const changed = await settled(opened.revision);
  assert.equal(changed.file.state, 'unsaved'); assert.equal(changed.file.dirty, 'true');
  await page.waitForFunction(() => document.getElementById('bw-storage-state').dataset.state === 'saved');
  const recovery = await page.evaluate(() => window.__bwStudio.journalState());
  assert.equal(recovery.document.units, 'in'); assert.equal((await state()).file.dirty, 'true');
  await page.locator('#bw-undo').click(); const undone = await settled(changed.revision);
  assert.equal(undone.canonicalHash, opened.canonicalHash); assert.equal(undone.file.state, 'opened'); assert.equal(undone.file.dirty, 'false');
  await page.locator('#bw-redo').click(); const redone = await settled(undone.revision);
  assert.equal(redone.canonicalHash, changed.canonicalHash); assert.equal(redone.file.dirty, 'true');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
  assert.equal(await download.failure(), null); const savedPath = resolve(output, 'saved-status-project.mcad'); await download.saveAs(savedPath);
  const bytes = await readFile(savedPath); assert.deepEqual(JSON.parse(bytes.toString('utf8')), redone.document);
  const saved = await state(); assert.equal(saved.file.state, 'downloaded'); assert.equal(saved.file.dirty, 'false');
  report.downloads.push({ path: 'saved-status-project.mcad', sha256: hash(bytes), bytes: bytes.length });
  await page.locator('#bw-project-units').selectOption('mm'); const afterSaveEdit = await settled(redone.revision);
  assert.equal(afterSaveEdit.file.dirty, 'true');
  report.checks.projectFileDirty = { opened: opened.file, changed: changed.file, recoveryCannotMarkFileSaved: true,
    undone: undone.file, redone: redone.file, downloaded: saved.file, subsequentEdit: afterSaveEdit.file, savedSha256: hash(bytes), openedCanonicalHash: opened.canonicalHash, savedCanonicalHash: saved.canonicalHash };
  if (await page.locator('html').getAttribute('lang') !== 'en') await page.locator('#formcad-language').click();
  await page.waitForFunction(() => /selected/.test(document.getElementById('bw-status-selection').textContent)
    && /Unsaved/.test(document.getElementById('bw-status-file').textContent));
  const english = await state(); assert.match(english.constraints.text, /DOF/); assert.equal(english.kernel.text, 'Ready');
  await page.locator('#formcad-language').click();
  await page.waitForFunction(() => /已選取/.test(document.getElementById('bw-status-selection').textContent));
  const chinese = await state(); assert.match(chinese.constraints.text, /自由度/); assert.match(chinese.file.text, /未儲存/); assert.equal(chinese.kernel.text, '就緒');
  report.checks.bilingual = { english: { selection: english.selection.text, file: english.file.text, constraints: english.constraints.text },
    traditionalChinese: { selection: chinese.selection.text, file: chinese.file.text, constraints: chinese.constraints.text } };
  await fresh(); const reopened = await upload(savedPath, fixed.projectId);
  assert.equal(reopened.canonicalHash, redone.canonicalHash); assert.equal(reopened.document.units, 'in');
  report.checks.freshContextReopen = { canonicalHash: reopened.canonicalHash, file: reopened.file, savedSha256: hash(bytes), newContext: true };
  const unconstrained = await upload(files.floating, floating.projectId); assertSolver(unconstrained, 6, 'under-constrained');
  const coupledState = await upload(files.coupled, coupled.projectId); assertSolver(coupledState, 6, 'under-constrained');
  const occurrenceMobilitySum = Object.values(coupledState.trace.degreesOfFreedom).reduce((sum, value) => sum + value, 0);
  assert.equal(occurrenceMobilitySum, 12, 'The rigid group has 6 system DOF even when both occurrences have 6-axis mobility');
  const conflicting = await upload(files.conflict, conflict.projectId);
  assert.equal(conflicting.trace.solverState, 'conflicting'); assert.equal(conflicting.trace.conflicts.length, 1);
  assert.deepEqual([...conflicting.trace.conflicts[0]].sort(), ['mate-corner-x', 'status-conflicting-distance']);
  assert.equal(conflicting.constraints.state, 'conflict'); assert.equal(conflicting.constraints.conflicts, '1');
  assert.match(conflicting.constraints.text, /(?:conflicts:|配合衝突：)\s*1/);
  assert.equal(conflicting.kernel.state, 'failed'); assert(conflicting.errors.length > 0);
  const partState = await upload(files.part, part.projectId);
  assert.equal(partState.constraints.state, 'none'); assert.equal(partState.constraints.dof, undefined);
  assert.equal(partState.constraints.conflicts, undefined); assert.equal(partState.kernel.state, 'idle');
  report.checks.constraintsAndFailures = { fixed: opened.constraints, floating: unconstrained.constraints,
    coupled: { ...coupledState.constraints, occurrenceMobilitySum }, conflict: conflicting.constraints, conflictSet: conflicting.trace.conflicts[0], kernelFailure: conflicting.kernel, part: partState.constraints, finalKernel: partState.kernel };
  await collectProgress(); page = null;
  const working = report.progress.filter(entry => entry.state === 'working' && entry.projectId?.startsWith('status-'));
  assert(working.length > 0, 'Actual project rebuild must display working status');
  assert(working.some(entry => Number(entry.total) > 0 && Number(entry.completed) > 0), 'Actual kernel work must display completed / total progress');
  assert(working.every(entry => entry.text === entry.sourceText), 'Footer must expose the actual operation label and progress');
  report.checks.actualKernelProgress = { observedStates: working.length, actualCompletedProgress: working.filter(entry => Number(entry.completed) > 0), finalIdle: true };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error.stack };
  if (page) {
    try { report.failure.state = await state(); await collectProgress(); } catch {}
    try { await page.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }); } catch {}
  }
} finally {
  await browser?.close(); report.finishedAt = new Date().toISOString(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
