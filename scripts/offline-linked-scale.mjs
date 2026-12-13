import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';
import { readAssembly, splitAssembly, resolveAssembly } from '../src/static/studio-linked-documents.js';
import { packFiles, unpackFiles } from '../src/static/studio-linked-storage.js';
import { studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';

const [channel = 'chrome', dir = 'reports/linked-scale', source = 'dist/Datumleaf.html'] = process.argv.slice(2);
await mkdir(dir, { recursive: true });
const { project, manifest } = createRepresentativeScaleProject(1000, 10000);
const split = splitAssembly(project);
const files = new Map(split.parts.map(item => [item.fileName, item.bytes]));
files.set('設備.dasm', split.bytes);
const zip = packFiles(files);
const path = resolve(dir, '設備.zip');
await writeFile(path, zip);
const expected = studioV5CanonicalHash(project);
const report = {
  channel, sha256: createHash('sha256').update(await readFile(source)).digest('hex'), ok: false,
  parts: split.parts.length, archiveBytes: zip.length, assemblyBytes: split.bytes.length,
  network: [], errors: [],
};
const browser = await chromium.launch({ channel, headless: true });
const page = await browser.newPage({ offline: true, viewport: {width:1920,height:1080}, acceptDownloads: true });
page.setDefaultTimeout(300000);
page.on('pageerror', error => report.errors.push(error.message));
page.on('request', request => { if (/^https?:/.test(request.url())) report.network.push(request.url()); });
try {
  await page.goto(pathToFileURL(resolve(source)).href);
  await page.waitForFunction(() => {
    const s = window.__bwStudio;
    return s?.mode().kind === 'idle' && s.appliedRevision() === s.documentRevision() && s.documentRevision() > 0;
  });
  const before = await page.evaluate(() => window.__bwStudio.documentRevision());
  const start = performance.now();
  await page.locator('#bw-open-file').setInputFiles(path);
  await page.waitForFunction(prior => {
    const s = window.__bwStudio;
    return document.querySelector('#dl-status[data-tone="error"]')
      || (s.documentRevision() > prior && s.appliedRevision() === s.documentRevision()
        && s.mode().kind === 'idle' && !document.querySelector('#dl-files-dialog[open]'));
  }, before);
  report.openToIdleMs = performance.now() - start;
  const failure = page.locator('#dl-status[data-tone="error"]');
  if (await failure.count()) throw new Error(await failure.innerText());
  report.actual = await page.evaluate(definitions => {
    const studio = window.__bwStudio;
    const volumes = new Map(definitions.map(item => [item.partId, item.expectedVolumeMm3]));
    const ids = new Set();
    const bodies = studio.bodyResults();
    const checks = bodies.filter(body => {
      const key = body.occurrenceInstance?.definition?.partId;
      ids.add(key);
      const expected = volumes.get(key);
      return !body.lastValid && !body.error && body.geometry?.valid && body.geometry?.brepValid && body.geometry.solidCount === 1
        && Math.abs(body.geometry.volume - expected) <= Math.max(1e-5, expected * 1e-7);
    });
    const canvas = document.querySelector('#bw-studio canvas');
    const gl = canvas?.getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return { definitions: ids.size, bodies: bodies.length, rendered: studio.renderBodyCount(), validVolumes: checks.length,
      errors: studio.errors(), digest: studio.canonicalHash(), renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null };
  }, manifest.definitions);
  assert.equal(report.actual.digest, expected);
  assert.deepEqual(report.actual.errors, []);
  assert.equal(report.parts, 1000);
  assert.equal(report.actual.definitions, 1000);
  for (const key of ['bodies', 'rendered', 'validVolumes']) assert.equal(report.actual[key], 10000);
  await page.screenshot({path:resolve(dir,'model.png')});
  await page.locator('#dl-files').click();
  await page.locator('#dl-search').fill(manifest.definitions.at(-1).family);
  assert(await page.locator('#dl-rows .dl-row').count() > 0);
  await page.screenshot({path:resolve(dir,'parts.png')});
  const [download] = await Promise.all([page.waitForEvent('download'),page.locator('#dl-portable').click()]);
  assert.equal(await download.failure(), null);
  const saved = unpackFiles(new Uint8Array(await readFile(await download.path())));
  assert.equal(saved.size, 1001);
  const header = readAssembly(saved.get('設備.dasm'));
  report.unchangedParts = split.parts.filter(p => Buffer.from(p.bytes).equals(saved.get(p.fileName))).length;
  assert.equal(report.unchangedParts, 1000);
  const rebuilt = resolveAssembly(header, new Map(header.links.map(link => [link.fileId, saved.get(link.fileName)])));
  assert.equal(studioV5CanonicalHash(rebuilt.document), expected);
  assert.equal(rebuilt.changedPartIds.length, 0);
  assert.deepEqual(report.network, []);
  assert.deepEqual(report.errors, []);
  report.ok = true;
} catch (error) {
  report.failure = error.stack;
  await page.screenshot({path:resolve(dir,'failure.png'), timeout:10000}).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await writeFile(resolve(dir, 'report.json'), JSON.stringify(report,null,2)+'\n');
  console.log(report);
}
