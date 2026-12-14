import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { studioV5Measurements } from '../src/static/studio-v5-inspection.js';
import { studioV5CanonicalHash, canonicalStudioV5Project } from '../src/static/studio-v5-runtime-document.js';
import { createMeasurementAssembly, createMeasurementRing, measurementBoxOracle, measurementRingOracle,
  MEASUREMENT_HEIGHT, MEASUREMENT_RING, MEASUREMENT_RING_EDITED_DIAMETER } from '../tests/fixtures/measurement-ui.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--html', '--report', '--executable', '--channel'].includes(key) && process.argv[index + 1],
    'Use --executable PATH or --channel chrome|msedge, optionally --html PATH --report PATH.');
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report || 'reports/offline-measurement/report.json'), output = dirname(reportPath);
await mkdir(output, { recursive: true });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const browserExecutable = options.channel || options.executable || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge'
  : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const dependencies = ['tests/fixtures/measurement-ui.mjs', 'tests/assembly-runtime/two-part-constrained.partmode.json',
  'src/static/formcad-equipment.js', 'src/static/studio-v5-runtime-document.js', 'src/static/studio-v5-inspection.js'];
const report = { schema: 'datumleaf.offline-measurement/v1', ok: false,
  verifier: { path: 'scripts/offline-measurement-smoke.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(dependencies.map(async path => ({ path, sha256: sha256(await readFile(resolve(root, path))) }))) },
  htmlSha256: sha256(await readFile(htmlPath)),
  environment: { platform: process.platform, node: process.version, browserExecutable, browserChannel,
    protocol: 'file:', offline: true, headless: true, freshContext: true },
  tolerances: { scalarAndCoordinate: 1e-7, boundingBoxMm: 1e-6 },
  checks: {}, authored: [], errors: [], networkRequests: [] };
const expectedKinds = ['bounding-box', 'minimum-clearance', 'coordinate', 'point-distance', 'edge-length',
  'radius', 'diameter', 'face-angle', 'wall-thickness'].sort();
const near = (actual, expected, label, tolerance = 1e-7) =>
  assert(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance, `${label}: ${actual} differs from ${expected}`);
const pointNear = (actual, expected, label, tolerance = 1e-7) => {
  assert.equal(actual.length, expected.length, label); actual.forEach((value, index) => near(value, expected[index], label + '[' + index + ']', tolerance));
};
const at = (actual, expected, tolerance = 1e-6) => Array.isArray(actual) && actual.length === expected.length
  && actual.every((value, index) => Math.abs(value - expected[index]) < tolerance);
let browser, context, page;
const field = name => page.locator('#bw-v5-command-fields [name="' + name + '"]');
const documentState = () => page.evaluate(() => ({ document: JSON.parse(window.__bwStudio.docJson()),
  canonicalHash: window.__bwStudio.canonicalHash(), revision: window.__bwStudio.documentRevision() }));

async function settled(prior = -1) {
  await page.waitForFunction(previous => {
    const studio = window.__bwStudio;
    return studio?.mode().kind === 'idle' && studio.documentRevision() > previous
      && studio.appliedRevision() === studio.documentRevision();
  }, prior, { timeout: 90000 });
  const result = await page.evaluate(() => ({ errors: window.__bwStudio.errors(), bodies: window.__bwStudio.bodyResults()
    .map(body => ({ bodyId: body.bodyId, sourceBodyId: body.sourceBodyId, geometry: body.geometry,
      occurrenceInstance: body.occurrenceInstance, error: body.error, lastValid: Boolean(body.lastValid) })) }));
  assert.deepEqual(result.errors, []);
  assert(result.bodies.length > 0 && result.bodies.every(body => body.geometry?.valid && body.geometry?.brepValid && !body.error && !body.lastValid));
  return result;
}

async function open(path) {
  await context?.close();
  context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle'
    && window.__bwStudio.documentRevision() > 0 && window.__bwStudio.appliedRevision() === window.__bwStudio.documentRevision(), null, { timeout: 90000 });
  const prior = (await documentState()).revision;
  await page.locator('#bw-open-file').setInputFiles(path);
  return settled(prior);
}

