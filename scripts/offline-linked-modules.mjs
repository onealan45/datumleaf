import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createAssembly, splitAssembly, readPart, writePart } from '../src/static/studio-linked-documents.js';
import { openTree, parentAssembly, assembleModule, splitTree, writeDrawing } from '../src/static/studio-linked-project.js';
import { packFiles, unpackFiles } from '../src/static/studio-linked-storage.js';
import { cloneStudioTemplateDocument } from '../src/static/studio-templates.js';
import { initializeStudioDrawingBook } from '../src/static/studio-drawing-book.js';
import { createStudioV5ComponentOccurrence, studioV5RootAssembly } from '../src/static/studio-v5-runtime-document.js';
import { createStudioBom } from '../src/static/studio-bom.js';

const [channel='chrome',file='dist/Datumleaf.html',dir='reports/linked-modules/'+channel] = process.argv.slice(2);
const html = await readFile(file);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const info = { ok:false, channel, sha256:hash(html), picker:'Isolated browser storage with simulated picker and denial', checks:[], errors:[] };
const board = '共用/底板.dpart', machine = '整機.dasm', drawing = '圖紙/整機.ddrw';
const zone = 'https://datumleaf.test/';
await mkdir(dir,{ recursive:true });

function unit(name,repeat) {
  const part = cloneStudioTemplateDocument('four-hole-plate');
  const { document,manifest } = createAssembly(part,'fixture-baseplate',board);
  const root = studioV5RootAssembly(document);
  root.name = document.name = name;
  const project = repeat ? createStudioV5ComponentOccurrence(document,{
    id:'second-plate',definition:root.occurrences[0].definition,baseTransform:[1,0,0,0,0,1,0,0,0,0,1,0,130,0,0,1],
  }) : document;
  const tree = splitTree(splitAssembly(project,manifest),name+'/模組.dasm');
  return openTree(tree.files,tree.rootName);
}

