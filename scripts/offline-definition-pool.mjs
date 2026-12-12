import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import puppeteer from 'puppeteer';
import {createRepresentativeScaleProject} from '../tests/fixtures/representative-scale.mjs';
import {studioV5CanonicalHash} from '../src/static/studio-v5-runtime-document.js';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const options={};
for(let index=2;index<process.argv.length;index+=2){assert(['--html','--report','--executable','--channel'].includes(process.argv[index]));assert(process.argv[index+1]);options[process.argv[index].slice(2)]=process.argv[index+1];}
const html=resolve(root,options.html||'dist/Datumleaf.html');
const output=resolve(root,options.report||'reports/offline-definition-pool/report.json');
await mkdir(dirname(output),{recursive:true});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const browserExecutable=options.channel||options.executable||puppeteer.executablePath();
const browserChannel=options.channel||(/msedge(?:\.exe)?$/i.test(browserExecutable)?'msedge':/chrome(?:\.exe)?$/i.test(browserExecutable)?'chrome':'chromium');
const large=createRepresentativeScaleProject(50,50),small=createRepresentativeScaleProject(5,5);
const largeFile=resolve(dirname(output),'independent-definitions.mcad'),smallFile=resolve(dirname(output),'replacement-project.mcad');
await writeFile(largeFile,JSON.stringify(large.project));await writeFile(smallFile,JSON.stringify(small.project));
const report={schema:'datumleaf.offline-definition-pool/v1',ok:false,
  scope:'Actual file:// embedded production workers: bounded nested workers, user cancellation, parent/child termination, retry and project replacement. No GPU or T16 performance claim.',
  verifier:{path:'scripts/offline-definition-pool.mjs',sha256:digest(await readFile(fileURLToPath(import.meta.url))),
    dependencies:[{path:'tests/fixtures/representative-scale.mjs',sha256:digest(await readFile(resolve(root,'tests/fixtures/representative-scale.mjs')))}]},
  htmlSha256:digest(await readFile(html)),fixtureSha256:digest(await readFile(largeFile)),
  environment:{platform:process.platform,browserExecutable,browserChannel,protocol:'file:',offline:true,headless:true,freshContext:true},
  diagnostics:{observedTargets:[],observations:[],nativeMessages:[],crashes:[]},checks:{},errors:[],networkRequests:[]};
let browser,page,cdp;
const observedTargets=new Map();let lastObservation='';
const targets=async()=>{
  const workers=(await cdp.send('Target.getTargets')).targetInfos.filter(target=>target.type==='worker');
  for(const {targetId,type,url,parentId,parentFrameId} of workers)observedTargets.set(targetId,{targetId,type,url,parentId,parentFrameId});
  report.diagnostics.observedTargets=[...observedTargets.values()];return workers;
};
async function observe(phase){
  try{
    const workers=await targets();
    const state=await page.evaluate(()=>{
      const s=window.__bwStudio,trace=window.__datumleafPoolTrace;
      return {projectId:s?.projectId(),revision:s?.documentRevision(),applied:s?.appliedRevision(),active:s?.kernelWorkerActive(),
        mode:s?.mode().kind,bodies:s?.bodyResults().length,errors:s?.errors(),
        operation:document.getElementById('bw-kernel-operation-status')?.textContent,
        workerSerial:trace?.workerSerial,nativeMessages:trace?.messages||[]};
    });
    report.diagnostics.nativeMessages=state.nativeMessages;delete state.nativeMessages;
    report.diagnostics.lastState=state;
    const observation={phase,workerTargetIds:workers.map(target=>target.targetId),state};
    const signature=JSON.stringify(observation);
    if(signature!==lastObservation){report.diagnostics.observations.push(observation);lastObservation=signature;}
    const failure=report.diagnostics.nativeMessages.findLast(message=>message.workerSerial===state.workerSerial
      &&(message.kind==='kernel-error'||message.kind==='kernel-status'&&message.status==='failed'));
    return failure;
  }catch(error){report.diagnostics.stateReadError=String(error);throw error;}
}
async function until(phase,predicate,timeout=30000){
  const end=performance.now()+timeout;
  while(performance.now()<end){
    const result=await predicate();if(result)return result;
    const failure=await observe(phase);
    if(failure&&!phase.startsWith('cancel'))throw new Error('Native kernel failure during '+phase+': '+(failure.message||failure.code||failure.status));
    await delay(50);
  }
  await observe(phase);throw new Error('Nested browser worker lifecycle condition timed out during '+phase+'.');
}
const snapshot=()=>page.evaluate(()=>({projectId:window.__bwStudio.projectId(),hash:window.__bwStudio.canonicalHash(),
  revision:window.__bwStudio.documentRevision(),applied:window.__bwStudio.appliedRevision(),document:window.__bwStudio.docJson(),
  active:window.__bwStudio.kernelWorkerActive(),mode:window.__bwStudio.mode().kind}));
