import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createStudioV5RuntimePartProject, studioV5RootPart } from '../src/static/studio-v5-runtime-document.js';
import { parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { createFlatPatternWithBendLines } from '../src/static/formcad-sheetmetal.js';

const blank = createStudioV5RuntimePartProject({ projectId: 'formcad-sheet-enclosure', name: '鈑金外罩 · 100×60', units: 'mm', parameters: [], features: [] });
const operations = [
  { kind: 'datum.create', input: { id: 'sheet-plane', name: '基板平面', datumKind: 'plane', definition: { mode: 'principal', origin: [0,0,0], normal: [0,0,1], xDirection: [1,0,0] } } },
  { kind: 'sketch.profile.create', input: { id: 'sheet-profile', name: '外罩底面輪廓', planeDatumId: 'sheet-plane', curveKind: 'polyline', points: [[0,0],[100,0],[100,60],[0,60]] } },
  { kind: 'sheetMetal.flange.create', input: { id: 'sheet-base', name: '基板 t1', bodyName: '折彎外罩', kind: 'base-flange', profileSketchId: 'sheet-profile', thickness: 1, bendRadius: 2, kFactor: 0.4 } },
  ...[0,1,2,3].map((cornerIndex) => ({ kind: 'sheetMetal.cornerRelief.create', input: { id: 'sheet-relief-' + cornerIndex, baseFeatureId: 'sheet-base', cornerIndex, style: 'rectangular' } })),
  ...[0,1,2,3].map((segmentIndex) => ({ kind: 'sheetMetal.flange.create', input: { id: 'sheet-edge-' + segmentIndex, name: '翻邊 ' + (segmentIndex+1), kind: 'edge-flange', baseFeatureId: 'sheet-base', segmentIndex, side: 'up', bendRadius: 2, kFactor: 0.4, flangeLength: 20 } })),
];
const apply = (project, label, commands) => applyCadTransaction(project, { transactionId: label, label, expectedRevision: 0, atomic: true, operations: commands }).project;
const folded = apply(blank, 'create-enclosure', operations);
const flat = apply(folded, 'create-flat', [{ kind: 'sheetMetal.flatPattern.create', input: { id: 'sheet-flat', name: '外罩展開', bodyName: '展開平板', baseFeatureId: 'sheet-base' } }]);
const reopened = parseStudioV5Project(JSON.stringify(flat));
const output = createFlatPatternWithBendLines(reopened, 'sheet-flat');
const allowance = Math.PI / 2 * (2 + 0.4);
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual-expected) < tolerance, `${actual} != ${expected}`);
assert.equal(output.bends.length, 4);
assert.equal(output.bendLines.length, 12);
near(output.plan.flatArea, 100*60 - 4*3*3 + (2*100 + 2*60 - 8*3) * (20 + allowance));
near(output.bends[0].centerLine.a[0], 3);
near(output.bends[0].centerLine.a[1], -allowance/2);
near(output.bends[0].centerLine.b[0], 97);
near(output.bends[0].centerLine.b[1], -allowance/2);
near(output.bends[1].centerLine.a[0], 100+allowance/2);
near(output.bends[1].effectiveLengthMm, 54);
assert.equal(output.dxf, createFlatPatternWithBendLines(reopened, 'sheet-flat').dxf, 'DXF must be deterministic');

// Independently read the exported group pairs; do not use the production parser
// as the sole oracle for layer membership or physical coordinates.
const lines = output.dxf.trimEnd().split('\n');
const entities = [];
let inEntities = false;
let entity = null;
for (let index=0; index<lines.length; index+=2) {
  const code = Number(lines[index]); const value = lines[index+1];
  if (code===2 && value==='ENTITIES') { inEntities=true; continue; }
  if (!inEntities) continue;
  if (code===0) {
    if (entity) entities.push(entity);
    if (value==='ENDSEC') { entity=null; break; }
    entity={type:value, groups:{}};
  } else if (entity) entity.groups[code]=value;
}
const centers=entities.filter((entry)=>entry.groups[8]==='FC-BEND-UP');
assert.equal(centers.length,4);
assert.equal(entities.filter((entry)=>entry.groups[8]==='FC-BEND-TANGENT').length,8);
assert.equal(centers[0].type,'LINE');
near(Number(centers[0].groups[10]),3);
near(Number(centers[0].groups[20]),-allowance/2);
near(Number(centers[0].groups[11]),97);

