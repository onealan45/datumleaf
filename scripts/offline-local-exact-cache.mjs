import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';
import { studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';

const { project, manifest } = createRepresentativeScaleProject(5, 10);
const root = resolve(import.meta.dirname, '..');
const html = resolve(root, process.argv[2] || 'dist/Datumleaf.html');
const build = resolve(root, '.build');
await mkdir(build, { recursive: true });
const profile = await mkdtemp(resolve(build, 'local-exact-profile-'));
let context, page;
const failures = [];

async function launch(userDataDir = profile) {
  await context?.close();
  context = await chromium.launchPersistentContext(userDataDir, { headless: true, offline: true, acceptDownloads: true,
    viewport: { width: 1440, height: 1000 }, executablePath: process.env.CHROME_PATH || puppeteer.executablePath() });
  context.on('request', request => { if (/^https?:/i.test(request.url())) failures.push(request.url()); });
  page = context.pages()[0] || await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('pageerror', error => failures.push(String(error)));
  await page.goto(pathToFileURL(html).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const studio = window.__bwStudio;
    return Number.isFinite(window.__bwStudioShell?.welcomeReadyAt) && studio?.mode().kind === 'idle'
      && studio.documentRevision() > 0 && studio.appliedRevision() === studio.documentRevision();
  });
}

async function clear() {
  await page.locator('#bw-clear').click();
  await page.locator('#bw-clear-confirm').click();
  await page.waitForFunction(() => !window.__bwStudio.kernelWorkerActive() && !window.__bwStudio.renderBodyCount());
  await page.evaluate(() => window.__bwStudio.flushStorage());
}

async function open(input, select = false) {
  const revision = await page.evaluate(() => window.__bwStudio.documentRevision());
  await page.locator('#bw-open-file').setInputFiles({ name: 'same-name.mcad', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(input)) });
  await page.waitForFunction(({ revision, id }) => window.__bwStudio.documentRevision() > revision
    && window.__bwStudio.projectId() === id, { revision, id: (input.document || input).projectId });
  if (input.preview) {
    await page.waitForFunction(() => window.__bwStudio.geometryReadiness().mode === 'lightweight');
    assert.equal(await page.evaluate(() => window.__bwStudio.kernelWorkerActive()), false);
    if (select) {
      const hit = await page.evaluate(() => window.__bwStudio.previewRenderedHitForTest());
      assert(hit);
      await page.mouse.click(hit.x, hit.y);
      await page.locator('#bw-lightweight-load-part').click();
      await page.waitForFunction(() => window.__bwStudio.geometryReadiness().selectedScope?.exactGeometry === true);
      const state = await page.evaluate(() => window.__bwStudio.geometryReadiness());
      assert.equal(state.exactGeometry, false);
      assert.equal(state.selectedScope.partId, hit.partId);
      assert.deepEqual(state.reusedBodyIds, state.selectedScope.localBodies.map(body => body.bodyId));
      assert.equal(state.retainedVariantCount, 1);
    }
    await page.locator('#bw-lightweight-load-exact').click();
  }
}

async function exact(input, expectedHits, oracle = manifest) {
  await page.waitForFunction(count => {
    const s = window.__bwStudio;
    return s.mode().kind === 'idle' && s.geometryReadiness().exactGeometry && s.renderBodyCount() === count;
  }, oracle.occurrenceCount);
  const result = await page.evaluate(() => {
    const s = window.__bwStudio;
    return { errors: s.errors(), hash: s.canonicalHash(), topology: s.topologyInventoryForTest(),
      bodies: s.bodyResults().map(b => [b.occurrenceInstance.definition.partId, b.geometry, b.lastValid, b.error]),
      reused: s.evaluationTrace().reusedVariantBodyIds, rebuilt: s.evaluationTrace().evaluatedVariantBodyIds };
  });
  assert.equal(result.hash, studioV5CanonicalHash(input.document || input));
  assert.deepEqual(result.errors, []);
  assert(result.topology.length);
  assert.equal(result.reused.length, expectedHits);
  assert.equal(result.rebuilt.length, oracle.definitions.length - expectedHits);
  assert.equal(result.bodies.length, oracle.occurrenceCount);
  for (const [id, geometry, stale, error] of result.bodies) {
    const part = (input.document || input).partDefinitions.find(part => part.id === id);
    const reference = oracle.definitions.find(entry => entry.partId === id);
    const scale = id === 'part-r0000' ? part.parameters.find(p => p.name === 'length').value / reference.parameters.length : 1;
    assert(geometry.valid && geometry.brepValid && geometry.solidCount === 1 && !stale && !error);
    assert(Math.abs(geometry.volume - reference.expectedVolumeMm3 * scale) < 1e-5);
  }
  return result;
}