function verifyVolumes(bodies,fixture){assert.equal(bodies.length,fixture.manifest.occurrenceCount);for(const body of bodies){const expected=fixture.manifest.definitions.find(definition=>definition.partId===body.occurrenceInstance.definition.partId);
  assert(expected&&body.geometry?.valid&&body.geometry.brepValid&&body.geometry.solidCount===1&&!body.error&&!body.lastValid);
  assert(Math.abs(body.geometry.volume-expected.expectedVolumeMm3)<=Math.max(1e-5,expected.expectedVolumeMm3*1e-8));}}
try{
  browser=await chromium.launch({headless:true,...(options.channel?{channel:options.channel}:{executablePath:options.executable||puppeteer.executablePath()}),
    args:['--enable-automation','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader',...(process.platform==='linux'?['--no-sandbox']:[])]});
  report.environment.browser=browser.version();
  cdp=await browser.newBrowserCDPSession();
  await cdp.send('Target.setDiscoverTargets',{discover:true});
  cdp.on('Target.targetCrashed',event=>report.diagnostics.crashes.push(event));
  const context=await browser.newContext({offline:true,viewport:{width:1440,height:1000}});
  await context.addInitScript(()=>{
    const trace=window.__datumleafPoolTrace={workerSerial:0,messages:[]},NativeWorker=window.Worker;
    // Observe real production replies without changing message delivery,
    // worker configuration, native geometry, cancellation or lifetime.
    window.Worker=class extends NativeWorker{
      constructor(url,options){super(url,options);const workerSerial=++trace.workerSerial;
        this.addEventListener('message',event=>{
          const m=event.data;if(!m||typeof m!=='object')return;
          trace.messages.push({workerSerial,kind:m.kind,requestId:m.requestId,projectId:m.projectId,revision:m.revision,
            phase:m.phase,completed:m.completed,total:m.total,status:m.status,message:m.message,code:m.code,bodies:m.bodies?.length});
          if(trace.messages.length>500)trace.messages.shift();
        });
      }
    };
  });
  context.on('request',request=>{if(/^https?:/i.test(request.url()))report.networkRequests.push(request.url());});
  page=await context.newPage();page.setDefaultTimeout(120000);
  page.on('pageerror',error=>report.errors.push(String(error)));
  page.on('crash',()=>report.errors.push('The browser page crashed.'));
  page.on('console',message=>{if(message.type()==='error')report.errors.push(message.text());});
  await page.goto(pathToFileURL(html).href,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>{const studio=window.__bwStudio;return studio?.mode().kind==='idle'
    &&studio.documentRevision()>0&&studio.appliedRevision()===studio.documentRevision();});
  report.environment.userAgent=await page.evaluate(()=>navigator.userAgent);
  const hardware=await page.evaluate(()=>navigator.hardwareConcurrency);
  const expectedChildren=Math.min(4,Math.max(1,Math.floor(hardware/2)));
  assert(expectedChildren>=2,'This acceptance requires hardware capable of exercising parallel definitions.');
  report.environment.hardwareConcurrency=hardware;
  await page.locator('#bw-open-file').setInputFiles(largeFile);
  const running=await until('initial independent pool',async()=>{const workers=await targets();return workers.length===expectedChildren+1&&workers.every(target=>target.url.startsWith('blob:'))?workers:null;});
  assert(running.every(target=>target.url.startsWith('blob:')),'Every parent and nested worker must use embedded offline code.');
  const pending=await snapshot();assert.equal(pending.projectId,large.project.projectId);assert(pending.applied<pending.revision);
  await page.locator('#bw-kernel-operation-cancel').click();
  await page.waitForFunction(()=>!window.__bwStudio.kernelWorkerActive()&&window.__bwStudio.mode().kind==='idle');
  await until('cancel all workers',async()=>!(await targets()).length);
  const cancelled=await snapshot();assert.equal(cancelled.document,pending.document);assert.equal(cancelled.applied,pending.applied);
  await delay(1500);assert.equal((await targets()).length,0);assert.deepEqual(await snapshot(),cancelled);
  report.checks.parentCancellation={observedParentAndChildren:running.map(({targetId,url})=>({targetId,url})),
    nestedChildren:expectedChildren,allEmbedded:true,remainingWorkerTargets:0,noLateSettlementMs:1500};

  await page.locator('#bw-kernel-operation-retry').click();
  await until('retry independent pool',async()=>(await targets()).length===expectedChildren+1);
  await until('retry exact rebuild',()=>page.evaluate(()=>window.__bwStudio.appliedRevision()===window.__bwStudio.documentRevision()
    &&window.__bwStudio.mode().kind==='idle'&&window.__bwStudio.bodyResults().length===50),120000);
  verifyVolumes(await page.evaluate(()=>window.__bwStudio.bodyResults()),large);
  assert.deepEqual(await page.evaluate(()=>window.__bwStudio.errors()),[]);
  const retained=await until('retry child cleanup',async()=>{const workers=await targets();return workers.length===1?workers:null;});
  const completed=await snapshot();assert.equal(completed.hash,studioV5CanonicalHash(large.project));
  report.checks.retry={exactBodies:50,allAnalyticVolumes:true,remainingWorkerTargets:1,parentTargetId:retained[0].targetId,canonicalHash:completed.hash};

  await page.locator('#bw-open-file').setInputFiles(smallFile);
  await until('project replacement',()=>page.evaluate(id=>window.__bwStudio.projectId()===id&&window.__bwStudio.appliedRevision()===window.__bwStudio.documentRevision()
    &&window.__bwStudio.mode().kind==='idle'&&window.__bwStudio.bodyResults().length===5,small.project.projectId),120000);
  verifyVolumes(await page.evaluate(()=>window.__bwStudio.bodyResults()),small);
  const replaced=await targets();assert.equal(replaced.length,1);assert.notEqual(replaced[0].targetId,retained[0].targetId);
  assert.equal((await snapshot()).hash,studioV5CanonicalHash(small.project));
  report.checks.projectReplacement={oldParentRemoved:true,newExactBodies:5,remainingWorkerTargets:1,allAnalyticVolumes:true};

  const beforeClear = await snapshot();
  await page.locator('#bw-clear').click();
  await page.locator('#bw-clear-confirm').click();
  await page.waitForFunction(() => {
    const s = window.__bwStudio;
    return !s.kernelWorkerActive() && s.mode().kind === 'idle' && s.renderBodyCount() === 0;
  }, null, { timeout: 10000 });
  await until('clear releases the parent heap', async () => !(await targets()).length);
  assert.equal((await snapshot()).projectId, beforeClear.projectId);
  await page.locator('#bw-undo').click();
  await page.waitForFunction(hash => {
    const s = window.__bwStudio;
    return s.kernelWorkerActive() && s.mode().kind === 'idle' && s.appliedRevision() === s.documentRevision()
      && s.canonicalHash() === hash && s.renderBodyCount() === 5;
  }, beforeClear.hash);
  const restored = await targets();
  assert.equal(restored.length, 1);
  assert.notEqual(restored[0].targetId, replaced[0].targetId);
  assert.equal((await snapshot()).document, beforeClear.document);
  verifyVolumes(await page.evaluate(() => window.__bwStudio.bodyResults()), small);
  report.checks.clearUndo = { remainingAfterClear: 0, priorWorker: replaced[0].targetId,
    undoWorker: restored[0].targetId, documentRestored: true, exactBodies: 5 };
  assert.deepEqual(report.networkRequests,[]);assert.deepEqual(report.errors,[]);report.ok=true;
}catch(error){report.failure=String(error.stack||error);process.exitCode=1;}
finally{if(page&&cdp)await observe('final state').catch(()=>{});await browser?.close();await writeFile(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));}
