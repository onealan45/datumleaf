import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { travelProject, fourBarPose } from '../tests/fixtures/travel.mjs';
import { previewStudioAssemblyDrag } from '../src/static/studio-assembly-drag.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  assert(['--html', '--report', '--channel', '--executable'].includes(process.argv[i]) && process.argv[i + 1]);
  options[process.argv[i].slice(2)] = process.argv[i + 1];
}
assert(!(options.channel && options.executable));
const html = resolve(root, options.html || 'dist/Datumleaf.html');
const output = resolve(root, options.report || 'reports/offline-travel-inspection/report.json');
const directory = dirname(output);
await mkdir(directory, { recursive: true });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const source = JSON.parse(await readFile(resolve(root, 'tests/assembly-runtime/two-part-constrained.partmode.json'), 'utf8'));
const dependencies = ['tests/fixtures/travel.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json',
  'src/static/studio-assembly-drag.js', 'src/static/studio-v5-assembly.js', 'src/static/studio-assembly-constraint-core.js'];
const browserExecutable = options.channel || options.executable || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-travel-inspection/v1', ok: false,
  verifier: { path: 'scripts/offline-travel-inspection-smoke.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(dependencies.map(async path => ({ path, sha256: digest(await readFile(resolve(root, path))) }))) },
  htmlSha256: digest(await readFile(html)),
  environment: { platform: process.platform, browserExecutable, browserChannel, protocol: 'file:', offline: true, headless: true, freshContext: true },
  tolerances: { placementMm: 1e-5, clearanceMm: 1e-5, volumeMm3: 1e-6 }, checks: {}, errors: [], networkRequests: [] };
let browser, page;
const snapshot = () => page.evaluate(() => ({ document: JSON.parse(window.__bwStudio.docJson()),
  revision: window.__bwStudio.documentRevision(), canonicalHash: window.__bwStudio.canonicalHash(),
  bodies: window.__bwStudio.bodyResults().map(body => ({ bodyId: body.bodyId, bounds: body.geometry.bounds,
    valid: body.geometry.brepValid && body.geometry.valid && !body.error && !body.lastValid })) }));
