import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, hostname, release } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i];
  if (!['--html', '--report', '--executable', '--channel'].includes(key) || !process.argv[i + 1]) {
    throw new Error('Usage: node scripts/offline-browser-smoke.mjs [--executable PATH | --channel chrome|msedge] [--html PATH] [--report PATH]');
  }
  options[key.slice(2)] = process.argv[i + 1];
}
assert(!(options.executable && options.channel), 'Choose --executable or --channel, not both.');
const htmlPath = resolve(root, options.html || 'dist/Datumleaf.html');
const reportPath = resolve(root, options.report || 'artifacts/offline-browser.json');
const artifactRoot = dirname(reportPath);
await mkdir(artifactRoot, { recursive: true });
const html = await readFile(htmlPath);
const args = ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
if (process.platform === 'linux') args.push('--no-sandbox');
const browserExecutable = options.channel || options.executable || puppeteer.executablePath();
const browserChannel = options.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const verifier = { path: 'scripts/offline-browser-smoke.mjs', sha256: createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex') };
const report = {
  verifier,
  schema: 'formcad.offline-browser/v1', ok: false,
  environment: { browserExecutable, browserChannel, headless: true, platform: process.platform, architecture: process.arch,
    osRelease: release(), hostId: createHash('sha256').update(hostname()).digest('hex'), hostIdMethod: 'sha256-hostname-v1',
    githubRunId: process.env.GITHUB_RUN_ID || null, protocol: 'file:', freshContext: true, browserContextOffline: true, args },
  html: { path: htmlPath, bytes: html.length, sha256: createHash('sha256').update(html).digest('hex') },
  checks: {}, pageErrors: [], consoleErrors: [], networkRequests: [], screenshots: [],
};
let browser;
let activePage;
let portableDirectory;
const snapshot = async (page, name) => {
  const path = resolve(artifactRoot, name);
  await page.waitForFunction(() => {
    const state = window.__bwStudio?.renderResolutionState?.();
    return !state || state.currentPixelRatio === state.fullPixelRatio;
  }, null, { timeout: 10000 });
  await page.screenshot({ path, fullPage: false });
  report.screenshots.push(path);
};
const createPage = async (viewport = { width: 1920, height: 1080 }, programPath = htmlPath) => {
  const context = await browser.newContext({ viewport, offline: true, acceptDownloads: true });
  context.on('request', (request) => {
    if (/^https?:/i.test(request.url())) report.networkRequests.push(request.url());
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') report.consoleErrors.push(message.text()); });
  page.on('dialog', async (dialog) => {
    report.pageErrors.push(`Unexpected ${dialog.type()} dialog: ${dialog.message()}`);
    await dialog.dismiss();
  });
  page.setDefaultTimeout(30_000);
  await page.goto(pathToFileURL(programPath).href, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForFunction(() => {
    const studio = window.__bwStudio;
    return studio?.mode().kind === 'idle' && studio.documentRevision() > 0 && studio.appliedRevision() === studio.documentRevision();
  }, null, { timeout: 60_000 });
  assert.equal(await page.evaluate(() => window.__FORMCAD_OFFLINE__), true);
  assert.equal(new URL(page.url()).protocol, 'file:');
  return page;
};
const settled = async (page, previous = null) => {
  await page.waitForFunction((prior) => {
    const studio = window.__bwStudio;
    if (!studio || studio.mode().kind !== 'idle' || studio.appliedRevision() !== studio.documentRevision()) return false;
    if (prior && studio.projectId() === prior.projectId && studio.appliedRevision() <= prior.revision) return false;
    return studio.triCount() > 0 || studio.errors().length > 0;
  }, previous, { timeout: 90_000 });
  const state = await page.evaluate(() => ({
    projectId: window.__bwStudio.projectId(), revision: window.__bwStudio.appliedRevision(),
    triangles: window.__bwStudio.triCount(), errors: window.__bwStudio.errors(),
    bodies: window.__bwStudio.bodyResults().map((body) => ({ bodyId: body.bodyId, geometry: body.geometry, error: body.error, lastValid: body.lastValid })),
  }));
  assert.deepEqual(state.errors, [], 'The production CAD runtime reported feature errors.');
  assert(state.triangles > 0, 'The renderer must contain actual geometry.');
  return state;
};
const assertSolid = (state, expected) => {
  assert.equal(state.bodies.length, 1);
  const body = state.bodies[0];
  assert.equal(body.geometry?.valid, true);
  assert.equal(body.geometry?.brepValid, true);
  assert.equal(body.geometry?.solidCount, 1);
  assert(!body.lastValid, 'A stale retained body cannot satisfy geometry acceptance.');
  assert(Math.abs(body.geometry.volume - expected) < 1e-6, `Exact volume ${body.geometry.volume} differs from ${expected}.`);
};
const setParameter = async (page, name, value, previous) => {
  const index = await page.evaluate((parameterName) => JSON.parse(window.__bwStudio.docJson()).parameters.findIndex((entry) => entry.name === parameterName), name);
  assert(index >= 0, `Missing parameter ${name}.`);
  const input = page.locator(`[data-pval="${index}"]`);
  await input.fill(String(value));
  await input.press('Tab');
  return settled(page, previous);
};
const download = async (page, selector, filename) => {
  const [item] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
  assert.equal(await item.failure(), null);
  const path = resolve(artifactRoot, filename || item.suggestedFilename());
  await item.saveAs(path);
  return { path, suggestedFilename: item.suggestedFilename() };
};
const collectWorkerGarbage = async () => {
  // A normal DevTools collection makes native ownership regressions repeatable.
  // No browser security, filesystem or network policy is changed by this call.
  const cdp = await browser.newBrowserCDPSession();
  const { targetInfos } = await cdp.send('Target.getTargets');
  let count = 0;
  for (const target of targetInfos.filter((entry) => entry.type === 'worker' && entry.url.startsWith('blob:'))) {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
    await new Promise((resolveCollection, reject) => {
      const timeout = setTimeout(() => { cdp.off('Target.receivedMessageFromTarget', onMessage); reject(new Error('Worker garbage collection timed out.')); }, 15000);
      const onMessage = (event) => {
        if (event.sessionId !== sessionId) return;
        const result = JSON.parse(event.message);
        if (result.id !== 1) return;
        clearTimeout(timeout); cdp.off('Target.receivedMessageFromTarget', onMessage);
        if (result.error) reject(new Error(JSON.stringify(result.error))); else resolveCollection();
      };
      cdp.on('Target.receivedMessageFromTarget', onMessage);
      cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: 1, method: 'HeapProfiler.collectGarbage' }) }).catch(reject);
    });
    await cdp.send('Target.detachFromTarget', { sessionId });
    count++;
  }
  await cdp.detach();
  assert(count > 0, 'The real kernel Worker must be present for native ownership verification.');
  return count;
};

