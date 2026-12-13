import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const [channel = 'chrome', source = 'dist/Datumleaf.html', folder = 'reports/linked-folder/' + channel] = process.argv.slice(2);
const artifact = resolve(folder);
const html = await readFile(source);
const sha256 = data => createHash('sha256').update(data).digest('hex');
const origin = 'https://datumleaf.test/';
const directoryName = 'linked-parts';
const browser = await chromium.launch({ channel, headless: true });
const report = {
  ok: false, channel, version: browser.version(), sha256: sha256(html),
  picker: 'Simulated showDirectoryPicker, backed by a real Chromium OPFS directory',
  origin, localNavigations: 0, network: [], errors: [], checks: {},
};
const volume = width => width * 50 * 6 - 4 * Math.PI * 3 ** 2 * 6;
const click = (page, selector) => page.locator(selector).click();
const revision = page => page.evaluate(() => window.__bwStudio.documentRevision());
const snapshot = page => page.evaluate(() => JSON.parse(window.__bwStudio.docJson()));
const shot = (page, name) => page.screenshot({ path: resolve(artifact, name + '.png') });
let activePage;

async function ready(page, count, prior = 0) {
  await page.waitForFunction(({ count, prior }) => {
    const studio = window.__bwStudio;
    return studio?.mode().kind === 'idle' && studio.documentRevision() > prior
      && studio.appliedRevision() === studio.documentRevision()
      && studio.renderBodyCount() === count && studio.geometryReadiness().exactGeometry;
  }, { count, prior }, { timeout: 90000 });
  const result = await page.evaluate(() => ({
    errors: window.__bwStudio.errors(),
    triangles: window.__bwStudio.triCount(),
    bodies: window.__bwStudio.bodyResults().map(body => ({
      geometry: body.geometry, stale: body.lastValid, error: body.error,
    })),
  }));
  assert.deepEqual(result.errors, []);
  assert(result.triangles > 0);
  assert.equal(result.bodies.length, count);
  for (const body of result.bodies) assert(body.geometry.valid && body.geometry.brepValid && !body.stale && !body.error);
  return result.bodies.map(body => body.geometry.volume);
}

function assertVolume(bodies, width) {
  for (const measured of bodies) assert(Math.abs(measured - volume(width)) < 1e-6, 'Unexpected volume ' + measured + ' for width ' + width);
}

async function openApp(context) {
  const page = await context.newPage();
  activePage = page;
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => report.errors.push(error.message));
  await page.goto(origin);
  await page.locator('#dl-files').waitFor();
  await page.waitForFunction(() => {
    const studio = window.__bwStudio;
    return studio?.documentRevision() > 0 && studio.appliedRevision() === studio.documentRevision() && studio.mode().kind === 'idle';
  });
  return page;
}

async function panel(page) {
  if (!await page.locator('#dl-files-dialog').isVisible()) await click(page, '#dl-files');
  await page.locator('#dl-files-dialog[open]:not([aria-busy="true"])').waitFor();
}

async function closePanel(page) {
  if (await page.locator('#dl-files-dialog').isVisible()) await click(page, '#dl-close');
}

async function folderList(page) {
  await panel(page);
  await click(page, '#dl-folder-open');
  await page.locator('#dl-folder-list:not([hidden]) button').first().waitFor();
  await panel(page);
}

async function openEntry(page, name, count) {
  await folderList(page);
  const before = await revision(page);
  await page.locator('#dl-folder-list').getByRole('button', { name, exact: true }).click();
  const bodies = await ready(page, count, before);
  await page.locator('#dl-files-dialog').waitFor({ state: 'hidden' });
  return bodies;
}

async function saved(page, written, unchanged) {
  await panel(page);
  await click(page, '#dl-folder-save');
  const expected = new RegExp('已寫入 ' + written + ' 個檔案，略過 ' + unchanged + ' 個未變更檔案|Saved ' + written + ' files\\. Skipped ' + unchanged + ' unchanged files');
  await page.locator('#bw-studio-msg').filter({ hasText: expected }).waitFor();
  await page.locator('#dl-files-dialog').waitFor({ state: 'hidden' });
}

async function files(page) {
  return page.evaluate(async name => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle(name);
    const entries = [];
    for await (const [filename, handle] of directory.entries()) {
      if (handle.kind === 'file') {
        const file = await handle.getFile();
        entries.push([filename, { text: await file.text(), modified: file.lastModified }]);
      }
    }
    return Object.fromEntries(entries);
  }, directoryName);
}

async function setFixtureFile(page, filename, text) {
  await page.evaluate(async ({ directoryName, filename, text }) => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle(directoryName);
    if (text === null) {
      await directory.removeEntry(filename);
      return;
    }
    const handle = await directory.getFileHandle(filename, { create: true });
    const writer = await handle.createWritable({ mode: 'exclusive' });
    await writer.write(text);
    await writer.close();
  }, { directoryName, filename, text });
}