async function settled(previous = -1) {
  await page.waitForFunction(prior => { const s = window.__bwStudio; return s?.mode().kind === 'idle'
    && s.documentRevision() > prior && s.appliedRevision() === s.documentRevision(); }, previous, { timeout: 90000 });
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
  const state = await snapshot();
  assert(state.bodies.every(body => body.valid));
  return state;
}
async function open(kind, width, height) {
  const path = resolve(directory, kind + '.mcad');
  await writeFile(path, JSON.stringify(travelProject(source, kind)) + '\n');
  await page?.context().close();
  const context = await browser.newContext({ offline: true, viewport: { width, height } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(html).href, { waitUntil: 'domcontentloaded' });
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  const initial = await settled();
  await page.locator('#bw-open-file').setInputFiles(path);
  const state = await settled(initial.revision);
  assert.equal(state.document.projectId, 'travel-' + kind);
  assert.equal(await page.locator('#bw-status-constraints').getAttribute('data-dof'), '1');
  await page.locator('[data-workspace="assembly"]').click();
  await page.locator('#bw-travel-inspection').click();
  await page.locator('#bw-travel-dialog').waitFor();
  return state;
}
const dialog = () => page.locator('#bw-travel-dialog');
const control = name => dialog().locator('[name="' + name + '"]');
async function sample(start, end, count, refused = false) {
  await control('start').fill(String(start));
  await control('end').fill(String(end));
  await control('count').fill(String(count));
  await dialog().locator('[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#bw-travel-results tbody') || document.querySelector('#bw-travel-dialog [role="alert"]').textContent);
  const message = await dialog().locator('[role="alert"]').textContent();
  if (refused) {
    assert(message);
    assert.equal(await dialog().locator('tbody').count(), 0);
    return message;
  }
  assert.equal(message, '');
  const records = await dialog().locator('tbody tr').evaluateAll(rows => rows.map(row => {
    const [offset, label, volume, clearance, dof, rank] = Array.from(row.cells, cell => cell.innerText);
    return { offset: +offset, state: row.dataset.state, label, volume: +volume, clearance: +clearance, dof: +dof, rank: +rank };
  }));
  assert.equal(records.length, count);
  assert(records.every(record => record.label && record.dof === 1));
  return records;
}
async function dragSlider(before) {
  await page.locator('[data-occurrence-id="moving"] [data-occurrence-action="select"]').click();
  await page.locator('[data-assembly-command="transform"]').click();
  await page.waitForFunction(() => window.__bwStudio.gizmoState().attached);
  const canvas = await page.locator('canvas[aria-label="3D modeling canvas"]').boundingBox();
  const camera = await page.evaluate(() => window.__bwStudio.viewportCameraForTest());
  const multiply = (matrix, vector) => vector.map((_, i) => vector.reduce((sum, value, j) => sum + matrix[j * 4 + i] * value, 0));
  const screen = z => {
    const [x, y, , w] = multiply(camera.projectionMatrix, multiply(camera.viewMatrix, [0, z, 0, 1]));
    return [canvas.x + (1 + x / w) * canvas.width / 2, canvas.y + (1 - y / w) * canvas.height / 2];
  };
  const [x, y] = screen(0), [zx, zy] = screen(1), scale = Math.hypot(zx - x, zy - y);
  const handle = distance => [x + distance * (zx - x) / scale, y + distance * (zy - y) / scale];
  const state = () => page.evaluate(() => window.__bwStudio.gizmoState());
  await page.screenshot({ path: resolve(directory, 'handle.png') });
  let pick;
  for (const distance of [36, 48, 28, 56, 20]) {
    await page.mouse.move(...handle(distance));
    if ((await state()).axis === 'Z') { pick = distance; break; }
  }
  assert(pick, 'No Z handle at ' + [x, y, zx, zy]);
  await page.mouse.down();
  assert((await state()).dragging);
  await page.mouse.move(...handle(pick + 50), { steps: 5 });
  const matrix = page.locator('#bw-v5-command-fields [name="matrix"]');
  const station = async () => Number((await matrix.inputValue()).split(',')[14]);
  const moved = await station();
  assert(moved > 0 && moved <= 100);
  assert.equal(await page.locator('#bw-v5-command-error').textContent(), '');
  await page.mouse.move(...handle(pick - 40), { steps: 6 });
  const refused = await station();
  assert(refused < 0);
  const error = await page.locator('#bw-v5-command-error').textContent();
  assert.match(error, /stops/);
  await page.mouse.up();
  await page.screenshot({ path: resolve(directory, 'refused.png') });
  await page.locator('#bw-v5-command-apply').click();
  assert(await page.locator('#bw-v5-command').isVisible());
  assert.deepEqual(await snapshot(), before);
  await page.mouse.move(...handle(pick));
  assert.equal((await state()).axis, 'Z');
  await page.mouse.down();
  await page.mouse.move(...handle(pick + 50), { steps: 5 });
  await page.mouse.up();
  const applied = await station();
  assert(applied > 0 && applied <= 100);
  await page.locator('#bw-v5-command-apply').click();
  const after = await settled(before.revision);
  const [base, moving] = after.document.assemblyDefinitions[0].occurrences;
  assert.deepEqual(base, before.document.assemblyDefinitions[0].occurrences[0]);
  near(moving.baseTransform[14], applied);
  near(after.bodies.find(body => body.bodyId.startsWith('moving:')).bounds[0][2], applied);
  assert.equal(await page.locator('#bw-status-constraints').getAttribute('data-dof'), '1');
  return { moved, refused, error, applied, fixedPreserved: true };
}

async function inspectStaticPose(station, mode) {
  const before = await snapshot();
  await page.locator('[data-occurrence-id="moving"] [data-occurrence-action="select"]').click();
  await page.locator('[data-assembly-command="transform"]').click();
  const matrix = before.document.assemblyDefinitions[0].occurrences.find(entry => entry.id === 'moving').baseTransform;
  matrix[14] = station;
  await page.locator('#bw-v5-command-fields [name="matrix"]').fill(matrix.join(', '));
  await page.locator('#bw-v5-command-apply').click();
  const current = await settled(before.revision);
  for (const id of ['base', 'moving']) await page.locator('[data-occurrence-export="' + id + '"]').check();
  await page.locator('[data-inspection-command="' + mode + '"]:visible').click();
  await page.waitForFunction(hash => window.__bwStudio.inspectionResult()?.effectiveDocumentHash === hash, current.canonicalHash);
  const result = await page.evaluate(() => window.__bwStudio.inspectionResult());
  assert.deepEqual(result.errors, []);
  assert.equal(result.pairs.length, 1);
  const label = await page.locator('.inspection-results').innerText();
  const pair = result.pairs[0];
  if (station === 8) assert.match(label, /Contact|接觸/);
  assert.deepEqual(await snapshot(), current);
  await page.locator('[data-inspection-context="clear"]').click();
  return { state: pair.state, volume: pair.interferenceVolumeMm3, clearance: pair.minimumClearanceMm, label };
}