const kernel=await createHeadlessKernel();
try {
  await kernel.waitForKernel();
  const result=await kernel.request({kind:'rebuild',requestId:'sheet-flat-verify',projectId:reopened.projectId,revision:1,document:reopened,includeExactBrep:true},180000);
  assert.deepEqual(result.errors || [],[]);
  const part=studioV5RootPart(reopened);
  const flatBodyId=part.bodies.find((body)=>body.createdByFeatureId==='sheet-flat').id;
  for (const body of result.bodies) {
    assert.equal(body.geometry.brepValid,true);
    assert.equal(body.geometry.valid,true);
    assert.equal(body.lastValid,false);
  }
  const flatGeometry=result.bodies.find((body)=>body.bodyId===flatBodyId).geometry;
  near(flatGeometry.volume,output.plan.flatArea,1e-4);
  // The four straight 20 mm flange legs each start after one neutral-axis
  // bend allowance. Compare the exact solid bounds with that external oracle.
  const reach=20+allowance;
  const expectedBounds=[[-reach,-reach,0],[100+reach,60+reach,1]];
  for(let end=0;end<2;end++)for(let axis=0;axis<3;axis++)near(flatGeometry.bounds[end][axis],expectedBounds[end][axis]);
  const overallLengthsMm=flatGeometry.bounds[1].map((value,axis)=>value-flatGeometry.bounds[0][axis]);
  near(overallLengthsMm[0],100+2*reach);near(overallLengthsMm[1],60+2*reach);near(overallLengthsMm[2],1);
  const angleCases=[];
  const baseOnly=apply(blank,'angle-base',operations.slice(0,3));
  for(const [degrees,side] of [[1,'up'],[45,'up'],[120,'down'],[179,'up']]){
    const angled=apply(baseOnly,'angle-'+degrees,[{kind:'sheetMetal.flange.create',input:{id:'angle-edge',kind:'edge-flange',baseFeatureId:'sheet-base',segmentIndex:0,side,bendRadius:2,kFactor:0.4,flangeLength:20,bendAngleDegrees:degrees}}]);
    const angledFlat=apply(angled,'flat-'+degrees,[{kind:'sheetMetal.flatPattern.create',input:{id:'angle-flat',name:'角度展開',baseFeatureId:'sheet-base'}}]);
    const reopenedAngle=parseStudioV5Project(JSON.stringify(angledFlat));
    const angleResult=await kernel.request({kind:'rebuild',requestId:'angle-rebuild-'+degrees,projectId:reopenedAngle.projectId,revision:degrees+1,document:reopenedAngle,includeExactBrep:true},180000);
    assert.deepEqual(angleResult.errors||[],[]);assert.equal(angleResult.bodies.length,2);
    const anglePart=studioV5RootPart(reopenedAngle);
    const angleFlatId=anglePart.bodies.find(body=>body.createdByFeatureId==='angle-flat').id;
    const exactFold=angleResult.bodies.find(body=>body.bodyId!==angleFlatId).geometry;
    const exactFlat=angleResult.bodies.find(body=>body.bodyId===angleFlatId).geometry;
    for(const geometry of [exactFold,exactFlat]){assert.equal(geometry.valid,true);assert.equal(geometry.solidCount,1);}
    const theta=degrees*Math.PI/180;
    const expectedFolded=6000+100*(theta/2*(3**2-2**2)+20);
    const expectedFlat=6000+100*(20+theta*2.4);
    near(exactFold.volume,expectedFolded,1e-4);near(exactFlat.volume,expectedFlat,1e-4);
    const angleDxf=createFlatPatternWithBendLines(reopenedAngle,'angle-flat');
    assert.equal(angleDxf.bends[0].angleDegrees,degrees);near(angleDxf.bends[0].bendAllowanceMm,theta*2.4);
    const changed=apply(reopenedAngle,'edit-angle-'+degrees,[{kind:'sheetMetal.flange.update',input:{featureId:'angle-edge',patch:{bendAngleDegrees:60}}}]);
    const changedRecipe=studioV5RootPart(changed).features.find(feature=>feature.id==='angle-edge').extensions.sheetMetal;
    assert.equal(changedRecipe.bendAngleDegrees,60);near(changedRecipe.bendAllowance,Math.PI/3*2.4);
    const thicker=apply(reopenedAngle,'thicken-angle-'+degrees,[{kind:'sheetMetal.flange.update',input:{featureId:'sheet-base',patch:{thickness:2}}}]);
    const retained=studioV5RootPart(thicker).features.find(feature=>feature.id==='angle-edge').extensions.sheetMetal;
    assert.equal(retained.bendAngleDegrees,degrees);near(retained.bendAllowance,theta*2.8);
    angleCases.push({degrees,side,foldedVolumeMm3:exactFold.volume,flatVolumeMm3:exactFlat.volume,expectedFolded,expectedFlat,anglePreservedAfterThicknessChange:true});
  }
  for(const degrees of [0,180,Number.NaN]) assert.throws(()=>apply(baseOnly,'reject-angle',[{kind:'sheetMetal.flange.create',input:{id:'angle-reject',kind:'edge-flange',baseFeatureId:'sheet-base',segmentIndex:0,side:'up',flangeLength:20,bendAngleDegrees:degrees}}]));
  assert.throws(()=>apply(baseOnly,'reject-base-angle',[{kind:'sheetMetal.flange.update',input:{featureId:'sheet-base',patch:{bendAngleDegrees:45}}}]),/base flange has no bend angle/i);
  const report={schema:'formcad.sheet-metal-test/v1',status:'passed',bendAllowanceMm:allowance,flatAreaMm2:output.plan.flatArea,bends:output.bends,flatBoundsOracle:expectedBounds,overallLengthsMm,angleCases,exactBodies:result.bodies.map((body)=>({bodyId:body.bodyId,geometry:body.geometry})),checks:['four relieved 90-degree bends','neutral-axis center lines at half allowance','independent DXF group parser','analytic overall flat lengths from straight legs and neutral-axis allowances','canonical reopen','production OCCT folded and flat solids','1/45/120/179-degree folded and flat solids with analytic volume oracles','angle edits and base-thickness dependency','invalid angles rejected'],limitation:'Full straight base-edge flanges; chained and partial-width flanges and general imported-sheet unfolding remain unsupported.'};
  await mkdir('test-results',{recursive:true});
  await mkdir('examples',{recursive:true});
  await writeFile('test-results/formcad-sheetmetal.json',JSON.stringify(report,null,2)+'\n');
  await writeFile('examples/sheet-metal-enclosure.mcad',JSON.stringify(folded,null,2)+'\n');
  await writeFile('test-results/sheet-metal-flat.dxf',output.dxf);
  console.log(JSON.stringify({status:report.status,bendAllowanceMm:allowance,flatAreaMm2:report.flatAreaMm2,solidCount:result.bodies.length}));
} finally { await kernel.dispose(); }
