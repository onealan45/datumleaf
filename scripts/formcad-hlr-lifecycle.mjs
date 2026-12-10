import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--static', '--report', '--reference'].includes(process.argv[index]) && process.argv[index + 1]);
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
const staticDir = resolve(root, options.static || process.env.PARTMODE_STATIC_DIR || 'src/static');
const reportPath = resolve(root, options.report || 'reports/hlr-lifecycle/report.json');
const gluePath = resolve(staticDir, 'vendor/replicad-oc.module.js');
const wasmPath = resolve(staticDir, 'vendor/replicad_single.wasm');
const replicadPath = resolve(staticDir, 'vendor/replicad.module.js');
const hash = (value) => createHash('sha256').update(value).digest('hex');
await mkdir(dirname(reportPath), { recursive: true });
const report = {
  schema: 'datumleaf.hlr-lifecycle/v1', ok: false,
  verifier: { path: 'scripts/formcad-hlr-lifecycle.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, node: process.version,
    glueSha256: hash(await readFile(gluePath)), wasmSha256: hash(await readFile(wasmPath)),
    replicadSha256: hash(await readFile(replicadPath)) },
  checks: {}, failures: [],
};
globalThis.require = createRequire(import.meta.url);
globalThis.__dirname = dirname(gluePath);
const { default: factory } = await import(pathToFileURL(gluePath).href);
const oc = await factory({ locateFile: () => wasmPath });
const rc = await import(pathToFileURL(replicadPath).href);
rc.setOC(oc);
const edgeClasses = ['visible', 'hidden', 'regularVisible', 'regularHidden', 'tangentVisible', 'tangentHidden'];

async function check(name, action) {
  try { report.checks[name] = await action(); }
  catch (error) { report.failures.push({ check: name, message: String(error), stack: error.stack }); }
}

await check('native-extractor-releases-algorithm', () => {
  const algorithm = new oc.HLRBRep_Algo_1();
  let owner, extractor;
  try {
    owner = new oc.Handle_HLRBRep_Algo_2(algorithm);
    assert.equal(algorithm.GetRefCount(), 1);
    extractor = new oc.HLRBRep_HLRToShape(owner);
    const before = algorithm.GetRefCount();
    extractor.delete(); extractor = null;
    const after = algorithm.GetRefCount();
    report.nativeExtractor = { before, after };
    assert.equal(before, 2);
    assert.equal(after, 1, 'deleting the extractor must release its algorithm reference');
    return { before, after };
  } finally {
    extractor?.delete();
    if (owner) owner.delete();
    else algorithm.delete();
  }
});

const factories = {
  box: (api) => api.drawRectangle(10, 20).sketchOnPlane('XY').extrude(30),
  circle: (api) => api.drawCircle(5).sketchOnPlane('XY').extrude(12),
  'circle-front': (api) => api.drawCircle(5).sketchOnPlane('XY').extrude(12),
  ellipse: (api) => api.drawEllipse(9, 4).sketchOnPlane('XY').extrude(12),
  bezier: (api) => api.draw([0, 0]).lineTo([20, 0]).lineTo([20, 10])
    .cubicBezierCurveTo([0, 10], [16, 18], [4, 18]).close().sketchOnPlane('XY').extrude(5),
  bspline: (api) => api.drawPointsInterpolation([[0, 0], [5, -2], [12, 0], [15, 7], [7, 12], [-2, 6]], {}, { closeShape: true })
    .sketchOnPlane('XY').extrude(5),
};
const curveList = (value) => !value ? [] : value.curves || value.blueprints.flatMap(curveList);
const payload = (drawings) => Object.fromEntries(edgeClasses.map((key) => [key, {
  paths: drawings[key] ? drawings[key].toSVGPaths().flat(Infinity).filter(Boolean).sort() : [],
  viewBox: drawings[key]?.toSVGViewBox(0) || null,
}]));
let reference;
if (options.reference) {
  const referencePath = resolve(root, options.reference);
  reference = await import(pathToFileURL(referencePath).href);
  reference.setOC(oc);
  report.referenceReplicadSha256 = hash(await readFile(referencePath));
}
for (const [name, makeShape] of Object.entries(factories)) {
  await check(name, () => {
    const shape = makeShape(rc);
    const direction = name === 'circle-front' ? [0, 0, 1] : [-1, -1, -1];
    const camera = new rc.ProjectionCamera([0, 0, 0], direction);
    const holders = [], outputs = [];
    const disposed = new Set();
    const dispose = () => {
      for (const drawings of outputs) for (const drawing of Object.values(drawings)) rc.disposeDrawing(drawing, disposed);
    };
    let referenceShape, referenceCamera;
    try {
      const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false);
      try { assert.equal(analyzer.IsValid_2(), true, name + ' source shape'); }
      finally { analyzer.delete(); }
      const drawings = rc.drawProjectionWithEdgeClasses(shape, camera); outputs.push(drawings);
      const current = payload(drawings);
      const curves = new Set(Object.values(drawings).flatMap((drawing) => curveList(drawing?.innerShape)));
      const curveTypes = new Set();
      for (const curve of curves) {
        curveTypes.add(curve.geomType);
        const raw = curve.wrapped.get(), owner = new oc.Handle_Geom2d_Curve_2(raw);
        holders.push({ raw, owner });
        assert.equal(raw.GetRefCount(), 2, name + ' curve must have only its Drawing and test observer owners');
      }
      if (reference) {
        referenceShape = makeShape(reference);
        referenceCamera = new reference.ProjectionCamera([0, 0, 0], direction);
        const original = reference.drawProjectionWithEdgeClasses(referenceShape, referenceCamera); outputs.push(original);
        assert.deepEqual(current, payload(original), name + ' full native HLR paths changed');
      }
      dispose();
      for (const { raw } of holders) assert.equal(raw.GetRefCount(), 1, name + ' disposed curve retained a native owner');
      return { curveCount: curves.size, curveTypes: [...curveTypes].sort(), afterDisposeRefCount: 1,
        nativeReferenceMatched: Boolean(reference), pathSha256: hash(JSON.stringify(current)) };
    } finally {
      dispose();
      for (const { owner } of holders) owner.delete();
      referenceCamera?.delete(); referenceShape?.delete(); camera.delete(); shape.delete();
    }
  });
}
report.ok = report.failures.length === 0;
await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ok: report.ok, checks: report.checks, failures: report.failures.map(({ check, message }) => ({ check, message })), report: reportPath }));
if (!report.ok) process.exitCode = 1;
