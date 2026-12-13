import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { getHostIdentity } from './host-identity.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const flag = process.argv[index], value = process.argv[index + 1];
  assert(['--html', '--project', '--source-report', '--report', '--executable', '--channel'].includes(flag) && value,
    'Usage: node scripts/offline-transfer-smoke.mjs --source-report PATH --project PATH [--html PATH] [--report PATH] [--executable PATH | --channel chrome|msedge]');
  options[flag.slice(2)] = value;
}
assert(options.project && options['source-report']);
assert(!(options.executable && options.channel));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const projectPath = resolve(root, options.project);
const sourcePath = resolve(root, options['source-report']);
const reportPath = resolve(root, options.report || 'reports/cross-machine-transfer/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const [html, projectBytes, sourceBytes] = await Promise.all([readFile(htmlPath), readFile(projectPath), readFile(sourcePath)]);
const source = JSON.parse(sourceBytes);
const project = JSON.parse(projectBytes);
const browserExecutable = options.executable || options.channel || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const args = ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
if (process.platform === 'linux') args.push('--no-sandbox');
const report = {
  schema: 'datumleaf.offline-transfer/v1', ok: false, startedAt: new Date().toISOString(),
  verifier: { path: 'scripts/offline-transfer-smoke.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))),
    dependencies: [{ path: 'scripts/host-identity.mjs', sha256: hash(await readFile(resolve(root, 'scripts/host-identity.mjs'))) }] },
  html: { bytes: html.length, sha256: hash(html) }, sourceReport: { sha256: hash(sourceBytes) },
  transferredProject: { bytes: projectBytes.length, sha256: hash(projectBytes) },
  environment: { platform: process.platform, architecture: process.arch, osRelease: release(), node: process.version,
    githubRunId: process.env.GITHUB_RUN_ID || null,
    browserExecutable, browserChannel, headless: true, protocol: 'file:', offline: true, freshContext: true, args },
  sourceEnvironment: source.environment, checks: {}, errors: [], networkRequests: [],
  scope: 'The transferred HTML and saved project reopen on a distinct Windows host. A hosted CI target is an independent virtual Windows machine; this is not a second physical GPU benchmark.',
};
let browser, temporary;
try {
  Object.assign(report.environment, await getHostIdentity({ requireWindowsHardware: true }));
  assert.equal(source.schema, 'formcad.offline-browser/v1'); assert.equal(source.ok, true);
  assert.equal(source.environment.platform, 'win32'); assert.equal(process.platform, 'win32');
  assert.equal(source.environment.hostIdMethod, 'sha256-smbios-uuid-v1');
  assert.match(source.environment.hostId, /^[a-f0-9]{64}$/);
  assert.notEqual(source.environment.hostId, report.environment.hostId, 'A second directory or browser on the source host cannot satisfy cross-machine transfer.');
  assert.equal(source.html.sha256, report.html.sha256);
  assert.equal(source.checks.portableProject.projectSha256, report.transferredProject.sha256);
  assert.equal(source.checks.portableProject.documentSha256, hash(JSON.stringify(project)));
  assert.equal(source.verifier.sha256, hash(await readFile(resolve(root, 'scripts/offline-browser-smoke.mjs'))));
  assert.deepEqual(source.verifier.dependencies?.filter(entry => entry.path === 'scripts/host-identity.mjs'), report.verifier.dependencies,
    'The source browser must use the same current hardware identity verifier.');
  assert.equal(project.resources.length, source.checks.portableProject.embeddedResourceCount);
  assert(project.resources.length > 0 && project.resources.every(resource => typeof resource.data === 'string' && resource.data.length > 0));
  temporary = await mkdtemp(resolve(tmpdir(), 'datumleaf-transferred-'));
  const movedHtml = resolve(temporary, 'Datumleaf.html'), movedProject = resolve(temporary, 'equipment.mcad');
  await copyFile(htmlPath, movedHtml); await copyFile(projectPath, movedProject);
  browser = await chromium.launch({ headless: true, args,
    ...(options.channel ? { channel: options.channel } : { executablePath: browserExecutable }) });
  report.environment.browser = browser.version();
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1920, height: 1080 } });
  context.on('request', request => { if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url()); });
  const page = await context.newPage();
  page.on('pageerror', error => report.errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.goto(pathToFileURL(movedHtml).href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => {
    const studio = window.__bwStudio;
    return studio?.mode().kind === 'idle' && studio.documentRevision() > 0 && studio.appliedRevision() === studio.documentRevision();
  }, null, { timeout: 90000 });
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  assert.equal(await page.evaluate(() => window.__FORMCAD_OFFLINE__), true);
  report.checks.freshOfflineStartup = { protocol: new URL(page.url()).protocol, freshContext: true, standalone: true };
  await page.locator('#bw-open-file').setInputFiles(movedProject);
  await page.waitForFunction(projectId => {
    const studio = window.__bwStudio;
    return studio?.projectId() === projectId && studio.mode().kind === 'idle'
      && studio.appliedRevision() === studio.documentRevision() && studio.bodyResults().length === 1;
  }, project.projectId, { timeout: 90000 });
  const state = await page.evaluate(() => ({ document: JSON.parse(window.__bwStudio.docJson()),
    errors: window.__bwStudio.errors(), triangles: window.__bwStudio.triCount(),
    bodies: window.__bwStudio.bodyResults().map(body => ({ geometry: body.geometry, error: body.error, lastValid: body.lastValid })) }));
  assert.deepEqual(state.document, project); assert.deepEqual(state.errors, []); assert(state.triangles > 0);
  const body = state.bodies[0], geometry = body.geometry;
  assert(!body.error && !body.lastValid && geometry.valid && geometry.brepValid && geometry.solidCount === 1);
  const expectedVolume = 150 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8;
  assert(Math.abs(geometry.volume - expectedVolume) < 1e-6);
  assert(Math.abs(geometry.volume - source.checks.portableProject.volume) < 1e-6);
  geometry.bounds.flat().forEach((value, index) => assert(Math.abs(value - source.checks.portableProject.geometry.bounds.flat()[index]) < 1e-5));
  report.checks.transferredExactGeometry = { documentSha256: hash(JSON.stringify(state.document)),
    exactResourcesUnchanged: true, embeddedResourceCount: state.document.resources.length,
    geometry, triangles: state.triangles, analyticVolume: expectedVolume, tolerance: 1e-6 };
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-file').click()]);
  assert.equal(await download.failure(), null);
  const savedPath = resolve(dirname(reportPath), 'target-resaved.mcad');
  await download.saveAs(savedPath);
  const savedBytes = await readFile(savedPath);
  assert.deepEqual(JSON.parse(savedBytes), project);
  report.checks.targetSave = { sha256: hash(savedBytes), bytes: savedBytes.length, documentUnchanged: true };
  await page.screenshot({ path: resolve(dirname(reportPath), 'target-reopened.png') });
  assert.deepEqual(report.errors, []); assert.deepEqual(report.networkRequests, []);
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error.stack }; }
finally {
  await browser?.close();
  if (temporary) await rm(temporary, { recursive: true, force: true });
  report.finishedAt = new Date().toISOString(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