async function openTool(command) {
  await page.locator('[data-inspection-command="' + command + '"]:visible').click();
  await page.waitForFunction(() => document.getElementById('bw-v5-command').open);
  assert.equal(await page.locator('#bw-v5-command-error').textContent(), '');
}

async function applyDialog() {
  const prior = (await documentState()).revision;
  const previousError = await page.locator('#bw-v5-command-error').textContent();
  await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(previous => !document.getElementById('bw-v5-command').open
    || (document.getElementById('bw-v5-command-error').textContent.length > 0
      && document.getElementById('bw-v5-command-error').textContent !== previous), previousError, { timeout: 90000 });
  assert.equal(await page.locator('#bw-v5-command').evaluate(element => element.open), false,
    await page.locator('#bw-v5-command-error').textContent());
  return settled(prior);
}

async function inspect(mode, selector = '[data-inspection-command="' + mode + '"]:visible') {
  const before = await documentState();
  await page.locator(selector).click();
  await page.waitForFunction(({ mode, hash }) => {
    const result = window.__bwStudio.inspectionResult();
    return result?.mode === mode && result.effectiveDocumentHash === hash;
  }, { mode, hash: before.canonicalHash }, { timeout: 90000 });
  const result = await page.evaluate(() => window.__bwStudio.inspectionResult());
  assert.deepEqual(result.errors, []); assert.equal((await documentState()).canonicalHash, before.canonicalHash);
  assert.equal(await page.locator('#bw-context').isVisible(), true);
  return result;
}

