import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  if (!['--module', '--wasm', '--report'].includes(key) || !process.argv[index + 1] || options[key]) throw new Error('Usage: node verify-analyzer-lifetime.mjs --module PATH --wasm PATH --report PATH');
  options[key] = resolve(process.argv[index + 1]);
}
assert(options['--module'] && options['--wasm'] && options['--report'], 'Module, WASM and report paths are required.');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 'datumleaf.analyzer-lifetime/v1', ok: false,
  environment: { node: process.version, platform: process.platform, arch: process.arch },
  policy: { warmupIterations: 64, measuredIterations: 2000, maximumHeapGrowthBytes: 8 * 1024 ** 2,
    operation: 'new BRepCheck_Analyzer(shape, true, false); IsValid_2(); delete()',
    scope: 'Native owner regression on fixed inputs. This is not T16 browser performance certification.' },
  checks: {}, samples: [] };
let oc, box, openSolid;
let validChecks = 0, invalidChecks = 0;
function analyze(shape, expected) {
  const analyzer = new oc.BRepCheck_Analyzer(shape, true, false);
  try { assert.equal(analyzer.IsValid_2(), expected, expected ? 'Box validity changed' : 'Open solid was accepted'); }
  finally { analyzer.delete(); }
  if (expected) validChecks++; else invalidChecks++;
}
try {
  report.moduleSha256 = digest(await readFile(options['--module'])); report.wasmSha256 = digest(await readFile(options['--wasm']));
  globalThis.require = createRequire(import.meta.url); globalThis.__dirname = dirname(options['--module']);
  const factory = await import(pathToFileURL(options['--module']).href);
  oc = await factory.default({ locateFile: () => options['--wasm'] });
  const boxBuilder = new oc.BRepPrimAPI_MakeBox_2(10, 10, 10);
  try { box = boxBuilder.Solid(); } finally { boxBuilder.delete(); }
  const builder = new oc.TopoDS_Builder(); const shell = new oc.TopoDS_Shell();
  const explorer = new oc.TopExp_Explorer_2(box, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  try {
    builder.MakeShell(shell); openSolid = new oc.TopoDS_Solid(); builder.MakeSolid(openSolid);
    let faces = 0;
    for (; explorer.More(); explorer.Next()) {
      const face = explorer.Current();
      try { if (faces++ < 5) builder.Add(shell, face); } finally { face.delete(); }
    }
    assert.equal(faces, 6); builder.Add(openSolid, shell);
  } finally { explorer.delete(); shell.delete(); builder.delete(); }
  analyze(box, true); analyze(openSolid, false);
  report.checks.validBox = true; report.checks.openSolidRejected = true;
  for (let index = 0; index < report.policy.warmupIterations; index++) analyze(box, true);
  const beforeBrep = oc.BRepToolsWrapper.Write(box);
  const baselineHeapBytes = oc.HEAP8.buffer.byteLength;
  const start = performance.now();
  report.samples.push({ iteration: 0, wasmHeapBytes: baselineHeapBytes });
  for (let index = 1; index <= report.policy.measuredIterations; index++) {
    analyze(box, true);
    if (index % 250 === 0) {
      analyze(openSolid, false);
      report.samples.push({ iteration: index, wasmHeapBytes: oc.HEAP8.buffer.byteLength });
    }
  }
  report.elapsedMs = performance.now() - start;
  report.checks.validChecks = validChecks; report.checks.invalidChecks = invalidChecks;
  report.checks.heapGrowthBytes = oc.HEAP8.buffer.byteLength - baselineHeapBytes;
  assert.equal(digest(oc.BRepToolsWrapper.Write(box)), digest(beforeBrep), 'Validity checks changed the input BRep');
  report.checks.inputBrepUnchanged = true;
  const volume = new oc.GProp_GProps_1();
  try { oc.BRepGProp.VolumeProperties_1(box, volume, true, false, false); report.checks.volumeMm3 = volume.Mass(); assert(Math.abs(volume.Mass() - 1000) < 1e-9); }
  finally { volume.delete(); }
  assert(report.checks.heapGrowthBytes <= report.policy.maximumHeapGrowthBytes, `Native Analyzer memory grew by ${report.checks.heapGrowthBytes} bytes after warmup; maximum ${report.policy.maximumHeapGrowthBytes}.`);
  report.ok = true;
} catch (error) { report.failure = String(error?.stack || error); process.exitCode = 1; }
finally {
  openSolid?.delete(); box?.delete();
  await mkdir(dirname(options['--report']), { recursive: true });
  await writeFile(options['--report'], JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