try {
  browser = await chromium.launch({
    headless: true, args,
    ...(options.channel ? { channel: options.channel } : { executablePath: options.executable || puppeteer.executablePath() }),
  });
  report.environment.browser = browser.version();
  activePage = await createPage();
  report.environment.userAgent = await activePage.evaluate(() => navigator.userAgent);
  assert.equal(await activePage.title(), 'Datumleaf｜離線機械設計');
  assert.equal(await activePage.locator('.ws-brand b').textContent(), 'Datumleaf');
  assert.equal(await activePage.locator('.ws-brand-mark').textContent(), 'DL');
  assert.equal(await activePage.locator('.ws-brand').getAttribute('aria-label'), 'Datumleaf 離線說明');
  assert.match(await activePage.locator('#formcad-about small').textContent(), /Datumleaf/);
  const icon = (await readFile(resolve(root, 'src/static/datumleaf-mark.svg'))).toString('base64');
  assert.equal(await activePage.locator('link[rel="icon"]').getAttribute('href'), 'data:image/svg+xml;base64,' + icon);
  assert.equal(await activePage.locator('#bw-help-title').textContent(), 'Datumleaf');
  assert.equal(await activePage.locator('.ws-status-right > a').textContent(), 'Datumleaf');
  await activePage.locator('#formcad-about-open').click();
  assert(await activePage.locator('#formcad-about').isVisible());
  await activePage.locator('#formcad-about button[value="close"]').click();
  assert(!(await activePage.locator('#formcad-about').isVisible()));
  await activePage.locator('#formcad-language').click();
  assert.equal(await activePage.locator('#bw-help-about').textContent(), 'About Datumleaf');
  await activePage.locator('#formcad-language').click();
  assert.equal(await activePage.locator('#bw-help-about').textContent(), '關於 Datumleaf');
  report.checks.brand = { name: 'Datumleaf', mark: 'DL', embeddedIcon: true, aboutDialog: true, englishAndChinese: true };
  await snapshot(activePage, 'offline-fresh-1920.png');
  await activePage.setViewportSize({ width: 1366, height: 768 });
  await snapshot(activePage, 'offline-fresh-1366.png');
  report.checks.startup = { title: await activePage.title(), mode: 'idle', viewports: ['1920×1080', '1366×768'] };

  await activePage.locator('[data-welcome-template="four-hole-plate"]').click();
  let state = await settled(activePage);
  assertSolid(state, 80 * 50 * 6 - 4 * Math.PI * 3 ** 2 * 6);
  report.checks.template = state;
  state = await setParameter(activePage, 'width', 100, state);
  state = await setParameter(activePage, 'depth', 60, state);
  state = await setParameter(activePage, 'height', 8, state);
  assertSolid(state, 100 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8);
  report.checks.plate100 = state;
  await snapshot(activePage, 'offline-plate-1366.png');
  state = await setParameter(activePage, 'width', 150, state);
  assertSolid(state, 150 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8);
  report.checks.plate150 = state;
  await activePage.setViewportSize({ width: 1920, height: 1080 });
  await snapshot(activePage, 'offline-plate-1920.png');

  const documentBeforeSave = await activePage.evaluate(() => window.__bwStudio.docJson());
  const projectDownload = await download(activePage, '#bw-save-file', 'offline-roundtrip.mcad');
  assert.match(projectDownload.suggestedFilename, /\.mcad$/);
  const saved = JSON.parse(await readFile(projectDownload.path, 'utf8'));
  assert.deepEqual(saved, JSON.parse(documentBeforeSave), 'The downloaded project differs from the live canonical document.');
  report.checks.projectDownload = { ...projectDownload, schemaVersion: saved.schemaVersion };
  await activePage.locator('[data-workspace="output"]').click();
  const stepControl = '[data-command-target="bw-export-step"]:visible';
  const stepDownload = await download(activePage, stepControl, 'offline-plate.step');
  const stepBytes = await readFile(stepDownload.path, 'utf8');
  assert.match(stepBytes, /ISO-10303-21/);
  assert.match(stepBytes, /MANIFOLD_SOLID_BREP/);
  report.checks.stepDownload = { ...stepDownload, bytes: Buffer.byteLength(stepBytes), sha256: createHash('sha256').update(stepBytes).digest('hex') };
  const firstCollection = await collectWorkerGarbage();
  const repeatedStep = await download(activePage, stepControl, 'offline-plate-repeat.step');
  assert.equal(await readFile(repeatedStep.path, 'utf8'), stepBytes, 'Repeated deterministic STEP export changed exact geometry.');
  const secondCollection = await collectWorkerGarbage();
  report.checks.repeatedStepOwnership = { exports: 2, collectedWorkers: [firstCollection, secondCollection], identicalBytes: true };

  const reopened = await createPage();
  activePage = reopened;
  await reopened.locator('#bw-open-file').setInputFiles(projectDownload.path);
  const reopenedState = await settled(reopened);
  assertSolid(reopenedState, 150 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8);
  assert.deepEqual(JSON.parse(await reopened.evaluate(() => window.__bwStudio.docJson())), saved, 'Fresh-context reopen changed the saved project.');
  report.checks.projectReopen = reopenedState;
  const firstSettlement = await reopened.evaluate(() => window.__bwStudio.latestDocumentSettlementForTest());
  const sameIdDocument = structuredClone(saved);
  sameIdDocument.parameters.find((entry) => entry.name === 'width').value = 100;
  const sameIdPath = resolve(artifactRoot, 'offline-same-id-modified.mcad');
  await writeFile(sameIdPath, JSON.stringify(sameIdDocument));
  await reopened.locator('#bw-open-file').setInputFiles(sameIdPath);
  const sameIdState = await settled(reopened, reopenedState);
  assertSolid(sameIdState, 100 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8);
  const secondSettlement = await reopened.evaluate(() => window.__bwStudio.latestDocumentSettlementForTest());
  const sameIdHash = await reopened.evaluate(() => window.__bwStudio.canonicalHash());
  assert.equal(firstSettlement.target.projectId, secondSettlement.target.projectId);
  assert.equal(firstSettlement.target.commandRevision, 0);
  assert.equal(secondSettlement.target.commandRevision, 0);
  assert.notEqual(firstSettlement.renderer.documentHash, sameIdHash);
  assert.equal(secondSettlement.renderer.documentHash, sameIdHash, 'Same-ID reopen retained a stale rendered document hash.');
  assert.deepEqual(JSON.parse(await reopened.evaluate(() => window.__bwStudio.docJson())), sameIdDocument);
  report.checks.sameProjectIdReopen = { projectId: sameIdState.projectId, commandRevision: 0, beforeHash: firstSettlement.renderer.documentHash, afterHash: sameIdHash, rendererMatchesCanonical: true, volume: sameIdState.bodies[0].geometry.volume };

  const invalidProjects = [
    { name: 'corrupt.mcad', text: '{"schemaVersion":', message: /not valid JSON/ },
    { name: 'future.mcad', text: JSON.stringify({ ...saved, schemaVersion: 999 }), message: /schema 5/ },
    { name: 'missing-definition.mcad', text: JSON.stringify({ ...saved, partDefinitions: [] }), message: /at least one part or assembly definition/ },
  ];
  for (const invalid of invalidProjects) {
    await reopened.locator('#bw-open-file').setInputFiles({ name: invalid.name, mimeType: 'application/json', buffer: Buffer.from(invalid.text) });
    await reopened.waitForFunction(({ source, flags }) => {
      const message = document.getElementById('bw-studio-msg')?.textContent || '';
      return message.startsWith('Could not open project:') && new RegExp(source, flags).test(message);
    }, { source: invalid.message.source, flags: invalid.message.flags });
    assert.match(await reopened.locator('#bw-studio-msg').textContent(), invalid.message);
    assert.deepEqual(JSON.parse(await reopened.evaluate(() => window.__bwStudio.docJson())), sameIdDocument, `${invalid.name} replaced the active project.`);
    assertSolid(await settled(reopened), 100 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8);
  }
  await reopened.locator('#bw-open-file').setInputFiles([]);
  assert.deepEqual(JSON.parse(await reopened.evaluate(() => window.__bwStudio.docJson())), sameIdDocument);
  report.checks.rejectedProjects = { cases: invalidProjects.map(({ name }) => name), cancelledSelectionPreserved: true, documentAndGeometryPreserved: true };

  await reopened.evaluate(() => {
    const original = File.prototype.arrayBuffer;
    window.__fileReadProbe = { original, reads: [], pending: null, release: null };
    File.prototype.arrayBuffer = async function () {
      window.__fileReadProbe.reads.push(this.name);
      if (this.name.startsWith('slow-')) {
        window.__fileReadProbe.pending = this.name;
        await new Promise((resolve) => { window.__fileReadProbe.release = resolve; });
      }
      return original.call(this);
    };
  });
  const staleProject = { ...saved, projectId: 'stale-file-read', name: 'Stale file read' };
  await reopened.locator('#bw-open-file').setInputFiles({ name: 'slow-edit-race.mcad', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(staleProject)) });
  await reopened.waitForFunction(() => window.__fileReadProbe.pending === 'slow-edit-race.mcad');
  const editedState = await setParameter(reopened, 'width', 125, sameIdState);
  const editedDocument = JSON.parse(await reopened.evaluate(() => window.__bwStudio.docJson()));
  await reopened.evaluate(() => window.__fileReadProbe.release());
  await reopened.waitForFunction(() => window.__bwStudio.projectId() === 'stale-file-read'
    || /changed.*import|import.*changed/i.test(document.getElementById('bw-studio-msg')?.textContent || ''));
  assert.deepEqual(JSON.parse(await reopened.evaluate(() => window.__bwStudio.docJson())), editedDocument, 'A file read that started before an edit overwrote the newer document.');
  assertSolid(await settled(reopened), 125 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8);
  report.checks.editDuringFileRead = { newerDocumentPreserved: true, volume: editedState.bodies[0].geometry.volume };

  await reopened.locator('#bw-open-file').setInputFiles({ name: 'slow-first.mcad', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(staleProject)) });
  await reopened.waitForFunction(() => window.__fileReadProbe.pending === 'slow-first.mcad');
  const latestProject = { ...saved, projectId: 'latest-file-selection', name: 'Latest file selection' };
  await reopened.locator('#bw-open-file').setInputFiles({ name: 'latest.mcad', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(latestProject)) });
  await settled(reopened, editedState);
  assert.equal(await reopened.evaluate(() => window.__bwStudio.projectId()), latestProject.projectId);
  await reopened.evaluate(() => window.__fileReadProbe.release());
  await reopened.waitForFunction(() => window.__bwStudio.projectId() === 'stale-file-read'
    || /newer file|superseded/i.test(document.getElementById('bw-studio-msg')?.textContent || ''));
  assert.deepEqual(JSON.parse(await reopened.evaluate(() => window.__bwStudio.docJson())), latestProject, 'An earlier file selection overwrote the later selection.');
  report.checks.concurrentFileSelection = { latestSelectionPreserved: true };

  await reopened.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(160 * 1024 * 1024 + 1)], 'oversized.mcad', { type: 'application/json' }));
    const input = document.getElementById('bw-open-file');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await reopened.waitForFunction(() => /limit|too large/i.test(document.getElementById('bw-studio-msg')?.textContent || ''));
  assert.equal(await reopened.evaluate(() => window.__fileReadProbe.reads.includes('oversized.mcad')), false, 'An oversized project was allocated before checking its file size.');
  assert.deepEqual(JSON.parse(await reopened.evaluate(() => window.__bwStudio.docJson())), latestProject);
  await reopened.evaluate(() => { File.prototype.arrayBuffer = window.__fileReadProbe.original; delete window.__fileReadProbe; });
  report.checks.oversizedProject = { bytes: 160 * 1024 * 1024 + 1, rejectedBeforeReading: true, documentPreserved: true };

  const beforeStepImport = await settled(reopened);
  await reopened.locator('#bw-open-file').setInputFiles(stepDownload.path);
  const importedState = await settled(reopened, beforeStepImport);
  assertSolid(importedState, 150 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8);
  report.checks.stepRoundTrip = importedState;
  const importDocument = JSON.parse(await reopened.evaluate(() => window.__bwStudio.docJson()));
  assert(importDocument.resources.some((entry) => typeof entry.data === 'string' && entry.data.length > 0), 'Imported exact geometry must be embedded in the project.');
  await snapshot(reopened, 'offline-step-reimport-1920.png');
  const portableProject = await download(reopened, '#bw-save-file', 'offline-imported-portable.mcad');
  portableDirectory = await mkdtemp(resolve(tmpdir(), 'datumleaf-portable-'));
  const portableHtml = resolve(portableDirectory, 'Datumleaf.html');
  const movedProject = resolve(portableDirectory, 'equipment.mcad');
  await copyFile(htmlPath, portableHtml);
  await copyFile(portableProject.path, movedProject);
  const portablePage = await createPage(undefined, portableHtml);
  activePage = portablePage;
  await portablePage.locator('#bw-open-file').setInputFiles(movedProject);
  const portableState = await settled(portablePage);
  assertSolid(portableState, 150 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8);
  assert.deepEqual(JSON.parse(await portablePage.evaluate(() => window.__bwStudio.docJson())), importDocument, 'Moving the HTML and project lost imported resources or design data.');
  const movedHtmlSha256 = createHash('sha256').update(await readFile(portableHtml)).digest('hex');
  assert.equal(movedHtmlSha256, report.html.sha256);
  report.checks.portableProject = { freshContext: true, differentProgramPath: portableHtml !== htmlPath,
    htmlSha256: movedHtmlSha256, embeddedResourceCount: importDocument.resources.length,
    projectSha256: createHash('sha256').update(await readFile(portableProject.path)).digest('hex'),
    documentSha256: createHash('sha256').update(JSON.stringify(importDocument)).digest('hex'),
    geometry: portableState.bodies[0].geometry,
    documentAndExactGeometryPreserved: true, volume: portableState.bodies[0].geometry.volume };
  const legacyPath = resolve(root, 'examples/sheet-metal-enclosure.mcad');
  const legacy = JSON.parse(await readFile(legacyPath, 'utf8'));
  const legacyPage = await createPage();
  activePage = legacyPage;
  await legacyPage.locator('#bw-open-file').setInputFiles(legacyPath);
  const legacyState = await settled(legacyPage);
  assert.equal(legacyState.projectId, legacy.projectId);
  assert.equal(JSON.parse(await legacyPage.evaluate(() => window.__bwStudio.docJson())).schemaVersion, legacy.schemaVersion);
  report.checks.legacyProject = { projectId: legacyState.projectId, schemaVersion: legacy.schemaVersion, triangles: legacyState.triangles };
  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(report.consoleErrors, []);
  assert.deepEqual(report.networkRequests, [], 'Offline startup/workflows attempted an HTTP resource.');
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  if (activePage) {
    report.failure.liveState = await activePage.evaluate(() => ({ message: document.getElementById('bw-studio-msg')?.textContent, mode: window.__bwStudio?.mode(), errors: window.__bwStudio?.errors(), body: document.body.innerText.slice(0,1000) })).catch(() => null);
    await snapshot(activePage, 'offline-failure.png').catch(() => {});
  }
} finally {
  await browser?.close();
  if (portableDirectory) await rm(portableDirectory, { recursive: true, force: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, browser: report.environment.browser, checks: Object.keys(report.checks), pageErrors: report.pageErrors, consoleErrors: report.consoleErrors, networkRequests: report.networkRequests, failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
