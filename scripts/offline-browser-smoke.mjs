import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, release } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { getHostIdentity } from './host-identity.mjs';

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
const verifier = { path: 'scripts/offline-browser-smoke.mjs', sha256: createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex'),
  dependencies: [{ path: 'scripts/host-identity.mjs', sha256: createHash('sha256').update(await readFile(resolve(root, 'scripts/host-identity.mjs'))).digest('hex') }] };
const report = {
  verifier,
  schema: 'formcad.offline-browser/v1', ok: false,
  environment: { browserExecutable, browserChannel, headless: true, platform: process.platform, architecture: process.arch,
    osRelease: release(),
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
  await page.addInitScript(() => {
    // Observe the actual SVG Blob used by the preview. Reading it directly
    // preserves the offline app's connect-src 'none' policy; fetch(blob:) is
    // intentionally blocked by that policy and is not a product requirement.
    const svgBlobs = new Map(), createObjectURL = URL.createObjectURL;
    window.__datumleafTestSvgBlobs = svgBlobs;
    URL.createObjectURL = function (blob) {
      const url = Reflect.apply(createObjectURL, this, [blob]);
      if (blob?.type === 'image/svg+xml') svgBlobs.set(url, blob);
      return url;
    };
  });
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
  Object.assign(report.environment, await getHostIdentity());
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

  const beforeCommandSearch = await activePage.evaluate(() => window.__bwStudio.docJson());
  await activePage.keyboard.press('Control+k');
  assert.equal(await activePage.locator('#bw-command-search').evaluate(element => element.open), true);
  await activePage.locator('#bw-command-search-input').fill('no-such-command-9e54');
  assert.equal(await activePage.locator('#bw-command-search-results button').count(), 0);
  await activePage.locator('#bw-command-search-input').fill('data-v5-command:plane');
  assert.equal(await activePage.locator('#bw-command-search-results button').count(), 1);
  await activePage.locator('#bw-command-search-input').press('Enter');
  assert.equal(await activePage.locator('#bw-command-search').evaluate(element => element.open), false);
  await activePage.waitForFunction(() => document.getElementById('bw-v5-command').open);
  assert.equal(await activePage.locator('#bw-v5-command').getAttribute('data-command'), 'plane');
  await activePage.locator('#bw-v5-command-cancel').click();
  assert.equal(await activePage.evaluate(() => window.__bwStudio.docJson()), beforeCommandSearch);
  await activePage.locator('#bw-command-search-open').click();
  await activePage.locator('#bw-command-search-input').press('Escape');
  assert.equal(await activePage.locator('#bw-command-search').evaluate(element => element.open), false);
  report.checks.commandSearch = { shortcutOpens: true, emptySearchHonest: true, keyboardInvokesOriginalControl: true,
    cancelledCommandPreservedDocument: true, pointerOpens: true, escapeCloses: true };

  await activePage.locator('[data-welcome-template="four-hole-plate"]').click();
  let state = await settled(activePage);
  assertSolid(state, 80 * 50 * 6 - 4 * Math.PI * 3 ** 2 * 6);
  report.checks.template = state;
  const beforeDrawingPreview = await activePage.evaluate(() => window.__bwStudio.docJson());
  await activePage.locator('#bw-drawing-workspace-open').click();
  const drawingLayout = await activePage.evaluate(() => {
    const box = id => { const rect = document.getElementById(id).getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }; };
    return { viewport: { width: innerWidth, height: innerHeight }, workspace: box('bw-drawing-pdf'),
      preview: box('bw-drawing-preview-image'), controlsWidth: document.querySelector('.ws-drawing-workspace-controls').getBoundingClientRect().width };
  });
  assert(drawingLayout.workspace.width >= drawingLayout.viewport.width * .98 && drawingLayout.workspace.height >= drawingLayout.viewport.height * .98,
    'Drawing must be a full workspace, not the old narrow recovery dialog.');
  assert(drawingLayout.controlsWidth < drawingLayout.workspace.width / 2);
  await activePage.locator('#bw-drawing-preview-refresh').click();
  await activePage.waitForFunction(() => { const image = document.getElementById('bw-drawing-preview-image');
    return !image.hidden && image.complete && image.naturalWidth > 0 && image.dataset.sourceRevision === String(window.__bwStudio.documentRevision());
  }, null, { timeout: 90000 });
  const preview = await activePage.evaluate(async () => {
    const image = document.getElementById('bw-drawing-preview-image');
    const blob = window.__datumleafTestSvgBlobs.get(image.src);
    if (!blob) throw new Error('The visible preview did not use an observed SVG Blob.');
    const svg = await blob.text();
    return { svg, imageWidth: image.naturalWidth, imageHeight: image.naturalHeight,
      visibleWidth: image.getBoundingClientRect().width, visibleHeight: image.getBoundingClientRect().height };
  });
  assert.match(preview.svg, /<svg/); assert.match(preview.svg, /<path/);
  assert(preview.visibleWidth > 100 && preview.visibleHeight > 100);
  assert.equal(await activePage.evaluate(() => window.__bwStudio.docJson()), beforeDrawingPreview, 'Preview must not mutate the project.');
  await snapshot(activePage, 'offline-drawing-workspace.png');
  await activePage.locator('#bw-drawing-pdf-close').click();
  assert.equal(await activePage.locator('#bw-drawing-pdf').evaluate(element => element.open), false);
  assert.equal(await activePage.locator('#bw-drawing-preview-image').getAttribute('src'), null, 'Closing the workspace releases its preview URL.');
  report.checks.drawingWorkspace = { layout: drawingLayout, exactSvgSha256: createHash('sha256').update(preview.svg).digest('hex'),
    imageWidth: preview.imageWidth, imageHeight: preview.imageHeight, documentUnchanged: true, returnToModel: true, previewReleased: true };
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

  const beforeRename = JSON.parse(await activePage.evaluate(() => window.__bwStudio.docJson()));
  const projectName = '設備 A：底板 / R2';
  await activePage.locator('#bw-project-name').click();
  await activePage.locator('#bw-project-rename-name').fill('Cancelled rename');
  await activePage.locator('#bw-project-rename-cancel').click();
  assert.deepEqual(JSON.parse(await activePage.evaluate(() => window.__bwStudio.docJson())), beforeRename);
  await activePage.locator('#bw-project-name').click();
  await activePage.locator('#bw-project-rename-name').fill('   ');
  await activePage.locator('#bw-project-rename-apply').click();
  assert.match(await activePage.locator('#bw-project-rename-error').textContent(), /Enter a project name/);
  assert.deepEqual(JSON.parse(await activePage.evaluate(() => window.__bwStudio.docJson())), beforeRename);
  await activePage.locator('#bw-project-rename-name').fill(projectName);
  await activePage.locator('#bw-project-rename-apply').click();
  await activePage.waitForFunction(() => !document.querySelector('#bw-project-rename').open);
  state = await settled(activePage, state);
  const renamedDocument = JSON.parse(await activePage.evaluate(() => window.__bwStudio.docJson()));
  assert.equal(renamedDocument.name, projectName);
  assert.equal(renamedDocument.partDefinitions.find(part => part.id === renamedDocument.rootDocument.partId).name, projectName);
  for (const id of ['bw-project-name', 'bw-tab-project-name', 'bw-tree-project-name']) {
    assert.equal(await activePage.locator('#' + id).textContent(), projectName);
  }
  assertSolid(state, 150 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8);
  await activePage.locator('#bw-undo').click();
  state = await settled(activePage, state);
  assert.deepEqual(JSON.parse(await activePage.evaluate(() => window.__bwStudio.docJson())), beforeRename);
  await activePage.locator('#bw-redo').click();
  state = await settled(activePage, state);
  assert.deepEqual(JSON.parse(await activePage.evaluate(() => window.__bwStudio.docJson())), renamedDocument);
  report.checks.projectRename = { name: projectName, cancelledPreserved: true, blankRejected: true,
    rootDefinitionRenamed: true, labelsUpdated: 3, undoRedo: true, exactGeometryPreserved: true };

  const documentBeforeSave = await activePage.evaluate(() => window.__bwStudio.docJson());
  const projectDownload = await download(activePage, '#bw-save-file', 'offline-roundtrip.mcad');
  assert.match(projectDownload.suggestedFilename, /\.mcad$/);
  assert.equal(projectDownload.suggestedFilename, '設備 A：底板 _ R2.mcad');
  report.checks.projectRename.savedFilename = projectDownload.suggestedFilename;
  const saved = JSON.parse(await readFile(projectDownload.path, 'utf8'));
  assert.deepEqual(saved, JSON.parse(documentBeforeSave), 'The downloaded project differs from the live canonical document.');
  report.checks.projectDownload = { ...projectDownload, schemaVersion: saved.schemaVersion };
  await activePage.locator('[data-workspace="manage"]').click();
  const copy = activePage.locator('#bw-save-copy');
  const copyName = activePage.locator('#bw-copy-name');
  await copy.click();
  assert.equal(await activePage.locator('#bw-copy-title').textContent(), '另存備份');
  assert.match(await copyName.inputValue(), /^設備 A：底板 _ R2_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d$/);
  await activePage.locator('#bw-copy-cancel').click();
  await copy.click();
  const invalidNames = ['..', '設備/底板', 'NUL.mcad', 'COM1.txt', '  .mcad'];
  for (const invalidName of invalidNames) {
    await copyName.fill(invalidName);
    await activePage.locator('#bw-copy-download').click();
    assert(await activePage.locator('#bw-copy-error').isVisible());
    assert(await activePage.locator('#bw-copy-dialog').isVisible());
  }
  // Exercise the output limit without allocating a 160 MiB document.
  await activePage.evaluate(() => {
    const size = Object.getOwnPropertyDescriptor(Blob.prototype, 'size');
    window.__restoreBlobSize = () => Object.defineProperty(Blob.prototype, 'size', size);
    Object.defineProperty(Blob.prototype, 'size', { ...size, get() {
      return this.type === 'application/json' ? 160 * 1024 * 1024 + 1 : size.get.call(this);
    } });
  });
  await copyName.fill('Oversized');
  await activePage.locator('#bw-copy-download').click();
  assert.match(await activePage.locator('#bw-copy-error').textContent(), /160 MiB/);
  assert(await activePage.locator('#bw-copy-dialog').isVisible());
  await activePage.evaluate(() => { window.__restoreBlobSize(); delete window.__restoreBlobSize; });
  await copyName.fill('底板 改造前.MCAD');
  const backup = await download(activePage, '#bw-copy-download', 'offline-backup.mcad');
  assert.equal(backup.suggestedFilename, '底板 改造前.mcad');
  const backupBytes = await readFile(backup.path);
  assert.deepEqual(backupBytes, await readFile(projectDownload.path));
  assert.equal(await activePage.evaluate(() => window.__bwStudio.docJson()), documentBeforeSave);
  const restored = await createPage();
  await restored.locator('#bw-open-file').setInputFiles(backup.path);
  assertSolid(await settled(restored), 150 * 60 * 8 - 4 * Math.PI * 3 ** 2 * 8);
  assert.deepEqual(JSON.parse(await restored.evaluate(() => window.__bwStudio.docJson())), saved);
  await restored.context().close();
  report.checks.projectBackup = { sha256: createHash('sha256').update(backupBytes).digest('hex'),
    rejectedNames: invalidNames, oversizedRefused: true, identicalBytes: true, originalUnchanged: true,
    freshContextReopen: true, exactGeometryPreserved: true, suggestedFilename: backup.suggestedFilename };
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
  assert.equal(await reopened.locator('#bw-project-name').textContent(), projectName);
  report.checks.projectRename.freshContextReopen = true;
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
