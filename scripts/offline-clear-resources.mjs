import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';

const { values } = parseArgs({ options: { html: { type: 'string' }, channel: { type: 'string' }, software: { type: 'boolean' } } });
const html = values.html ? pathToFileURL(values.html) : new URL('../dist/Datumleaf.html', import.meta.url);
const { project } = createRepresentativeScaleProject(5, 10);
const browser = await chromium.launch({ headless: true,
  ...(values.channel ? { channel: values.channel } : { executablePath: puppeteer.executablePath() }),
  args: values.software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [],
});
try {
  const page = await browser.newPage({ offline: true });
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.addInitScript(() => {
    const counts = window.liveWebGlHandles = {};
    const released = window.clearReleases = { native: 0, retired: 0, fences: 0, signalled: 0, deleted: 0 };
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        let acknowledged = false;
        this.addEventListener('message', ({ data }) => {
          if (data?.kind !== 'release-result') return;
          acknowledged = true;
          released.native++;
        });
        this.terminate = () => {
          if (acknowledged) released.retired++;
          super.terminate();
        };
      }
    };
    const proto = WebGL2RenderingContext.prototype;
    const { fenceSync, clientWaitSync, deleteSync } = proto;
    const pending = new WeakSet();
    proto.fenceSync = function (...args) {
      const sync = fenceSync.apply(this, args);
      if (sync) { pending.add(sync); released.fences++; }
      return sync;
    };
    proto.clientWaitSync = function (sync, ...args) {
      const state = clientWaitSync.call(this, sync, ...args);
      if (state === this.ALREADY_SIGNALED || state === this.CONDITION_SATISFIED) {
        if (pending.delete(sync)) released.signalled++;
      }
      return state;
    };
    proto.deleteSync = function (sync) {
      released.deleted++;
      return deleteSync.call(this, sync);
    };
    for (const kind of ['Buffer', 'Program', 'Texture', 'VertexArray', 'Renderbuffer', 'Framebuffer']) {
      const live = new WeakSet();
      counts[kind] = 0;
      const create = proto['create' + kind], destroy = proto['delete' + kind];
      proto['create' + kind] = function (...args) {
        const handle = create.apply(this, args);
        if (handle) { live.add(handle); counts[kind]++; }
        return handle;
      };
      proto['delete' + kind] = function (handle) {
        if (live.delete(handle)) counts[kind]--;
        return destroy.call(this, handle);
      };
    }
  });
  await page.goto(html.href, { waitUntil: 'domcontentloaded' });
  const settled = count => page.waitForFunction(expected => {
    const s = window.__bwStudio;
    return s?.mode().kind === 'idle' && s.documentRevision() > 0 && s.appliedRevision() === s.documentRevision()
      && s.renderBodyCount() === expected && s.renderResolutionState().currentPixelRatio === s.renderResolutionState().fullPixelRatio;
  }, count);
  const snapshot = () => page.evaluate(() => {
    const s = window.__bwStudio;
    s.framePresentationForTest();
    const scene = s.sceneInstancingState();
    return { handles: window.liveWebGlHandles, worker: s.kernelWorkerActive(), bodies: s.renderBodyCount(),
      software: s.renderResolutionState().softwareWebgl, interactiveBodies: s.sceneInteractiveBodyCount(),
      triangles: scene.renderedTriangles, geometries: scene.geometries, textures: scene.textures };
  });
  await settled(0);
  const baseline = await snapshot();
  if (values.software) assert(baseline.software);
  await page.locator('#bw-open-file').setInputFiles({ name: 'resources.mcad', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await settled(10);
  const opened = await snapshot();
  const hash = await page.evaluate(() => window.__bwStudio.canonicalHash());
  assert(opened.worker && opened.triangles > 0 && opened.handles.Buffer > baseline.handles.Buffer);
  assert.equal(opened.interactiveBodies, opened.software ? 10 : 0);
  for (let cycle = 0; cycle < 2; cycle++) {
    const before = await page.evaluate(() => ({ ...window.clearReleases }));
    await page.locator('#bw-clear').click();
    await page.locator('#bw-clear-confirm').click();
    await settled(0);
    const cleared = await snapshot();
    const after = await page.evaluate(() => ({ ...window.clearReleases }));
    for (const key of Object.keys(before)) assert(after[key] > before[key], 'No completion for ' + key);
    assert.equal(cleared.worker, false);
    assert.deepEqual(cleared, { ...baseline, worker: false });
    await page.locator('#bw-undo').click();
    await settled(10);
    assert.equal(await page.evaluate(() => window.__bwStudio.canonicalHash()), hash);
    assert.deepEqual(await snapshot(), opened);
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ browser: browser.version(), baseline, opened, clearUndoCycles: 2 }));
} finally {
  await browser.close();
}
