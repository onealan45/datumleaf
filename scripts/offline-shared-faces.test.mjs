import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createSubassemblyEditProject, SUBASSEMBLY_IDS } from '../tests/fixtures/subassembly-edit.mjs';

test('nested instances retain planar face order and highlight only the clicked instance', async t => {
  const source = new URL('../tests/assembly-runtime/two-part-constrained.partmode.json', import.meta.url);
  const fixture = createSubassemblyEditProject(JSON.parse(await readFile(source, 'utf8')));
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.FORMCAD_CHROMIUM ? { executablePath: process.env.FORMCAD_CHROMIUM }
      : process.platform === 'win32' ? { channel: 'chrome' } : { executablePath: puppeteer.executablePath() }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(new URL('../dist/Datumleaf.html', import.meta.url).href);
  const settled = prior => page.waitForFunction(revision => {
    const s = window.__bwStudio;
    return s?.mode().kind === 'idle' && s.documentRevision() > revision && s.appliedRevision() === s.documentRevision();
  }, prior);
  await settled(0);
  const revision = await page.evaluate(() => window.__bwStudio.documentRevision());
  await page.locator('#bw-open-file').setInputFiles({
    name: 'shared.mcad', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await settled(revision);
  await page.locator('[data-workspace="view"]').click();
  await page.locator('[data-view="top"]:visible').click();
  const faces = await page.evaluate(() => {
    const s = window.__bwStudio;
    return { ids: s.topologyBodyIds().faces, count: s.faces(), picks: Array.from({ length: s.faces() }, (_, i) => s.pickFace(i)),
      pastEnd: s.pickFace(s.faces()), errors: s.errors() };
  });
  assert.deepEqual(faces.errors, []);
  assert.equal(faces.count, 36);
  assert.equal(faces.pastEnd, null);
  const { left, right, inner, spare } = SUBASSEMBLY_IDS;
  const ids = [left, right].flatMap(root => ['occurrence-base:body-base-block', 'occurrence-moving:body-moving-block',
    spare + ':body-moving-block'].map(body => [root, inner, body].join('/')));
  assert.deepEqual(faces.ids, ids);
  assert.deepEqual(faces.picks.slice(18), faces.picks.slice(0, 18));
  assert.deepEqual(faces.picks.slice(12, 18), faces.picks.slice(6, 12));
  assert.deepEqual(faces.picks.filter((_, i) => i % 6 === 5).map(face => face.p[2]), [8, 14, 14, 8, 14, 14]);
  const spares = [ids[2], ids[5]];
  const samples = () => page.evaluate(bodyIds => {
    const studio = window.__bwStudio;
    studio.frame();
    const canvas = document.querySelector('#bw-studio > canvas');
    const rect = canvas.getBoundingClientRect();
    const gl = canvas.getContext('webgl2');
    return bodyIds.map(bodyId => {
      const [x, y] = studio.ndcOfBodyCenter(bodyId).map(value => (1 + value) / 2);
      const pixel = new Uint8Array(4);
      gl.readPixels(Math.floor(x * gl.drawingBufferWidth), Math.floor(y * gl.drawingBufferHeight),
        1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return { x: rect.x + x * rect.width, y: rect.y + (1 - y) * rect.height, pixel: [...pixel] };
    });
  }, spares);
  const selection = () => page.evaluate(() => {
    const s = window.__bwStudio;
    return { body: s.selectedBodyId(), overlays: s.meshTeardownStateForTest().selectionOverlays };
  });
  const before = await samples();
  for (const i of [0, 1]) {
    await page.locator('#bw-selection-filter').selectOption('body');
    await page.mouse.click(before[i].x, before[i].y);
    const bodyOnly = await samples();
    await page.locator('#bw-selection-filter').selectOption('face');
    await page.mouse.click(before[i].x, before[i].y);
    assert.deepEqual(await selection(), { body: spares[i], overlays: 1 });
    const after = await samples();
    assert.notDeepEqual(after[i].pixel, bodyOnly[i].pixel);
    assert.notDeepEqual(after[i].pixel, before[i].pixel);
    assert.deepEqual(after[1 - i].pixel, before[1 - i].pixel);
  }
  await page.mouse.click(before[0].x, (before[0].y + before[1].y) / 2);
  assert.deepEqual(await selection(), { body: null, overlays: 0 });
  const prior = await page.evaluate(() => window.__bwStudio.documentRevision());
  await page.locator('[data-occurrence-id="' + left + '"] [data-occurrence-action="select"]').click();
  await page.locator('[data-occurrence-context="visibility"]').click();
  await settled(prior);
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.visibleBodyIds()), ids.slice(3));
  const [hidden, visible] = await samples();
  await page.mouse.click(visible.x, visible.y);
  assert.deepEqual(await selection(), { body: spares[1], overlays: 1 });
  await page.mouse.click(hidden.x, hidden.y);
  assert.deepEqual(await selection(), { body: null, overlays: 0 });
  assert.deepEqual(errors, []);
});
