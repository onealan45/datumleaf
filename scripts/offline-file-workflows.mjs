import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { cloneStudioTemplateDocument } from '../src/static/studio-templates.js';
import { writePart } from '../src/static/studio-linked-documents.js';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';

const [channel = 'chrome', file = 'dist/Datumleaf.html', dir = 'reports/offline-file-workflows/' + channel] = process.argv.slice(2);
const url = pathToFileURL(resolve(file)).href;
const report = { ok: false, channel, html: createHash('sha256').update(await readFile(file)).digest('hex'), checks: [], errors: [] };
await mkdir(dir, {recursive:true});
const browser = await chromium.launch({channel, headless:true});
const page = await browser.newPage({offline:true, viewport:{width:1366,height:768}});
page.on('pageerror', e => report.errors.push(e.message));
page.on('request', req => { if (/^https?:/.test(req.url())) report.errors.push(req.url()); });
const click = selector => page.locator(selector).click();
const shot = name => page.screenshot({path:resolve(dir,name+'.png')});
const current = () => page.evaluate(() => window.__bwStudio.docJson());
const rev = () => page.evaluate(() => window.__bwStudio.documentRevision());
async function ready(count, prior) {
  await page.waitForFunction(({ count, prior }) => {
    const s = window.__bwStudio;
    return s?.documentRevision() > prior && s.appliedRevision() === s.documentRevision()
      && s.mode().kind === 'idle' && s.renderBodyCount() === count && !document.querySelector('#dl-files-dialog[open]');
  }, { count, prior }, {timeout:90000});
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
}
function part(index) {
  const project = cloneStudioTemplateDocument('four-hole-plate');
  project.parameters.find(p => p.name === 'width').value = 80 + index;
  project.partDefinitions[0].name = '測試底板 ' + index;
  return { name: '底板-' + index + '.dpart', mimeType:'application/json', buffer: Buffer.from(writePart(project).bytes) };
}
async function drop(data) {
  const dt = await page.evaluateHandle(files => {
    const transfer = new DataTransfer();
    for (const { name, text } of files) transfer.items.add(new File([text],name));
    return transfer;
  }, data.map(f => ({ name:f.name,text:f.buffer.toString('utf8') })));
  try {
    await page.locator('body').dispatchEvent('dragover',{dataTransfer:dt});
    await page.locator('.dl-drop-hint').waitFor({state:'visible'});
    await page.locator('body').dispatchEvent('drop',{dataTransfer:dt});
    await page.locator('.dl-drop-hint').waitFor({state:'hidden'});
  } finally {
    await dt.dispose();
  }
}
try {
  await page.goto(url);
  await page.waitForFunction(() => window.__bwStudio?.appliedRevision() > 0 && window.__bwStudio.mode().kind === 'idle');
  const first = part(1);
  const open = page.waitForEvent('filechooser');
  const before = await rev();
  await page.keyboard.press('Control+o');
  await (await open).setFiles(first);
  await ready(1,before);
  report.checks.push('Ctrl+O');
  const original = await current();
  await drop([part(2)]);
  await page.keyboard.press('Escape');
  assert.equal(await current(),original);
  await drop([part(2)]);
  await click('#dl-drop-open');
  await ready(1,before+1);
  assert.equal(JSON.parse(await current()).partDefinitions[0].name,'測試底板 2');
  report.checks.push('drop and cancel');
  const start = await rev();
  await click('#dl-files');
  await click('#dl-create');
  await ready(1,start);
  const one = await current();
  await drop([first,part(3)]);
  await page.locator('#dl-x').fill('140');
  await page.locator('#dl-pitch').fill('150');
  await shot('batch');
  const base = await rev();
  await click('#dl-drop-insert');
  await ready(3,base);
  const result = JSON.parse(await current());
  assert.deepEqual(result.assemblyDefinitions[0].occurrences.map(o => o.baseTransform.slice(12,15)),[[0,0,0],[140,0,0],[290,0,0]]);
  assert.equal(result.partDefinitions.length,3);
  const after = await rev();
  await click('#bw-undo');
  await ready(1,after);
  assert.equal(await current(),one);
  report.checks.push('one undo for batch');
  await drop([part(4),{name:'bad.dpart',buffer:Buffer.from('{}')}]);
  await click('#dl-drop-insert');
  await page.locator('#dl-status[data-tone=error]').waitFor();
  assert.equal(await current(),one);
  await click('#dl-close');
  report.checks.push('invalid batch leaves project untouched');
  await page.keyboard.press('Control+k');
  const query = page.locator('#bw-command-search-input');
  assert(await page.locator('#bw-command-search-results button').count()>60);
  await query.fill('Extrude');
  assert.match(await page.locator('#bw-command-search-results button').first().innerText(),/伸長/);
  await page.keyboard.press('Escape');
  await click('#formcad-language');
  await page.keyboard.press('Control+k');
  await query.fill('伸長');
  assert.match(await page.locator('#bw-command-search-results button').first().innerText(),/Extrude/i);
  await page.keyboard.press('Escape');
  await click('#formcad-language');
  report.checks.push('bilingual command search');
  const fixture = createRepresentativeScaleProject(85,85).project;
  const prior = await rev();
  await page.locator('#bw-open-file').setInputFiles({ name:'equipment.mcad',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture)) });
  await ready(85,prior);
  await click('#dl-files');
  const rows = page.locator('#dl-rows .dl-row');
  assert.equal(await rows.count(),40);
  await click('.dl-library .dl-pager button:last-child');
  await click('.dl-library .dl-pager button:last-child');
  assert.equal(await rows.count(),5);
  await page.locator('#dl-search').fill('rep-r0084');
  assert.equal(await rows.count(),1);
  assert.match(await rows.first().innerText(),/REP-R0084/);
  await shot('search');
  report.checks.push('all pages and part number search');
  const blocked = await browser.newPage({offline:true});
  await blocked.addInitScript(() => Object.defineProperty(window, 'indexedDB', {
    get() { throw new DOMException('Denied', 'SecurityError'); },
  }));
  await blocked.goto(url);
  await blocked.locator('[data-welcome-template="four-hole-plate"]').click();
  await blocked.waitForFunction(() => window.__bwStudio?.renderBodyCount() === 1 && window.__bwStudio.mode().kind === 'idle');
  const width = blocked.locator('[data-pval="0"]');
  await width.fill('137');
  await width.press('Tab');
  await blocked.waitForFunction(() => {
    const s = window.__bwStudio;
    return s?.mode().kind === 'idle' && s.appliedRevision() === s.documentRevision()
      && JSON.parse(s.docJson()).parameters[0].value === 137;
  });
  const protectedDesign = await blocked.evaluate(() => window.__bwStudio.docJson());
  await blocked.locator('#bw-open-file').setInputFiles(first);
  await blocked.locator('#dl-status[data-tone="error"]').waitFor();
  assert.match(await blocked.locator('#dl-status').innerText(),/復原副本|Recovery/);
  assert.equal(await blocked.evaluate(() => window.__bwStudio.docJson()),protectedDesign);
  assert(await blocked.locator('#bw-undo').isEnabled());
  await blocked.close();
  report.checks.push('preserve unsaved edits when recovery is unavailable');
  const controls = await browser.newPage({offline:true, viewport:{width:1366,height:768}});
  controls.on('pageerror', error => report.errors.push(error.message));
  await controls.goto(url);
  await controls.waitForFunction(() => window.__bwStudio?.appliedRevision() > 0 && window.__bwStudio.mode().kind === 'idle');
  await controls.locator('#bw-param-add').click();
  const name = controls.locator('[data-pname="0"]');
  await name.fill('height');
  await name.press('Tab');
  await controls.keyboard.type('8');
  await controls.keyboard.press('Tab');
  await controls.waitForFunction(() => JSON.parse(window.__bwStudio.docJson()).parameters.some(p => p.name === 'height' && p.value === 8));
  const prepared = await controls.evaluate(() => window.__bwStudio.docJson());
  await controls.locator('#bw-welcome-start').click();
  await controls.waitForFunction(() => window.__bwStudio.mode().kind === 'sketching');
  assert.equal(await controls.evaluate(() => window.__bwStudio.docJson()), prepared);
  await controls.keyboard.press('Escape');
  await controls.waitForFunction(() => window.__bwStudio.mode().kind === 'idle');
  await controls.locator('#bw-open-file').setInputFiles(resolve('examples/sheet-metal-enclosure.mcad'));
  const edit = controls.locator('#bw-history button[data-edit]');
  await controls.waitForFunction(() => window.__bwStudio.renderBodyCount() > 0 && window.__bwStudio.mode().kind === 'idle');
  for (const [index,kind] of [[1,'corner-relief'],[0,'base-flange'],[5,'edge-flange']]) {
    await edit.nth(index).click();
    assert.equal(await controls.locator('#bw-sheet-metal-kind').inputValue(),kind);
    assert.equal(await controls.locator('[data-sheet-metal-fields]:visible').count(),index === 1 ? 0 : 1);
    if (index === 1) {
      await controls.locator('#bw-sheet-metal [name="name"]').fill('避讓 1');
      await controls.locator('#bw-sheet-metal-apply').click();
      await controls.locator('#bw-sheet-metal').waitFor({state:'hidden'});
      await controls.waitForFunction(() => JSON.parse(window.__bwStudio.docJson()).partDefinitions[0].features[1].name === '避讓 1');
    } else await controls.keyboard.press('Escape');
  }
  assert.doesNotMatch(await controls.locator('#bw-history').innerText(),/undefined mm/);
  await controls.close();
  report.checks.push('parameter focus and derived sheet feature editing');
  assert.deepEqual(report.errors,[]);
  report.ok=true;
} catch(error) {
  report.failure=error.stack;
  await shot('failure').catch(()=>{});
  throw error;
} finally {
  await writeFile(resolve(dir,'report.json'),JSON.stringify(report,null,2));
  console.log(report);
  await browser.close();
}
