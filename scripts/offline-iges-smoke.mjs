import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { prepareStudioV5Project } from '../src/static/studio-project-v5.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  assert(['--html','--report','--fixtures','--executable','--channel'].includes(process.argv[i]) && process.argv[i+1]);
  options[process.argv[i].slice(2)] = process.argv[i+1];
}
assert(!(options.executable && options.channel));
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const fixturesPath = resolve(root, options.fixtures || 'tests/fixtures/iges');
const reportPath = resolve(root, options.report || 'reports/offline-iges/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fileIdentity = async path => { const bytes = await readFile(path); return { name: path.split(/[\\/]/).at(-1), bytes: bytes.length, sha256: hash(bytes) }; };
const fixtures = JSON.parse(await readFile(resolve(fixturesPath, 'fixtures.json'), 'utf8'));
const executable = options.executable || options.channel || puppeteer.executablePath();
const channel = options.channel || (/msedge(?:\.exe)?$/i.test(executable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(executable) ? 'chrome' : 'chromium');
const report = { schema: 'formcad.offline-iges/v1', ok: false, htmlSha256: hash(await readFile(htmlPath)),
  verifier: { path: 'scripts/offline-iges-smoke.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, node: process.version, protocol: 'file:', freshContext: true, offline: true, headless: true,
    browserExecutable: executable, browserChannel: channel },
  checks: {}, exports: [], errors: [], networkRequests: [] };
const close = (a,b,label,tolerance=1e-4) => assert(Number.isFinite(a) && Math.abs(a-b) < tolerance, `${label}: ${a} != ${b}`);
let browser;

async function newContext() {
  const context = await browser.newContext({ offline: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  const page = await context.newPage();
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => { const studio = window.__bwStudio; return studio?.mode().kind === 'idle' && studio.documentRevision() > 0 && studio.appliedRevision() === studio.documentRevision(); }, null, { timeout: 60000 });
  return { context, page };
}

async function openProject(page, path, sourceSha256) {
  await page.locator('#bw-open-file').setInputFiles(path);
  await page.waitForFunction(expected => {
    const studio = window.__bwStudio, project = JSON.parse(studio?.docJson() || '{}');
    return project.metadata?.sourceSha256 === expected && studio.appliedRevision() === studio.documentRevision()
      && studio.mode().kind === 'idle' && studio.bodyResults().length > 0;
  }, sourceSha256, { timeout: 90000 });
  return page.evaluate(() => ({ project: JSON.parse(window.__bwStudio.docJson()), errors: window.__bwStudio.errors(),
    bodies: window.__bwStudio.bodyResults().map(body => ({ id: body.bodyId, geometry: body.geometry, error: body.error })) }));
}

function assertBodies(result, item) {
  assert.deepEqual(result.errors, []);
  assert.equal(result.project.metadata.sourceFormat, 'iges');
  assert.equal(result.project.metadata.sourceUnits, item.sourceUnits);
  assert.equal(result.project.units, 'mm');
  assert.equal(result.bodies.length, item.expectedBodies.length);
  result.bodies.forEach((body, index) => {
    const expected = item.expectedBodies[index], geometry = body.geometry;
    assert(!body.error); assert.equal(geometry.valid, true); assert.equal(geometry.brepValid, true);
    assert.equal(geometry.solidCount, expected.kind === 'solid' ? 1 : 0);
    close(geometry[expected.kind === 'solid' ? 'volume' : 'surfaceArea'], expected[expected.kind === 'solid' ? 'volume' : 'area'], item.id);
    geometry.bounds.flat().forEach((value, axis) => close(value, expected.bounds.flat()[axis], item.id + ' bounds', 1e-5));
    if (expected.kind === 'surface') assert.equal(geometry.volume, null);
  });
}

try {
  browser = await chromium.launch({ headless: true,
    ...(options.channel ? { channel: options.channel } : { executablePath: options.executable || puppeteer.executablePath() }),
    args: ['--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader',...(process.platform === 'linux' ? ['--no-sandbox'] : [])] });
  report.environment.browser = browser.version();
  for (const item of fixtures.cases) {
    const sourcePath = resolve(fixturesPath, item.source.name);
    assert.deepEqual(await fileIdentity(sourcePath), item.source);
    let active = await newContext();
    report.environment.userAgent ||= await active.page.evaluate(() => navigator.userAgent);
    const imported = await openProject(active.page, sourcePath, item.source.sha256);
    assertBodies(imported, item);
    const savedPath = resolve(dirname(reportPath), item.id + '.mcad');
    const [projectDownload] = await Promise.all([active.page.waitForEvent('download'), active.page.locator('#bw-save-file').click()]);
    assert.match(projectDownload.suggestedFilename(), /\.mcad$/);
    await projectDownload.saveAs(savedPath);
    const persisted = prepareStudioV5Project(JSON.parse(await readFile(savedPath, 'utf8')));
    assert.equal(persisted.metadata.sourceSha256, item.source.sha256);
    assert.equal(persisted.resources.length, item.expectedBodies.length);
    await active.context.close();
    active = await newContext();
    const reopened = await openProject(active.page, savedPath, item.source.sha256);
    assertBodies(reopened, item);
    assert.deepEqual(reopened.project.resources, persisted.resources, 'A fresh browser context reopens the embedded exact source bytes');
    if (reopened.bodies.length > 1) {
      for (const body of reopened.bodies) await active.page.locator(`input[data-body-export="${body.id}"]:visible`).first().check();
    }
    await active.page.locator('[data-workspace="output"]').click();
    const [download] = await Promise.all([active.page.waitForEvent('download'), active.page.locator('#formcad-export-iges').click()]);
    assert.match(download.suggestedFilename(), /\.iges$/);
    const exportPath = resolve(dirname(reportPath), item.id + '-app.iges');
    await download.saveAs(exportPath);
    report.exports.push({ id: item.id, file: await fileIdentity(exportPath) });
    report.checks[item.id] = { source: item.source, sourceUnits: item.sourceUnits, importedBodies: imported.bodies,
      project: await fileIdentity(savedPath), freshContextBodies: reopened.bodies, embeddedResourcesUnchanged: true };
    if (item.id === 'open-face-mm') {
      const tampered = structuredClone(persisted), resource = tampered.resources[0];
      const bytes = Buffer.from(resource.data, 'base64'); bytes[0] ^= 1; resource.data = bytes.toString('base64');
      assert.throws(() => prepareStudioV5Project(tampered), error => error.code === 'INVALID_IMPORTED_SURFACE');
      const invalidPath = resolve(dirname(reportPath), 'invalid.igs');
      await writeFile(invalidPath, 'This is not an IGES file.\n');
      const before = await active.page.evaluate(() => window.__bwStudio.docJson());
      await active.page.locator('#bw-open-file').setInputFiles(invalidPath);
      await active.page.waitForFunction(() => document.querySelector('#bw-studio-msg').textContent.includes('Could not import IGES'), null, { timeout: 15000 });
      assert.equal(await active.page.evaluate(() => window.__bwStudio.docJson()), before, 'Rejected file cannot replace the current document');
      report.checks.refusals = { changedSurfaceCarrier: 'INVALID_IMPORTED_SURFACE', malformedFilePreservesActiveProject: true };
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
