import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { buildFormcadSurface, formcadSurfaceGeometry, FORMCAD_SURFACE_SCHEMA, assertFormcadSurfaceFeature, measureSurfaceSeam } from '../src/static/formcad-surfaces.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
globalThis.require = createRequire(import.meta.url);
globalThis.__dirname = resolve(root, 'src/static/vendor');
const { default: initialize } = await import('../src/static/vendor/replicad-oc.module.js');
const rc = await import('../src/static/vendor/replicad.module.js');
const wasm = await WebAssembly.compile(await readFile(resolve(root, 'src/static/vendor/replicad_single.wasm')));
const oc = await initialize({ instantiateWasm(imports, receive) { const instance = new WebAssembly.Instance(wasm, imports); receive(instance, wasm); return instance.exports; } });
rc.setOC(oc);
const shapes = new Map();
const report = { schema: 'formcad.surfaces/v1', kernel: 'bundled OCCT WASM', ok: false, results: {}, rejected: [] };
const section = (profile, z = 0) => ({ profile, origin: [0,0,z], normal: [0,0,1], xDirection: [1,0,0] });
const rect = { kind: 'rectangle', width: 100, height: 60 };
const circle = { kind: 'circle', radius: 10 };
function make(id, operation, definition) {
  const feature = { id, type: 'surface', operation, surface: { schema: FORMCAD_SURFACE_SCHEMA, ...definition }, resultPolicy: { kind: ['thicken','solidify'].includes(operation) ? 'new-body' : 'surface' } };
  const shape = buildFormcadSurface(rc, feature, { getSource: (sourceId) => ({ shape: shapes.get(sourceId), body: { kind: 'surface' } }) });
  shapes.set(id,shape);
  const geometry = ['thicken','solidify'].includes(operation)
    ? { kind: 'solid', volume: rc.measureVolume(shape), surfaceArea: rc.measureArea(shape), brepValid: (() => { const check = new oc.BRepCheck_Analyzer(shape.wrapped,true,false); try { return check.IsValid_2(); } finally { check.delete(); } })() }
    : formcadSurfaceGeometry(rc,shape);
  report.results[id] = geometry;
  return {shape,geometry};
}
const near = (actual,expected,tolerance=1e-6) => assert(Math.abs(actual-expected)<tolerance, `${actual} differs from independent analytic value ${expected}.`);
function boundsOf(shape) {
  const box = shape.boundingBox;
  try { return box.bounds; } finally { box.delete(); }
}
function assertThickness(id, shape, zMin, zMax) {
  const bounds = boundsOf(shape);
  near(bounds[0][2], zMin); near(bounds[1][2], zMax);
  near(bounds[1][2] - bounds[0][2], 2);
  report.results[id].bounds = bounds;
  report.results[id].measuredThicknessMm = bounds[1][2] - bounds[0][2];
}
try {
  const plane = make('plane','plane',{section:section(rect)});
  assert.equal(plane.geometry.valid,true); assert.equal(plane.geometry.volume,null); assert.equal(plane.geometry.solidCount,0); near(plane.geometry.surfaceArea,6000);
  assert.equal(plane.geometry.closed,false); assert.equal(plane.geometry.edgeCount,4);
  for (const continuity of ['G1','G2']) {
    const points=[[50,-30,0],[90,-30,0],[90,30,0],[50,30,0]];
    const adjoining=make(continuity,'boundary',{continuity,points,sourceBodyIds:['plane'],tolerance:1e-5});
    const seams=measureSurfaceSeam(rc,plane.shape,adjoining.shape,points[0],points[3]);
    assert.equal(seams.length,9);
    for(const sample of seams) assert(sample.distance<1e-5 && sample.normalAngle<1e-5 && sample.curvatureError<1e-5);
    report.results[continuity].samples=seams;
    near(make(continuity+'-join','sew',{sourceBodyIds:['plane',continuity],tolerance:1e-5}).geometry.surfaceArea,8400,0.001);
    const right=make(continuity+'-support','plane',{section:{...section(rect),origin:[140,0,15]}});
    const ends=[[50,-30,0],[90,-30,15],[90,30,15],[50,30,0]];
    const bridge=make(continuity+'-bridge','boundary',{continuity,blend:true,points:ends,sourceBodyIds:['plane',continuity+'-support'],tolerance:1e-5});
    const samples=[
      ...measureSurfaceSeam(rc,plane.shape,bridge.shape,ends[0],ends[3]),
      ...measureSurfaceSeam(rc,right.shape,bridge.shape,ends[1],ends[2]),
    ];
    assert(samples.every(s=>s.distance<1e-6 && s.normalAngle<1e-6));
    const maxError=Math.max(...samples.map(s=>s.curvatureError));
    if (continuity==='G2') assert(maxError<1e-6);
    else near(maxError,6*15/40**2,1e-6);
    report.results[continuity+'-bridge'].samples=samples;
    make(continuity+'-connected','sew',{sourceBodyIds:['plane',continuity+'-bridge',continuity+'-support'],tolerance:1e-5});
  }
  const boundary = make('boundary','boundary',{points:[[-50,-30,0],[50,-30,0],[50,30,0],[-50,30,0]],tolerance:1e-6});
  assert.equal(boundary.geometry.valid,true); near(boundary.geometry.surfaceArea,6000,1e-4);
  const spatialBoundary = make('spatial-boundary','boundary',{points:[[-20,-20,0],[20,-20,5],[20,20,0],[-20,20,5]],tolerance:1e-5});
  assert.equal(spatialBoundary.geometry.valid,true); assert.equal(spatialBoundary.geometry.solidCount,0); assert.equal(spatialBoundary.geometry.edgeCount,4);
  assert(spatialBoundary.geometry.surfaceArea>1600 && spatialBoundary.geometry.surfaceArea<1700);
  const trimmed = make('trimmed','trim',{sourceBodyIds:['plane'],bounds:[0.25,0.75,0.25,0.75],tolerance:1e-7});
  near(trimmed.geometry.surfaceArea,1500); near(trimmed.geometry.bounds[1][0]-trimmed.geometry.bounds[0][0],50); near(trimmed.geometry.bounds[1][1]-trimmed.geometry.bounds[0][1],30);
  const extended = make('extended','extend',{sourceBodyIds:['plane'],bounds:[-0.25,1.25,-0.25,1.25],tolerance:1e-7});
  near(extended.geometry.surfaceArea,13500); near(extended.geometry.bounds[1][0]-extended.geometry.bounds[0][0],150); near(extended.geometry.bounds[1][1]-extended.geometry.bounds[0][1],90);
  const outer = [[0.1,0.1],[0.9,0.1],[0.9,0.7],[0.7,0.9],[0.1,0.9]];
  const opening = [[0.4,0.4],[0.6,0.4],[0.6,0.6],[0.4,0.6]];
  const perforated = make('perforated','trim',{sourceBodyIds:['plane'],contours:[outer,opening],tolerance:1e-7});
  near(perforated.geometry.surfaceArea,3480);
  const arcHole = [[0.44,0.5,0.5,0.4],[0.56,0.5,0.5,0.6]];
  const arcTrim=make('arc-trim','trim',{sourceBodyIds:['plane'],contours:[outer,arcHole],tolerance:1e-7});
  near(arcTrim.geometry.surfaceArea,3720-36*Math.PI,1e-4);
  const bezier=[[0.1,0.1],[0.9,0.1],[0.9,0.75],[0.1,0.75,0.7,0.95,0.3,0.95]];
  const curved=make('bezier-trim','trim',{sourceBodyIds:['plane'],contours:[bezier,arcHole],tolerance:1e-7});
  assert(curved.geometry.surfaceArea>3100 && curved.geometry.surfaceArea<3900);
  near(make('perforated-thick','thicken',{sourceBodyIds:['perforated'],thickness:2}).geometry.volume,6960);
  near(make('perforated-trim','trim',{sourceBodyIds:['perforated'],bounds:[0.25,0.75,0.25,0.75],tolerance:1e-7}).geometry.surfaceArea,720);
  near(make('perforated-extended','extend',{sourceBodyIds:['perforated'],bounds:[-0.125,1.125,-0.125,1.125],tolerance:1e-7}).geometry.surfaceArea,5760);
  const offset = make('offset','offset',{sourceBodyIds:['plane'],distance:2,tolerance:1e-6});
  near(offset.geometry.surfaceArea,6000); near(offset.geometry.centerOfArea[2],2);
  const thick = make('thick','thicken',{sourceBodyIds:['plane'],thickness:2});
  assert.equal(thick.geometry.brepValid,true); near(thick.geometry.volume,12000);
  assertThickness('thick',thick.shape,0,2);
  const thickNegative = make('thick-negative','thicken',{sourceBodyIds:['plane'],thickness:-2});
  near(thickNegative.geometry.volume,12000);
  assertThickness('thick-negative',thickNegative.shape,-2,0);
  const loft = make('loft','loft',{sections:[section(circle),section(circle,30)],ruled:true});
  assert.equal(loft.geometry.solidCount,0); assert.equal(loft.geometry.volume,null); near(loft.geometry.surfaceArea,2*Math.PI*10*30);
  const cylinderTrim = make('cylinder-trim','trim',{sourceBodyIds:['loft'],bounds:[0,0.5,0,1],tolerance:1e-7});
  near(cylinderTrim.geometry.surfaceArea,Math.PI*10*30);
  near(make('cylinder-contour','trim',{sourceBodyIds:['loft'],contours:[outer,opening],tolerance:1e-6}).geometry.surfaceArea,0.58*2*Math.PI*10*30,0.001);
  const cylinderExtend = make('cylinder-extend','extend',{sourceBodyIds:['loft'],bounds:[0,1,-0.5,1.5],tolerance:1e-7});
  near(cylinderExtend.geometry.surfaceArea,2*Math.PI*10*60);
  const curvedOffset = make('curved-offset','offset',{sourceBodyIds:['loft'],distance:2,tolerance:1e-6});
  near(curvedOffset.geometry.surfaceArea,2*Math.PI*12*30);
  const curvedThicken = make('curved-thicken','thicken',{sourceBodyIds:['loft'],thickness:2});
  near(curvedThicken.geometry.volume,Math.PI*(12**2-10**2)*30);
  const sweep = make('sweep','sweep',{profile:{kind:'circle',radius:4},path:[[0,0,0],[0,0,50]],xDirection:[1,0,0]});
  near(sweep.geometry.surfaceArea,2*Math.PI*4*50);
  make('lower-cap','plane',{section:section(circle)}); make('upper-cap','plane',{section:section(circle,30)});
  near(make('circular-boundary-trim','trim',{sourceBodyIds:['lower-cap'],bounds:[0.2,0.8,0.2,0.8],tolerance:1e-7}).geometry.surfaceArea,144);
  const sewn = make('sewn','sew',{sourceBodyIds:['loft','lower-cap','upper-cap'],tolerance:1e-6});
  assert.equal(sewn.geometry.closed,true); assert.equal(sewn.geometry.volume,null); assert.equal(sewn.geometry.solidCount,0);
  near(sewn.geometry.surfaceArea,2*Math.PI*10*30+2*Math.PI*10**2);
  const solid = make('solid','solidify',{sourceBodyIds:['sewn'],tolerance:1e-6});
  assert.equal(solid.geometry.brepValid,true); near(solid.geometry.volume,Math.PI*10**2*30);
  for (const [id,operation,data] of [
    ['open-solid','solidify',{sourceBodyIds:['plane'],tolerance:1e-6}],
    ['disconnected','sew',{sourceBodyIds:['lower-cap','upper-cap'],tolerance:1e-6}],
    ['zero-offset','offset',{sourceBodyIds:['plane'],distance:0,tolerance:1e-6}],
    ['zero-thickness','thicken',{sourceBodyIds:['plane'],thickness:0}],
    ['bad-path','sweep',{profile:circle,path:[[0,0,0],[0,0,0]],xDirection:[1,0,0]}],
    ['repeated-boundary','boundary',{points:[[0,0,0],[0,0,0],[1,1,0]],tolerance:1e-6}],
    ['crossed-boundary','boundary',{points:[[0,0,0],[10,10,0],[0,10,0],[10,0,0]],tolerance:1e-6}],
    ['trim-outside','trim',{sourceBodyIds:['plane'],bounds:[-0.1,0.5,0,1],tolerance:1e-7}],
    ['extend-shrinks','extend',{sourceBodyIds:['plane'],bounds:[0.2,0.8,0,1],tolerance:1e-7}],
    ['unchanged-trim','trim',{sourceBodyIds:['plane'],bounds:[0,1,0,1],tolerance:1e-7}],
    ['cylinder-overlap','extend',{sourceBodyIds:['loft'],bounds:[-0.5,1.5,0,1],tolerance:1e-7}],
    ['self-crossing','trim',{sourceBodyIds:['plane'],contours:[[[0.1,0.1],[0.5,0.8],[0.1,0.8],[0.8,0.1]]],tolerance:1e-7}],
    ['outside-hole','trim',{sourceBodyIds:['plane'],contours:[opening,outer],tolerance:1e-7}],
  ]) {
    assert.throws(()=>make(id,operation,data)); report.rejected.push(id);
  }
  assert.throws(()=>assertFormcadSurfaceFeature({type:'surface',operation:'trim',surface:{schema:FORMCAD_SURFACE_SCHEMA},resultPolicy:{kind:'surface'}}));
  report.rejected.push('trim-without-source-or-bounds');
  assert.equal(shapes.get('plane').constructor.name,'Face');
  near(rc.measureArea(shapes.get('plane')),6000);
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  process.exitCode = 1;
} finally {
  for (const shape of shapes.values()) shape.delete();
  const folder=resolve(process.argv[2] || resolve(root,'artifacts'));
  await mkdir(folder,{recursive:true});
  await writeFile(resolve(folder,'formcad-surfaces.json'),JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report,null,2));
