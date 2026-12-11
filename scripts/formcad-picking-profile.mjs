import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { createRepresentativeScaleProject, REPRESENTATIVE_SCALE_CASES } from '../tests/fixtures/representative-scale.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--case', '--html', '--report', '--channel', '--executable'].includes(process.argv[index]) && process.argv[index + 1]);
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
const entry = REPRESENTATIVE_SCALE_CASES.find(value => value.id === (options.case || 'equipment-10x100'));
assert(entry && entry.definitions <= 100, 'This focused profile is bounded to at most 100 original rich definitions.');
const fixture = createRepresentativeScaleProject(entry.definitions, entry.occurrences);
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const output = resolve(root, options.report || 'reports/picking/' + entry.id + '.json');
await mkdir(dirname(output), { recursive: true });
const fixturePath = resolve(dirname(output), entry.id + '.mcad');
await writeFile(fixturePath, JSON.stringify(fixture.project) + '\n');
const hash = data => createHash('sha256').update(data).digest('hex');
const percentile = samples => [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1];
const report = { schema: 'datumleaf.picking-profile/v1', ok: false, case: entry.id, notReleaseEvidence: true,
  scope: 'Original rich fixture, actual offline UI clicks to completed render, CPU samples and DOM mutation counts. Virtual rows are located through visible search before timed clicks; that preparation remains in CPU profiles. DOM counts cover the timed clicks only. This does not establish full T16 acceptance.',
  html: { path: htmlPath, sha256: hash(await readFile(htmlPath)) }, fixtureSha256: hash(JSON.stringify(fixture.project)),
  errors: [], httpRequests: [] };
