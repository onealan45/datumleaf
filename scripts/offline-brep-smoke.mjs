import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import puppeteer from 'puppeteer';
import { STUDIO_TEMPLATES } from '../src/static/studio-templates.js';
import { createEmptyStudioV5PartProject } from '../src/static/studio-project-v5.js';
import { appendFormcadSurfaceFeature, FORMCAD_SURFACE_SCHEMA } from '../src/static/formcad-surfaces.js';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),opts={};
for(let i=2;i<process.argv.length;i+=2){if(!['--executable','--channel','--html','--report'].includes(process.argv[i])||!process.argv[i+1])throw new Error('Use --executable PATH or --channel chrome|msedge, optionally --html PATH --report PATH.');opts[process.argv[i].slice(2)]=process.argv[i+1];}
assert(!(opts.executable&&opts.channel));
const htmlPath=resolve(root,opts.html||'dist/Datumleaf.html'),reportPath=resolve(root,opts.report||'artifacts/offline-brep.json');
await mkdir(dirname(reportPath),{recursive:true});
const html=await readFile(htmlPath);
const browserExecutable = opts.channel || opts.executable || puppeteer.executablePath();
const browserChannel = opts.channel || (/msedge(?:\.exe)?$/i.test(browserExecutable) ? 'msedge' : /chrome(?:\.exe)?$/i.test(browserExecutable) ? 'chrome' : 'chromium');
const verifier = { path: 'scripts/offline-brep-smoke.mjs', sha256: createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex') };
const report={verifier,schema:'formcad.offline-brep/v1',ok:false,environment:{browserExecutable,browserChannel,headless:true,platform:process.platform,protocol:'file:',freshContext:true,offline:true},htmlSha256:createHash('sha256').update(html).digest('hex'),checks:{},errors:[],networkRequests:[]};
let browser;
const project=structuredClone(STUDIO_TEMPLATES.find(entry=>entry.id==='four-hole-plate').document);
for(const parameter of project.parameters)if(Object.hasOwn({width:100,depth:60,height:8},parameter.name))parameter.value={width:100,depth:60,height:8}[parameter.name];
const expected=100*60*8-4*Math.PI*9*8;
const near=(a,b)=>assert(Math.abs(a-b)<1e-6,`${a} differs from ${b}`);
try{
  browser=await chromium.launch({headless:true,...(opts.channel?{channel:opts.channel}:{executablePath:opts.executable||puppeteer.executablePath()}),args:['--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader',...(process.platform==='linux'?['--no-sandbox']:[])]});
  report.environment.browser=browser.version();
  const context=await browser.newContext({offline:true}),page=await context.newPage();
  context.on('request',request=>{if(/^https?:/i.test(request.url()))report.networkRequests.push(request.url());});
  page.on('pageerror',error=>report.errors.push(String(error)));page.on('console',message=>{if(message.type()==='error')report.errors.push(message.text());});
  await page.goto(pathToFileURL(htmlPath).href,{waitUntil:'domcontentloaded'});
  report.environment.userAgent = await page.evaluate(() => navigator.userAgent);
  await page.waitForFunction(()=>window.__bwStudio?.mode().kind==='idle',null,{timeout:60000});
  const call=async(kind,document,fields={})=>page.evaluate(async({kind,document,fields})=>{
    if(!window.__brepWorker){window.__brepWorker=window.__FORMCAD_ASSETS__.createKernelWorker();window.__brepRequest=0;}
    const requestId=++window.__brepRequest,worker=window.__brepWorker;
    if(typeof fields.blobText==='string'){fields.blob=new Blob([fields.blobText],{type:'application/x-opencascade-brep'});delete fields.blobText;}
    return await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{worker.removeEventListener('message',listener);reject(new Error('BREP kernel command timed out'));},60000);
      const listener=async({data})=>{if(data.requestId!==requestId)return;clearTimeout(timeout);worker.removeEventListener('message',listener);if(data.blob){data.blobText=await data.blob.text();delete data.blob;}resolve(data);};
      worker.addEventListener('message',listener);worker.postMessage({kind,document,projectId:document.projectId,revision:requestId,requestId,...fields});
    });
  },{kind,document,fields});
  const built=await call('rebuild',project,{includeExactBrep:true});assert.deepEqual(built.errors,[]);near(built.bodies[0].geometry.volume,expected);
  const exported=await call('export-brep',project,{bodyIds:[built.bodies[0].bodyId]});assert.deepEqual(exported.errors,[]);assert.match(exported.blobText,/^\s*CASCADE Topology V3,/);assert.equal(exported.manifest.unitsEmbedded,false);
  const artifactPath=resolve(dirname(reportPath),'four-hole-plate.brep');await writeFile(artifactPath,exported.blobText);
  const imported=await call('import-brep-v5',project,{blobText:exported.blobText,filename:'four-hole-plate.brep',units:'mm'});assert.equal(imported.kind,'import-result',JSON.stringify(imported));assert.equal(imported.project.metadata.sourceFormat,'brep');assert.equal(imported.manifest.unitsAssumed,'mm');
  const rebuilt=await call('rebuild',imported.project);assert.deepEqual(rebuilt.errors,[]);assert.equal(rebuilt.bodies.length,1);assert.equal(rebuilt.bodies[0].geometry.brepValid,true);near(rebuilt.bodies[0].geometry.volume,expected);
  report.checks.partRoundTrip={bytes:Buffer.byteLength(exported.blobText),path:artifactPath,volume:rebuilt.bodies[0].geometry.volume,faceCount:rebuilt.bodies[0].geometry.faceCount,unitsAssumed:'mm',sourceFormat:imported.project.metadata.sourceFormat};
  const missingUnits=await call('import-brep-v5',project,{blobText:exported.blobText,filename:'input.brep'});assert.equal(missingUnits.code,'BREP_UNITS_REQUIRED');
  const disguisedJson=await call('import-brep-v5',project,{blobText:'{"schemaVersion":5}',filename:'fake.brep',units:'mm'});assert.equal(disguisedJson.code,'BREP_FORMAT_UNSUPPORTED');
  const empty=await call('import-brep-v5',project,{blobText:'',filename:'empty.brep',units:'mm'});assert.equal(empty.code,'BREP_FILE_SIZE_INVALID');
  let surface=createEmptyStudioV5PartProject({projectId:'brep-negative-surface'});
  surface=appendFormcadSurfaceFeature(surface,{partId:surface.rootDocument.partId,featureId:'surface-plane',bodyId:'surface-body',name:'Surface',operation:'plane',surface:{schema:FORMCAD_SURFACE_SCHEMA,section:{profile:{kind:'rectangle',width:10,height:20},origin:[0,0,0],normal:[0,0,1],xDirection:[1,0,0]}}});
  const surfaceBuilt=await call('rebuild',surface,{includeExactBrep:true});assert.deepEqual(surfaceBuilt.errors,[]);
  const surfaceImport=await call('import-brep-v5',project,{blobText:surfaceBuilt.bodies[0].exactBrep,filename:'surface.brep',units:'mm'});assert.equal(surfaceImport.code,'BREP_SINGLE_SOLID_REQUIRED');
  const surfaceExport=await call('export-brep',surface,{bodyIds:['surface-body']});assert(surfaceExport.errors.some(error=>error.code==='BREP_SINGLE_SOLID_REQUIRED'));assert(!surfaceExport.blobText);
  const assembly=JSON.parse(await readFile(resolve(root,'tests/assembly-runtime/two-part-constrained.partmode.json'),'utf8'));
  const assemblyBuilt=await call('rebuild',assembly);assert.deepEqual(assemblyBuilt.errors,[]);assert(assemblyBuilt.bodies.length>1);
  const source=assemblyBuilt.bodies.at(-1);
  const assemblyExport=await call('export-brep',assembly,{bodyIds:[source.bodyId]});assert.deepEqual(assemblyExport.errors,[]);
  const assemblyImport=await call('import-brep-v5',assembly,{blobText:assemblyExport.blobText,filename:'occurrence.brep',units:'mm'});assert.equal(assemblyImport.kind,'import-result',JSON.stringify(assemblyImport));
  const assemblyRebuilt=await call('rebuild',assemblyImport.project);assert.deepEqual(assemblyRebuilt.errors,[]);near(assemblyRebuilt.bodies[0].geometry.volume,source.geometry.volume);
  source.geometry.bounds.flat().forEach((value,index)=>near(assemblyRebuilt.bodies[0].geometry.bounds.flat()[index],value));
  const multiple=await call('export-brep',assembly,{bodyIds:assemblyBuilt.bodies.map(body=>body.bodyId)});assert(multiple.errors.some(error=>error.code==='BREP_SINGLE_SOLID_REQUIRED'));assert(!multiple.blobText);
  report.checks.assemblyPlacement={sourceBodyId:source.bodyId,volume:source.geometry.volume,bounds:source.geometry.bounds,preserved:true};
  report.checks.failClosed={missingUnits:missingUnits.code,disguisedJson:disguisedJson.code,empty:empty.code,surfaceImport:surfaceImport.code,surfaceExport:'BREP_SINGLE_SOLID_REQUIRED',multipleExport:'BREP_SINGLE_SOLID_REQUIRED'};
  // Exercise the actual file controls as well as the Worker protocol.
  await page.setViewportSize({width:1920,height:1080});
  const sourcePath=resolve(dirname(reportPath),'brep-source.mcad');await writeFile(sourcePath,JSON.stringify(project,null,2)+'\n');
  await page.locator('#bw-open-file').setInputFiles(sourcePath);
  await page.waitForFunction(()=>{const s=window.__bwStudio;return s?.appliedRevision()===s?.documentRevision()&&s?.triCount()>0&&s?.bodyResults().length===1;},null,{timeout:60000});
  await page.locator('[data-workspace="output"]').click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#formcad-export-brep').click()]);
  assert.match(download.suggestedFilename(),/\.brep$/);
  const uiBrepPath=resolve(dirname(reportPath),'ui-roundtrip.brep');await download.saveAs(uiBrepPath);assert.match(await readFile(uiBrepPath,'utf8'),/^\s*CASCADE Topology V3,/);
  await page.locator('#bw-open-file').setInputFiles(uiBrepPath);
  await page.waitForFunction(()=>{const s=window.__bwStudio;return JSON.parse(s?.docJson()||'{}').metadata?.sourceFormat==='brep'&&s.appliedRevision()===s.documentRevision()&&s.bodyResults().length===1;},null,{timeout:60000});
  const uiResult=await page.evaluate(()=>({errors:window.__bwStudio.errors(),geometry:window.__bwStudio.bodyResults()[0].geometry,source:JSON.parse(window.__bwStudio.docJson()).metadata.sourceFormat}));
  assert.deepEqual(uiResult.errors,[]);near(uiResult.geometry.volume,expected);assert.equal(uiResult.geometry.brepValid,true);assert.equal(uiResult.source,'brep');
  report.checks.uiRoundTrip={path:uiBrepPath,volume:uiResult.geometry.volume,sourceFormat:uiResult.source};
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.networkRequests,[]);report.ok=true;
}catch(error){report.failure={message:String(error),stack:error?.stack};}
finally{await browser?.close();await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify({ok:report.ok,report:reportPath,checks:Object.keys(report.checks),failure:report.failure?.message,errors:report.errors,networkRequests:report.networkRequests},null,2));
if(!report.ok)process.exitCode=1;
