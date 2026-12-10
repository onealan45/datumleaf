import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--module', '--wasm', '--report'].includes(key) && process.argv[index + 1] && !options[key],
    'Usage: node verify-builder-lifetime.mjs --module PATH --wasm PATH --report PATH');
  options[key] = resolve(process.argv[index + 1]);
}
assert(options['--module'] && options['--wasm'] && options['--report']);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const classes = ['BRepFilletAPI_MakeFillet', 'BRepFilletAPI_MakeChamfer'];
const report = { schema: 'datumleaf.owned-builder-lifetime/v1', ok: false,
  verifier: { path: 'vendor-source/occt/candidate/verify-builder-lifetime.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))) },
  moduleSha256: digest(await readFile(options['--module'])), wasmSha256: digest(await readFile(options['--wasm'])),
  environment: { node: process.version, platform: process.platform, arch: process.arch },
  policy: { classes, warmupIterations: 64, measuredIterations: 2000, maximumHeapGrowthBytes: 8 * 1024 ** 2,
    operation: 'Construct the exact builder, add a 1 mm edge treatment, and release its owner.',
    scope: 'Native lifetime and retained exact-result regression. No T16 performance claim.' }, cases: [] };
const dispose = (object) => { if (object && !object.isDeleted()) object.delete(); };
globalThis.require = createRequire(import.meta.url); globalThis.__dirname = dirname(options['--module']);
const { default: factory } = await import(pathToFileURL(options['--module']).href);

async function verify(type) {
  // A distinct module gives each class its own fresh WASM allocator baseline.
  const oc = await factory({ locateFile: () => options['--wasm'] });
  const boxBuilder = new oc.BRepPrimAPI_MakeBox_2(10, 10, 10), source = boxBuilder.Shape();
  const explorer = new oc.TopExp_Explorer_2(source, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  let raw, edge, maker, alias, result;
  const evidence = { class: type, ok: false, samples: [], freshWasmAllocator: true };
  const analyze = (shape) => {
    const value = new oc.BRepCheck_Analyzer(shape, true, false);
    try { assert.equal(value.IsValid_2(), true); } finally { value.delete(); }
  };
  const volume = (shape, expected) => {
    const props = new oc.GProp_GProps_1();
    try {
      oc.BRepGProp.VolumeProperties_1(shape, props, true, false, false);
      const actual = props.Mass(); assert(Math.abs(actual - expected) < 1e-7, `Exact volume ${actual} differs from ${expected}`); return actual;
    } finally { props.delete(); }
  };
  try {
    assert(explorer.More()); raw = explorer.Current(); edge = oc.TopoDS.Edge_1(raw); raw.delete(); raw = null;
    const create = () => {
      const value = type.endsWith('MakeFillet')
        ? new oc.BRepFilletAPI_MakeFillet(source, oc.ChFi3d_FilletShape.ChFi3d_Rational)
        : new oc.BRepFilletAPI_MakeChamfer(source);
      value.Add_2(1, edge); assert.equal(value.NbContours(), 1); return value;
    };
    maker = create();
    const progress = new oc.Message_ProgressRange_1();
    try { maker.Build(progress); } finally { progress.delete(); }
    assert.equal(maker.IsDone(), true); result = maker.Shape(); analyze(result);
    const before = digest(oc.BRepToolsWrapper.Write(result));
    alias = maker.clone(); assert(maker.isAliasOf(alias)); maker.delete(); maker = null;
    assert.equal(alias.IsDone(), true); alias.delete(); alias = null;
    analyze(result); assert.equal(digest(oc.BRepToolsWrapper.Write(result)), before);
    const expected = type.endsWith('MakeFillet') ? 1000 - 10 * (1 - Math.PI / 4) : 995;
    evidence.retainedResult = { valid: true, brepUnchangedAfterLastOwner: true, clonePreserved: true,
      expectedVolumeMm3: expected, actualVolumeMm3: volume(result, expected) };
    result.delete(); result = null;
    for (let index = 0; index < report.policy.warmupIterations; index++) { const value = create(); value.delete(); }
    const baseline = oc.HEAPU8.buffer.byteLength; evidence.samples.push({ iteration: 0, wasmHeapBytes: baseline });
    const start = performance.now();
    for (let index = 1; index <= report.policy.measuredIterations; index++) {
      const value = create(); value.delete();
      if (index % 250 === 0) evidence.samples.push({ iteration: index, wasmHeapBytes: oc.HEAPU8.buffer.byteLength });
    }
    evidence.elapsedMs = performance.now() - start;
    evidence.heapGrowthBytes = oc.HEAPU8.buffer.byteLength - baseline;
    analyze(source); evidence.sourceVolumeMm3 = volume(source, 1000); evidence.sourceStillValid = true;
    assert(evidence.heapGrowthBytes <= report.policy.maximumHeapGrowthBytes,
      `${type} grew by ${evidence.heapGrowthBytes} bytes after warmup; maximum ${report.policy.maximumHeapGrowthBytes}.`);
    evidence.ok = true;
  } catch (error) { evidence.failure = String(error?.stack || error); }
  finally {
    for (const value of [alias, maker, result, raw, edge, explorer, source, boxBuilder]) dispose(value);
  }
  return evidence;
}
try {
  for (const type of classes) report.cases.push(await verify(type));
  report.ok = report.cases.length === classes.length && report.cases.every((entry) => entry.ok);
} catch (error) { report.failure = String(error?.stack || error); }
finally {
  await mkdir(dirname(options['--report']), { recursive: true });
  await writeFile(options['--report'], JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
  if (!report.ok) process.exitCode = 1;
}
