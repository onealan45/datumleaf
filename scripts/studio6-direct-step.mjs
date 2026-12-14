import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js'
import { applyCadTransaction } from '../src/static/studio-agent-service.js'
import { prepareStudioV5Project, parseStudioV5Project } from '../src/static/studio-project-v5.js'
import { createStudioAnalyticMateSignature } from '../src/static/studio-analytic-mate-reference.js'

const folder = resolve(process.argv[2] || 'reports/studio6/modelling/step')
await mkdir(folder,{recursive:true})
globalThis.require = createRequire(import.meta.url)
globalThis.__dirname = resolve(import.meta.dirname,'../src/static/vendor')
const rc = await import('../src/static/vendor/replicad.module.js')
const factory = await import('../src/static/vendor/replicad-oc.module.js')
const oc = await factory.default({locateFile:()=>resolve(globalThis.__dirname,'replicad_single.wasm')})
rc.setOC(oc)
const kernel = await createHeadlessKernel()
let serial = 0
const request = (kind,id,input) => kernel.request({kind,revision:++serial,projectId:id,requestId:'s6-'+serial,...input},100000)
const transact = (source,kind,input) => applyCadTransaction(source,{
  label:kind,expectedRevision:0,transactionId:'tx-'+(++serial),atomic:true,operations:[{kind,input}],
}).project
async function imported(blob,id) {
  const response = await request('import-step-v5',id,{blob,filename:id+'.step'})
  assert.equal(response.kind,'import-result',JSON.stringify(response.errors))
  let project = response.project
  if(project.rootDocument.kind==='assembly') project=transact(project,'document.activate',{definition:{kind:'part',partId:project.partDefinitions[0].id}})
  return project
}
async function rebuild(document) {
  const response = await request('rebuild',document.projectId,{document,includeExactBrep:true})
  assert.deepEqual(response.errors,[])
  const body = response.bodies[0]
  assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount===1 && !body.lastValid)
  const counts = body.mesh.topologyCounts
  for(const kind of ['Faces','Edges','Vertices']) assert.equal(counts[kind.toLowerCase()],counts['named'+kind])
  return body
}
function sample(kind,r) {
  const box = rc.makeBox([-30,-20,-10],[30,20,10])
  const tilted = kind==='oblique'
  const drill = rc.makeCylinder(r,80,tilted?[-24,0,-32]:[0,0,-40],tilted?[0.6,0,0.8]:[0,0,1])
  const through = box.cut(drill)
  box.delete()
  drill.delete()
  if (tilted) return through
  const cross = rc.makeCylinder(2,100,[-50,0,0],[1,0,0])
  try {return through.cut(cross)} finally { through.delete();cross.delete() }
}
function verify(body,kind,r) {
  const expected = sample(kind,r)
  const shape = rc.deserializeShape(body.exactBrep)
  const faces = shape.faces
  try {
    const volume = rc.measureVolume(expected)
    assert.ok(Math.abs(volume-body.geometry.volume)<0.01,kind+' volume '+body.geometry.volume+' expected '+volume)
    const holes = faces.filter(face=>face.geomType==='CYLINDRE').map(face=>createStudioAnalyticMateSignature(oc,face,v=>v))
    const targets = holes.filter(f=>Math.abs(f.d[2])>0.5)
    assert.equal(targets.length,1)
    const hole=targets[0]
    assert.ok(Math.abs(hole.r-r)<1e-6 && Math.abs(Math.abs(hole.d[2])-(kind==='oblique'?0.8:1))<1e-6)
    const offset=hole.a.map((v,i)=>v-hole.d[i]*hole.a.reduce((s,w,j)=>s+w*hole.d[j],0))
    assert.ok(Math.hypot(...offset)<1e-5)
    if(kind==='cross') assert.ok(holes.some(f=>Math.abs(f.r-2)<1e-6 && Math.abs(f.d[0])>0.999))
    return {volume:body.geometry.volume,expected:volume,radius:hole.r,axis:hole.d,offset}
  } finally {
    faces.forEach(face=>face.delete())
    expected.delete()
    shape.delete()
  }
}
const report={}
try {
  await kernel.waitForKernel()
  for(const kind of ['oblique','cross']) {
    const shape=sample(kind,4)
    const blob=rc.exportSTEP([{shape,name:kind}])
    shape.delete()
    await writeFile(resolve(folder,kind+'.step'),Buffer.from(await blob.arrayBuffer()))
    const project = await imported(blob,kind)
    const before = await rebuild(project)
    const face = before.mesh.topologyFaces.find(f=>f.sig.topologyKind==='cylindrical-face' && Math.abs(f.sig.d[2])>0.5)
    assert.ok(face)
    const checks=report[kind]={base:verify(before,kind,4)}
    const target={targetBodyId:before.bodyId,targetFace:{name:face.name,sig:face.sig}}
    const offset=transact(project,'directEdit.create',{...target,name:'Offset',id:'offset',operation:'offset-face',distance:1})
    checks.offset=verify(await rebuild(offset),kind,3)
    const top=before.mesh.topologyFaces.find(f=>f.geomType==='PLANE' && f.sig.n[2]>0.99)
    const healed=transact(project,'directEdit.create',{...target,name:'Heal',id:'heal',operation:'delete-face',patchFace:{name:top.name,sig:top.sig}})
    if(kind==='oblique') {
      checks.healed=(await rebuild(healed)).geometry.volume
      assert.ok(Math.abs(checks.healed-48000)<0.001)
    } else {
      const refused=await request('rebuild',healed.projectId,{document:healed})
      assert.ok(refused.errors.some(e=>e.featureId==='heal') && !refused.bodies.some(b=>b.geometry?.valid && !b.lastValid))
      checks.healRefused=true
    }
    for (const radius of [5,3]) {
      const id=kind+'-r'+radius
      const edited=transact(project,'directEdit.create',{name:id,id,operation:'change-radius',targetBodyId:before.bodyId,targetFace:{name:face.name,sig:face.sig},radius})
      const saved=JSON.stringify(prepareStudioV5Project(edited))
      const document=parseStudioV5Project(saved)
      await writeFile(resolve(folder,id+'.mcad'),saved)
      const body=await rebuild(document)
      checks[id]=verify(body,kind,radius)
      const result=await request('export-step',document.projectId,{document,bodyIds:[body.bodyId]})
      assert.deepEqual(result.errors,[])
      await writeFile(resolve(folder,id+'.step'),Buffer.from(await result.blob.arrayBuffer()))
      checks[id+'Readback']=verify(await rebuild(await imported(result.blob,id)),kind,radius)
    }
  }
  console.log(JSON.stringify(report))
} finally {
  await writeFile(resolve(folder,'step.json'),JSON.stringify(report,null,2))
  await kernel.dispose()
}
