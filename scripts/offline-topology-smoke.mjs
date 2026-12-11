import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { studioV5RootPart } from '../src/static/studio-v5-runtime-document.js';
import { TOPOLOGY_BODY_ID, TOPOLOGY_FILLET_ID, TOPOLOGY_EDGE_REFERENCE, AMBIGUOUS_EDGE_SIGNATURE,
  createTopologyPlate, createAmbiguousFilletPlate, topologyPlateVolume } from '../tests/fixtures/topology-lifecycle.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--html', '--report', '--executable', '--channel'].includes(key) && process.argv[index + 1],
    'Use --executable PATH or --channel chrome|msedge, optionally --html PATH --report PATH.');
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report || 'reports/offline-topology/report.json');
const output = dirname(reportPath);
await mkdir(output, { recursive: true });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const browserExecutable = options.channel || options.executable || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge'
  : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const fixtureSource = 'tests/fixtures/topology-lifecycle.mjs';
const report = { schema: 'datumleaf.offline-topology/v1', ok: false,
  verifier: { path: 'scripts/offline-topology-smoke.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))),
    dependencies: [{ path: fixtureSource, sha256: sha256(await readFile(resolve(root, fixtureSource))) }] },
  htmlSha256: sha256(await readFile(htmlPath)),
  environment: { platform: process.platform, node: process.version, browserExecutable, browserChannel,
    protocol: 'file:', offline: true, headless: true, freshContext: true },
  checks: {}, states: [], errors: [], networkRequests: [] };
const near = (actual, expected, label, tolerance = 2e-5) =>
  assert(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance, `${label}: ${actual} differs from ${expected}`);
let browser, context, page;

async function freshPage() {
  await context?.close();
  context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const studio = window.__bwStudio;
    return studio?.mode().kind === 'idle' && studio.documentRevision() > 0
      && studio.appliedRevision() === studio.documentRevision();
  }, null, { timeout: 90000 });
}

async function state() {
  return page.evaluate(() => {
    const studio = window.__bwStudio;
    return { document: JSON.parse(studio.docJson()), canonicalHash: studio.canonicalHash(),
      revision: studio.documentRevision(), appliedRevision: studio.appliedRevision(),
      errors: studio.errors(), triangles: studio.triCount(), inventory: studio.topologyInventoryForTest(),
      bodies: studio.bodyResults().map(body => ({ bodyId: body.bodyId, geometry: body.geometry,
        error: body.error, lastValid: Boolean(body.lastValid) })) };
  });
}

async function settled(priorRevision) {
  await page.waitForFunction(prior => {
    const studio = window.__bwStudio;
    return studio?.mode().kind === 'idle' && studio.documentRevision() > prior
      && studio.appliedRevision() === studio.documentRevision();
  }, priorRevision, { timeout: 90000 });
  return state();
}

async function action(selector) {
  const prior = await page.evaluate(() => window.__bwStudio.documentRevision());
  await clickVisible(selector);
  return settled(prior);
}

async function clickVisible(selector) {
  const control = page.locator(selector);
  if (selector.startsWith('#bw-history ') && !await control.isVisible()) {
    const featureId = await control.evaluate(element => element.closest('.hist-item').dataset.sel);
    await page.locator('#bw-history .hi-sel[data-sel="' + featureId + '"]').click();
  }
  await control.click();
}

async function upload(path) {
  const prior = await page.evaluate(() => window.__bwStudio.documentRevision());
  await page.locator('#bw-open-file').setInputFiles(path);
  return settled(prior);
}

