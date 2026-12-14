import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

const { values } = parseArgs({ options: {
  html: { type: 'string', default: 'dist/Datumleaf.html' },
  report: { type: 'string', default: 'reports/offline-workspace/layout.json' },
  channel: { type: 'string', default: 'chrome' },
} });
const directory = dirname(resolve(values.report));
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({ channel: values.channel, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ offline: true, viewport: { width: 1366, height: 768 } });
const errors = [], screens = [];
page.on('pageerror', error => errors.push(String(error)));
page.on('request', request => { if (/^https?:/.test(request.url())) errors.push(request.url()); });
const click = selector => page.locator(selector).first().click();
const stage = page.locator('#bw-studio');
const ready = () => page.waitForFunction(() => {
  const studio = window.__bwStudio;
  return studio?.mode().kind === 'idle' && studio.documentRevision() > 0 && studio.appliedRevision() === studio.documentRevision();
});
async function inspect(name, width, height) {
  await page.setViewportSize({ width, height });
  const issues = await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    const failures = [];
    const visible = [...document.querySelectorAll('.ws-selection-tools, .ws-projection-control, #bw-command-search-open, #bw-studio-msg, #bw-transition-toast, #bw-status-file, #bw-side, #bw-tree, #dl-ribbon-right')].filter(e => e.offsetWidth);
    for (const [i, control] of visible.entries()) {
      const a = control.getBoundingClientRect();
      if (a.left < 0 || a.right > innerWidth || a.bottom > innerHeight || control.scrollWidth > control.clientWidth + 1) failures.push(control.id || control.className);
      for (const other of visible.slice(i + 1)) {
        const b = other.getBoundingClientRect();
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) failures.push([control.id || control.className, other.id || other.className]);
      }
    }
    for (const label of document.querySelectorAll('.wsr-label')) {
      if (label.clientWidth && label.scrollWidth > label.clientWidth + 1) failures.push(label.textContent);
    }
    return failures;
  });
  await page.screenshot({ path: resolve(directory, name + '.png') });
  assert.deepEqual(issues, [], name);
  screens.push({ name, width, height, stage: await stage.boundingBox() });
}
try {
  await page.goto(pathToFileURL(resolve(values.html)).href);
  await ready();
  await click('[data-welcome-template=four-hole-plate]');
  await page.locator('#bw-transition-toast').waitFor();
  await ready();
  await click('#bw-history .hi-sel');
  await page.locator('#bw-studio-msg').waitFor();
  assert(await page.locator('#bw-transition-toast').isVisible());
  await inspect('feature', 1366, 768);
  await click('#bw-transition-close');
  await click('#dl-focus');
  await inspect('focus', 1366, 768);
  assert(screens[1].stage.width > screens[0].stage.width);
  await page.keyboard.press('F8');
  assert.deepEqual(await stage.boundingBox(), screens[0].stage);
  await click('.ws-doc-start');
  await page.locator('[data-template-id=starter-plate]').dblclick();
  await click('#bw-transition-undo');
  await ready();
  assert.equal(await page.locator('#bw-tab-project-name').textContent(), 'Four-hole mounting plate');
  await page.locator('#bw-tree-search').press('F8');
  assert(await page.locator('#bw-tree').isVisible());
  await click('#bw-box-select');
  assert.equal(await page.locator('#bw-box-select').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  await page.locator('#bw-selection-filter').selectOption('face');
  assert.equal(await page.evaluate(() => window.__bwStudio.selectionFilter()), 'face');
  await click('[data-workspace=sketch]');
  await click('#bw-sk-options');
  await inspect('sketch', 844, 390);
  await click('#bw-sk-cancel');
  await ready();
  await click('[data-workspace=assembly]');
  await click('[data-assembly-command=create]');
  await page.locator('[name=occurrenceName]').fill('Open');
  await click('#bw-v5-command-apply');
  await page.locator('#bw-v5-command').waitFor({state:'hidden'});
  await page.waitForFunction(() => JSON.parse(window.__bwStudio.docJson()).rootDocument.kind === 'assembly');
  await ready();
  await click('[data-occurrence-action=select]');
  await inspect('assembly', 1280, 720);
  assert.equal(await page.locator('#bw-context .ctx-t').textContent(), 'Open');
  await click('#formcad-language');
  await inspect('assembly-en', 320, 640);
  await click('#dl-ribbon-right');
  assert(await page.locator('#ws-panel-assembly').evaluate(panel => panel.scrollLeft > 0));
  await click('#bw-mtab-history');
  await inspect('tree', 390, 844);
  await page.locator('#bw-tree-search').click();
  await inspect('tree-wide', 740, 390);
  assert.deepEqual(errors, []);
  await writeFile(values.report, JSON.stringify({ channel: values.channel, screens, errors }, null, 2) + '\n');
} finally {
  await browser.close();
}