let browser;
try {
  browser = await chromium.launch({ headless: true,
    ...(options.executable ? { executablePath: options.executable } : { channel: options.channel || 'chrome' }),
    args: process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [] });
  const context = await browser.newContext({ offline: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.httpRequests.push(request.url()); });
  const page = await context.newPage(); page.setDefaultTimeout(300000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => { const studio = window.__bwStudio; return studio?.mode().kind === 'idle'
    && studio.documentRevision() > 0 && studio.appliedRevision() === studio.documentRevision(); });
  const start = performance.now();
  await page.locator('#bw-open-file').setInputFiles(fixturePath);
  await page.waitForFunction(({ id, count }) => { const studio = window.__bwStudio; return studio.projectId() === id
    && studio.mode().kind === 'idle' && studio.appliedRevision() === studio.documentRevision()
    && studio.renderBodyCount() === count && studio.sceneInstancingState().renderedTriangles > 0
    && studio.renderResolutionState().currentPixelRatio === studio.renderResolutionState().fullPixelRatio;
  }, { id: fixture.project.projectId, count: entry.occurrences });
  report.openExactMs = performance.now() - start;
  report.geometry = await page.evaluate(() => ({ bodies: window.__bwStudio.bodyResults(), errors: window.__bwStudio.errors(), definitions: window.__bwStudio.renderGeometryCount() }));
  assert.deepEqual(report.geometry.errors, []);
  assert.equal(report.geometry.bodies.length, entry.occurrences);
  assert.equal(report.geometry.definitions, entry.definitions);
  const expected = new Map(fixture.manifest.definitions.map(value => [value.partId, value]));
  for (const body of report.geometry.bodies) {
    const definition = expected.get(body.occurrenceInstance?.definition?.partId);
    assert(definition && !body.error && !body.lastValid && body.geometry.brepValid && body.geometry.solidCount === 1);
    assert(Math.abs(body.geometry.volume - definition.expectedVolumeMm3) <= Math.max(1e-5, definition.expectedVolumeMm3 * 1e-8));
  }
  report.geometry = { bodies: entry.occurrences, definitions: entry.definitions, analyticVolumeChecks: entry.occurrences };
  const initialDocument = await page.evaluate(() => window.__bwStudio.docJson());
  report.documentSha256 = hash(initialDocument);
  report.webgl = await page.evaluate(() => { const gl = document.querySelector('#bw-studio > canvas').getContext('webgl2');
    const debug = gl.getExtension('WEBGL_debug_renderer_info'); const renderer = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    return { renderer, unmaskedInfoAvailable: Boolean(debug), softwareDetected: /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer) }; });
  assert(report.webgl.unmaskedInfoAvailable && !report.webgl.softwareDetected);
  await page.locator('[data-workspace="view"]').click();
  await page.locator('[data-view="top"]:visible').click();
  await page.locator('#bw-selection-filter').selectOption('body');
  const rootAssembly = fixture.project.assemblyDefinitions.find(value => value.id === fixture.project.rootDocument.assemblyId);
  const chambers = fixture.manifest.definitions.filter(value => value.family === 'hollow-chamber').map(value => value.partId);
  const targets = await page.evaluate(ids => window.__bwStudio.bodyResults().filter(body => ids.includes(body.occurrenceInstance?.definition?.partId)).slice(0, 6).map(body => body.bodyId), chambers);
  const canvas = await page.locator('#bw-studio > canvas').first().boundingBox();
  assert(canvas && targets.length);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
  for (const kind of ['tree', 'viewport']) {
    await page.evaluate(() => {
      window.__pickProfile = { addedNodes: 0, removedNodes: 0, childListRecords: 0, firstRow: document.querySelector('[data-occurrence-id]') };
      window.__pickObserver = new MutationObserver(records => {
        for (const record of records) { window.__pickProfile.addedNodes += record.addedNodes.length;
          window.__pickProfile.removedNodes += record.removedNodes.length; window.__pickProfile.childListRecords++; }
      });
      window.__pickObserver.observe(document.getElementById('bw-assembly-tree'), { childList: true, subtree: true });
    });
    const rows = [];
    const dom = { addedNodes: 0, removedNodes: 0, childListRecords: 0, firstRowRetained: true };
    await cdp.send('Profiler.start');
    for (let index = 0; index < 6; index++) {
      const id = kind === 'tree' ? rootAssembly.occurrences[index % rootAssembly.occurrences.length].id : targets[index % targets.length];
      const locationStart = performance.now();
      if (kind === 'tree') {
        await page.locator('#bw-tree-search').fill(id);
        await page.locator('[data-occurrence-id="' + id + '"] [data-occurrence-action="select"]').scrollIntoViewIfNeeded();
      }
      const locationElapsedMs = performance.now() - locationStart;
      const serial = await page.evaluate(() => window.__bwStudio.sceneInstancingState().renderSerial);
      const ndc = kind === 'viewport' ? await page.evaluate(id => window.__bwStudio.ndcOfBodyCenter(id), id) : null;
      if (ndc) assert(ndc.every(value => Math.abs(value) < 1));
      await page.evaluate(() => { window.__pickObserver.takeRecords();
        Object.assign(window.__pickProfile, { addedNodes: 0, removedNodes: 0, childListRecords: 0,
          firstRow: document.querySelector('[data-occurrence-id]') }); });
      const begin = performance.now();
      if (kind === 'tree') await page.locator('[data-occurrence-id="' + id + '"] [data-occurrence-action="select"]').click();
      else await page.mouse.click(canvas.x + (ndc[0] + 1) * canvas.width / 2, canvas.y + (1 - ndc[1]) * canvas.height / 2);
      await page.waitForFunction(({ kind, id, serial }) => { const studio = window.__bwStudio;
        return (kind === 'tree' ? studio.selectedOccurrenceId() : studio.selectedBodyId()) === id && studio.sceneInstancingState().renderSerial > serial;
      }, { kind, id, serial });
      rows.push({ id, elapsedMs: performance.now() - begin, ...(kind === 'tree' ? { locationElapsedMs } : {}), confirmed: true });
      const sampleDom = await page.evaluate(() => { const { firstRow, ...counts } = window.__pickProfile;
        return { ...counts, firstRowRetained: firstRow === document.querySelector('[data-occurrence-id]') }; });
      for (const key of ['addedNodes', 'removedNodes', 'childListRecords']) dom[key] += sampleDom[key];
      dom.firstRowRetained &&= sampleDom.firstRowRetained;
    }
    const { profile } = await cdp.send('Profiler.stop');
    const profilePath = output.replace(/\.json$/u, '') + '-' + kind + '.cpuprofile';
    await writeFile(profilePath, JSON.stringify(profile));
    await page.evaluate(() => window.__pickObserver.disconnect());
    report[kind] = { rows, p95Ms: percentile(rows.map(row => row.elapsedMs)), profile: profilePath, dom };
    if (kind === 'tree') await page.locator('#bw-tree-search-clear').click();
  }
  await cdp.detach();
  // These controls remain outside the timed/profiled samples. They exercise
  // exact holes, hidden occurrences and the final multi-selection highlight.
  const clickBodyCenter = async id => {
    const ndc = await page.evaluate(id => window.__bwStudio.ndcOfBodyCenter(id), id);
    assert(ndc && ndc.every(value => Math.abs(value) < 1));
    const serial = await page.evaluate(() => window.__bwStudio.sceneInstancingState().renderSerial);
    await page.mouse.click(canvas.x + (ndc[0] + 1) * canvas.width / 2, canvas.y + (1 - ndc[1]) * canvas.height / 2);
    await page.waitForFunction(serial => window.__bwStudio.sceneInstancingState().renderSerial > serial, serial);
  };
  await clickBodyCenter(targets[0]);
  await page.keyboard.down('Shift');
  try { await clickBodyCenter(targets[1]); } finally { await page.keyboard.up('Shift'); }
  const highlighted = await page.evaluate(ids => ids.map(id => window.__bwStudio.bodyDisplayState(id)?.color), targets.slice(0, 2));
  assert.deepEqual(highlighted, ['#67b7f0', '#67b7f0']);
  const bearingIds = fixture.manifest.definitions.filter(value => value.family === 'bearing').map(value => value.partId);
  const bearing = await page.evaluate(ids => window.__bwStudio.bodyResults().find(body => ids.includes(body.occurrenceInstance?.definition?.partId))?.bodyId, bearingIds);
  assert(bearing); await clickBodyCenter(bearing);
  assert.equal(await page.evaluate(() => window.__bwStudio.selectedBodyId()), null, 'A through-hole center must not become a bounding-box hit.');
  const rootOccurrence = rootAssembly.occurrences[0].id;
  await page.locator('#bw-tree-search').fill(rootOccurrence);
  const visibility = page.locator('[data-occurrence-id="' + rootOccurrence + '"] [data-occurrence-action="visibility"]');
  for (const hidden of [true, false]) {
    const revision = await page.evaluate(() => window.__bwStudio.documentRevision());
    await visibility.click();
    await page.waitForFunction(revision => { const studio = window.__bwStudio; return studio.documentRevision() > revision
      && studio.appliedRevision() === studio.documentRevision() && studio.mode().kind === 'idle'; }, revision);
    await clickBodyCenter(targets[0]);
    assert.equal(await page.evaluate(() => window.__bwStudio.selectedBodyId()), hidden ? null : targets[0]);
  }
  assert.equal(hash(await page.evaluate(() => window.__bwStudio.docJson())), report.documentSha256);
  report.selectionControls = { multiSelectionHighlighted: highlighted.length, throughHoleMiss: true,
    hiddenOccurrenceMiss: true, restoredOccurrenceHit: true, canonicalDocumentUnchanged: true };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.httpRequests, []);
  report.ok = true;
} catch (error) { report.failure = String(error.stack || error); process.exitCode = 1; }
finally { await browser?.close(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ...report, report: output }));
