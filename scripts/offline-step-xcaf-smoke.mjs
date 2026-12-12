import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { prepareStudioV5Project } from '../src/static/studio-project-v5.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--html', '--report', '--fixtures', '--executable', '--channel'].includes(key) && process.argv[index + 1]);
  options[key.slice(2)] = process.argv[index + 1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const fixturesDirectory = resolve(root, options.fixtures || 'tests/fixtures/step-xcaf');
const reportPath = resolve(root, options.report || 'reports/offline-step-xcaf/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fileIdentity = async path => { const bytes = await readFile(path); return { name: path.split(/[\\/]/).at(-1), bytes: bytes.length, sha256: sha256(bytes) }; };
const fixtures = JSON.parse(await readFile(resolve(fixturesDirectory, 'fixtures.json'), 'utf8'));
const executable = options.executable || options.channel || puppeteer.executablePath();
const channel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const report = { schema: 'datumleaf.offline-step-xcaf/v1', ok: false, htmlSha256: sha256(await readFile(htmlPath)),
  verifier: { path: 'scripts/offline-step-xcaf-smoke.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all(['fixtures.json', 'ap214-mm.step', 'ap242-mm.step', 'ap214-inch.step'].map(async name => ({
      path: 'tests/fixtures/step-xcaf/' + name, sha256: sha256(await readFile(resolve(fixturesDirectory, name))) }))) },
  environment: { platform: process.platform, node: process.version, protocol: 'file:', offline: true, freshContext: true, headless: true,
    browserExecutable: executable, browserChannel: channel }, checks: {}, exports: [], errors: [], networkRequests: [] };
const close = (actual, expected, label, tolerance = 2e-5) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance,
  `${label}: ${actual} differs from ${expected}`);
let browser;

async function openFile(path, sourceSha256) {
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const studio = window.__bwStudio;
    return studio?.mode().kind === 'idle' && studio.documentRevision() > 0 && studio.appliedRevision() === studio.documentRevision();
  }, null, { timeout: 60000 });
  await page.locator('#bw-open-file').setInputFiles(path);
  await page.waitForFunction(expected => {
    const studio = window.__bwStudio, project = JSON.parse(studio?.docJson() || '{}');
    return project.metadata?.sourceSha256 === expected && studio.mode().kind === 'idle'
      && studio.appliedRevision() === studio.documentRevision() && studio.bodyResults().length === 6;
  }, sourceSha256, { timeout: 90000 });
  return { context, page };
}

async function inspect(page, fixture) {
  const result = await page.evaluate(() => {
    const studio = window.__bwStudio;
    return { project: JSON.parse(studio.docJson()), errors: studio.errors(), status: document.querySelector('#bw-studio-msg').textContent,
      bodies: studio.bodyResults().map(body => ({ id: body.bodyId, occurrence: body.occurrenceInstance, geometry: body.geometry,
        error: body.error, lastValid: body.lastValid, display: studio.bodyDisplayState(body.bodyId) })) };
  });
  assert.deepEqual(result.errors, []);
  const project = result.project;
  assert.equal(project.name, 'Native machine 原生機構');
  assert.equal(project.units, 'mm'); assert.equal(project.metadata.sourceUnits, fixture.sourceUnits);
  assert.equal(project.partDefinitions.length, 3); assert.equal(project.assemblyDefinitions.length, 2);
  assert.equal(project.resources.length, 3); assert.equal(result.bodies.length, 6);
  const wantedParts = fixture.graph.definitions.filter(item => item.kind === 'part').map(item => item.name).sort();
  assert.deepEqual(project.partDefinitions.map(item => item.name).sort(), wantedParts);
  const occurrences = new Map(project.assemblyDefinitions.flatMap(assembly => assembly.occurrences).map(item => [item.id, item]));
  const rootAssembly = project.assemblyDefinitions.find(item => item.id === project.rootDocument.assemblyId);
  const modules = rootAssembly.occurrences.filter(item => item.name.startsWith('module '));
  assert.equal(modules.length, 2); assert.equal(modules[0].definition.assemblyId, modules[1].definition.assemblyId);
  for (const occurrence of rootAssembly.occurrences) {
    assert.match(await page.locator(`[data-occurrence-id="${occurrence.id}"] > [data-occurrence-action="select"]`).textContent(), new RegExp(occurrence.name));
  }
  for (const body of result.bodies) {
    const path = body.occurrence.occurrencePath.map(id => occurrences.get(id)?.name);
    const wanted = fixture.graph.leaves.find(item => JSON.stringify(item.path) === JSON.stringify(path));
    assert(wanted, 'Unexpected rendered occurrence ' + path.join('/'));
    assert(!body.error && !body.lastValid && body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1);
    close(body.geometry.volume, wanted.geometry.volume, path.join('/') + ' volume');
    body.geometry.bounds.flat().forEach((value, index) => close(value, wanted.geometry.bounds.flat()[index], path.join('/') + ' bounds'));
    const expectedColor = '#' + wanted.color.map(value => Math.round(value * 255).toString(16).padStart(2, '0')).join('');
    assert.equal(body.display?.color.toLowerCase(), expectedColor, path.join('/') + ' actual rendered material colour');
  }
  return result;
}