async function chooseReference(index, predicate, label) {
  const choices = await page.evaluate(() => document.getElementById('bw-v5-command').__measurementChoices);
  const matches = choices.map((reference, index) => ({ reference, index })).filter(entry => predicate(entry.reference));
  assert.equal(matches.length, 1, label + ' must identify one visible geometric choice');
  const optionValue = String(matches[0].index);
  const option = field('reference' + index).locator('option[value="' + optionValue + '"]');
  const text = await option.textContent(); assert(text && /at \(/.test(text), 'The reference must have a visible geometric label');
  await field('reference' + index).selectOption(optionValue);
  return { reference: matches[0].reference, option: text };
}

async function beginMeasurement(name, kind) {
  await openTool('measure');
  const kinds = await field('measurementKind').locator('option').evaluateAll(options => options.map(option => option.value).sort());
  assert.deepEqual(kinds, expectedKinds);
  await field('name').fill(name); await field('measurementKind').selectOption(kind);
}

async function finishMeasurement(name, kind, selectedReferences = []) {
  await applyDialog();
  const measurements = studioV5Measurements((await documentState()).document);
  const matches = measurements.filter(entry => entry.name === name);
  assert.equal(matches.length, 1); assert.equal(matches[0].kind, kind);
  const references = matches[0].definition.references || [];
  assert.equal(references.length, selectedReferences.length);
  assert(references.every(reference => typeof reference.name === 'string' && reference.name.length > 0));
  report.authored.push({ name, kind, id: matches[0].id, references,
    visibleOptions: selectedReferences.map(entry => entry.option) });
  return matches[0];
}

async function selectBase() {
  const checked = page.locator('[data-occurrence-export]:checked');
  while (await checked.count()) await checked.first().uncheck();
  await page.locator('[data-occurrence-id="occurrence-base"] > [data-occurrence-action="select"]').click();
}

async function selectBoth(bodies) {
  for (const body of bodies) {
    const checkbox = page.locator('[data-occurrence-export="' + body.occurrenceInstance.occurrenceId + '"]');
    if (!await checkbox.isVisible()) await page.locator('[data-occurrence-id="' + body.occurrenceInstance.occurrencePath[0]
      + '"] > [data-occurrence-action="expand"]').click();
    await checkbox.check();
  }
}

async function changeParameter(name, value) {
  const rows = await page.locator('#bw-params .param-row').evaluateAll(elements => elements.map(element => ({
    id: element.dataset.parameterId, name: element.querySelector('[data-pname]')?.value,
  })));
  const matching = rows.filter(row => row.name === name);
  assert.equal(matching.length, 1, name + ' must have one actual editable parameter row');
  const input = page.locator('#bw-params [data-parameter-id="' + matching[0].id + '"] [data-pval]');
  const prior = (await documentState()).revision;
  await input.fill(String(value)); await input.press('Tab');
  return settled(prior);
}

function resultValue(result, name, unit = 'mm') {
  const matches = result.measurementResults.filter(entry => entry.name === name);
  assert.equal(matches.length, 1); assert.equal(matches[0].valid, true, JSON.stringify(matches[0]));
  assert.equal(matches[0].unit, unit);
  return matches[0].value;
}

function verifyAssemblyMeasurements(result, height) {
  assert.equal(result.measurementResults.length, 7);
  near(resultValue(result, 'Exact vertical edge'), height, 'Exact edge length');
  pointNear(resultValue(result, 'Exact top corner'), [-10, -5, height], 'Exact point coordinates');
  near(resultValue(result, 'Exact point distance'), height, 'Exact point distance');
  near(resultValue(result, 'Perpendicular planes', 'deg'), 90, 'Exact face angle');
  near(resultValue(result, 'Base wall thickness'), height, 'Exact wall thickness');
  pointNear(resultValue(result, 'Base bounding box'), [20, 10, height], 'Exact bounding box', report.tolerances.boundingBoxMm);
  near(resultValue(result, 'Twelve millimetre gap'), 12, 'Exact clearance');
  return { height, effectiveDocumentHash: result.effectiveDocumentHash, results: result.measurementResults };
}

async function verifyProperties(oracle) {
  const result = await inspect('properties'); assert.equal(result.bodyCount, 1); assert.equal(result.properties.length, 1);
  const property = result.properties[0];
  near(property.volumeMm3, oracle.volume, 'Exact volume'); near(property.surfaceAreaMm2, oracle.area, 'Exact surface area');
  near(property.massKg, oracle.mass, 'Density-derived mass'); assert.equal(property.densityKgM3, 7850);
  pointNear(property.centerOfMassMm, oracle.center, 'Exact centroid');
  near(result.aggregate.volumeMm3, oracle.volume, 'Aggregate volume'); near(result.aggregate.massKg, oracle.mass, 'Aggregate mass');
  assert(property.health.valid && property.health.brepValid && !property.health.recoveredLastValid);
  const visible = await page.locator('#bw-context').textContent();
  const labels = (await page.locator('html').getAttribute('lang')) === 'en'
    ? ['Volume:', 'Surface area:', 'Mass:', 'Center of mass:', 'B-rep health:']
    : ['體積 · ', '表面積 · ', '質量 · ', '重心 · ', '幾何有效性 · '];
  for (const label of labels) assert(visible.includes(label));
  assert(visible.includes(oracle.mass.toFixed(6) + ' kg'));
  return { property, aggregate: result.aggregate, visible };
}

async function assignSteel() {
  await openTool('material'); await field('materialId').selectOption('material-generic-steel'); await applyDialog();
}

async function save(filename) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), page.locator('#bw-save-file').click()]);
  assert.equal(await download.failure(), null); assert.match(download.suggestedFilename(), /\.mcad$/);
  const path = resolve(output, filename); await download.saveAs(path); return path;
}

