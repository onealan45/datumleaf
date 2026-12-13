import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';
import { studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { createExternalHoleProject, externalHoleIds } from '../tests/fixtures/external-hole-project.mjs';
import { studioV5IdentityMatrix } from '../src/static/studio-v5-assembly.js';
import { appendProjectReferenceMeshes } from '../src/static/studio-reference-mesh.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, process.argv[2] || 'reports/definition-pool/report.json');
await mkdir(dirname(output), {recursive: true});
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sources = ['scripts/formcad-definition-pool.mjs', 'src/static/studio-kernel.worker.js', 'src/headless/kernel-thread.ts',
  'src/static/studio-imported-topology-registry.js', 'src/static/studio-topo-naming.js',
  'tests/fixtures/representative-scale.mjs', 'tests/fixtures/external-hole-project.mjs', 'src/static/studio-reference-mesh.js'];
const report = {schema: 'datumleaf.definition-pool/v1', ok: false, platform: process.platform,
  scope: 'Production worker pool: checkpoint/fresh-worker equivalence, actual cancellation/restart, progress scope, and nested Node worker lifetime.',
  schedulingFixture: { reportedHardwareConcurrency: 8, maximumDefinitionWorkers: 4, performanceClaim: false },
  sources: await Promise.all(sources.map(async path => ({path,sha256:digest(await readFile(resolve(root,path)))}))), checks: {}};
const scratch = await mkdtemp(resolve(tmpdir(), 'datumleaf-definition-lifetime-'));
const instrumentation = resolve(scratch, 'heartbeat.mjs');
await writeFile(instrumentation, `import {isMainThread,threadId,workerData,parentPort,getEnvironmentData,setEnvironmentData} from 'node:worker_threads';
if (!isMainThread && workerData?.staticDir) {
  Object.defineProperty(globalThis.navigator,'hardwareConcurrency',{value:workerData.cpus,configurable:true});
  Object.defineProperty(globalThis.navigator,'deviceMemory',{value:workerData.memoryGiB,configurable:true});
}
if (!isMainThread && (workerData?.definitionTerminationDelayMs || workerData?.failSecondRestore)) {
  let create, requests=0, replies=0;
  const handles=[];
  if (workerData.failSecondRestore) parentPort.on('message',message=>{
    if (message.kind==='memory-stats') parentPort.postMessage({kind:'restore-ownership',requests,
      handles:handles.length,deleted:handles.filter(handle=>handle.isDeleted()).length});
  });
  Object.defineProperty(globalThis,'__FORMCAD_CREATE_DEFINITION_WORKER__',{configurable:true,
    get(){return create;},
    set(factory){create=()=>{
      const child=factory();
      if (workerData.failSecondRestore) {
        const post=child.postMessage.bind(child);
        child.postMessage=message=>{requests++;post(message);};
        child.addEventListener('message',({data})=>{
          if(data.kind!=='definition-snapshot-result')return;
          const entry=data.snapshot.results[0][1];
          if(++replies===2){
            if(workerData.failSecondRestore==='topology'){
              const explicit=entry.featureCheckpoints.at(-1).topologyCarrier.explicitTopologyNames;
              explicit.vertices=explicit.vertices?.length===0?null:[];
            } else entry.geometry.volume+=1;
          }
          if(replies!==1)return;
          const set=WeakMap.prototype.set;
          WeakMap.prototype.set=function(shape,value) {
            if(value?.serialized===entry.serialized) {
              WeakMap.prototype.set=set;
              handles.push(shape.wrapped,...value.names.map(item=>item.face.wrapped));
            }
            return set.call(this,shape,value);
          };
        });
      } else {
        const terminate=child.terminate.bind(child);
        child.terminate=async()=>{await terminate();parentPort.postMessage({kind:'definition-cleanup-observed',actualChildTerminated:true});
          await new Promise(resolve=>setTimeout(resolve,workerData.definitionTerminationDelayMs));};
      }
      return child;
    };},
  });
}
if (workerData?.heartbeatBuffer) setEnvironmentData('datumleaf.definitionHeartbeats',workerData.heartbeatBuffer);
const buffer=getEnvironmentData('datumleaf.definitionHeartbeats');
if (!isMainThread && workerData?.staticDir && buffer) {
  const counters=new Int32Array(buffer);
  const slot=1+2*Atomics.add(counters,0,1);
  Atomics.store(counters,slot,threadId);
  const tick=()=>Atomics.add(counters,slot+1,1);
  tick(); setInterval(tick,25).unref();
}
`);
let active;
let sequence = 0;
const requestTimeoutMs = 60000;
async function fresh({heartbeatBuffer, terminationDelayMs = 0, failSecondRestore = false, cpus = 8, memoryGiB} = {}) {
  await active?.close();
  const worker = new Worker(new URL('../.build/src/headless/kernel-thread.js', import.meta.url), {
    workerData: {staticDir: resolve(root,'src/static'), definitionTerminationDelayMs: terminationDelayMs, failSecondRestore, cpus, memoryGiB, heartbeatBuffer},
    execArgv: ['--import',pathToFileURL(instrumentation).href],
  });
  const pending = new Map(), messages = [];
  let readyResolve, readyReject, closing = false;
  const ready = new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
  worker.on('message', message => {
    messages.push(message);
    if (message.kind==='kernel-status') {
      if(message.status==='ready')readyResolve();
      else if(message.status==='failed')readyReject(new Error(message.message));
      return;
    }
    if(message.kind==='kernel-progress')return;
    const entry=pending.get(message.requestId); if(!entry)return;
    pending.delete(message.requestId);clearTimeout(entry.timer);
    if(message.kind==='kernel-error')entry.reject(Object.assign(new Error(message.message),message));
    else entry.resolve(message);
  });
  const fail = error => {readyReject(error);for(const entry of pending.values()){clearTimeout(entry.timer);entry.reject(error);}pending.clear();};
  worker.on('error',fail);
  worker.on('exit',code=>{if(!closing)fail(new Error('Unexpected parent kernel exit '+code));});
  const client = {worker,messages,
    request(message) {
      const requestId = message.requestId || 'pool-test-'+ ++sequence;
      return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(requestId);reject(new Error('Pool test request timeout'));},requestTimeoutMs);
        pending.set(requestId,{resolve,reject,timer});worker.postMessage({...message,requestId});});
    },
    async close() {if(closing)return;closing=true;fail(new Error('Parent kernel terminated'));await worker.terminate();},
  };
  active=client;await ready;return client;
}
async function until(predicate, timeout=10000) {const end=performance.now()+timeout;while(performance.now()<end){const result=await predicate();if(result)return result;await delay(25);}throw new Error('Pool lifecycle condition timed out');}
const small = createRepresentativeScaleProject(5,5);
const large = createRepresentativeScaleProject(50,50);
const rebuild = (client,project,revision,extra={}) => client.request({kind:'rebuild',projectId:project.projectId,revision,document:project,reportProgress:true,...extra});
const memory = client => client.request({kind:'memory-stats',projectId:large.project.projectId,revision:0});
function exactEvidence(result) {
  assert.deepEqual(result.errors,[]);
  const hash=createHash('sha256');
  for(const body of result.bodies){assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount===1 && !body.error && !body.lastValid);
    hash.update(JSON.stringify({id:body.bodyId,source:body.sourceKey,geometry:body.geometry,placement:body.renderTransform,brep:body.exactBrep}));
    if(!body.mesh)continue; const mesh=body.mesh;
    assert.deepEqual(mesh.topologyDiagnostics,[]);
    hash.update(JSON.stringify({faces:mesh.topologyFaces,planar:mesh.planarFaces,edges:mesh.edges.map(({name,sig})=>({name,sig})),vertices:mesh.topologyVertices,counts:mesh.topologyCounts}));
    for(const field of ['vertices','normals','triangles'])if(mesh[field])hash.update(Buffer.from(mesh[field].buffer,mesh[field].byteOffset,mesh[field].byteLength));
    for(const edge of mesh.edges)hash.update(Buffer.from(edge.points.buffer,edge.points.byteOffset,edge.points.byteLength));
  }
  return hash.digest('hex');
}
try {
  let client=await fresh();
  const cold=await rebuild(client,large.project,1,{includeExactBrep:true,effectiveDocumentHash:'0'.repeat(64)});
  assert.equal(cold.effectiveDocumentHash,studioV5CanonicalHash(large.project));
  const coldDigest=exactEvidence(cold);
  assert.equal(cold.bodies.length,50);
  assert.equal(cold.evaluation.evaluatedBodyIds.length,50);
  assert.equal(cold.evaluation.reusedBodyIds.length,0);
  const progress=client.messages.filter(message=>message.kind==='kernel-progress' && message.phase==='definitions');
  assert(progress.length>1); assert(progress.every(message=>message.total===100 && message.projectId===large.project.projectId && message.revision===1));
  assert(progress.every((message,index)=>!index || message.completed>=progress[index-1].completed));
  assert.equal(progress.at(-1).completed,100);
  const warm=await rebuild(client,large.project,2,{includeExactBrep:true});
  assert.equal(exactEvidence(warm),coldDigest); assert.equal(warm.evaluation.reusedBodyIds.length,50);
  assert.equal((await memory(client)).memory.activeDefinitionWorkers,0);
  report.checks.coldWarm={definitions:50,exactEvidenceSha256:coldDigest,progressTotal:100,monotonicScopedProgress:true,workersAfterReply:0};

  client=await fresh({failSecondRestore:true});
  await assert.rejects(rebuild(client,large.project,1),/changed exact physical properties/);
  const afterFailure=(await memory(client)).memory;
  const ownership=client.messages.find(message=>message.kind==='restore-ownership');
  assert.equal(ownership.requests,6,'Four initial requests plus one prefetch per reply before abort.');
  assert(ownership.handles>1);
  assert.equal(ownership.deleted,ownership.handles);
  assert.equal(afterFailure.activeDefinitionWorkers,0);
  assert.equal(afterFailure.retainedShapeEntries,0);
  exactEvidence(await rebuild(client,small.project,2));
  report.checks.streamingRestoreFailure={...ownership,workersAfterFailure:0,retainedShapeEntries:0};

  client = await fresh({failSecondRestore: 'topology'});
  await assert.rejects(rebuild(client,large.project,1), /changed exact physical properties|checkpoint explicit-topology/);
  const afterTopologyFailure = (await memory(client)).memory;
  assert.equal(afterTopologyFailure.activeDefinitionWorkers, 0);
  assert.equal(afterTopologyFailure.retainedShapeEntries, 0);
  report.checks.topologyTransferRejection = { workersAfterFailure: 0, retainedShapeEntries: 0 };

  const referenceSource='v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';let referenceId=0;
  const withReference=appendProjectReferenceMeshes(large.project,{
    format:'obj',units:'mm',upAxis:'z',sourceByteLength:Buffer.byteLength(referenceSource),sourceSha256:digest(referenceSource),
    meshes:[{name:'Independent display reference',positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2]}],
  },prefix=>prefix+'-pool-review-'+ ++referenceId);
  const referenceHash=studioV5CanonicalHash(withReference);
  client=await fresh();
  const withReferenceResult=await rebuild(client,withReference,1,{includeExactBrep:true});
  assert.equal(exactEvidence(withReferenceResult),coldDigest);
  assert.equal(withReferenceResult.effectiveDocumentHash,referenceHash);
  assert.equal(studioV5CanonicalHash(withReference),referenceHash);
  assert(client.messages.some(message=>message.kind==='kernel-progress'&&message.phase==='definitions'&&message.total===100));
  report.checks.projectReferenceIsolation={exactBodies:50,exactEvidenceSha256:coldDigest,canonicalHash:referenceHash,
    referenceMeshes:withReference.extensions.meshReferences.length,embeddedResources:withReference.resources.length,
    parentDocumentUnchanged:true,independentPoolExercised:true};

  const edited=structuredClone(large.project);
  edited.partDefinitions[0].parameters.find(parameter=>parameter.name==='length').value+=10;
  const incremental=await rebuild(client,edited,3,{includeExactBrep:true,effectiveDocumentHash:cold.effectiveDocumentHash});
  assert.equal(incremental.effectiveDocumentHash,studioV5CanonicalHash(edited));
  assert.notEqual(incremental.effectiveDocumentHash,cold.effectiveDocumentHash);
  const editedDigest=exactEvidence(incremental);
  assert.equal(incremental.evaluation.evaluatedBodyIds.length,1); assert.equal(incremental.evaluation.reusedBodyIds.length,49);
  client=await fresh();
  const reopened=await rebuild(client,JSON.parse(JSON.stringify(edited)),1,{includeExactBrep:true});
  assert.equal(exactEvidence(reopened),editedDigest);
  report.checks.incrementalFreshReopen={evaluatedAfterEdit:1,reusedAfterEdit:49,exactEvidenceSha256:editedDigest,canonicalHash:studioV5CanonicalHash(edited)};

  client=await fresh();
  const invalid=structuredClone(large.project);
  const outsideCut=invalid.partDefinitions[0].features.find(feature=>feature.type==='cut');
  outsideCut.sketch.shapes[0].x=1000;
  outsideCut.sketch.entities[0].center[0]=1000;
  const failed=await rebuild(client,invalid,1);
  assert.equal(failed.errors.length,1);
  const failedBody=failed.bodies.find(body=>body.error);
  assert(failedBody && !failedBody.geometry && !failedBody.mesh && !failedBody.lastValid);
  const local=await rebuild(client,{...invalid,rootDocument:{kind:'part',partId:invalid.partDefinitions[0].id}},2);
  assert.equal(local.errors.length,1);
  for(const field of ['code','featureId','featureType','message','diagnostics'])assert.deepEqual(failed.errors[0][field],local.errors[0][field]);
  report.checks.childFailure={code:failed.errors[0].code,featureId:failed.errors[0].featureId,matchingSerialDiagnostic:true,noInvalidGeometryPublished:true};

  const external=createExternalHoleProject();
  const mixed=structuredClone(large.project);
  mixed.parameters.push(...external.parameters);
  mixed.materials.push(...external.materials);
  mixed.partDefinitions.push(...external.partDefinitions);
  mixed.assemblyDefinitions.push(...external.assemblyDefinitions);
  mixed.assemblyDefinitions.find(assembly=>assembly.id===mixed.rootDocument.assemblyId).occurrences.push({
    id:'independent-pool-external-context',name:'Linked rail bracket',definition:{kind:'assembly',assemblyId:externalHoleIds.assembly},
    baseTransform:studioV5IdentityMatrix(),fixed:true,visible:true,suppressed:false,
  });
  client=await fresh();
  const mixedResult=await rebuild(client,mixed,1,{includeExactBrep:true});exactEvidence(mixedResult);
  const bracket=mixedResult.bodies.find(body=>body.sourceBodyId==='body-bracket-base');assert(bracket);
  assert(Math.abs(bracket.geometry.volume-(120*80-2*Math.PI*3**2)*6)<1e-6);
  const mixedProgress=client.messages.filter(message=>message.kind==='kernel-progress' && message.phase==='definitions');
  assert.equal(mixedProgress.at(-1).total,103,'The linked target must stay on the serial dependency path; the other 51 definitions may run in the pool.');
  const changedSource=structuredClone(mixed);
  changedSource.parameters.find(parameter=>parameter.name==='rail_hole_radius').value=4;
  const propagated=await rebuild(client,changedSource,2);exactEvidence(propagated);
  const changedBracket=propagated.bodies.find(body=>body.sourceBodyId==='body-bracket-base');
  assert(Math.abs(changedBracket.geometry.volume-(120*80-2*Math.PI*4**2)*6)<1e-6);
  client=await fresh();
  const serialExternal={...external,rootDocument:{kind:'assembly',assemblyId:externalHoleIds.assembly},metadata:{...external.metadata}};
  delete serialExternal.metadata.editContext;
  const serialLinked=await rebuild(client,serialExternal,1,{includeExactBrep:true});exactEvidence(serialLinked);
  assert.equal(serialLinked.bodies.find(body=>body.sourceBodyId==='body-bracket-base').exactBrep,bracket.exactBrep);
  report.checks.mixedDependencies={definitions:52,parallelEligible:51,serialLinkedTargets:1,exactLinkedBrepEqualsSerial:true,
    originalBracketVolumeMm3:bracket.geometry.volume,updatedBracketVolumeMm3:changedBracket.geometry.volume,sourceEditPropagated:true};

  client=await fresh();
  const obsolete=rebuild(client,large.project,1,{requestId:'obsolete-release'}); obsolete.catch(()=>{});
  const during=await until(async()=>{const result=await memory(client);return result.memory.activeDefinitionWorkers>0?result.memory:null;});
  assert(during.activeDefinitionWorkers<=4);
  await client.request({kind:'release',requestId:'release-active',projectId:large.project.projectId,revision:2});
  await assert.rejects(obsolete,error=>error.code==='KERNEL_REQUEST_CANCELLED');
  const released=(await memory(client)).memory;
  assert.equal(released.activeDefinitionWorkers,0); assert.equal(released.retainedShapeEntries,0);
  const overtaken=rebuild(client,large.project,3,{requestId:'overtaken-rebuild'});overtaken.catch(()=>{});
  const latest=rebuild(client,small.project,4,{requestId:'latest-rebuild'});
  await assert.rejects(overtaken,error=>error.code==='KERNEL_REQUEST_CANCELLED');
  const current=await latest; exactEvidence(current);
  assert.equal(current.projectId,small.project.projectId); assert.equal(current.revision,4);
  assert.equal(current.effectiveDocumentHash,studioV5CanonicalHash(small.project));
  const retained=(await memory(client)).memory; assert.equal(retained.retainedShapeEntries,5);assert.equal(retained.activeDefinitionWorkers,0);
  assert(!client.messages.some(message=>message.kind==='rebuild-result' && ['obsolete-release','overtaken-rebuild'].includes(message.requestId)));
  report.checks.cancelSupersede={maximumObservedWorkers:during.activeDefinitionWorkers,afterRelease:released,afterNewDocument:retained,noObsoleteResult:true,currentRevision:4};

  const precision = createRepresentativeScaleProject(35,35).project;
  const bearing = precision.partDefinitions.find(part => part.metadata.classification === 'bearing');
  bearing.parameters.find(p => p.name === 'width').value = 10 + 164 * 0.05;
  bearing.parameters.find(p => p.name === 'outer_dia').value = 30 + 164 * 0.1;
  client = await fresh({cpus: 2});
  const serial = await rebuild(client, precision, 1, {includeExactBrep:true});
  client = await fresh();
  const concurrent = await rebuild(client, precision, 1, {includeExactBrep:true});
  const serialHash = exactEvidence(serial);
  assert.equal(exactEvidence(concurrent), serialHash);
  assert.deepEqual(concurrent.bodies.map(body => body.geometry), serial.bodies.map(body => body.geometry));
  report.checks.precision = { definitions: precision.partDefinitions.length, exactEvidenceSha256: serialHash };

  const many=createRepresentativeScaleProject(300,300);
  const dense=createRepresentativeScaleProject(400,400);
  const complex=createRepresentativeScaleProject(600,600);
  report.checks.poolLimits=[];
  for (const [fixture,cpus,memoryGiB,expected] of [
    [large,16,8,4], [many,16,undefined,4], [many,16,4,4],
    [many,12,8,6], [many,14,8,7], [many,16,8,7], [many,32,8,7],
    [dense,16,8,10], [dense,32,8,10], [dense,16,4,4],
    [complex,16,8,14], [complex,32,8,14], [complex,16,undefined,4],
  ]) {
    client=await fresh({cpus,memoryGiB});
    const pending=rebuild(client,fixture.project,1);
    pending.catch(()=>{});
    const observed=await until(async()=>(await memory(client)).memory.activeDefinitionWorkers);
    const progress=client.messages.find(message=>message.kind==='kernel-progress' && message.phase==='definitions');
    assert.equal(progress?.total,2*fixture.project.partDefinitions.length,'Every source must be placed in the pool fixture.');
    assert.equal(observed,expected);
    await client.request({kind:'release',projectId:fixture.project.projectId,revision:2});
    await assert.rejects(pending,error=>error.code==='KERNEL_REQUEST_CANCELLED');
    const after=(await memory(client)).memory;
    assert.equal(after.activeDefinitionWorkers,0);
    assert.equal(after.retainedShapeEntries,0);
    report.checks.poolLimits.push({definitions:fixture.project.partDefinitions.length,cpus,memoryGiB:memoryGiB??null,observed});
  }

  for (const replacement of ['release', 'rebuild']) {
    client=await fresh({terminationDelayMs:200});
    const obsoleteId='cleanup-obsolete-'+replacement;
    const pending=rebuild(client,large.project,1,{requestId:obsoleteId});pending.catch(()=>{});
    const cleanupBuildStarted = performance.now();
    await until(()=>client.messages.some(message=>message.kind==='definition-cleanup-observed'&&message.actualChildTerminated), requestTimeoutMs);
    const cleanupBuildWaitMs = performance.now() - cleanupBuildStarted;
    const next=replacement==='release'
      ? client.request({kind:'release',requestId:'cleanup-release',projectId:large.project.projectId,revision:2})
      : rebuild(client,small.project,2,{requestId:'cleanup-new-project'});
    await assert.rejects(pending,error=>error.code==='KERNEL_REQUEST_CANCELLED');
    const result=await next;
    if(replacement==='rebuild'){
      exactEvidence(result);assert.equal(result.bodies.length,5);
      assert.equal(result.effectiveDocumentHash,studioV5CanonicalHash(small.project));
    } else assert.equal(result.kind,'release-result');
    const finalMemory=(await memory(client)).memory;
    assert.equal(finalMemory.activeDefinitionWorkers,0);
    assert.equal(finalMemory.retainedShapeEntries,replacement==='release'?0:5);
    assert(!client.messages.some(message=>message.kind==='rebuild-result'&&message.requestId===obsoleteId));
    report.checks[replacement==='release'?'cleanupWindowRelease':'cleanupWindowSupersede']={
      actualChildTerminationObserved:true,terminationAwaitDelayMs:200,obsoleteRequestCancelled:true,
      cleanupBuildWaitMs,
      noObsoleteResult:true,currentRevision:2,finalMemory,
      ...(replacement==='rebuild'?{exactBodies:5,canonicalHash:result.effectiveDocumentHash}:{})};
  }

  const expectedThreads=5;
  const counters=new Int32Array(new SharedArrayBuffer((1+2*expectedThreads)*Int32Array.BYTES_PER_ELEMENT));
  client=await fresh({heartbeatBuffer:counters.buffer});
  const terminated=rebuild(client,large.project,1,{requestId:'terminate-parent'});terminated.catch(()=>{});
  await until(async()=>{const result=await memory(client);return result.memory.activeDefinitionWorkers===4;});
  const heartbeats=()=>Array.from({length:expectedThreads},(_,i)=>({
    threadId:Atomics.load(counters,1+2*i),ticks:Atomics.load(counters,2+2*i),
  }));
  await until(()=>heartbeats().every(value=>value.ticks>=2) && client.messages.some(message=>
    message.kind==='kernel-progress' && message.phase==='definitions' && message.completed>0));
  assert.equal((await memory(client)).memory.activeDefinitionWorkers,4);
  const before=heartbeats(); const parentThreadId=client.worker.threadId;
  assert.equal(new Set(before.map(value=>value.threadId)).size,expectedThreads);
  assert.equal(before.filter(value=>value.threadId!==parentThreadId).length,4);
  await client.close();await assert.rejects(terminated,/terminated/);
  const stopped=heartbeats();await delay(1500);const later=heartbeats();
  assert.equal(Atomics.load(counters,0),expectedThreads);
  assert.deepEqual(later,stopped,'All actual nested worker heartbeats must stop when their parent terminates.');
  report.checks.parentTermination={parentThreadId,childThreads:before.filter(value=>value.threadId!==parentThreadId).map(value=>value.threadId),observedStopMs:1500,allNestedHeartbeatsStopped:true};
  client=await fresh();const restarted=await rebuild(client,small.project,1);exactEvidence(restarted);assert.equal(restarted.bodies.length,5);
  report.checks.restartAfterTermination={exactBodies:5,workersAfterReply:(await memory(client)).memory.activeDefinitionWorkers};
  report.ok=true;
} catch(error){report.failure=String(error.stack||error);process.exitCode=1;}
finally{await active?.close();await rm(scratch,{recursive:true,force:true});await writeFile(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({...report,sources:undefined,output},null,2));}