async function editWidth(page, width, count = 1) {
  const before = await revision(page);
  const field = page.locator('.param-row:has([data-pname][value="width"]) [data-pval]');
  await field.fill(String(width));
  await field.press('Tab');
  const bodies = await ready(page, count, before);
  assertVolume(bodies, width);
}

async function buildAssembly(page, x) {
  const before = await revision(page);
  await panel(page);
  await click(page, '#dl-create');
  assertVolume(await ready(page, 1, before), 80);
  await page.locator('#dl-files-dialog').waitFor({ state: 'hidden' });
  await panel(page);
  await page.locator('#dl-x').fill(String(x));
  const converted = await revision(page);
  await page.locator('#dl-rows button').filter({ hasText: /再放一件|Place again/ }).click();
  assertVolume(await ready(page, 2, converted), 80);
  await page.locator('#dl-files-dialog').waitFor({ state: 'hidden' });
  const assembly = await snapshot(page);
  assert.equal(assembly.partDefinitions.length, 1);
  assert.equal(assembly.assemblyDefinitions[0].occurrences.length, 2);
  const transforms = placements(assembly);
  assert.deepEqual(transforms.map(transform => transform.slice(12, 15)), [[0, 0, 0], [x, 0, 0]]);
  return transforms;
}

function placements(project) {
  return project.assemblyDefinitions[0].occurrences.map(occurrence => occurrence.baseTransform);
}

async function refresh(page, width, transforms) {
  await panel(page);
  const before = await revision(page);
  await click(page, '#dl-refresh');
  const bodies = await ready(page, 2, before);
  assertVolume(bodies, width);
  assert.deepEqual(placements(await snapshot(page)), transforms);
  await page.locator('#dl-files-dialog').waitFor({ state: 'hidden' });
  return bodies;
}

async function preserved(page, before, action, messageSelector, message) {
  const at = await revision(page);
  await action();
  await page.locator(messageSelector).filter({ hasText: message }).waitFor();
  await panel(page);
  assert.deepEqual(await snapshot(page), before);
  assert.equal(await revision(page), at);
}

