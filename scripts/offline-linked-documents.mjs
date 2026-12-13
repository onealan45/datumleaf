import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { readAssembly, splitAssembly } from '../src/static/studio-linked-documents.js';
import { unpackFiles, packFiles } from '../src/static/studio-linked-storage.js';
import { createStudioV5OccurrencePattern } from '../src/static/studio-v5-runtime-document.js';
import { studioV5RotationMatrix } from '../src/static/studio-v5-assembly.js';
import { createExternalHoleProject, externalHoleIds } from '../tests/fixtures/external-hole-project.mjs';

const [channel = 'chrome', source = 'dist/Datumleaf.html', folder = 'reports/linked-documents/' + channel] = process.argv.slice(2);
const artifact = resolve(folder);
await mkdir(artifact, { recursive: true });
const browser = await chromium.launch({ channel, headless: true });
const report = {
  ok: false, channel, version: browser.version(), sha256: createHash('sha256').update(await readFile(source)).digest('hex'),
  network: [], errors: [], checks: {},
};
const volume = width => width * 50 * 6 - 4 * Math.PI * 3 ** 2 * 6;
let page;
const click = selector => page.locator(selector).click();
const shot = name => page.screenshot({ path: resolve(artifact, name + '.png') });
const snapshot = () => page.evaluate(() => JSON.parse(window.__bwStudio.docJson()));
const revision = () => page.evaluate(() => window.__bwStudio.documentRevision());
async function ready(count, prior = 0) {
  await page.waitForFunction(({ count, prior }) => {
    const s = window.__bwStudio;
    return s?.mode().kind === 'idle' && s.documentRevision() > prior && s.appliedRevision() === s.documentRevision()
      && s.renderBodyCount() === count && s.geometryReadiness().exactGeometry;
  }, { count, prior }, { timeout: 90000 });
  const data = await page.evaluate(() => ({
    errors: window.__bwStudio.errors(), triangles: window.__bwStudio.triCount(),
    bodies: window.__bwStudio.bodyResults().map(b => ({ geometry: b.geometry, stale: b.lastValid, error: b.error })),
  }));
  assert.deepEqual(data.errors, []);
  assert(data.triangles > 0);
  assert.equal(data.bodies.length, count);
  for (const b of data.bodies) assert(b.geometry.valid && b.geometry.brepValid && !b.stale && !b.error);
  return data.bodies.map(b => b.geometry.volume);
}
async function launch(width, height) {
  if (page) await page.context().close();
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width, height } });
  page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', err => report.errors.push(err.message));
  page.on('request', request => { if (/^https?:/.test(request.url())) report.network.push(request.url()); });
  await page.goto(pathToFileURL(resolve(source)).href);
  await page.waitForFunction(() => {
    const s = window.__bwStudio;
    return s?.documentRevision() > 0 && s.appliedRevision() === s.documentRevision() && s.mode().kind === 'idle';
  });
  await page.locator('[data-welcome-template="four-hole-plate"]').first().waitFor();
}
async function panel() {
  if (!await page.locator('#dl-files-dialog').isVisible()) await click('#dl-files');
  await page.locator('#dl-files-dialog[open]').waitFor();
  const fits = await page.locator('#dl-files-dialog').evaluate(d => {
    const r = d.getBoundingClientRect();
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && d.scrollWidth <= d.clientWidth + 1;
  });
  assert(fits, 'The file panel should fit the viewport.');
}
async function closePanel() {
  if (await page.locator('#dl-files-dialog').isVisible()) await click('#dl-close');
}
async function download(selector, extension, label) {
  const [item] = await Promise.all([page.waitForEvent('download'), click(selector)]);
  assert.equal(await item.failure(), null);
  assert(item.suggestedFilename().endsWith(extension), item.suggestedFilename());
  const file = resolve(artifact, label + extension);
  await item.saveAs(file);
  return file;
}
async function load(files) {
  const before = await revision();
  await page.locator('#bw-open-file').setInputFiles(files);
  return before;
}
async function choose(selector, files) {
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), click(selector)]);
  await picker.setFiles(files);
}
try {
  await launch(1366, 768);
  await shot('welcome');
  assert.equal(await page.locator('#dl-files').count(), 1, 'Missing linked-file command');
  const start = await revision();
  await click('[data-welcome-template="four-hole-plate"]');
  const [original] = await ready(1, start);
  assert(Math.abs(original - volume(80)) < 1e-6);
  await panel();
  await shot('part-files');
  const part = await download('#dl-portable', '.dpart', 'mount');
  const initial = JSON.parse(await readFile(part, 'utf8'));
  assert(initial.fileId);
  const beforeCreate = await revision();
  await panel();
  await click('#dl-create');
  await ready(1, beforeCreate);
  await panel();
  await page.locator('#dl-x').fill('130');
  const beforeInsert = await revision();
  await choose('#dl-add', part);
  await ready(2, beforeInsert);
  const first = await snapshot();
  assert.equal(first.partDefinitions.length, 1);
  assert.equal(first.assemblyDefinitions[0].occurrences.length, 2);
  const transforms = first.assemblyDefinitions[0].occurrences.map(o => o.baseTransform);
  assert.notDeepEqual(transforms[0], transforms[1]);
  await panel();
  await shot('assembly-files');
  const zip = await download('#dl-portable', '.zip', 'linked');
  const files = unpackFiles(new Uint8Array(await readFile(zip)));
  const manifest = [...files].find(([name]) => name.endsWith('.dasm'));
  assert.equal(files.size, 2);
  assert(manifest);
  const header = JSON.parse(new TextDecoder().decode(manifest[1]));
  assert.equal(header.links.length, 1);
  assert.equal(header.links[0].fileId, initial.fileId);
  assert(!header.document.partDefinitions?.length);
  const assembly = resolve(artifact, 'assembly.dasm');
  await writeFile(assembly, manifest[1]);
  report.checks.shared = { occurrences: 2, definitions: 1, groupFiles: files.size };
  await launch(1280, 720);
  await ready(1, await load(part));
  const d = await snapshot();
  const index = d.parameters.findIndex(p => p.name === 'width');
  const width = page.locator('[data-pval="' + index + '"]');
  const edit = await revision();
  await width.fill('106');
  await width.press('Tab');
  const [updated] = await ready(1, edit);
  assert(Math.abs(updated - volume(106)) < 1e-6);
  const delta = await download('#bw-save-file', '.dpart', 'changed');
  assert.equal(JSON.parse(await readFile(delta, 'utf8')).fileId, initial.fileId);
  const protectedProject = await snapshot();
  await load(assembly);
  await page.locator('#dl-missing').waitFor();
  assert.deepEqual(await snapshot(), protectedProject);
  await shot('missing-file');
  const beforeLink = await revision();
  await choose('#dl-locate', delta);
  const linked = await ready(2, beforeLink);
  assert(linked.every(v => Math.abs(v - updated) < 1e-6));
  assert.deepEqual((await snapshot()).assemblyDefinitions[0].occurrences.map(o => o.baseTransform), transforms);
  await closePanel();
  await shot('linked');
  const located = await download('#bw-save-file', '.zip', 'located');
  const linkedFiles = unpackFiles(new Uint8Array(await readFile(located)));
  assert(linkedFiles.has('changed.dpart'));
  assert.equal(readAssembly([...linkedFiles].find(([key]) => key.endsWith('.dasm'))[1]).links[0].fileName, 'changed.dpart');
  report.checks.relink = { initialVolume: original, updatedVolume: updated, placementsPreserved: true };
  await launch(1920, 1080);
  const old = await ready(2, await load(zip));
  assert(old.every(v => Math.abs(v - original) < 1e-6));
  await panel();
  const change = await revision();
  await choose('#dl-refresh', delta);
  const refreshed = await ready(2, change);
  assert(refreshed.every(v => Math.abs(v - updated) < 1e-6));
  await closePanel();
  const at = await revision();
  await click('#bw-undo');
  assert((await ready(2, at)).every(v => Math.abs(v - original) < 1e-6));
  const undone = await revision();
  await click('#bw-redo');
  assert((await ready(2, undone)).every(v => Math.abs(v - updated) < 1e-6));
  await panel();
  const full = await download('#dl-snapshot', '.mcad', 'standalone');
  await launch(1366, 768);
  assert((await ready(2, await load(full))).every(v => Math.abs(v - updated) < 1e-6));
  report.checks.refresh = { undo: true, redo: true, portableBackup: true };
  await panel();
  await page.locator('#dl-x').fill('250');
  const beforePlace = await revision();
  await click('#dl-rows button:text-is("再放一件")');
  assert((await ready(3, beforePlace)).every(v => Math.abs(v - updated) < 1e-6));
  assert.equal((await snapshot()).partDefinitions.length, 1);
  const intact = await snapshot();
  const projected = createExternalHoleProject({ nested: true });
  projected.rootDocument = { kind: 'assembly', assemblyId: externalHoleIds.assembly };
  delete projected.metadata.editContext;
  const fixture = splitAssembly(projected);
  const badManifest = readAssembly(fixture.bytes);
  const root = badManifest.document.assemblyDefinitions.find(a => a.id === externalHoleIds.assembly);
  root.occurrences.find(o => o.id === externalHoleIds.targetOccurrence).baseTransform = studioV5RotationMatrix([1, 0, 0], 90);
  const bad = new Map(fixture.parts.map(item => [item.fileName, item.bytes]));
  bad.set('test.dasm', new TextEncoder().encode(JSON.stringify(badManifest)));
  const beforeBad = await load({ name: 'bad.zip', mimeType: 'application/zip', buffer: Buffer.from(packFiles(bad)) });
  await page.locator('#dl-status[data-tone="error"]').waitFor();
  assert.equal(await revision(), beforeBad);
  assert.deepEqual(await snapshot(), intact);
  assert.equal((await ready(3)).length, 3);
  report.checks.invalidProjection = { message: await page.locator('#dl-status').innerText(), preserved: true };
  await closePanel();
  const last = await revision();
  await click('#bw-undo');
  await ready(2, last);
  report.checks.invalidProjection.undoPreserved = true;
  await ready(1, await load(part));
  await click('[data-workspace="assembly"]');
  await click('#ws-panel-assembly [data-assembly-command="create"]');
  await page.locator('#bw-v5-command-form [name="name"]').fill('共用板組');
  const prior = await revision();
  await click('#bw-v5-command-apply');
  await ready(1, prior);
  const assemblyProject = await snapshot();
  assert.equal(assemblyProject.name, '共用板組');
  assert.notEqual(assemblyProject.projectId, initial.fileId);
  const viaRibbon = await download('#bw-save-file', '.zip', 'from-ribbon');
  const ribbonFiles = unpackFiles(new Uint8Array(await readFile(viaRibbon)));
  const headerEntry = [...ribbonFiles].find(([name]) => name.endsWith('.dasm'));
  assert.equal(readAssembly(headerEntry[1]).links[0].fileId, initial.fileId);
  report.checks.ribbon = { keptSource: true, independentAssembly: true };
  const patterned = createStudioV5OccurrencePattern(assemblyProject, {
    id: 'pattern', name: 'Array', kind: 'linear', sourceOccurrenceIds: [assemblyProject.assemblyDefinitions[0].occurrences[0].id],
    generatedCount: 2, definition: { direction: [1, 0, 0], spacing: 120 },
  });
  await ready(3, await load({ name: 'pattern.mcad', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(patterned)) }));
  await panel();
  assert.equal(await page.locator('#dl-rows .dl-row > span').innerText(), '× 3');
  report.checks.patternCount = 3;
  assert.deepEqual(report.network, []);
  assert.deepEqual(report.errors, []);
  report.ok = true;
} catch (error) {
  report.failure = error.stack;
  await shot('failure').catch(() => {});
  throw error;
} finally {
  await writeFile(resolve(artifact,'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
  console.log(report);
}
