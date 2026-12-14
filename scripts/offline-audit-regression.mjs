import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const audit = process.argv[2];
const html = pathToFileURL(resolve('dist/Datumleaf.html')).href;
const out = resolve('artifacts/audit-regression');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
let page;
const click = selector => page.locator(selector).click();
async function settled() {
  await page.waitForFunction(() => {
    const s = window.__bwStudio;
    return s?.mode().kind === 'idle' && s.appliedRevision() === s.documentRevision();
  }, null, { timeout: 90000 });
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
}
async function fresh(file) {
  if (page) await page.context().close();
  const context = await browser.newContext({ offline: true, viewport: { width: 1600, height: 950 } });
  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.goto(html);
  await settled();
  if (!file) return;
  const doc = JSON.parse(await readFile(file, 'utf8'));
  await page.locator('#bw-open-file').setInputFiles(file);
  await page.waitForFunction(id => window.__bwStudio.projectId() === id, doc.projectId);
  await settled();
  return doc;
}
async function single(expected) {
  await settled();
  const bodies = await page.evaluate(() => window.__bwStudio.bodyResults().map(b => b.geometry));
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].brepValid, true);
  assert.equal(bodies[0].solidCount, 1);
  assert(Math.abs(bodies[0].volume - expected) < 0.001, String(bodies[0].volume));
  console.log('Valid solid', bodies[0].volume);
}
async function enter(selector, value) {
  await page.locator(selector).fill(value);
  await page.locator(selector).press('Tab');
}
try {
  await fresh();
  await click('#bw-welcome-start');
  await click('[data-sktool="rect"]');
  const canvas = page.locator('#bw-sketch-canvas');
  await canvas.click({ position: { x: 240, y: 180 } });
  await canvas.click({ position: { x: 360, y: 270 } });
  await enter('[data-dim="w"]', '10');
  await enter('[data-dim="h"]', '10');
  await page.locator('#bw-sk-op-h').fill('-5');
  await click('#bw-sk-apply');
  assert(await canvas.isVisible());
  assert.match(await page.locator('#bw-studio-msg').innerText(), /大於 0/);
  assert.equal(await page.inputValue('[data-dim="w"]'), '10');
  await page.locator('#bw-sk-op-h').fill('5');
  await click('#bw-sk-apply');
  await single(500);
  await click('[data-workspace="output"]');
  const [mesh] = await Promise.all([page.waitForEvent('download'), click('[data-command-target="bw-export-3mf"]')]);
  const xml = (await readFile(await mesh.path())).toString('utf8');
  assert.equal([...xml.matchAll(/<vertex /g)].length, 8);
  const triangles = [...xml.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)];
  assert.equal(triangles.length, 12);
  const directed = new Set();
  for (const [, a, b, c] of triangles) {
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      assert.notEqual(u, v);
      assert(!directed.has(u + ':' + v));
      directed.add(u + ':' + v);
    }
  }
  for (const edge of directed) assert(directed.has(edge.split(':').reverse().join(':')));
  console.log('Closed 3MF OK');
  await click('[data-workspace="solid"]');
  await click('[data-feat="shell"]');
  await click('#bw-shell-next');
  await click('#bw-shell-toggle');
  await page.locator('#bw-shell-t').fill('-1');
  await click('#bw-shell-apply');
  assert.match(await page.locator('#bw-studio-msg').innerText(), /大於 0/);
  await click('#bw-shell-cancel');
  await click('[data-workspace="solid"]');
  await click('[data-body-action="select"]');
  await click('[data-v5-command="pattern"]');
  await page.selectOption('[name="patternKind"]', 'mirror');
  for (const field of ['orientation', 'distribution']) assert.equal(await page.inputValue('#bw-v5-command-fields [name="' + field + '"]'), 'mirror');
  assert.equal(await page.inputValue('#bw-v5-command-fields [name="count"]'), '2');
  await click('#bw-v5-command-apply');
  await page.waitForFunction(() => window.__bwStudio.bodyResults().length === 2);
  await settled();
  console.log('Mirror OK');
  await click('#bw-param-local');
  const local = page.locator('.param-row[data-part-id]:not([data-part-id=""])');
  await local.waitFor();
  assert.equal(await local.locator('[data-pname]').inputValue(), 'p1');
  await click('[data-workspace="solid"]');
  await click('#bw-sketch-reuse-open');
  await page.locator('#bw-sketch-reuse-promote-name').fill('Open spline');
  await click('#bw-sketch-reuse-create');
  await click('[data-sktool="spline"]');
  for (const [x, y] of [[200, 160], [300, 290], [420, 180]]) await canvas.click({ position: { x, y } });
  await click('#bw-sk-apply');
  await page.locator('#bw-sketch-reuse[open]').waitFor();
  assert(await page.evaluate(() => JSON.parse(window.__bwStudio.docJson()).partDefinitions[0].sketches
    .some(s => s.constrained?.entities.some(e => e.kind === 'spline' && e.through.length === 3))));
  console.log('Open spline OK');
  if (audit) {
    await fresh(resolve(audit, 'evidence/sketch/QA-parameter-rename-after-error.mcad'));
    await enter('[data-pname="0"]', 'stock');
    assert.equal(await page.inputValue('[data-pname="0"]'), 'base');
    await enter('[data-pval="0"]', '-2');
    assert.equal(await page.inputValue('[data-pval="0"]'), '7');
    await click('[data-pdel="0"]');
    assert.equal(await page.inputValue('[data-pname="0"]'), 'base');
    await single(16800);
    await fresh(resolve(audit, 'evidence/sketch/QA-reference-composite.mcad'));
    await click('[data-workspace="solid"]');
    await click('[data-v5-command="reference-curve"]');
    await page.selectOption('[name="referenceKind"]', 'composite');
    assert.equal(await page.locator('#bw-v5-command-fields fieldset select').count(), 2);
    await click('#bw-v5-command-cancel');
    await fresh(resolve(audit, 'evidence/root/models/Spoon-Loft-UI.mcad'));
    await click('[data-workspace="solid"]');
    await click('[data-v5-command="loft"]');
    const rows = page.locator('#bw-v5-command-fields fieldset select');
    assert.equal(await rows.count(), 3);
    await click('#bw-v5-command-fields fieldset > button');
    assert.equal(await rows.count(), 4);
    console.log('Ordered section and curve pickers OK');
    await fresh(resolve(audit, 'evidence/docs/AuditPatternUnion.mcad'));
    await single(13500);
    await fresh(resolve(audit, 'evidence/root/models/Tire-Revolve-Cut-Failure.mcad'));
    await single(8460973.541);
    await fresh(resolve(audit, 'evidence/root/models/Spoon-Bowl-Shell-Failure.mcad'));
    await single(3608.654);
    const doc = await fresh(resolve(audit, 'models/Spoon-Partial-Two-Bodies.mcad'));
    const part = doc.partDefinitions[0];
    const tool = part.bodies.find(body => body.id !== part.metadata.activeBodyId);
    await click('[data-body-id="' + tool.id + '"] [data-body-action="select"]');
    await page.locator('[data-union-keep-tools]').uncheck();
    await click('[data-body-context="add"]');
    await page.waitForFunction(() => window.__bwStudio.bodyResults().length === 1);
    await single(4252.153);
    const [download] = await Promise.all([page.waitForEvent('download'), click('#bw-save-file')]);
    const saved = resolve(out, 'Spoon.mcad');
    await download.saveAs(saved);
    await fresh(saved);
    await single(4252.153);
  }
  assert.deepEqual(errors, []);
  console.log('Offline UI OK');
} catch (error) {
  console.error(errors, await page?.evaluate(() => ['bw-studio-msg', 'bw-v5-command-error'].map(id => document.getElementById(id)?.textContent)));
  await page?.screenshot({ path: resolve(out, 'failure.png') });
  throw error;
} finally {
  await browser.close();
}