try {
  browser = await chromium.launch({ headless: true,
    ...(options.channel ? { channel: options.channel } : { executablePath: browserExecutable }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version();
  const assemblyPath = resolve(output, 'measurement-assembly-source.mcad');
  await writeFile(assemblyPath, JSON.stringify(createMeasurementAssembly(JSON.parse(await readFile(resolve(root,
    'tests/assembly-runtime/two-part-constrained.partmode.json'), 'utf8')))) + '\n');
  const assembly = await open(assemblyPath); report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  const base = assembly.bodies.find(body => body.sourceBodyId === 'body-base-block'); assert(base);
  await selectBase();
  const onBase = predicate => reference => reference.owner.id === base.bodyId && predicate(reference.topologySignature);
  const edge = onBase(signature => signature.kind === 'edge' && at(signature.p, [-10, -5, 4]) && Math.abs(signature.l - 8) < 1e-6);
  const topCorner = onBase(signature => signature.kind === 'vertex' && at(signature.p, [-10, -5, 8]));
  const bottomCorner = onBase(signature => signature.kind === 'vertex' && at(signature.p, [-10, -5, 0]));
  const plane = normal => onBase(signature => signature.kind === 'face' && signature.topologyKind === 'planar-face' && at(signature.n, normal));
  await beginMeasurement('Exact vertical edge', 'edge-length');
  await finishMeasurement('Exact vertical edge', 'edge-length', [await chooseReference(0, edge, 'Base vertical edge')]);
  await beginMeasurement('Exact top corner', 'coordinate');
  await finishMeasurement('Exact top corner', 'coordinate', [await chooseReference(0, topCorner, 'Top left corner')]);

  const beforeInvalid = await documentState();
  await beginMeasurement('Exact point distance', 'point-distance');
  await page.locator('#bw-v5-command-apply').click();
  await page.waitForFunction(() => document.getElementById('bw-v5-command-error').textContent.length > 0);
  const missingMessage = await page.locator('#bw-v5-command-error').textContent();
  const english = (await page.locator('html').getAttribute('lang')) === 'en';
  assert.match(missingMessage, english ? /reference/i : /有效的量測參照/); assert.equal((await documentState()).canonicalHash, beforeInvalid.canonicalHash);
  await chooseReference(0, topCorner, 'Distance start'); await chooseReference(1, topCorner, 'Duplicate endpoint');
  await page.locator('#bw-v5-command-apply').click();
  const duplicateMessage = await page.locator('#bw-v5-command-error').textContent(); assert.match(duplicateMessage, english ? /distinct/i : /不同的量測參照/);
  assert.equal((await documentState()).canonicalHash, beforeInvalid.canonicalHash);
  const endpoints = [await chooseReference(0, topCorner, 'Distance start'), await chooseReference(1, bottomCorner, 'Distance end')];
  await finishMeasurement('Exact point distance', 'point-distance', endpoints);
  report.checks.invalidFormRefused = { missingMessage, duplicateMessage, canonicalDocumentPreserved: true };
  await beginMeasurement('Perpendicular planes', 'face-angle');
  await finishMeasurement('Perpendicular planes', 'face-angle', [await chooseReference(0, plane([0, 0, 1]), 'Top plane'),
    await chooseReference(1, plane([1, 0, 0]), 'Right plane')]);
  await beginMeasurement('Base wall thickness', 'wall-thickness');
  await finishMeasurement('Base wall thickness', 'wall-thickness', [await chooseReference(0, plane([0, 0, 1]), 'Top wall'),
    await chooseReference(1, plane([0, 0, -1]), 'Bottom wall')]);
  await beginMeasurement('Base bounding box', 'bounding-box'); await finishMeasurement('Base bounding box', 'bounding-box');
  await selectBoth(assembly.bodies);
  await beginMeasurement('Twelve millimetre gap', 'minimum-clearance');
  assert.deepEqual((await field('bodyIds').inputValue()).split(/\s+/).sort(), assembly.bodies.map(body => body.bodyId).sort());
  await finishMeasurement('Twelve millimetre gap', 'minimum-clearance');
  report.checks.assemblyMeasurements = verifyAssemblyMeasurements(await inspect('measurements'), 8);
  await selectBase(); await assignSteel();
  report.checks.materialProperties = await verifyProperties(measurementBoxOracle(8));
  const authored = studioV5Measurements((await documentState()).document);
  const changed = await changeParameter('base_height', MEASUREMENT_HEIGHT);
  near(changed.bodies.find(body => body.sourceBodyId === 'body-base-block').geometry.volume, 200 * MEASUREMENT_HEIGHT, 'Edited base geometry');
  assert.deepEqual(studioV5Measurements((await documentState()).document), authored, 'Saved references must not be rewritten to cached geometry');
  report.checks.upstreamEdit = verifyAssemblyMeasurements(await inspect('measurements'), MEASUREMENT_HEIGHT);
  report.checks.upstreamEdit.authoredReferencesUnchanged = true;
  await selectBase(); report.checks.upstreamProperties = await verifyProperties(measurementBoxOracle(MEASUREMENT_HEIGHT));
  const savedAssemblyState = await documentState(), savedAssembly = await save('exact-assembly-measurements.mcad');
  assert.equal(studioV5CanonicalHash(JSON.parse(await readFile(savedAssembly, 'utf8'))), savedAssemblyState.canonicalHash);
  await page.screenshot({ path: resolve(output, 'assembly-measurements.png') });
  await open(savedAssembly);
  assert.deepEqual((await documentState()).document, savedAssemblyState.document);
  report.checks.freshAssemblyReopen = { ...verifyAssemblyMeasurements(await inspect('measurements'), MEASUREMENT_HEIGHT),
    projectSha256: sha256(await readFile(savedAssembly)), newBrowserContext: true };

  const beforeContext = await documentState();
  await page.locator('[data-cube-view="top"]:visible').click();
  const hitPoint = await page.evaluate(() => {
    const studio = window.__bwStudio;
    const body = studio.bodyResults().find(body => body.occurrenceInstance?.occurrenceId === 'occurrence-base');
    const ndc = studio.ndcOfBodyCenter(body.bodyId);
    const rect = document.querySelector('#bw-studio > canvas').getBoundingClientRect();
    return { x: rect.x + (ndc[0] + 1) * rect.width / 2, y: rect.y + (1 - ndc[1]) * rect.height / 2,
      partId: body.occurrenceInstance.definition.partId };
  });
  await page.mouse.dblclick(hitPoint.x, hitPoint.y, { delay: 100 });
  await settled(beforeContext.revision);
  const enteredContext = await documentState();
  assert.equal(enteredContext.document.rootDocument.kind, 'part');
  assert.equal(enteredContext.document.rootDocument.partId, hitPoint.partId);
  assert.deepEqual(enteredContext.document.metadata.editContext.occurrencePath, ['occurrence-base']);
  assert.equal(await page.locator('#bw-edit-context-banner').isVisible(), true);
  await page.locator('[data-assembly-command="exit-context"]:visible').click();
  await applyDialog();
  assert.deepEqual((await documentState()).document, beforeContext.document);
  report.checks.assemblyDoubleClick = { input: 'actual viewport double click', occurrenceId: 'occurrence-base',
    enteredOwningPart: true, contextBannerVisible: true, returnedCanonicalDocumentUnchanged: true };

  const nested = structuredClone(savedAssemblyState.document);
  nested.assemblyDefinitions.push({ id: 'assembly-nested-edit-root', name: 'Nested shared-part edit acceptance', parameters: [], mates: [],
    occurrencePatterns: [], explodedViews: [], sectionViews: [],
    occurrences: [{ id: 'occurrence-nested-edit', name: 'Nested equipment', definition: structuredClone(nested.rootDocument),
      baseTransform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], fixed: true, suppressed: false, visible: true }] });
  nested.rootDocument = { kind: 'assembly', assemblyId: 'assembly-nested-edit-root' };
  const nestedPath = resolve(output, 'nested-shared-part-edit.mcad'); await writeFile(nestedPath, JSON.stringify(canonicalStudioV5Project(nested)) + '\n');
  await open(nestedPath); const beforeNestedEdit = await documentState();
  await page.locator('[data-cube-view="top"]:visible').click();
  const nestedHit = await page.evaluate(() => {
    const studio = window.__bwStudio, body = studio.bodyResults().find(body => body.sourceBodyId === 'body-base-block');
    const ndc = studio.ndcOfBodyCenter(body.bodyId), rect = document.querySelector('#bw-studio > canvas').getBoundingClientRect();
    return { x: rect.x + (ndc[0] + 1) * rect.width / 2, y: rect.y + (1 - ndc[1]) * rect.height / 2,
      partId: body.occurrenceInstance.definition.partId, occurrencePath: body.occurrenceInstance.occurrencePath };
  });
  assert.equal(nestedHit.occurrencePath.length, 2);
  await page.mouse.dblclick(nestedHit.x, nestedHit.y, { delay: 100 }); await settled(beforeNestedEdit.revision);
  const openedNested = await documentState();
  assert.deepEqual(openedNested.document.rootDocument, { kind: 'part', partId: nestedHit.partId });
  assert(!openedNested.document.metadata.editContext, 'Nested editing must be labelled as shared definition editing.');
  assert.equal(await page.locator('#bw-shared-definition-banner').isVisible(), true);
  await page.locator('#bw-shared-definition-return').click(); await settled(openedNested.revision);
  assert.deepEqual((await documentState()).document, beforeNestedEdit.document);
  report.checks.assemblyDoubleClick.nestedSharedDefinition = { occurrencePath: nestedHit.occurrencePath, partId: nestedHit.partId,
    enteredOwningPart: true, sharedDefinitionBannerVisible: true, returnedCanonicalDocumentUnchanged: true };

  const damaged = structuredClone(savedAssemblyState.document);
  const rootAssembly = damaged.assemblyDefinitions.find(entry => entry.id === damaged.rootDocument.assemblyId);
  rootAssembly.metadata.measurements.find(entry => entry.name === 'Exact vertical edge').definition.references[0].name = 'deleted-measurement-edge';
  const damagedPath = resolve(output, 'missing-measurement-reference.mcad'); await writeFile(damagedPath, JSON.stringify(damaged) + '\n');
  await open(damagedPath);
  const rejected = await inspect('measurements');
  const invalid = rejected.measurementResults.find(entry => entry.name === 'Exact vertical edge');
  assert.equal(invalid.valid, false); assert.equal(invalid.code, 'TOPOLOGY_REFERENCE_MISSING'); assert.equal(invalid.value, undefined);
  assert.equal(rejected.measurementResults.filter(entry => entry.valid).length, 6);
  assert.match(await page.locator('#bw-context').textContent(), /deleted-measurement-edge/);
  assert.equal((await documentState()).canonicalHash, studioV5CanonicalHash(damaged));
  report.checks.invalidReferenceRefused = { result: invalid, otherValidMeasurements: 6,
    namedReferenceDidNotFallBackToValidSignature: true, canonicalDocumentPreserved: true };

  const ring = createMeasurementRing(), ringPath = resolve(output, 'measurement-ring-source.mcad');
  await writeFile(ringPath, JSON.stringify(ring) + '\n'); await open(ringPath);
  const circularEdge = reference => reference.expectedGeometry === 'circle' && reference.topologySignature.r > 10
    && Math.abs(reference.topologySignature.p[2]) < 1e-6;
  const cylinder = reference => reference.expectedGeometry === 'cylinder' && reference.topologySignature.r > 10;
  await beginMeasurement('Outer radius', 'radius');
  await finishMeasurement('Outer radius', 'radius', [await chooseReference(0, circularEdge, 'Outer bottom circle')]);
  await beginMeasurement('Outer diameter', 'diameter');
  await finishMeasurement('Outer diameter', 'diameter', [await chooseReference(0, cylinder, 'Outer cylindrical face')]);
  await beginMeasurement('Outer circumference', 'edge-length');
  await finishMeasurement('Outer circumference', 'edge-length', [await chooseReference(0, circularEdge, 'Circular edge length')]);
  const verifyRing = result => {
    assert.equal(result.measurementResults.length, 3);
    return diameter => {
      near(resultValue(result, 'Outer radius'), diameter / 2, 'Exact radius');
      near(resultValue(result, 'Outer diameter'), diameter, 'Exact diameter');
      near(resultValue(result, 'Outer circumference'), Math.PI * diameter, 'Exact circumference');
      return { diameter, results: result.measurementResults, effectiveDocumentHash: result.effectiveDocumentHash };
    };
  };
  report.checks.partMeasurements = verifyRing(await inspect('measurements'))(MEASUREMENT_RING.outer_dia);
  await assignSteel(); report.checks.partMaterialProperties = await verifyProperties(measurementRingOracle(MEASUREMENT_RING.outer_dia));
  const partAuthored = studioV5Measurements((await documentState()).document);
  const savedRow = '[data-inspection-kind="measurement"][data-inspection-id="' + partAuthored[0].id + '"]';
  report.checks.partSavedRows = verifyRing(await inspect('measurements', savedRow + ' [data-inspection-action="evaluate"]'))(MEASUREMENT_RING.outer_dia);
  const beforeDelete = await documentState();
  await page.locator(savedRow + ' [data-inspection-action="delete"]').click();
  await settled(beforeDelete.revision);
  const afterDelete = await documentState();
  assert.equal(studioV5Measurements(afterDelete.document).length, 2);
  assert.equal(await page.locator(savedRow).count(), 0);
  await page.locator('#bw-undo').click(); await settled(afterDelete.revision);
  assert.deepEqual((await documentState()).document, beforeDelete.document);
  assert.equal(await page.locator(savedRow).count(), 1);
  Object.assign(report.checks.partSavedRows, { evaluatedThroughVisibleRow: true, deletedThroughVisibleRow: true, undoRestored: true });
  await changeParameter('outer_dia', MEASUREMENT_RING_EDITED_DIAMETER);
  const editedRingState = await documentState();
  const part = editedRingState.document.partDefinitions.find(entry => entry.id === editedRingState.document.rootDocument.partId);
  assert.equal(part.parameters.find(parameter => parameter.name === 'outer_dia').value, MEASUREMENT_RING_EDITED_DIAMETER);
  assert.equal(editedRingState.document.parameters.length, 0, 'Editing the native part parameter must not create a project-level shadow');
  assert.deepEqual(studioV5Measurements(editedRingState.document), partAuthored);
  report.checks.partParameterEdit = verifyRing(await inspect('measurements'))(MEASUREMENT_RING_EDITED_DIAMETER);
  report.checks.partParameterEdit.nativePartScopePreserved = true;
  report.checks.partParameterProperties = await verifyProperties(measurementRingOracle(MEASUREMENT_RING_EDITED_DIAMETER));
  const savedRingState = await documentState(), savedRing = await save('exact-part-measurements.mcad');
  await page.screenshot({ path: resolve(output, 'part-measurements.png') });
  await open(savedRing); assert.deepEqual((await documentState()).document, savedRingState.document);
  report.checks.freshPartReopen = { ...verifyRing(await inspect('measurements'))(MEASUREMENT_RING_EDITED_DIAMETER),
    projectSha256: sha256(await readFile(savedRing)), newBrowserContext: true };
  assert.deepEqual([...new Set(report.authored.map(entry => entry.kind))].sort(), expectedKinds);
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []); report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error.stack };
  if (page) {
    report.failure.live = await page.evaluate(() => ({ message: document.getElementById('bw-studio-msg')?.textContent,
      command: document.getElementById('bw-v5-command-error')?.textContent,
      dialog: document.getElementById('bw-v5-command')?.open, errors: window.__bwStudio?.errors(),
      mode: window.__bwStudio?.mode(), inspection: window.__bwStudio?.inspectionResult(),
      canonicalHash: window.__bwStudio?.canonicalHash() })).catch(() => null);
    await page.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {});
  }
} finally { await browser?.close(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message,
  errors: report.errors, networkRequests: report.networkRequests }, null, 2));
if (!report.ok) process.exitCode = 1;