const belt = unit('輸送',true);
const lift = unit('升降',false);
let root = parentAssembly(belt,'整機');
root = assembleModule(root.document,root.manifest,belt,[400,0,0]);
root = assembleModule(root.document,root.manifest,lift,[0,250,0]);
const {files} = splitTree(splitAssembly(root.document,root.manifest),machine,new Map([...belt.modules,...lift.modules]));
const drawings = initializeStudioDrawingBook(root.document,{name:'Sheet 1',views:['front','top'],scale:0.2});
const drawingBytes = writeDrawing(drawings,{ fileId:root.document.projectId,fileName:machine,hash:hash(files.get(machine)) });
const zip = {name:'設備.zip',mimeType:'application/zip',buffer:Buffer.from(packFiles(files,machine))};
const source = readPart(files.get(board));
source.document.parameters.find(p=>p.name==='width').value = 106;
const edit = writePart(source.document,source.fileId).bytes;
const expected = width => (width*50-4*Math.PI*9)*6;
const browser = await chromium.launch({channel,headless:true});
const context = await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1366,height:768}});
await context.route('**/*',route => {
  if (route.request().url()===zone) return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
  info.errors.push(route.request().url());
  return route.abort();
});
await context.addInitScript(()=>{
  window.showDirectoryPicker = async () => {
    if (window.testDenied) throw new DOMException('Denied','NotAllowedError');
    return (await navigator.storage.getDirectory()).getDirectoryHandle('isolated',{create:true});
  };
});
const page = await context.newPage();
page.on('pageerror', error=>info.errors.push(error.message));
page.setDefaultTimeout(25000);
const click = selector => page.locator(selector).first().click();
const filesPanel = async () => {
  if (!await page.locator('#dl-files-dialog').isVisible()) await click('#dl-files');
  await page.locator('#dl-files-dialog[open]:not([aria-busy="true"])').waitFor();
};
const chooser = async (selector,files) => {
  const chosen = page.waitForEvent('filechooser');
  await click(selector);
  await (await chosen).setFiles(files);
};
const download = async selector => {
  const pending = page.waitForEvent('download');
  await click(selector);
  const received = await pending;
  return new Uint8Array(await readFile(await received.path()));
};
const bodies = async width => {
  await page.locator('#dl-files-dialog').waitFor({state:'hidden'});
  await page.waitForFunction(() => {
    const s=window.__bwStudio;
    return s?.mode().kind==='idle' && s.appliedRevision()===s.documentRevision() && s.renderBodyCount()===5;
  });
  const results = await page.evaluate(()=>window.__bwStudio.bodyResults().map(b=>[b.geometry.volume,b.geometry.brepValid]));
  assert.equal(results.length,5);
  for (const [volume,valid] of results) assert(valid && Math.abs(volume-expected(width))<1e-5);
  return results;
};
const shot = label => page.screenshot({path:resolve(dir,label+'.png')});
const snapshot = () => page.evaluate(()=>window.__bwStudio.docJson());
try {
  await page.goto(zone);
  await page.waitForFunction(()=>window.__bwStudio?.appliedRevision()>0);
  await page.locator('#bw-open-file').setInputFiles(zip);
  await bodies(80);
  assert.equal(createStudioBom(JSON.parse(await snapshot())).flatRows[0].quantity,5);
  await filesPanel();
  await click('#dl-structure summary');
  assert.equal(await page.locator('#dl-path-list input').count(),3);
  await shot('modules');
  const copy = unpackFiles(await download('#dl-copy'));
  const duplicate = openTree(copy,copy.entryPoint);
  assert.notEqual(duplicate.fileId,root.document.projectId);
  assert.notEqual(duplicate.manifest.links[0].fileId,source.fileId);
  info.checks.push('two modules with one shared part, five exact instances and independent copy');
  const original = await snapshot();
  await filesPanel();
  await page.evaluate(()=>{window.testDenied=true;});
  await click('#dl-folder-save');
  await page.locator('#dl-status[data-tone="error"]').waitFor();
  assert.equal(await snapshot(),original);
  await page.evaluate(()=>{window.testDenied=false;});
  await click('#dl-folder-save');
  await bodies(80);
  const disk = await page.evaluate(async () => {
    const root = await window.showDirectoryPicker();
    const folder = await root.getDirectoryHandle('共用');
    return (await (await folder.getFileHandle('底板.dpart')).getFile()).text();
  });
  assert.equal(disk,new TextDecoder().decode(files.get(board)));
  info.checks.push('denial, retry and nested folder readback');
  await page.evaluate(async content=>{
    const parts = await (await window.showDirectoryPicker()).getDirectoryHandle('共用');
    const writer = await (await parts.getFileHandle('底板.dpart')).createWritable();
    await writer.write(content);
    await writer.close();
  },new TextDecoder().decode(edit));
  await filesPanel();
  await click('#dl-folder-save');
  await page.locator('#dl-status[data-tone="error"]').waitFor();
  assert.equal(await snapshot(),original);
  await click('#dl-refresh');
  await page.locator('#dl-apply-update').waitFor();
  assert.match(await page.locator('#dl-review').innerText(),/5/);
  await shot('impact');
  await click('#dl-review button:first-child');
  assert.equal(await snapshot(),original);
  await click('#dl-refresh');
  await click('#dl-apply-update');
  await bodies(106);
  await page.keyboard.press('Control+z');
  await bodies(80);
  await page.keyboard.press('Control+y');
  await bodies(106);
  await filesPanel();
  await click('#dl-folder-save');
  await bodies(106);
  info.checks.push('conflict, change preview, cancellation, one-step update, undo and redo');
  await filesPanel();
  await click('#dl-folder-open');
  await page.locator('#dl-folder-list').getByRole('button',{name:machine,exact:true}).click();
  await bodies(106);
  info.checks.push('open a moved folder tree');
  const bundle = new Map([...files,[drawing,drawingBytes]]);
  await page.locator('#bw-open-file').setInputFiles({...zip,buffer:Buffer.from(packFiles(bundle,drawing))});
  await page.locator('#bw-drawing-pdf[open]').waitFor();
  await click('#bw-drawing-preview-refresh');
  await page.locator('#bw-drawing-preview-image[src]').waitFor();
  await shot('linked-drawing');
  await click('#bw-drawing-pdf-close');
  await filesPanel();
  const data = await download('#dl-drawing-only');
  assert.equal(JSON.parse(new TextDecoder().decode(data)).source.fileId,root.document.projectId);
  await filesPanel();
  await chooser('#dl-refresh',{name:'底板.dpart',mimeType:'application/json',buffer:Buffer.from(edit)});
  await click('#dl-apply-update');
  await bodies(106);
  await filesPanel();
  const updated = unpackFiles(await download('#dl-drawing-pack'));
  assert(updated.has(board));
  const reopened = openTree(updated,updated.entryPoint);
  assert.deepEqual(reopened.document.extensions.drawingBook,drawings.extensions.drawingBook);
  assert.equal(reopened.document.partDefinitions[0].parameters[0].value,106);
  info.checks.push('linked drawing, preview, standalone download and source update');
  assert.deepEqual(info.errors,[]);
  info.ok=true;
} catch(error) {
  info.failure=String(error.stack);
  info.status=await page.locator('#dl-status').textContent().catch(()=>null);
  await shot('failure').catch(()=>{});
  throw error;
} finally {
  await writeFile(resolve(dir,'report.json'),JSON.stringify(info,null,2));
  console.log(info);
  await browser.close();
}
