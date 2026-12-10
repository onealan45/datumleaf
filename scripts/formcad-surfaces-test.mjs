import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { buildFormcadSurface, formcadSurfaceGeometry, FORMCAD_SURFACE_SCHEMA, assertFormcadSurfaceFeature } from '../src/static/formcad-surfaces.js';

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
  const curvedOffset = make('curved-offset','offset',{sourceBodyIds:['loft'],distance:2,tolerance:1e-6});
  near(curvedOffset.geometry.surfaceArea,2*Math.PI*12*30);
  const curvedThicken = make('curved-thicken','thicken',{sourceBodyIds:['loft'],thickness:2});
  near(curvedThicken.geometry.volume,Math.PI*(12**2-10**2)*30);
  const sweep = make('sweep','sweep',{profile:{kind:'circle',radius:4},path:[[0,0,0],[0,0,50]],xDirection:[1,0,0]});
  near(sweep.geometry.surfaceArea,2*Math.PI*4*50);
  make('lower-cap','plane',{section:section(circle)}); make('upper-cap','plane',{section:section(circle,30)});
  const sewn = make('sewn','sew',{sourceBodyIds:['loft','lower-cap','upper-cap'],tolerance:1e-6});
  assert.equal(sewn.geometry.closed,true); assert.equal(sewn.geometry.volume,null); assert.equal(sewn.geometry.solidCount,0);
  near(sewn.geometry.surfaceArea,2*Math.PI*10*30+2*Math.PI*10**2);
  const solid = make('solid','solidify',{sourceBodyIds:['sewn'],tolerance:1e-6});
  assert.equal(solid.geometry.brepValid,true); near(solid.geometry.volume,Math.PI*10**2*30);
  // Invalid inputs must produce an explicit error, not a placeholder or stale mesh.
  for (const [id,operation,data] of [
    ['open-solid','solidify',{sourceBodyIds:['plane'],tolerance:1e-6}],
    ['disconnected','sew',{sourceBodyIds:['lower-cap','upper-cap'],tolerance:1e-6}],
    ['zero-offset','offset',{sourceBodyIds:['plane'],distance:0,tolerance:1e-6}],
    ['zero-thickness','thicken',{sourceBodyIds:['plane'],thickness:0}],
    ['bad-path','sweep',{profile:circle,path:[[0,0,0],[0,0,0]],xDirection:[1,0,0]}],
  ]) {
    assert.throws(()=>make(id,operation,data)); report.rejected.push(id);
  }
  assert.throws(()=>assertFormcadSurfaceFeature({type:'surface',operation:'trim',surface:{schema:FORMCAD_SURFACE_SCHEMA},resultPolicy:{kind:'surface'}}));
  report.rejected.push('unsupported-trim');
  assert.equal(shapes.get('plane').constructor.name,'Face');
  near(rc.measureArea(shapes.get('plane')),6000); // dependent builders must not mutate sources
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
  process.exitCode = 1;
} finally {
  for (const shape of shapes.values()) shape.delete();
  await mkdir(resolve(root,'artifacts'),{recursive:true});
  await writeFile(resolve(root,'artifacts/formcad-surfaces.json'),JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report,null,2));