function near(actual, expected) { assert(Math.abs(actual - expected) < 1e-5, actual + ' differs from ' + expected); }

try {
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: browserExecutable }),
    args: ['--enable-automation', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version();
  const before = await open('slider', 1366, 768);
  const slider = await sample(0, 12, 4);
  assert.deepEqual(slider.map(({ offset, state, volume, clearance, rank }) => [offset, state, volume, clearance, rank]), [
    [0, 'interference', 768, 0, 5], [4, 'interference', 384, 0, 5], [8, 'contact', 0, 0, 5], [12, 'clearance', 0, 4, 5],
  ]);
  await page.screenshot({ path: resolve(directory, 'slider.png') });
  const reverse = await sample(100, 0, 5);
  assert.deepEqual(reverse.map(row => row.clearance), [92, 67, 42, 17, 0]);
  const refusal = await sample(0, 101, 2, true);
  assert.match(refusal, /Sample 2.*101/);
  await control('right').selectOption(await control('left').inputValue());
  const sameBody = await sample(0, 100, 2, true);
  await dialog().locator('[type="button"]').click();
  assert.deepEqual(await snapshot(), before);
  report.checks.slider = { slider, reverse, refusal, sameBody, preserved: true };
  report.checks.pointerDrag = await dragSlider(before);
  const poses = [await inspectStaticPose(2, 'interference'), await inspectStaticPose(8, 'interference'), await inspectStaticPose(12, 'clearance')];
  assert.deepEqual(poses.map(row => [row.state, row.volume, row.clearance]), [
    ['interference', 576, 0], ['contact', 0, 0], ['clearance', 0, 4],
  ]);
  report.checks.staticPoses = poses;
  const loop = await open('four-bar', 1920, 1080);
  await control('mateId').selectOption('input');
  await control('left').selectOption('coupler:body-moving-block');
  await control('right').selectOption('base:body-base-block');
  const samples = await sample(-15, 45, 5);
  assert.deepEqual(samples.map(row => row.offset), [-15, 0, 15, 30, 45]);
  let project = loop.document;
  for (const row of samples) {
    const degrees = row.offset + 45;
    const expected = fourBarPose(degrees);
    assert.equal(row.rank, 17);
    assert.equal(row.state, 'clearance');
    const x = expected.coupler[12], y = expected.coupler[13];
    near(row.clearance, Math.hypot(Math.max(0, x - 16), Math.max(0, y - 9)));
    const drag = previewStudioAssemblyDrag(project, 'crank', expected.crank);
    for (const [id, transform] of Object.entries(expected)) {
      drag.occurrenceTransforms[id].forEach((value, i) => near(value, transform[i]));
      assert.equal(drag.solver.degreesOfFreedom[id], id === 'base' ? 0 : 1);
    }
    project = drag.project;
  }
  await page.screenshot({ path: resolve(directory, 'four-bar.png') });
  await dialog().locator('[type="button"]').click();
  assert.deepEqual(await snapshot(), loop);
  report.checks.fourBar = { samples, preserved: true, independentlyCheckedPoses: true };
  const short = await open('short-coupler', 1440, 900);
  await control('mateId').selectOption('input');
  const unreachable = await sample(0, 30, 3, true);
  assert.match(unreachable, /Sample 3.*30/);
  assert.deepEqual(await snapshot(), short);
  await page.screenshot({ path: resolve(directory, 'unreachable.png') });
  report.checks.unreachableLoop = { unreachable, preserved: true };
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.networkRequests, []);
  report.ok = true;
} catch (error) {
  report.failure = String(error.stack || error);
  await page?.screenshot({ path: resolve(directory, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