function verifyPlate(label, current, holes, width = 100, radius = 2) {
  assert.deepEqual(current.errors, [], label);
  assert.equal(current.bodies.length, 1);
  const body = current.bodies[0];
  assert.equal(body.bodyId, TOPOLOGY_BODY_ID);
  assert(!body.error && !body.lastValid && body.geometry.valid && body.geometry.brepValid);
  assert.equal(body.geometry.solidCount, 1); assert.equal(body.geometry.faceCount, 7 + holes.length);
  assert(current.triangles > 0);
  near(body.geometry.volume, topologyPlateVolume(width, holes.length, true, radius), label + ' volume');
  const cylinders = current.inventory.filter(entry => entry.owner.id === TOPOLOGY_BODY_ID
    && entry.topologySignature.topologyKind === 'cylindrical-face').map(entry => entry.topologySignature);
  assert.equal(cylinders.length, 1 + holes.length);
  const fillets = cylinders.filter(signature => Math.abs(signature.r - radius) < 1e-8);
  assert.equal(fillets.length, 1); near(fillets[0].a[0], -width / 2 + radius, label + ' fillet x');
  near(fillets[0].a[1], -30 + radius, label + ' fillet y'); near(Math.abs(fillets[0].d[2]), 1, label + ' fillet axis');
  for (const hole of holes) {
    assert.equal(cylinders.filter(signature => Math.abs(signature.r - 3) < 1e-8
      && Math.abs(signature.a[0] - (hole === 'left' ? -20 : 20)) < 1e-8 && Math.abs(signature.a[1]) < 1e-8).length, 1);
  }
  const part = studioV5RootPart(current.document);
  const fillet = part.features.find(feature => feature.id === TOPOLOGY_FILLET_ID);
  assert.deepEqual(fillet.edges, [TOPOLOGY_EDGE_REFERENCE], 'The authored persistent reference must survive all upstream edits');
  assert.deepEqual(part.features.filter(feature => feature.type === 'cut').map(feature => feature.id).sort(),
    holes.map(id => 'topology-hole-' + id).sort());
  report.states.push({ label, holes, width, canonicalHash: current.canonicalHash, volumeMm3: body.geometry.volume,
    radius, expectedVolumeMm3: topologyPlateVolume(width, holes.length, true, radius), faceCount: body.geometry.faceCount,
    filletAxis: fillets[0], authoredReference: fillet.edges[0] });
  return current;
}

async function save(filename) {
  const pending = page.waitForEvent('download', { timeout: 90000 });
  await page.locator('#bw-save-file').click();
  const download = await pending;
  assert.equal(await download.failure(), null); assert.match(download.suggestedFilename(), /\.mcad$/);
  const path = resolve(output, filename); await download.saveAs(path);
  return path;
}