try {
  browser = await chromium.launch({ headless: true,
    ...(options.channel ? { channel: options.channel } : { executablePath: options.executable || puppeteer.executablePath() }),
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version();
  for (const fixture of fixtures.cases) {
    const sourcePath = resolve(fixturesDirectory, fixture.source.name);
    assert.deepEqual(await fileIdentity(sourcePath), fixture.source);
    let active = await openFile(sourcePath, fixture.source.sha256);
    report.environment.userAgent ||= await active.page.evaluate(() => navigator.userAgent);
    const imported = await inspect(active.page, fixture);
    assert.match(imported.status, /source names, shared definitions, assembly placements/);
    const savedPath = resolve(dirname(reportPath), fixture.id + '.mcad');
    const [projectDownload] = await Promise.all([active.page.waitForEvent('download'), active.page.locator('#bw-save-file').click()]);
    assert.match(projectDownload.suggestedFilename(), /\.mcad$/i);
    await projectDownload.saveAs(savedPath);
    const persisted = prepareStudioV5Project(JSON.parse(await readFile(savedPath, 'utf8')));
    assert.deepEqual(persisted.resources, imported.project.resources);
    await active.page.screenshot({ path: resolve(dirname(reportPath), fixture.id + '.png') });
    await active.context.close();
    active = await openFile(savedPath, fixture.source.sha256);
    const reopened = await inspect(active.page, fixture);
    assert.deepEqual(reopened.project.resources, persisted.resources);
    const rootAssembly = reopened.project.assemblyDefinitions.find(item => item.id === reopened.project.rootDocument.assemblyId);
    for (const occurrence of rootAssembly.occurrences) {
      await active.page.locator(`[data-occurrence-id="${occurrence.id}"] > [data-occurrence-action="select"]`).click();
      await active.page.locator('[data-occurrence-context="export"]').click();
    }
    await active.page.locator('[data-workspace="output"]').click();
    const [stepDownload] = await Promise.all([active.page.waitForEvent('download'), active.page.locator('[data-command-target="bw-export-step"]:visible').first().click()]);
    assert.match(stepDownload.suggestedFilename(), /\.step$/i);
    const exportedPath = resolve(dirname(reportPath), fixture.id + '.step');
    await stepDownload.saveAs(exportedPath);
    report.exports.push({ id: fixture.id, file: await fileIdentity(exportedPath) });
    report.checks[fixture.id] = { source: fixture.source, saved: await fileIdentity(savedPath), sourceUnits: fixture.sourceUnits,
      parts: persisted.partDefinitions.length, assemblies: persisted.assemblyDefinitions.length, sharedResources: persisted.resources.length,
      importedBodies: imported.bodies, reopenedBodies: reopened.bodies, exactResourcesUnchanged: true };
    if (fixture.id === 'ap214-mm') {
      const invalidPath = resolve(dirname(reportPath), 'broken.step'); await writeFile(invalidPath, 'This is not a STEP file.\n');
      const before = await active.page.evaluate(() => window.__bwStudio.docJson());
      await active.page.locator('#bw-open-file').setInputFiles(invalidPath);
      await active.page.waitForFunction(() => document.querySelector('#bw-studio-msg').textContent.includes('Could not import STEP'));
      assert.equal(await active.page.evaluate(() => window.__bwStudio.docJson()), before);
      report.checks.rejectMalformedPreservesProject = { refused: true, currentDocumentUnchanged: true };
    }
    await active.context.close();
  }
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []);
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
finally { await browser?.close(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), exports: report.exports.length,
  errors: report.errors, networkRequests: report.networkRequests, failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
