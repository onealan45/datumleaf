import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';

const root = resolve(import.meta.dirname, '..');
const html = await readFile(join(root, 'dist/Datumleaf.html'), 'utf8');
const manifest = JSON.parse(await readFile(join(root, 'dist/offline-build.json'), 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const embedded = id => html.match(new RegExp(`<script id="${id}"[^>]*>([\\s\\S]*?)</script>`))[1];

test('standalone HTML fits half the original size and preserves the application, native kernel and licenses', async () => {
  assert(Buffer.byteLength(html) <= 20_664_155 / 2);
  assert.equal(Buffer.byteLength(html), manifest.bytes);
  assert.equal(hash(html), manifest.sha256);
  assert.match(manifest.contentSecurityPolicy, /connect-src 'none'/);
  assert(html.includes(`http-equiv="Content-Security-Policy" content="${manifest.contentSecurityPolicy}"`));
  const main = gunzipSync(Buffer.from(embedded('formcad-main'), 'base64'));
  assert.equal(main.length, manifest.mainBytes);
  assert.equal(hash(main), manifest.mainSha256);
  const wasm = gunzipSync(Buffer.from(embedded('formcad-kernel-wasm'), 'base64'));
  assert.equal(hash(wasm), manifest.wasm.sha256);
  assert(wasm.equals(await readFile(join(root, 'src/static/vendor/replicad_single.wasm'))));
  const worker = gunzipSync(Buffer.from(embedded('formcad-kernel-source'), 'base64'));
  assert.equal(worker.length, manifest.workerBytes);
  assert.equal(hash(worker), manifest.workerSha256);
  assert.match(worker.toString(), /__FORMCAD_EXACT_KERNEL_SHA256__="[a-f0-9]{64}"/);
  const notices = JSON.parse(embedded('formcad-license-notices'));
  for (const name of ['Application AGPL-3.0', 'LICENSE-LGPL-2.1.txt', 'LICENSE-OCCT-exception.txt',
    'LICENSE-replicad.txt', 'LICENSE-three.txt', 'NOTICE-replicad.txt']) {
    const path = name === 'Application AGPL-3.0' ? 'LICENSE' : 'src/static/vendor/' + name;
    assert.equal(notices.find(notice => notice.name === name)?.text, await readFile(join(root, path), 'utf8'));
  }
});

test('portable file launches offline, rebuilds native solids and refuses damaged or unsupported packages', async t => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.FORMCAD_CHROMIUM ? { executablePath: process.env.FORMCAD_CHROMIUM }
      : process.platform === 'win32' ? { channel: 'chrome' } : { executablePath: puppeteer.executablePath() }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  t.after(() => browser.close());
  const directory = await mkdtemp(join(tmpdir(), 'Datumleaf '));
  const path = join(directory, '離線測試.html');
  t.after(async () => { await unlink(path); await rmdir(directory); });
  const errors = [];
  async function launch(contents, setup) {
    await writeFile(path, contents);
    const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 720 } });
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.context().on('request', request => { if (/^https?:/i.test(request.url())) errors.push(request.url()); });
    if (setup) await page.addInitScript(setup);
    await page.goto(pathToFileURL(path).href);
    return page;
  }
  for (const setup of [undefined, () => { Uint8Array.fromBase64 = undefined; }]) {
    const page = await launch(html, setup);
    await page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle' && window.__bwStudio.documentRevision() > 0);
    assert(await page.evaluate(() => window.__FORMCAD_OFFLINE__ && !document.body.inert));
    assert.equal(await page.locator('#bw-templates, #bw-templates-open, [data-welcome-template]').count(), 0);
    await page.locator('#bw-open-file').setInputFiles(join(root, 'tests/assembly-runtime/two-part-constrained.partmode.json'));
    await page.waitForFunction(() => {
      const studio = window.__bwStudio;
      return studio.projectId() === 'assembly-runtime-two-part-constrained' && studio.appliedRevision() === studio.documentRevision();
    });
    const bodies = await page.evaluate(() => window.__bwStudio.bodyResults().map(body => body.geometry));
    assert.equal(bodies.length, 2);
    assert(bodies.every(body => body.valid && body.brepValid && body.solidCount === 1));
    const volumes = bodies.map(body => body.volume).sort((a, b) => a - b);
    assert(Math.abs(volumes[0] - 1344) < 1e-6 && Math.abs(volumes[1] - 1600) < 1e-6);
    await page.close();
  }
  const substitute = gzipSync('window.substituted = true').toString('base64');
  for (const [contents, expected, setup] of [
    [html.replace(embedded('formcad-main'), substitute), /損毀/],
    [html.replace(embedded('formcad-kernel-wasm'), substitute), /損毀/],
    [html.replace(embedded('formcad-kernel-source'), substitute), /損毀/],
    [html.slice(0, html.indexOf(embedded('formcad-main')) + 120), /損毀/],
    [html, /Chrome 或 Edge/, () => { window.DecompressionStream = undefined; }],
  ]) {
    const page = await launch(contents, setup);
    const alert = page.getByRole('alert');
    await alert.waitFor({ state: 'visible' });
    assert.match(await alert.innerText(), expected);
    assert(await page.evaluate(() => !window.__bwStudio && !window.__FORMCAD_ASSETS__ && !window.substituted));
    await page.close();
  }
  assert.deepEqual(errors, []);
});