try {
  await launch();
  await open(project);
  const cold = await exact(project, 0);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-lightweight').click()]);
  const saved = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.match(saved.preview.localExactReceipt, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(saved).includes('topologyCarrier'), false);
  assert.equal(studioV5CanonicalHash(saved.document), cold.hash);
  await clear();
  await launch();
  await open(project);
  await exact(project, 0);
  await open(saved, true);
  const warm = await exact(saved, 5);
  assert.deepEqual(warm.bodies, cold.bodies);
  assert.deepEqual(warm.topology, cold.topology);
  console.log('Reopened all five native definitions from a saved preview after browser restart.');
  await clear();
  await page.locator('#bw-undo').click();
  const undo = await exact(saved, 0);
  assert.deepEqual(undo.bodies, cold.bodies);
  const changed = structuredClone(saved);
  changed.document.partDefinitions[0].parameters.find(p => p.name === 'length').value += 50;
  changed.preview.documentHash = studioV5CanonicalHash(changed.document);
  await open(changed);
  const mixed = await exact(changed, 4);
  assert(mixed.rebuilt[0].startsWith('part-r0000:'));
  assert.notDeepEqual(mixed.bodies, cold.bodies);
  const other = structuredClone(saved);
  other.document.projectId += '-different';
  other.preview.documentHash = studioV5CanonicalHash(other.document);
  await open(other);
  await exact(other, 0);
  const forged = structuredClone(saved);
  forged.preview.localExactReceipt = '0'.repeat(64);
  forged.preview.exactBrep = 'User-provided content cannot supply a checkpoint.';
  await open(forged);
  await exact(forged, 0);
  await page.evaluate(async () => {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('datumleaf-local-exact');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('definitions', 'readwrite');
        const store = transaction.objectStore('definitions');
        const manifest = store.get('manifest');
        manifest.onsuccess = () => {
          const [[key]] = JSON.parse(manifest.result).entries;
          const original = store.get(key);
          original.onsuccess = () => {
            const bytes = original.result;
            bytes[bytes.length - 1] ^= 1;
            store.put(bytes, key);
          };
        };
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
        db.close();
      };
    });
  });
  await open(saved);
  const repaired = await exact(saved, 4);
  assert.deepEqual(repaired.bodies, cold.bodies);
  await clear();
  await launch();
  const replaced = await page.evaluate(() => {
    const source = document.getElementById('formcad-kernel-source');
    const old = source.textContent;
    source.textContent = old.replace(/__FORMCAD_EXACT_KERNEL_SHA256__="[a-f0-9]{64}"/, '__FORMCAD_EXACT_KERNEL_SHA256__="' + 'f'.repeat(64) + '"');
    return source.textContent !== old;
  });
  assert(replaced);
  await open(saved);
  const upgraded = await exact(saved, 0);
  assert.deepEqual(upgraded.bodies, cold.bodies);
  await launch('');
  await open(saved);
  const portable = await exact(saved, 0);
  assert.deepEqual(portable.bodies, cold.bodies);
  assert.deepEqual(portable.topology, cold.topology);
  const pool = createRepresentativeScaleProject(35, 35);
  await open(pool.project);
  const initial = await exact(pool.project, 0, pool.manifest);
  const [downloadPool] = await Promise.all([page.waitForEvent('download'), page.locator('#bw-save-lightweight').click()]);
  const cachedPool = JSON.parse(await readFile(await downloadPool.path(), 'utf8'));
  await clear();
  await open(cachedPool);
  const restored = await exact(cachedPool, 35, pool.manifest);
  assert.deepEqual(restored.bodies, initial.bodies);
  assert.deepEqual(restored.topology, initial.topology);
  assert.deepEqual(failures, []);
  console.log('Passed scoped load, raw reopen, Clear/Undo, edit, identity, receipt, corruption, version and fresh-profile checks offline.');
} finally {
  await context?.close();
  if (dirname(profile) === build) await rm(profile, { recursive: true, force: true });
}
