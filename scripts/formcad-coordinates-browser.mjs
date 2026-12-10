// Real file:// CAD placement and hit-test regression for the scene-basis boundary.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
const root=resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options={};
for(let index=2;index<process.argv.length;index+=2){
 const key=process.argv[index];
 if(!['--html','--report','--executable','--channel','--gpu'].includes(key)||!process.argv[index+1])throw new Error('Usage: node scripts/formcad-coordinates-browser.mjs [--executable PATH | --channel chrome|msedge] [--gpu hardware|software] [--html PATH] [--report PATH]');
 options[key.slice(2)]=process.argv[index+1];
}
assert(!(options.executable&&options.channel));
const gpu=options.gpu||'software';assert(['hardware','software'].includes(gpu));
const reportPath=resolve(root,options.report||'reports/formcad-coordinates-browser/results.json');
const output=dirname(reportPath);await mkdir(output,{recursive:true});
const args=['--disable-dev-shm-usage'];
if(process.platform==='linux')args.push('--no-sandbox');
if(gpu==='software')args.push('--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader');
const fixture=JSON.parse(await readFile(resolve(root,'tests/formcad-scale-1x10000.partmode.json'),'utf8'));
fixture.projectId='formcad-coordinate-probe';fixture.name='非對稱三軸位置與旋轉';
const occurrences=fixture.assemblyDefinitions[0].occurrences=fixture.assemblyDefinitions[0].occurrences.slice(0,3);
occurrences[0].baseTransform=[1,0,0,0,0,1,0,0,0,0,1,0,40,100,200,1];
occurrences[1].baseTransform=[0,1,0,0,-1,0,0,0,0,0,1,0,100,240,300,1];
occurrences[2].baseTransform=[1,0,0,0,0,0,1,0,0,-1,0,0,-60,-100,0,1];
const fixturePath=resolve(output,'asymmetric.mcad');
await writeFile(fixturePath,JSON.stringify(fixture));
const htmlPath=resolve(root,options.html||'dist/Datumleaf.html');
const html=await readFile(htmlPath);const report={schema:'formcad.coordinates-browser/v1',ok:false,environment:{platform:process.platform,requestedGpu:gpu,args,protocol:'file:',offline:true},htmlSha256:createHash('sha256').update(html).digest('hex'),errors:[],network:[],checks:[]};
const browser=await chromium.launch({headless:true,args,...(options.channel?{channel:options.channel}:{executablePath:options.executable||process.env.FORMCAD_CHROMIUM||'/tmp/chromium'})});
report.environment.browser=browser.version();
let page;
try{
 const context=await browser.newContext({offline:true,viewport:{width:1920,height:1080}});page=await context.newPage();
 context.on('request',r=>{if(/^https?:/i.test(r.url()))report.network.push(r.url());});page.on('pageerror',e=>report.errors.push(String(e)));
 await page.goto(pathToFileURL(htmlPath).href,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__bwStudio?.mode().kind==='idle');
 report.environment.webgl=await page.evaluate(()=>{const canvas=document.querySelector('#bw-studio > canvas');const gl=canvas.getContext('webgl2')||canvas.getContext('webgl');const ext=gl.getExtension('WEBGL_debug_renderer_info');const renderer=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);return{renderer,softwareDetected:/swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer),unmaskedInfoAvailable:Boolean(ext)}});
 await page.locator('#bw-open-file').setInputFiles(fixturePath);
 await page.waitForFunction(()=>window.__bwStudio?.projectId()==='formcad-coordinate-probe'&&window.__bwStudio.mode().kind==='idle'&&window.__bwStudio.renderBodyCount()===3);
 await page.locator('[data-workspace="view"]').click();await page.locator('[data-view="top"]:visible').click();await page.locator('#bw-selection-filter').selectOption('body');
 await page.waitForFunction(()=>{const r=window.__bwStudio.renderResolutionState();return r.currentPixelRatio===r.fullPixelRatio});
 for(const occurrence of occurrences){
  const probe=await page.evaluate(id=>{const s=window.__bwStudio;const b=s.bodyResults().find(b=>b.occurrenceInstance.sourceOccurrenceId===id);return{bodyId:b.bodyId,matrix:s.bodyDisplayState(b.bodyId).matrix,ndc:s.ndcOfBodyCenter(b.bodyId),geometry:b.geometry}},occurrence.id);
  assert.deepEqual(probe.matrix,occurrence.baseTransform,'CAD local matrix must exactly match saved occurrence placement');
  const corners=[];for(const x of[-10,10])for(const y of[-5,5])for(const z of[0,8]){const m=occurrence.baseTransform;corners.push([m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]]);}
  const expectedBounds=[0,1].map((end)=>[0,1,2].map(axis=>(end?Math.max:Math.min)(...corners.map(c=>c[axis]))));
  assert.deepEqual(probe.geometry.bounds,expectedBounds);
  assert(probe.ndc.every(x=>Math.abs(x)<1));
  const c=await page.locator('#bw-studio > canvas').first().boundingBox();await page.mouse.click(c.x+(probe.ndc[0]+1)*c.width/2,c.y+(1-probe.ndc[1])*c.height/2);
  await page.waitForFunction(id=>window.__bwStudio.selectedBodyId()===id,probe.bodyId);
  report.checks.push({...probe,expectedBounds,realPointerSelected:true});
 }
 await page.locator('[data-view="iso"]:visible').click();
 await page.screenshot({path:resolve(output,'asymmetric-iso.png')});
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.network,[]);report.ok=true;
}catch(error){report.failure={message:String(error),stack:error.stack};if(page)await page.screenshot({path:resolve(output,'asymmetric-failure.png')}).catch(()=>{});}finally{await browser.close();await writeFile(reportPath,JSON.stringify(report,null,2));}
console.log(JSON.stringify({ok:report.ok,report:reportPath,verifiedOccurrences:report.checks.length,failure:report.failure?.message}));if(!report.ok)process.exitCode=1;