await mkdir(artifact, { recursive: true });
try {
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1366, height: 768 } });
  await context.route(/^https?:/, async route => {
    const request = route.request();
    if (request.isNavigationRequest() && request.url() === origin) {
      report.localNavigations++;
      await route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    } else {
      report.network.push(request.url());
      await route.abort();
    }
  });
  await context.addInitScript(name => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle(name, { create: true });
    };
  }, directoryName);
  const assembly = await openApp(context);
  const initial = await revision(assembly);
  await click(assembly, '[data-welcome-template="four-hole-plate"]');
  assertVolume(await ready(assembly, 1, initial), 80);
  await saved(assembly, 1, 0);
  const initialFiles = await files(assembly);
  assert.equal(Object.keys(initialFiles).length, 1);
  const [partName] = Object.keys(initialFiles);
  assert.match(partName, /\.dpart$/);
  const part = JSON.parse(initialFiles[partName].text);
  assert.equal(part.document.rootDocument.kind, 'part');
  assert(part.fileId);
  report.checks.part = { file: partName, fileId: part.fileId };

  const firstTransforms = await buildAssembly(assembly, 130);
  await panel(assembly);
  await assembly.locator('#dl-name').fill('第一座設備');
  await saved(assembly, 1, 1);
  const assemblyFiles = await files(assembly);
  assert.equal(Object.keys(assemblyFiles).length, 2);
  const firstName = '第一座設備.dasm';
  const manifest = JSON.parse(assemblyFiles[firstName].text);
  assert.equal(manifest.links.length, 1);
  assert.equal(manifest.links[0].fileId, part.fileId);
  assert.equal(manifest.links[0].fileName, partName);
  assert.equal(manifest.links[0].hash, sha256(initialFiles[partName].text));
  assert.deepEqual(assemblyFiles[partName], initialFiles[partName]);
  await saved(assembly, 0, 2);
  assert.deepEqual(await files(assembly), assemblyFiles);
  report.checks.save = { file: firstName, written: 1, unchangedPart: 1, unchangedOnRepeat: 2, placements: firstTransforms };

  assertVolume(await openEntry(assembly, firstName, 2), 80);
  assert.deepEqual(placements(await snapshot(assembly)), firstTransforms);
  const second = await openApp(context);
  assertVolume(await openEntry(second, partName, 1), 80);
  const secondTransforms = await buildAssembly(second, 155);
  await panel(second);
  await second.locator('#dl-name').fill('第二座設備');
  await saved(second, 1, 1);
  const baseline = await files(assembly);
  const secondName = '第二座設備.dasm';
  const secondManifest = JSON.parse(baseline[secondName].text);
  assert.notEqual(secondManifest.document.projectId, manifest.document.projectId);
  assert.equal(secondManifest.links[0].fileId, part.fileId);
  assert.equal(Object.keys(baseline).length, 3);
  report.checks.reopen = { first: firstName, second: secondName, part: partName, sharedFileCount: 1 };

  const editor = await openApp(context);
  assertVolume(await openEntry(editor, partName, 1), 80);
  await editWidth(editor, 106);
  await saved(editor, 1, 0);
  const editedFiles = await files(editor);
  const editedPart = JSON.parse(editedFiles[partName].text);
  assert.equal(editedPart.fileId, part.fileId);
  assert.notEqual(editedFiles[partName].text, initialFiles[partName].text);
  assert.deepEqual(editedFiles[firstName], baseline[firstName]);
  assert.deepEqual(editedFiles[secondName], baseline[secondName]);
  const previousVolumes = [...await ready(assembly, 2), ...await ready(second, 2)];
  assertVolume(previousVolumes, 80);
  report.checks.externalEdit = { file: partName, width: 106, stableIdentity: true };

  activePage = assembly;
  await panel(assembly);
  await preserved(assembly, await snapshot(assembly), () => click(assembly, '#dl-folder-save'),
    '#dl-status[data-tone="error"]', /已變更|changed/);
  assert.deepEqual(await files(assembly), editedFiles);
  await shot(assembly, 'save-conflict');
  report.checks.conflictingSave = { unchangedProject: true, unchangedFiles: true };
  await closePanel(assembly);
  const updatedVolumes = [...await refresh(assembly, 106, firstTransforms), ...await refresh(second, 106, secondTransforms)];
  await saved(assembly, 1, 1);
  await saved(second, 1, 1);
  const refreshedFiles = await files(assembly);
  assert.deepEqual(refreshedFiles[partName], editedFiles[partName]);
  for (const name of [firstName, secondName]) {
    const updatedManifest = JSON.parse(refreshedFiles[name].text);
    assert.equal(updatedManifest.links[0].hash, sha256(editedFiles[partName].text));
  }
  report.checks.refresh = { assemblies: 2, instances: 4, previousVolumes, updatedVolumes, placementsPreserved: true };

  await setFixtureFile(editor, partName, null);
  await panel(assembly);
  const protectedAssembly = await snapshot(assembly);
  await preserved(assembly, protectedAssembly, () => click(assembly, '#dl-refresh'),
    '#dl-status[data-tone="error"]', /資料夾缺少零件|Missing parts/);
  await folderList(assembly);
  await preserved(assembly, protectedAssembly,
    () => assembly.locator('#dl-folder-list').getByRole('button', { name: secondName, exact: true }).click(),
    '#dl-missing', /缺少 1 份零件檔|Missing 1 parts/);
  await shot(assembly, 'missing-part');
  await closePanel(assembly);
  report.checks.missing = { refresh: true, open: true, unchangedProject: true };

  await panel(editor);
  const [download] = await Promise.all([editor.waitForEvent('download'), click(editor, '#dl-copy')]);
  assert.equal(await download.failure(), null);
  const independent = await readFile(await download.path(), 'utf8');
  assert.notEqual(JSON.parse(independent).fileId, part.fileId);
  await setFixtureFile(editor, partName, independent);
  await folderList(assembly);
  await preserved(assembly, protectedAssembly,
    () => assembly.locator('#dl-folder-list').getByRole('button', { name: secondName, exact: true }).click(),
    '#dl-status[data-tone="error"]', /檔名相同但零件識別碼不同|識別碼與組合件不符|different part identity|identity.*match/i);
  await shot(assembly, 'part-identity-conflict');
  assert(await assembly.locator('#dl-locate').isVisible());
  await closePanel(assembly);
  report.checks.partIdentityConflict = { unchangedProject: true };

  await setFixtureFile(editor, partName, refreshedFiles[partName].text);
  await editWidth(editor, 115);
  await saved(editor, 1, 0);
  const conflictingFiles = await files(editor);
  await panel(assembly);
  const beforeEditing = await revision(assembly);
  await assembly.locator('#dl-rows button').filter({ hasText: /^(編輯|Edit)$/ }).click();
  assertVolume(await ready(assembly, 1, beforeEditing), 106);
  await editWidth(assembly, 95);
  await panel(assembly);
  const beforeReturning = await revision(assembly);
  await click(assembly, '#dl-return');
  assertVolume(await ready(assembly, 2, beforeReturning), 95);
  await panel(assembly);
  const locallyEdited = await snapshot(assembly);
  assert(await assembly.locator('#dl-refresh').isEnabled(), await assembly.locator('#dl-status').textContent());
  await preserved(assembly, locallyEdited, () => click(assembly, '#dl-refresh'),
    '#dl-status[data-tone="error"]', /兩邊都改過這個零件|Both copies changed/);
  assert.deepEqual(placements(locallyEdited), firstTransforms);
  assert.deepEqual(await files(assembly), conflictingFiles);
  await shot(assembly, 'refresh-conflict');
  report.checks.conflictingRefresh = { localWidth: 95, sourceWidth: 115, unchangedProject: true, unchangedFiles: true };
  assert.deepEqual(report.network, []);
  assert.deepEqual(report.errors, []);
  assert.equal(report.localNavigations, 3);
  report.ok = true;
} catch (error) {
  report.failure = error.stack;
  if (activePage) await shot(activePage, 'failure').catch(() => {});
  throw error;
} finally {
  await writeFile(resolve(artifact, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
  console.log(report);
}
