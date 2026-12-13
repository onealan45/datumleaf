import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { sketchExtensionProject, lineExtensionSketch, arcExtensionSketch, blankSketchExtensionProject } from '../tests/fixtures/sketch-extend.mjs';
import { studioV5CanonicalHash, studioV5RootPart } from '../src/static/studio-v5-runtime-document.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  assert(['--html', '--report', '--executable', '--channel'].includes(process.argv[i]) && process.argv[i + 1]);
  options[process.argv[i].slice(2)] = process.argv[i + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report || 'reports/offline-sketch-extend/report.json'), output = dirname(reportPath);
await mkdir(output, { recursive: true });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const executable = options.executable || process.env.PUPPETEER_EXECUTABLE_PATH || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const dependencies = ['tests/fixtures/sketch-extend.mjs', 'src/static/studio-v5-runtime-document.js'];
const report = { schema: 'datumleaf.offline-sketch-extend/v1', ok: false, startedAt: new Date().toISOString(),
  htmlSha256: sha256(await readFile(htmlPath)),
  verifier: { path: 'scripts/offline-sketch-extend-smoke.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(dependencies.map(async path => ({ path, sha256: sha256(await readFile(resolve(root, path))) }))) },
  environment: { platform: process.platform, node: process.version, browserExecutable: options.channel || executable,
    browserChannel, protocol: 'file:', offline: true, headless: true, freshContext: true },
  fixtureOrigin: 'Typed open sketch creation; extension, constraints, extrusion, Undo/Redo and Save use visible controls and actual pointer input only.',
  checks: {}, downloads: [], errors: [], networkRequests: [] };
const near = (a, b, label, tolerance = 1e-6) => assert(Number.isFinite(a) && Math.abs(a - b) <= tolerance, `${label}: ${a} != ${b}`);
const initial = sketchExtensionProject(), fixturePath = resolve(output, 'open-extension-profiles.mcad');
await writeFile(fixturePath, JSON.stringify(initial) + '\n');
let browser, context, page, activeProjectId = initial.projectId;
const state = () => page.evaluate(() => ({ document: JSON.parse(window.__bwStudio.docJson()),
  revision: window.__bwStudio.documentRevision(), errors: window.__bwStudio.errors(),
  bodies: window.__bwStudio.bodyResults().map(body => ({ bodyId: body.bodyId, geometry: body.geometry, error: body.error, lastValid: Boolean(body.lastValid) })) }));
const constrained = (document, id) => studioV5RootPart(document).sketches.find(sketch => sketch.id === id).constrained;
async function settled(prior = -1) {
  await page.waitForFunction(({ previous, projectId }) => {
    const s = window.__bwStudio;
    return s?.projectId() === projectId && s.mode().kind === 'idle'
      && s.documentRevision() > previous && s.appliedRevision() === s.documentRevision();
  }, { previous: prior, projectId: activeProjectId }, { timeout: 120000 });
  const result = await state(); assert.deepEqual(result.errors, []); return result;
}
async function open(path) {
  activeProjectId = JSON.parse(await readFile(path, 'utf8')).projectId;
  await context?.close();
  context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  page = await context.newPage();
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  page.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle' && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision(), null, { timeout: 120000 });
  await page.locator('#bw-open-file').setInputFiles(path); return settled();
}
async function openMembers(id) {
  await page.locator('[data-workspace="solid"]').click(); await page.locator('#bw-sketch-reuse-open').click();
  await page.locator('#bw-sketch-reuse-sketch').selectOption(id); await page.locator('#bw-sketch-reuse-edit-members').click();
  await page.waitForFunction(id => {
    const s = window.__bwStudio.sketchVisualState(); return s?.visible && s.memberTarget?.id === id && s.solverStatus === 'ok';
  }, id);
}
async function clickPoint(at) {
  const location = await page.evaluate(([x, y]) => {
    const rect = document.getElementById('bw-sketch-canvas').getBoundingClientRect(), view = window.__bwStudio.sketchViewForTest();
    return { x: rect.left + rect.width / 2 + (x - view.cx) * view.pxPerMm,
      y: rect.top + rect.height / 2 - (y - view.cy) * view.pxPerMm,
      rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } };
  }, at);
  assert(location.x > location.rect.left + 2 && location.x < location.rect.right - 2 && location.y > location.rect.top + 2 && location.y < location.rect.bottom - 2, 'Endpoint must be visible in the actual sketch canvas');
  await page.mouse.click(location.x, location.y);
}
const draft = () => page.evaluate(() => window.__bwStudio.sketchDraftForTest().sketch.constrained);
async function message(pattern) {
  await page.locator('#bw-studio-msg').waitFor({ state: 'visible' });
  await page.waitForFunction(source => new RegExp(source, 'i').test(document.getElementById('bw-studio-msg').textContent), pattern.source);
  return page.locator('#bw-studio-msg').innerText();
}
async function applyMembers() {
  const previous = (await state()).revision;
  await page.locator('#bw-sk-apply').click();
  await page.waitForFunction(() => !window.__bwStudio.sketchVisualState().visible);
  await page.locator('#bw-sketch-reuse-close').click(); return settled(previous);
}
async function extrude(id, name) {
  await page.locator('[data-workspace="solid"]').click(); await page.locator('#bw-sketch-reuse-open').click();
  await page.locator('#bw-sketch-reuse-sketch').selectOption(id); await page.locator('#bw-sketch-reuse-extrude').click();
  await page.locator('#bw-v5-command-form [name="height"]').fill('4');
  await page.locator('#bw-v5-command-form [name="name"]').fill(name);
  const previous = (await state()).revision;
  await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(() => !document.getElementById('bw-v5-command').open); return settled(previous);
}
function assertExtended(sketch, source, endpoint) {
  assert.deepEqual(sketch.entities.map(e => e.id), source.entities.map(e => e.id));
  assert.deepEqual(sketch.constraints.slice(0, source.constraints.length), source.constraints);
  assert.equal(sketch.constraints.length, source.constraints.length + 1);
  assert.deepEqual(sketch.constraints.at(-1), { id: 'constraint-extend-coincident-1', kind: 'coincident', a: 'end', b: 'corner' });
  sketch.entities.find(e => e.id === 'end').at.forEach((v, i) => near(v, endpoint[i], 'Extended endpoint'));
  for (const original of source.entities.filter(e => e.id !== 'end')) assert.deepEqual(sketch.entities.find(e => e.id === original.id), original);
}
async function exactBodies() {
  const bodies = (await settled()).bodies.sort((a, b) => a.geometry.volume - b.geometry.volume); assert.equal(bodies.length, 2);
  for (const body of bodies) assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.error && !body.lastValid);
  near(bodies[0].geometry.volume, 320, 'Rectangle volume'); near(bodies[1].geometry.volume, 200 * Math.PI, 'Semicircle volume');
  near(bodies[0].geometry.surfaceArea, 304, 'Rectangle area'); near(bodies[1].geometry.surfaceArea, 140 * Math.PI + 80, 'Semicircle area');
  const inventory = await page.evaluate(() => window.__bwStudio.topologyInventoryForTest());
  const named = bodies.map(body => {
    const own = inventory.filter(entry => entry.owner?.id === body.bodyId), counts = {};
    for (const kind of ['face', 'edge', 'vertex']) {
      counts[kind] = own.filter(entry => entry.topologySignature?.kind === kind).length;
      assert.equal(counts[kind], body.geometry[kind + 'Count'], 'Every exact ' + kind + ' has unique persistent identity');
    }
    return { bodyId: body.bodyId, counts };
  });
  return { bodies, named };
}
async function newMembers(name) {
  await page.locator('[data-workspace="solid"]').click(); await page.locator('#bw-sketch-reuse-open').click();
  await page.locator('#bw-sketch-reuse-promote-name').fill(name); await page.locator('#bw-sketch-reuse-create').click();
  await page.waitForFunction(() => window.__bwStudio.sketchVisualState()?.visible && window.__bwStudio.sketchVisualState().memberTarget?.kind === 'sketch-create');
  return page.evaluate(() => window.__bwStudio.sketchVisualState().memberTarget.id);
}
async function authorEllipse() {
  const fixture = resolve(output, 'blank-ellipse.mcad');
  await writeFile(fixture, JSON.stringify(blankSketchExtensionProject()) + '\n');
  await open(fixture);
  const id = await newMembers('Constrained ellipse');
  await page.locator('[data-sktool="ellipse"]').click();
  await clickPoint([0, 0]); await clickPoint([16, 8]);
  await page.waitForFunction(() => window.__bwStudio.sketchDraftForTest().sketch.constrained.entities.some(e => e.kind === 'ellipse'));
  const draftState = await page.evaluate(() => window.__bwStudio.sketchVisualState());
  assert.equal(draftState.dof, 0); assert.equal(draftState.solverStatus, 'ok');
  const radius = page.locator('[data-cdim="1"]');
  await radius.fill('18'); await radius.press('Tab');
  await page.waitForFunction(() => Number(window.__bwStudio.sketchDraftForTest().sketch.constrained.constraints[1].value) === 18);
  await page.screenshot({ path: resolve(output, 'edited-ellipse.png') });
  await applyMembers();
  const result = await extrude(id, 'Constrained ellipse');
  assert.equal(result.bodies.length, 1);
  const body = result.bodies[0];
  assert(body.geometry.valid && body.geometry.brepValid && !body.lastValid);
  near(body.geometry.volume, 18 * 8 * Math.PI * 4, 'Edited ellipse volume');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
  const saved = resolve(output, 'ellipse.mcad'); await download.saveAs(saved);
  const reopened = await open(saved);
  assert.equal(studioV5CanonicalHash(reopened.document), studioV5CanonicalHash(result.document));
  assert.deepEqual(reopened.bodies, result.bodies);
  report.checks.constrainedEllipse = { dof: draftState.dof, rx: 18, ry: 8, volume: body.geometry.volume, savedReopen: true };
}
async function authorConstructionAndExtend() {
  const blankPath = resolve(output, 'blank-authoring.mcad'); await writeFile(blankPath, JSON.stringify(blankSketchExtensionProject()) + '\n');
  const blank = await open(blankPath), part = studioV5RootPart(blank.document);
  assert.equal(part.sketches.length, 0); assert.equal(part.features.length, 0); assert.equal(blank.bodies.length, 0);
  const sketchId = await newMembers('Authored construction and open line');
  await page.locator('[data-sktool="construction"]').click(); await clickPoint([10, -4]); await clickPoint([10, 12]);
  await page.waitForFunction(() => window.__bwStudio.sketchDraftForTest().sketch.constrained.entities.some(e => e.kind === 'line' && e.construction));
  let current = await draft(); assert.equal(current.entities.length, 3);
  const guide = current.entities.find(e => e.kind === 'line'), guideEntities = structuredClone(current.entities);
  assert.equal(guide.construction, true);
  await page.locator('[data-sktool="line"]').click(); await clickPoint([0, 0]); await clickPoint([6, 0]);
  assert.equal(await page.locator('#bw-sk-finish-open').isEnabled(), true); await page.locator('#bw-sk-finish-open').click();
  current = await draft(); const openLine = current.entities.find(e => e.kind === 'line' && !e.construction);
  assert(openLine); assert.equal(current.entities.filter(e => e.kind === 'line').length, 2);
  assert.deepEqual(current.entities.find(e => e.id === openLine.a).at, [0, 0]); assert.deepEqual(current.entities.find(e => e.id === openLine.b).at, [6, 0]);
  const beforeExtension = structuredClone(current);
  await page.locator('[data-sktool="extend"]').click(); await clickPoint([6, 0]); await clickPoint([10, 4]);
  await page.waitForFunction(id => window.__bwStudio.sketchDraftForTest().sketch.constrained.entities.find(e => e.id === id).at[0] === 10, openLine.b);
  current = await draft(); assert.deepEqual(current.entities.map(e => e.id), beforeExtension.entities.map(e => e.id));
  assert.deepEqual(current.constraints.slice(0, beforeExtension.constraints.length), beforeExtension.constraints);
  assert.deepEqual(current.entities.filter(e => guideEntities.some(original => original.id === e.id)), guideEntities);
  assert(current.constraints.some(c => c.kind === 'pointOnLine' && c.point === openLine.b && c.line === guide.id));
  await page.locator('[data-sktool="line"]').click();
  for (const at of [[10, 0], [10, 8], [0, 8], [0, 0]]) await clickPoint(at);
  await page.locator('#bw-sk-finish-open').click(); current = await draft();
  assert.equal(current.entities.filter(e => e.kind === 'line' && !e.construction).length, 4);
  assert.equal(current.entities.filter(e => e.kind === 'line' && e.construction).length, 1);
  assert.equal(studioV5CanonicalHash((await state()).document), studioV5CanonicalHash(blank.document));
  await applyMembers(); const built = await extrude(sketchId, 'Authored rectangle'); assert.equal(built.bodies.length, 1);
  const body = built.bodies[0]; assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.error && !body.lastValid);
  near(body.geometry.volume, 320, 'Authored rectangle volume excludes guide'); near(body.geometry.surfaceArea, 304, 'Authored rectangle area excludes guide');
  assert.deepEqual(body.geometry.bounds, [[0, 0, 0], [10, 8, 4]]);
  const canonicalHash = studioV5CanonicalHash(built.document);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
  assert.equal(await download.failure(), null); const filename = 'authored-construction.mcad', savedPath = resolve(output, filename);
  await download.saveAs(savedPath); const bytes = await readFile(savedPath);
  assert.equal(studioV5CanonicalHash(JSON.parse(bytes.toString('utf8'))), canonicalHash);
  report.downloads.push({ filename, suggestedFilename: download.suggestedFilename(), bytes: bytes.length, sha256: sha256(bytes) });
  const reopened = await open(savedPath); assert.equal(studioV5CanonicalHash(reopened.document), canonicalHash); assert.deepEqual(reopened.bodies, built.bodies);
  assert.deepEqual(constrained(reopened.document, sketchId), constrained(built.document, sketchId));
  await newMembers('Closed line compatibility'); await page.locator('[data-sktool="line"]').click();
  for (const at of [[-20, -10], [-10, -10], [-10, 0], [-20, 0], [-20, -10]]) await clickPoint(at);
  const legacy = await draft(); assert.equal(legacy.entities.filter(e => e.kind === 'line').length, 4);
  assert.equal(legacy.entities.filter(e => e.kind === 'point').length, 4);
  await page.locator('#bw-sk-cancel').click(); await page.locator('#bw-sketch-reuse-close').click();
  assert.equal(studioV5CanonicalHash((await settled()).document), canonicalHash);
  report.checks.humanAuthoredConstruction = { emptyStart: { sketches: 0, features: 0, bodies: 0 }, sketchId,
    guide: { entityId: guide.id, a: guide.a, b: guide.b, start: [10, -4], end: [10, 12], construction: true },
    line: { entityId: openLine.id, a: openLine.a, b: openLine.b, start: [0, 0], before: [6, 0], after: [10, 0] },
    sourceIdsAndConstraintsPreserved: true, guideUnchanged: true, constrained: constrained(built.document, sketchId), body,
    canonicalHash, reopenedHash: studioV5CanonicalHash(reopened.document), projectSha256: sha256(bytes),
    closedPathCompatibility: { lines: 4, points: 4, cancelledDraftPreservedDocument: true } };
}
try {
  browser = await chromium.launch({ headless: true, ...(options.channel ? { channel: options.channel } : { executablePath: executable }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version(); await authorEllipse(); await authorConstructionAndExtend(); const original = await open(fixturePath);
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent); assert.equal(original.bodies.length, 0);
  if (await page.locator('html').getAttribute('lang') !== 'en') await page.locator('#formcad-language').click();
  await openMembers('line-profile');
  assert.match(await page.locator('[data-sktool="extend"]').innerText(), /Extend/);
  await page.locator('#formcad-language').click(); assert.match(await page.locator('[data-sktool="extend"]').innerText(), /延伸/);
  await page.locator('#formcad-language').click();
  report.checks.bilingualTool = { english: 'Extend', traditionalChinese: '延伸', visible: true };
  const untouched = JSON.stringify(await draft());
  await page.locator('[data-sktool="extend"]').click(); await clickPoint([0, 0]);
  const endpointMessage = await message(/overlapping endpoints.*ambiguous/); assert.equal(JSON.stringify(await draft()), untouched);
  await clickPoint([6, 0]); await clickPoint([10, 8]);
  const boundaryMessage = await message(/overlapping boundaries.*ambiguous/); assert.equal(JSON.stringify(await draft()), untouched);
  await clickPoint([5, 8]);
  const finiteMessage = await message(/No forward intersection/); assert.equal(JSON.stringify(await draft()), untouched);
  report.checks.uniqueAndFiniteSelection = { endpointMessage, boundaryMessage, finiteMessage, draftUnchanged: true,
    activeDocumentHash: studioV5CanonicalHash((await state()).document), beforeDocumentHash: studioV5CanonicalHash(original.document) };
  assert.equal(report.checks.uniqueAndFiniteSelection.activeDocumentHash, report.checks.uniqueAndFiniteSelection.beforeDocumentHash);
  await page.locator('[data-sktool="select"]').click();
  await page.locator('#bw-sk-constraint-kind').selectOption('length');
  await page.locator('[data-cfield="line"]').selectOption('extend-line'); await page.locator('[data-cvalue]').fill('6');
  await page.locator('#bw-sk-constraint-add').click();
  await page.waitForFunction(() => window.__bwStudio.sketchDraftForTest().sketch.constrained.constraints.some(c => c.kind === 'length' && c.driving !== false && c.value === 6));
  const held = await draft(), holding = held.constraints.find(c => c.kind === 'length' && c.driving !== false);
  await page.locator('[data-sktool="extend"]').click(); await clickPoint([6, 0]); await clickPoint([10, 4]);
  const conflictMessage = await message(/Extend not applied:.*constraint/);
  assert.deepEqual(await draft(), held); assert.equal(studioV5CanonicalHash((await state()).document), studioV5CanonicalHash(original.document));
  report.checks.drivingDimensionRefused = { message: conflictMessage, constraint: holding, beforeDraftSha256: sha256(JSON.stringify(held)),
    afterDraftSha256: sha256(JSON.stringify(await draft())), activeDocumentUnchanged: true };
  await page.locator(`[data-constraint-id="${holding.id}"] [data-cdel]`).click();
  await page.locator('[data-sktool="extend"]').click(); await clickPoint([6, 0]); await clickPoint([10, 4]);
  await page.waitForFunction(() => window.__bwStudio.sketchDraftForTest().sketch.constrained.entities.find(e => e.id === 'end').at[0] === 10);
  const lineDraft = await draft(), lineVisual = await page.evaluate(() => window.__bwStudio.sketchVisualState());
  assertExtended(lineDraft, lineExtensionSketch(), [10, 0]); assert.equal(lineVisual.solverStatus, 'ok'); assert.equal(lineVisual.dof, 0);
  const lineState = await applyMembers(); assertExtended(constrained(lineState.document, 'line-profile'), lineExtensionSketch(), [10, 0]);
  report.checks.lineExtension = { constrained: constrained(lineState.document, 'line-profile'), endpoint: [10, 0], dof: lineVisual.dof,
    status: lineVisual.solverStatus, sourceEntityId: 'extend-line', sourcePointId: 'end', documentHash: studioV5CanonicalHash(lineState.document) };
  await page.locator('#bw-undo').click(); const undone = await settled(lineState.revision);
  assert.deepEqual(constrained(undone.document, 'line-profile'), constrained(original.document, 'line-profile'));
  await page.locator('#bw-redo').click(); const redone = await settled(undone.revision);
  assert.equal(studioV5CanonicalHash(redone.document), studioV5CanonicalHash(lineState.document));
  report.checks.undoRedo = { beforeHash: studioV5CanonicalHash(original.document), undoHash: studioV5CanonicalHash(undone.document),
    extendedHash: studioV5CanonicalHash(lineState.document), redoHash: studioV5CanonicalHash(redone.document) };
  assert.equal(report.checks.undoRedo.beforeHash, report.checks.undoRedo.undoHash);
  await openMembers('arc-profile'); await page.locator('[data-sktool="extend"]').click(); await clickPoint([30, 10]); await clickPoint([30, 0]);
  await page.waitForFunction(() => window.__bwStudio.sketchDraftForTest().sketch.constrained.entities.find(e => e.id === 'end').at[0] === 20);
  const arcDraft = await draft(), arcVisual = await page.evaluate(() => window.__bwStudio.sketchVisualState());
  assertExtended(arcDraft, arcExtensionSketch(), [20, 0]); assert.equal(arcVisual.solverStatus, 'ok'); assert.equal(arcVisual.dof, 0);
  const arcState = await applyMembers(); assertExtended(constrained(arcState.document, 'arc-profile'), arcExtensionSketch(), [20, 0]);
  report.checks.arcExtension = { constrained: constrained(arcState.document, 'arc-profile'), endpoint: [20, 0], dof: arcVisual.dof,
    status: arcVisual.solverStatus, sourceEntityId: 'extend-arc', sourcePointId: 'end', center: [30, 0], radius: 10, ccw: true };
  await extrude('line-profile', 'Extended rectangle'); await extrude('arc-profile', 'Extended semicircle');
  const exact = await exactBodies(); report.checks.exactExtrusions = exact;
  await page.screenshot({ path: resolve(output, 'extended-exact-solids.png') });
  const finalState = await state();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
  assert.equal(await download.failure(), null); const savedPath = resolve(output, 'extended-profiles.mcad'); await download.saveAs(savedPath);
  const bytes = await readFile(savedPath), saved = JSON.parse(bytes.toString('utf8'));
  assert.equal(studioV5CanonicalHash(saved), studioV5CanonicalHash(finalState.document));
  report.downloads.push({ filename: 'extended-profiles.mcad', suggestedFilename: download.suggestedFilename(), bytes: bytes.length, sha256: sha256(bytes) });
  const reopened = await open(savedPath); assert.equal(studioV5CanonicalHash(reopened.document), studioV5CanonicalHash(finalState.document));
  assert.deepEqual(await exactBodies(), exact);
  report.checks.freshContextReopen = { beforeHash: studioV5CanonicalHash(finalState.document), afterHash: studioV5CanonicalHash(reopened.document),
    exactGeometryUnchanged: true, projectSha256: sha256(bytes), lineEndpoint: constrained(reopened.document, 'line-profile').entities.find(e => e.id === 'end').at,
    arcEndpoint: constrained(reopened.document, 'arc-profile').entities.find(e => e.id === 'end').at };
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  if (page) { await page.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {}); report.lastState = await state().catch(() => null); }
} finally {
  await browser?.close(); report.completedAt = new Date().toISOString();
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
