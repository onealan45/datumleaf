import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),opts={};
for(let i=2;i<process.argv.length;i+=2){if(!['--executable','--channel','--html','--report'].includes(process.argv[i])||!process.argv[i+1])throw new Error('Use --executable PATH or --channel chrome|msedge, optionally --html PATH --report PATH.');opts[process.argv[i].slice(2)]=process.argv[i+1];}
assert(!(opts.executable&&opts.channel));
const htmlPath=resolve(root,opts.html||'dist/Datumleaf.html'),reportPath=resolve(root,opts.report||'artifacts/offline-surface-ui.json');
await mkdir(dirname(reportPath),{recursive:true});const html=await readFile(htmlPath);
const browserExecutable = opts.channel || opts.executable || puppeteer.executablePath();
const browserChannel = opts.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const verifier = { path: 'scripts/offline-surface-ui-smoke.mjs', sha256: createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex') };
const report={verifier,schema:'formcad.offline-surface-ui/v1',ok:false,environment:{browserExecutable,browserChannel,headless:true,platform:process.platform,protocol:'file:',freshContext:true,offline:true},htmlSha256:createHash('sha256').update(html).digest('hex'),checks:{},errors:[],networkRequests:[]};
let browser,activePage;
const near=(a,b)=>assert(Math.abs(a-b)<1e-6,`${a} differs from ${b}`);
const createPage=async()=>{
  const context=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1920,height:1080}});
  context.on('request',request=>{if(/^https?:/i.test(request.url()))report.networkRequests.push(request.url());});
  const page=await context.newPage();page.setDefaultTimeout(30000);
  page.on('pageerror',error=>report.errors.push(String(error)));page.on('console',message=>{if(message.type()==='error')report.errors.push(message.text());});
  await page.goto(pathToFileURL(htmlPath).href,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>{const studio=window.__bwStudio;return studio?.mode().kind==='idle'&&studio.documentRevision()>0&&studio.appliedRevision()===studio.documentRevision();},null,{timeout:60000});return page;
};
const state=async(page,count)=>{
  await page.waitForFunction(expected=>{const studio=window.__bwStudio;return studio?.mode().kind==='idle'&&studio.appliedRevision()===studio.documentRevision()&&studio.bodyResults().length===expected;},count,{timeout:60000});
  const result=await page.evaluate(()=>({errors:window.__bwStudio.errors(),bodies:window.__bwStudio.bodyResults().map(body=>({bodyId:body.bodyId,kind:JSON.parse(window.__bwStudio.docJson()).partDefinitions.flatMap(part=>part.bodies).find(entry=>entry.id===body.bodyId)?.kind,geometry:body.geometry})),triangles:window.__bwStudio.triCount()}));
  assert.deepEqual(result.errors,[]);for(const body of result.bodies)assert.equal(body.geometry?.valid,true);return result;
};
try{
  browser=await chromium.launch({headless:true,...(opts.channel?{channel:opts.channel}:{executablePath:opts.executable||puppeteer.executablePath()}),args:['--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader',...(process.platform==='linux'?['--no-sandbox']:[])]});report.environment.browser=browser.version();
  activePage=await createPage();
  report.environment.userAgent = await activePage.evaluate(() => navigator.userAgent);
  await activePage.locator('#bw-param-add').click();
  await activePage.locator('[data-pname="0"]').fill('width');await activePage.locator('[data-pname="0"]').press('Tab');
  await activePage.waitForFunction(()=>JSON.parse(window.__bwStudio.docJson()).parameters[0]?.name==='width');
  await activePage.locator('[data-pval="0"]').fill('100');await activePage.locator('[data-pval="0"]').press('Tab');
  await activePage.waitForFunction(()=>JSON.parse(window.__bwStudio.docJson()).parameters[0]?.value===100);
  await activePage.locator('#formcad-surface-open').click();
  await activePage.locator('#fc-surface-operation').selectOption('plane');await activePage.locator('#fc-surface-name').fill('UI 平面');
  await activePage.locator('#fc-surface-width').fill('width');await activePage.locator('#fc-surface-height').fill('60');
  await activePage.locator('#fc-surface-form button[type="submit"]').click();
  const plane=await state(activePage,1);near(plane.bodies[0].geometry.surfaceArea,6000);assert.equal(plane.bodies[0].geometry.volume,null);report.checks.plane=plane;
  await activePage.locator('#formcad-surface-open').click();await activePage.locator('#fc-surface-operation').selectOption('thicken');await activePage.locator('#fc-surface-name').fill('UI 加厚');
  await activePage.locator('#fc-surface-sources').selectOption(plane.bodies[0].bodyId);await activePage.locator('#fc-surface-distance').fill('2');
  await activePage.locator('#fc-surface-form button[type="submit"]').click();
  const thickened=await state(activePage,2);near(thickened.bodies.find(body=>body.kind==='solid').geometry.volume,12000);report.checks.thicken=thickened;
  await activePage.locator('#bw-undo').click();const undone=await state(activePage,1);assert.equal(undone.bodies[0].kind,'surface');
  await activePage.locator('#bw-redo').click();const redone=await state(activePage,2);near(redone.bodies.find(body=>body.kind==='solid').geometry.volume,12000);report.checks.undoRedo={undoBodies:1,redoBodies:2,volume:12000};
  const thickenId=await activePage.evaluate(()=>JSON.parse(window.__bwStudio.docJson()).partDefinitions[0].features.find(feature=>feature.operation==='thicken').id);
  await activePage.locator('#formcad-surface-open').click();await activePage.locator('#fc-surface-existing').selectOption(thickenId);
  assert.equal(await activePage.locator('#fc-surface-input-mode').inputValue(),'basic');assert.equal(await activePage.locator('#fc-surface-json').inputValue(),'');
  assert.equal(await activePage.locator('#fc-surface-distance').inputValue(),'2');assert.deepEqual(await activePage.locator('#fc-surface-sources').evaluate(element=>[...element.selectedOptions].map(option=>option.value)),[plane.bodies[0].bodyId]);
  await activePage.locator('#fc-surface-distance').fill('3');await activePage.locator('#fc-surface-form button[type="submit"]').click();
  await activePage.waitForFunction(()=>Math.abs((window.__bwStudio.bodyResults().find(body=>body.geometry?.solidCount===1)?.geometry?.volume??NaN)-18000)<1e-6,null,{timeout:60000});
  const edited=await state(activePage,2);near(edited.bodies.find(body=>body.kind==='solid').geometry.volume,18000);
  assert.equal(await activePage.evaluate(()=>JSON.parse(window.__bwStudio.docJson()).partDefinitions[0].features.find(feature=>feature.operation==='thicken').surface.thickness),3);
  await activePage.locator('#bw-undo').click();await activePage.waitForFunction(()=>Math.abs((window.__bwStudio.bodyResults().find(body=>body.geometry?.solidCount===1)?.geometry?.volume??NaN)-12000)<1e-6,null,{timeout:60000});
  await activePage.locator('#bw-redo').click();await activePage.waitForFunction(()=>Math.abs((window.__bwStudio.bodyResults().find(body=>body.geometry?.solidCount===1)?.geometry?.volume??NaN)-18000)<1e-6,null,{timeout:60000});
  report.checks.editThickness={input:3,stored:3,volume:18000,undoVolume:12000,redoVolume:18000,staleJsonAbsent:true};
  await activePage.locator('[data-pval="0"]').fill('150');await activePage.locator('[data-pval="0"]').press('Tab');
  await activePage.waitForFunction(()=>Math.abs((window.__bwStudio.bodyResults().find(body=>body.geometry?.solidCount===1)?.geometry?.volume??NaN)-27000)<1e-6,null,{timeout:60000});
  const changed=await state(activePage,2);near(changed.bodies.find(body=>body.kind==='surface').geometry.surfaceArea,9000);near(changed.bodies.find(body=>body.kind==='solid').geometry.volume,27000);report.checks.parameterRebuild=changed;
  const beforeSave=JSON.parse(await activePage.evaluate(()=>window.__bwStudio.docJson()));
  const [download]=await Promise.all([activePage.waitForEvent('download'),activePage.locator('#bw-save-file').click()]);assert.match(download.suggestedFilename(),/\.mcad$/);
  const savedPath=resolve(dirname(reportPath),'surface-ui.mcad');await download.saveAs(savedPath);assert.deepEqual(JSON.parse(await readFile(savedPath,'utf8')),beforeSave);
  activePage=await createPage();await activePage.locator('#bw-open-file').setInputFiles(savedPath);const reopened=await state(activePage,2);near(reopened.bodies.find(body=>body.kind==='solid').geometry.volume,27000);assert.deepEqual(JSON.parse(await activePage.evaluate(()=>window.__bwStudio.docJson())),beforeSave);report.checks.fileRoundTrip={savedPath,canonicalDocumentEqual:true,volume:27000};
  await activePage.waitForFunction(()=>{const state=window.__bwStudio.renderResolutionState();return state.currentPixelRatio===state.fullPixelRatio;},null,{timeout:10000});
  const screenshot=resolve(dirname(reportPath),'offline-surface-ui-1920.png');await activePage.screenshot({path:screenshot});report.screenshot=screenshot;
  activePage=await createPage();
  const advancedDefinition={schema:'formcad.surface/v1',sections:[
    {profile:{kind:'rectangle',width:50,height:40},origin:[0,0,0],normal:[0,0,1],xDirection:[1,0,0]},
    {profile:{kind:'rectangle',width:30,height:20},origin:[10,5,50],normal:[0,0,1],xDirection:[1,0,0]},
  ],ruled:true};
  await activePage.locator('#formcad-surface-open').click();await activePage.locator('#fc-surface-operation').selectOption('loft');await activePage.locator('#fc-surface-input-mode').selectOption('advanced');
  assert.equal(await activePage.locator('#fc-surface-sections').isDisabled(),true);
  await activePage.locator('#fc-surface-json').fill(JSON.stringify(advancedDefinition));await activePage.locator('#fc-surface-form button[type="submit"]').click();const advanced=await state(activePage,1);assert.equal(advanced.bodies[0].geometry.solidCount,0);
  const advancedId=await activePage.evaluate(()=>JSON.parse(window.__bwStudio.docJson()).partDefinitions[0].features[0].id);
  await activePage.locator('#formcad-surface-open').click();await activePage.locator('#fc-surface-existing').selectOption(advancedId);
  assert.equal(await activePage.locator('#fc-surface-input-mode').inputValue(),'advanced');assert.equal(await activePage.locator('#fc-surface-sections').isDisabled(),true);assert.deepEqual(JSON.parse(await activePage.locator('#fc-surface-json').inputValue()),advancedDefinition);
  await activePage.locator('#fc-surface-input-mode').selectOption('basic');assert.equal(await activePage.locator('#fc-surface-input-mode').inputValue(),'advanced');assert.match(await activePage.locator('#fc-surface-error').textContent(),/無法完整表示/u);assert.deepEqual(JSON.parse(await activePage.locator('#fc-surface-json').inputValue()),advancedDefinition);
  await activePage.locator('#fc-surface-cancel').click();report.checks.advancedMode={surfaceArea:advanced.bodies[0].geometry.surfaceArea,basicFieldsDisabled:true,unsupportedConversionRejected:true,definitionPreserved:true};
  activePage=await createPage();
  await activePage.locator('#formcad-surface-open').click();await activePage.locator('#fc-surface-operation').selectOption('plane');
  await activePage.locator('#fc-surface-name').fill('來源平面');await activePage.locator('#fc-surface-width').fill('100');await activePage.locator('#fc-surface-height').fill('60');
  await activePage.locator('#fc-surface-form button[type="submit"]').click();const sourcePlane=await state(activePage,1);const sourceId=sourcePlane.bodies[0].bodyId;
  await activePage.locator('#formcad-surface-open').click();await activePage.locator('#fc-surface-operation').selectOption('boundary');await activePage.locator('#fc-surface-name').fill('非共平面邊界');
  await activePage.locator('#fc-surface-boundary').fill('-20, -20, 0\n20, -20, 5\n20, 20, 0\n-20, 20, 5');await activePage.locator('#fc-surface-tolerance').fill('0.00001');
  await activePage.locator('#fc-surface-form button[type="submit"]').click();const boundaryState=await state(activePage,2);
  const boundaryBody=boundaryState.bodies.find(body=>body.bodyId!==sourceId);assert.equal(boundaryBody.geometry.solidCount,0);assert.equal(boundaryBody.geometry.edgeCount,4);assert(boundaryBody.geometry.surfaceArea>1600&&boundaryBody.geometry.surfaceArea<1700);report.checks.boundary=boundaryBody.geometry;
  const created={};
  for(const [operation,bounds,area,count] of [['trim','25, 75, 25, 75',1500,3],['extend','-25, 125, -25, 125',13500,4]]){
    await activePage.locator('#formcad-surface-open').click();await activePage.locator('#fc-surface-operation').selectOption(operation);await activePage.locator('#fc-surface-name').fill(operation);
    await activePage.locator('#fc-surface-sources').selectOption(sourceId);await activePage.locator('#fc-surface-bounds').fill(bounds);await activePage.locator('#fc-surface-tolerance').fill('0.000001');
    await activePage.locator('#fc-surface-form button[type="submit"]').click();const current=await state(activePage,count);
    const stored=await activePage.evaluate(op=>JSON.parse(window.__bwStudio.docJson()).partDefinitions[0].features.find(feature=>feature.operation===op),operation);
    const geometry=current.bodies.find(body=>body.bodyId===stored.createdBodyId).geometry;near(geometry.surfaceArea,area);created[operation]=stored.createdBodyId;report.checks[operation]={bounds:stored.surface.bounds,geometry};
  }
  const sourceFeature=await activePage.evaluate(()=>JSON.parse(window.__bwStudio.docJson()).partDefinitions[0].features.find(feature=>feature.operation==='plane').id);
  await activePage.locator('#formcad-surface-open').click();await activePage.locator('#fc-surface-existing').selectOption(sourceFeature);await activePage.locator('#fc-surface-width').fill('200');await activePage.locator('#fc-surface-form button[type="submit"]').click();
  await activePage.waitForFunction(id=>Math.abs((window.__bwStudio.bodyResults().find(body=>body.bodyId===id)?.geometry?.surfaceArea||0)-27000)<1e-6,created.extend,{timeout:60000});
  const dependent=await state(activePage,4);near(dependent.bodies.find(body=>body.bodyId===created.trim).geometry.surfaceArea,3000);near(dependent.bodies.find(body=>body.bodyId===created.extend).geometry.surfaceArea,27000);report.checks.trimExtendRebuild={sourceWidth:200,trimArea:3000,extendArea:27000};
  const newOperationsDocument=JSON.parse(await activePage.evaluate(()=>window.__bwStudio.docJson()));
  const [newOperationsDownload]=await Promise.all([activePage.waitForEvent('download'),activePage.locator('#bw-save-file').click()]);const newOperationsPath=resolve(dirname(reportPath),'boundary-trim-extend.mcad');await newOperationsDownload.saveAs(newOperationsPath);
  activePage=await createPage();await activePage.locator('#bw-open-file').setInputFiles(newOperationsPath);await state(activePage,4);assert.deepEqual(JSON.parse(await activePage.evaluate(()=>window.__bwStudio.docJson())),newOperationsDocument);report.checks.boundaryTrimExtendRoundTrip={canonicalDocumentEqual:true,bodyCount:4};
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.networkRequests,[]);report.ok=true;
}catch(error){report.failure={message:String(error),stack:error?.stack};if(activePage){report.failure.live=await activePage.evaluate(()=>({error:document.getElementById('fc-surface-error')?.textContent,message:document.getElementById('bw-studio-msg')?.textContent,errors:window.__bwStudio?.errors(),mode:window.__bwStudio?.mode()})).catch(()=>null);await activePage.screenshot({path:resolve(dirname(reportPath),'offline-surface-ui-failure.png')}).catch(()=>{});}}
finally{await browser?.close();await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify({ok:report.ok,report:reportPath,checks:Object.keys(report.checks),failure:report.failure?.message,live:report.failure?.live,errors:report.errors,networkRequests:report.networkRequests},null,2));if(!report.ok)process.exitCode=1;