try {
  browser = await chromium.launch({ headless: true,
    ...(options.channel ? { channel: options.channel } : { executablePath: browserExecutable }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version();
  await freshPage(); report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  const sourcePath = resolve(output, 'topology-two-holes.mcad');
  await writeFile(sourcePath, JSON.stringify(createTopologyPlate({ holes: ['left', 'right'], edge: TOPOLOGY_EDGE_REFERENCE })) + '\n');
  verifyPlate('original-two-holes', await upload(sourcePath), ['left', 'right']);
  await page.locator('#bw-history [data-edit="' + TOPOLOGY_FILLET_ID + '"]').click();
  assert.equal(await page.locator('#bw-pick-count').textContent(), '0 picked', 'The rounded source edge is no longer a display edge');
  await page.locator('#bw-pick-r').fill('2.5');
  verifyPlate('radius-only-edit', await action('#bw-pick-apply'), ['left', 'right'], 100, 2.5);
  verifyPlate('undo-radius-edit', await action('#bw-undo'), ['left', 'right']);
  report.checks.radiusOnlyEdit = { originalDisplayEdgeAbsent: true, newRadiusMm: 2.5,
    unchangedPersistentReference: true, exactGeometryAndUndoVerified: true };
  verifyPlate('delete-left-hole', await action('#bw-history [data-del="topology-hole-left"]'), ['right']);
  verifyPlate('undo-adds-left-hole', await action('#bw-undo'), ['left', 'right']);
  verifyPlate('redo-deletes-left-hole', await action('#bw-redo'), ['right']);
  verifyPlate('delete-last-hole', await action('#bw-history [data-del="topology-hole-right"]'), []);
  const beforeSave = verifyPlate('undo-adds-right-hole', await action('#bw-undo'), ['right']);
  report.checks.holeLifecycle = { deletedHoleIds: ['topology-hole-left', 'topology-hole-right'],
    addedThroughUndo: ['topology-hole-left', 'topology-hole-right'], unchangedReference: TOPOLOGY_EDGE_REFERENCE,
    exactVolumeAndFilletAxisCheckedAtEveryStep: true };
  const savedPath = await save('topology-reopened.mcad');
  assert.deepEqual(JSON.parse(await readFile(savedPath, 'utf8')), beforeSave.document);
  await page.screenshot({ path: resolve(output, 'topology-persistent-corner.png') });
  await freshPage();
  const reopened = verifyPlate('fresh-context-save-reopen', await upload(savedPath), ['right']);
  assert.deepEqual(reopened.document, beforeSave.document); assert.equal(reopened.canonicalHash, beforeSave.canonicalHash);
  report.checks.freshContextReopen = { canonicalHash: reopened.canonicalHash, projectSha256: sha256(await readFile(savedPath)),
    newBrowserContext: true, exactVolumeMm3: reopened.bodies[0].geometry.volume };

  // An actual pair of distinct BREP edges falls within the legacy signature
  // tolerance. No generated error, fake result or mutating test hook is used.
  await freshPage();
  const ambiguousPath = resolve(output, 'topology-ambiguous.mcad');
  await writeFile(ambiguousPath, JSON.stringify(createAmbiguousFilletPlate(AMBIGUOUS_EDGE_SIGNATURE)) + '\n');
  const ambiguous = await upload(ambiguousPath);
  assert.equal(ambiguous.errors.length, 1);
  assert.match(ambiguous.errors[0], /fillet: 2 edge candidates matched the stored signature/);
  assert.equal(ambiguous.triangles, 0); assert(ambiguous.bodies.every(body => !body.geometry && !body.lastValid));
  await clickVisible('#bw-history [data-diagnose-feature="ambiguous-fillet"]');
  await page.locator('#bw-v6-diagnostics').waitFor({ state: 'visible' });
  const diagnosis = await page.locator('#bw-v6-diagnostics-body').textContent();
  assert.match(diagnosis, /TOPOLOGY_REFERENCE_AMBIGUOUS/); assert.match(diagnosis, /reselect/i);
  await page.screenshot({ path: resolve(output, 'topology-ambiguity-diagnosis.png') });
  report.checks.ambiguityDiagnostic = { code: diagnosis.match(/TOPOLOGY_REFERENCE_AMBIGUOUS/)[0],
    featureId: 'ambiguous-fillet', noPublishedSolid: true, visibleDiagnosis: diagnosis };

  const rolledBack = await action('#bw-history [data-rollback-feature="ambiguous-stock"]');
  assert.deepEqual(rolledBack.errors, []); assert.equal(rolledBack.bodies.length, 1);
  near(rolledBack.bodies[0].geometry.volume, 0.02 * 10 * 12, 'Rolled-back stock volume');
  await page.locator('[data-cube-view="fit"]').click();
  const candidates = rolledBack.inventory.filter(entry => entry.topologySignature.kind === 'edge'
    && Math.abs(entry.topologySignature.l - AMBIGUOUS_EDGE_SIGNATURE.l) < 0.05
    && Math.hypot(...entry.topologySignature.p.map((value, index) => value - AMBIGUOUS_EDGE_SIGNATURE.p[index])) < 0.05);
  assert.equal(candidates.length, 2); assert.notEqual(candidates[0].stableId, candidates[1].stableId);
  await page.locator('#bw-history [data-edit="ambiguous-fillet"]').click();
  await page.locator('#bw-pick').waitFor({ state: 'visible' });
  const preselectedCount = await page.locator('#bw-pick-count').textContent();
  report.checks.ambiguousPicker = { actualCandidateCount: candidates.length,
    candidateStableIds: candidates.map(entry => entry.stableId), preselectedCount };
  assert.equal(preselectedCount, '0 picked', 'One ambiguous stored reference must never silently become multiple selected edges');
  await page.locator('#bw-pick-apply').click();
  assert.equal(await page.locator('#bw-pick').isVisible(), true, 'Apply must require an explicit replacement edge');
  const repairMessage = await page.locator('#bw-studio-msg').textContent();
  assert.match(repairMessage, /reselect|ambiguous|choose.*edge/i);
  assert.deepEqual((await state()).document, rolledBack.document);
  report.checks.ambiguousPicker.applyWithoutReselect = { rejected: true, message: repairMessage, documentUnchanged: true };

  // Locate, then genuinely click the canvas. Repeated clicks intentionally
  // select both candidates, then leave one chosen edge. Multi-edge selection
  // is legitimate when the user makes it; only ambiguous automatic expansion
  // from a single stored reference is forbidden.
  const target = await page.evaluate(signature => {
    const studio = window.__bwStudio;
    const matches = candidate => Math.abs(candidate.sig.l - signature.l) < 0.05
      && Math.hypot(...candidate.sig.p.map((value, index) => value - signature.p[index])) < 0.05;
    const canvas = document.querySelector('canvas[aria-label="3D modeling canvas"]');
    const bounds = canvas.getBoundingClientRect();
    for (let iy = 2; iy < 49; iy++) for (let ix = 2; ix < 49; ix++) {
      const fx = ix / 50, fy = iy / 50, choices = studio.pickCandidatesAt(fx, fy);
      const x = bounds.left + fx * bounds.width, y = bounds.top + fy * bounds.height;
      if (choices.length === 2 && choices.every(matches) && document.elementFromPoint(x, y) === canvas)
        return { x, y, signatures: choices.map(choice => choice.sig) };
    }
    return null;
  }, AMBIGUOUS_EDGE_SIGNATURE);
  assert(target, 'The actual canvas must expose the two overlapping source edges for explicit selection');
  for (const count of [1, 2, 1]) {
    await page.mouse.click(target.x, target.y);
    assert.equal(await page.locator('#bw-pick-count').textContent(), count + ' picked');
  }
  const chosen = await page.evaluate(() => window.__bwStudio.pickedEdgeSignatures());
  assert.equal(chosen.length, 1); assert.deepEqual(chosen[0], target.signatures[1]);
  assert.deepEqual((await state()).document, rolledBack.document);
  const repairedWithRollback = await action('#bw-pick-apply');
  const repairedFeature = studioV5RootPart(repairedWithRollback.document).features.find(feature => feature.id === 'ambiguous-fillet');
  assert.equal(repairedFeature.edges.length, 1); assert.equal(typeof repairedFeature.edges[0].name, 'string');
  assert(repairedFeature.edges[0].name.length > 0); assert.deepEqual(repairedFeature.edges[0].sig, chosen[0]);
  const repaired = await action('#bw-history [data-rollback-feature="ambiguous-stock"]');
  assert.deepEqual(repaired.errors, []); assert.equal(repaired.bodies.length, 1);
  const body = repaired.bodies[0]; assert(body.geometry.valid && body.geometry.brepValid && !body.error && !body.lastValid);
  assert.equal(body.geometry.solidCount, 1); assert.equal(body.geometry.faceCount, 7);
  near(body.geometry.volume, 0.02 * 10 * 12 - (1 - Math.PI / 4) * 0.002 ** 2 * 12, 'Explicit repaired edge volume', 1e-8);
  report.checks.explicitReselect = { genuineCanvasClicks: 3, selectionCounts: [1, 2, 1],
    explicitMultipleEdgesAllowed: true, persistedReference: repairedFeature.edges[0],
    exactVolumeMm3: body.geometry.volume, validSingleSolid: true };
  await page.screenshot({ path: resolve(output, 'topology-explicit-repair.png') });
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []);
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error.stack };
  if (page) {
    report.failure.live = await page.evaluate(() => ({ message: document.getElementById('bw-studio-msg')?.textContent,
      picker: { visible: !document.getElementById('bw-pick')?.hidden, count: document.getElementById('bw-pick-count')?.textContent },
      errors: window.__bwStudio?.errors(), mode: window.__bwStudio?.mode(),
      canonicalHash: window.__bwStudio?.canonicalHash() })).catch(() => null);
    await page.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {});
  }
} finally { await browser?.close(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure,
  errors: report.errors, networkRequests: report.networkRequests }, null, 2));
if (!report.ok) process.exitCode = 1;
