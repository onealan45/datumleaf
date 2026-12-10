import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { createEmptyStudioV5PartProject, parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { appendFormcadSurfaceFeature, FORMCAD_SURFACE_SCHEMA } from '../src/static/formcad-surfaces.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const opts = {};
for (let index = 2; index < process.argv.length; index += 2) {
  if (!['--executable','--channel','--html','--report'].includes(process.argv[index]) || !process.argv[index+1]) throw new Error('Use --executable PATH or --channel chrome|msedge, optionally --html PATH --report PATH.');
  opts[process.argv[index].slice(2)] = process.argv[index+1];
}
assert(!(opts.executable && opts.channel));
const htmlPath = resolve(root,opts.html || 'dist/Datumleaf.html');
const reportPath = resolve(root,opts.report || 'artifacts/offline-surfaces.json');
await mkdir(dirname(reportPath),{recursive:true});
let project = createEmptyStudioV5PartProject({projectId:'surface-matrix-project',partId:'surface-part',name:'精確曲面驗證'});
project.parameters = [{id:'surface-width',name:'width',value:100}];
const section = (profile,z=0) => ({profile,origin:[0,0,z],normal:[0,0,1],xDirection:[1,0,0]});
const circle = {kind:'circle',radius:10};
const add = (id,operation,definition) => {
  project = appendFormcadSurfaceFeature(project,{partId:project.rootDocument.partId,featureId:'feature-'+id,bodyId:id,name:id,operation,surface:{schema:FORMCAD_SURFACE_SCHEMA,...definition}});
};
add('plane','plane',{section:section({kind:'rectangle',width:'width',height:60})});
add('offset','offset',{sourceBodyIds:['plane'],distance:2,tolerance:1e-6});
add('thick','thicken',{sourceBodyIds:['plane'],thickness:2});
add('loft','loft',{sections:[section(circle),section(circle,30)],ruled:true});
add('lower-cap','plane',{section:section(circle)});add('upper-cap','plane',{section:section(circle,30)});
add('sewn','sew',{sourceBodyIds:['loft','lower-cap','upper-cap'],tolerance:1e-6});
add('solid','solidify',{sourceBodyIds:['sewn'],tolerance:1e-6});
add('sweep','sweep',{profile:{kind:'circle',radius:4},path:[[30,0,0],[30,0,50]],xDirection:[1,0,0]});
project = parseStudioV5Project(JSON.stringify(project));
const fixturePath = resolve(dirname(reportPath),'surface-matrix.mcad');
await writeFile(fixturePath,JSON.stringify(project,null,2)+'\n');
const html = await readFile(htmlPath);
const browserExecutable = opts.channel || opts.executable || puppeteer.executablePath();
const browserChannel = opts.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const verifier = { path: 'scripts/offline-surfaces-smoke.mjs', sha256: createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex') };
const report = {verifier,schema:'formcad.offline-surfaces/v1',ok:false,environment:{browserExecutable,browserChannel,headless:true,platform:process.platform,protocol:'file:',freshContext:true,offline:true},htmlSha256:createHash('sha256').update(html).digest('hex'),checks:{},errors:[],networkRequests:[]};
let browser;
try {
  browser = await chromium.launch({headless:true,...(opts.channel?{channel:opts.channel}:{executablePath:opts.executable||puppeteer.executablePath()}),args:['--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader',...(process.platform==='linux'?['--no-sandbox']:[])]});
  report.environment.browser = browser.version();
  const context = await browser.newContext({offline:true,viewport:{width:1920,height:1080}});
  context.on('request',request=>{if(/^https?:/i.test(request.url()))report.networkRequests.push(request.url());});
  const page = await context.newPage();
  page.on('pageerror',error=>report.errors.push(String(error)));
  page.on('console',message=>{if(message.type()==='error')report.errors.push(message.text());});
  await page.goto(pathToFileURL(htmlPath).href,{waitUntil:'domcontentloaded'});
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await page.waitForFunction(()=>window.__bwStudio?.mode().kind==='idle',null,{timeout:60000});
  const run = async document => page.evaluate(async document => {
    if (!window.__surfaceTestWorker) {
      window.__surfaceTestWorker = window.__FORMCAD_ASSETS__.createKernelWorker();
      window.__surfaceTestRequestId = 0;
    }
    const worker = window.__surfaceTestWorker;
    const requestId = ++window.__surfaceTestRequestId;
    return await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{worker.removeEventListener('message',onMessage);reject(new Error('Production surface kernel timed out'));},60000);
      const onMessage=({data})=>{
        if(data.requestId!==requestId)return;
        clearTimeout(timeout);worker.removeEventListener('message',onMessage);
        if(data.kind==='kernel-error')reject(new Error(data.message));
        else resolve({kind:data.kind,errors:data.errors,bodies:(data.bodies||[]).map(body=>({bodyId:body.bodyId,kind:body.kind,geometry:body.geometry,error:body.error,exactBrep:body.exactBrep,triangles:body.mesh?.triangles?.length||body.mesh?.trianglesIndexes?.length||0})),evaluation:data.evaluation});
      };
      worker.addEventListener('message',onMessage);
      worker.postMessage({kind:'rebuild',requestId,projectId:document.projectId,revision:requestId,document,includeExactBrep:true});
    });
  },document);
  const first = await run(project);
  report.checks.initial = first;
  assert.deepEqual(first.errors,[]);
  assert.equal(first.bodies.length,9);
  for (const body of first.bodies) {assert.equal(body.geometry?.valid,true,JSON.stringify(body));assert(body.exactBrep?.length>0);}
  const near=(a,b)=>assert(Math.abs(a-b)<1e-6,`${a} differs from ${b}`);
  const get=(result,id)=>result.bodies.find(body=>body.bodyId===id);
  near(get(first,'plane').geometry.surfaceArea,6000);assert.equal(get(first,'plane').geometry.volume,null);assert.equal(get(first,'plane').geometry.solidCount,0);
  near(get(first,'thick').geometry.volume,12000);near(get(first,'solid').geometry.volume,Math.PI*100*30);
  const unchanged=await run(project);
  assert.deepEqual(unchanged.errors,[]);
  for(const body of unchanged.bodies)assert.equal(body.exactBrep,get(first,body.bodyId).exactBrep,'Unchanged surface rebuild changed exact B-rep');
  report.checks.unchangedRebuild={bodyCount:unchanged.bodies.length,byteStable:true};
  project.parameters[0].value=150;
  const changed=await run(project);
  assert.deepEqual(changed.errors,[]);near(get(changed,'plane').geometry.surfaceArea,9000);near(get(changed,'offset').geometry.surfaceArea,9000);near(get(changed,'thick').geometry.volume,18000);
  report.checks.parameterDependency={planeArea:get(changed,'plane').geometry.surfaceArea,offsetArea:get(changed,'offset').geometry.surfaceArea,thickVolume:get(changed,'thick').geometry.volume};
  const inspection = async bodyIds => page.evaluate(async ({document,bodyIds}) => {
    const worker=window.__surfaceTestWorker,requestId=++window.__surfaceTestRequestId;
    return await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('Inspection timed out')),60000);
      const listener=({data})=>{if(data.requestId!==requestId)return;clearTimeout(timeout);worker.removeEventListener('message',listener);resolve(data);};
      worker.addEventListener('message',listener);worker.postMessage({kind:'inspect-v5',requestId,projectId:document.projectId,revision:requestId,document,mode:'properties',bodyIds});
    });
  },{document:project,bodyIds});
  const surfaceInspection=await inspection(['loft']);
  assert.equal(surfaceInspection.kind,'kernel-error');assert.equal(surfaceInspection.code,'SURFACE_INSPECTION_UNSUPPORTED');
  const mixedInspection=await inspection(['loft','thick']);
  assert.equal(mixedInspection.code,'SURFACE_INSPECTION_UNSUPPORTED');
  const solidInspection=await inspection(['thick']);
  assert.deepEqual(solidInspection.errors,[]);near(solidInspection.inspection.aggregate.volumeMm3,18000);
  report.checks.inspection={surfaceRejected:surfaceInspection.code,mixedRejected:mixedInspection.code,solidVolume:solidInspection.inspection.aggregate.volumeMm3};
  // Also route the fixture through real file input, production renderer and saver.
  await page.locator('#bw-open-file').setInputFiles(fixturePath);
  await page.waitForFunction(()=>window.__bwStudio?.appliedRevision()===window.__bwStudio?.documentRevision() && window.__bwStudio?.bodyResults().length===9,null,{timeout:60000});
  const visible=await page.evaluate(()=>({triangles:window.__bwStudio.triCount(),errors:window.__bwStudio.errors(),document:window.__bwStudio.docJson()}));
  assert.deepEqual(visible.errors,[]);assert(visible.triangles>0);
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#bw-save-file').click()]);
  const savedPath=resolve(dirname(reportPath),'surface-roundtrip.mcad');await download.saveAs(savedPath);
  assert.deepEqual(JSON.parse(await readFile(savedPath,'utf8')),JSON.parse(visible.document));
  report.checks.ui={triangles:visible.triangles,projectRoundTrip:true,savedPath};
  await page.waitForFunction(()=>{const state=window.__bwStudio.renderResolutionState();return state.currentPixelRatio===state.fullPixelRatio;},null,{timeout:10000});
  await page.screenshot({path:resolve(dirname(reportPath),'offline-surfaces-1920.png')});
  // Do not retain megabytes of raw B-rep in the report; retain verifiable digests.
  for(const body of report.checks.initial.bodies){body.exactBrepSha256=createHash('sha256').update(body.exactBrep||'').digest('hex');delete body.exactBrep;}
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.networkRequests,[]);
  report.ok=true;
} catch(error) {
  report.failure={message:String(error),stack:error?.stack};
} finally {
  await browser?.close();
  await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify({ok:report.ok,report:reportPath,checks:Object.keys(report.checks),failure:report.failure?.message,errors:report.errors,networkRequests:report.networkRequests},null,2));
if(!report.ok)process.exitCode=1;
