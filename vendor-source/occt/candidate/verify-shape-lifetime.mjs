import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  if (!['--module', '--wasm', '--report'].includes(key) || !process.argv[index + 1] || options[key]) {
    throw new Error('Usage: node verify-shape-lifetime.mjs --module PATH --wasm PATH --report PATH');
  }
  options[key] = resolve(process.argv[index + 1]);
}
assert(options['--module'] && options['--wasm'] && options['--report']);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const classes = ['TopoDS_CompSolid', 'TopoDS_Compound', 'TopoDS_Edge', 'TopoDS_Face',
  'TopoDS_Shape', 'TopoDS_Shell', 'TopoDS_Solid', 'TopoDS_Vertex', 'TopoDS_Wire'];
const report = { schema: 'datumleaf.owned-shape-lifetime/v1', ok: false,
  environment: { node: process.version, platform: process.platform, arch: process.arch },
  policy: { warmupIterations: 64, measuredIterations: 2000, maximumHeapGrowthBytes: 8 * 1024 ** 2,
    operation: 'Create a distinct exact box, use all nine TopoDS value types, delete original/clone handles and retain a separate partner.',
    scope: 'Native ownership regression. No JavaScript Nullify patch; no T16 performance claim.' },
  checks: { classes: Object.fromEntries(classes.map((name) => [name, { aliasLifetimes: 0, retainedPartners: 0 }])) },
  samples: [], failures: [] };
let oc;
let validChecks = 0, volumeChecks = 0, brepChecks = 0;
function dispose(value) { if (value && !value.isDeleted()) value.delete(); }
function verifyValid(shape) {
  const analyzer = new oc.BRepCheck_Analyzer(shape, true, false);
  try { assert.equal(analyzer.IsValid_2(), true, 'An owned exact box became invalid'); validChecks++; }
  finally { analyzer.delete(); }
}
function verifyVolume(shape, expected) {
  const props = new oc.GProp_GProps_1();
  try {
    oc.BRepGProp.VolumeProperties_1(shape, props, true, false, false);
    assert(Math.abs(props.Mass() - expected) < 1e-9, `Box volume ${props.Mass()} differs from ${expected}`);
    volumeChecks++;
  } finally { props.delete(); }
}
function firstChild(shape, type, cast) {
  const explorer = new oc.TopExp_Explorer_2(shape, type, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  let raw, typed;
  try {
    assert(explorer.More(), `Missing child ${cast}`);
    raw = explorer.Current(); typed = oc.TopoDS[cast](raw);
    assert(typed.IsPartner(raw), 'Typed return lost its underlying shape');
    assert.equal(typed.isAliasOf(raw), false, 'The cast must return a separately owned native value');
    raw.delete(); raw = null;
    assert.equal(typed.IsNull(), false, 'Deleting the source wrapper invalidated the returned copy');
    return typed;
  } catch (error) { dispose(typed); throw error; }
  finally { dispose(raw); explorer.delete(); }
}
function exerciseAliases(name, shape) {
  let alias, partner;
  try {
    const type = shape.ShapeType().value;
    alias = shape.clone();
    assert(shape.isAliasOf(alias), name + ': clone must share the Embind owner count');
    partner = shape.Oriented(shape.Orientation_1());
    assert(shape.IsPartner(partner));
    assert.equal(shape.isAliasOf(partner), false, name + ': partner must own a distinct C++ value');
    shape.delete();
    assert.equal(alias.IsNull(), false, name + ': first delete released a still-live clone');
    assert.equal(alias.ShapeType().value, type);
    assert(alias.IsSame(partner));
    alias.delete(); alias = null;
    assert.equal(partner.IsNull(), false, name + ': last Embind delete released an independent partner');
    assert.equal(partner.ShapeType().value, type);
    report.checks.classes[name].aliasLifetimes++;
    report.checks.classes[name].retainedPartners++;
  } finally { dispose(alias); dispose(partner); dispose(shape); }
}
function iteration(index) {
  const dx = 10 + index / 1000;
  const builder = new oc.BRepPrimAPI_MakeBox_2(dx, 10, 10);
  const topology = new oc.TopoDS_Builder();
  const targets = [];
  let retained;
  try {
    retained = builder.Solid();
    // MakeBox.Shell() mutates the builder's current result to a shell, while
    // Solid() creates a new solid on each call. Explore the fixed result instead.
    targets.push(['TopoDS_Shape', builder.Shape()], ['TopoDS_Solid', oc.TopoDS.Solid_1(retained)],
      ['TopoDS_Shell', firstChild(retained, oc.TopAbs_ShapeEnum.TopAbs_SHELL, 'Shell_1')],
      ['TopoDS_Face', firstChild(retained, oc.TopAbs_ShapeEnum.TopAbs_FACE, 'Face_1')]);
    targets.push(['TopoDS_Wire', firstChild(retained, oc.TopAbs_ShapeEnum.TopAbs_WIRE, 'Wire_1')],
      ['TopoDS_Edge', firstChild(retained, oc.TopAbs_ShapeEnum.TopAbs_EDGE, 'Edge_1')],
      ['TopoDS_Vertex', firstChild(retained, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, 'Vertex_1')]);
    for (const [name, make] of [['TopoDS_Compound', 'MakeCompound'], ['TopoDS_CompSolid', 'MakeCompSolid']]) {
      const container = new oc[name]();
      targets.push([name, container]); topology[make](container); topology.Add(container, retained);
      assert.equal(container.NbChildren(), 1);
    }
    verifyValid(retained);
    // Validation and adding a shape to a container can set native shape flags.
    // Capture after those explicit operations, then compare cleanup alone.
    const before = index % 250 === 0 ? digest(oc.BRepToolsWrapper.Write(retained)) : null;
    for (const [name, target] of targets) exerciseAliases(name, target);
    // The original builder remains usable after every returned copy is deleted.
    report.currentStage = 'read builder after returned-copy deletion';
    const again = builder.Shape();
    try { assert(again.IsSame(retained)); } finally { again.delete(); }
    report.currentStage = 'delete original builder';
    builder.delete();
    // This separate C++ value must outlive the builder and every temporary.
    report.currentStage = 'validate retained exact solid';
    verifyValid(retained);
    if (before) {
      report.currentStage = 'check retained BRep and analytic volume';
      assert.equal(digest(oc.BRepToolsWrapper.Write(retained)), before, 'Owner cleanup changed the retained BRep');
      verifyVolume(retained, dx * 100); brepChecks++;
    }
  } finally {
    for (const [, target] of targets) dispose(target);
    dispose(retained); dispose(builder); topology.delete();
  }
}
function verifyHlrOwner() {
  const algorithm = new oc.HLRBRep_Algo_1();
  let handle, extractor, alias, partner;
  const steps = [];
  const count = (stage, expected) => {
    const actual = algorithm.GetRefCount(); steps.push({ stage, refCount: actual });
    assert.equal(actual, expected, 'Unexpected HLR owner count after ' + stage);
  };
  report.checks.hlrOwner = { steps, ok: false };
  try {
    count('raw constructor', 0);
    handle = new oc.Handle_HLRBRep_Algo_2(algorithm); count('owning handle', 1);
    extractor = new oc.HLRBRep_HLRToShape(handle); count('extractor', 2);
    alias = extractor.clone(); count('extractor clone', 2);
    extractor.delete(); extractor = null; count('first extractor handle deleted', 2);
    alias.delete(); alias = null; count('last extractor handle deleted', 1);
    partner = new oc.Handle_HLRBRep_Algo_3(handle); count('independent retained handle', 2);
    handle.delete(); handle = null; count('original handle deleted', 1);
    report.checks.hlrOwner.ok = true;
  } finally {
    dispose(alias); dispose(extractor); dispose(handle); dispose(partner);
    // The final native handle owns destruction. Never delete/read algorithm
    // after that handle has released it; its raw JS wrapper is non-owning here.
  }
}
try {
  report.verifier = { path: 'vendor-source/occt/candidate/verify-shape-lifetime.mjs',
    sha256: digest(await readFile(fileURLToPath(import.meta.url))) };
  report.moduleSha256 = digest(await readFile(options['--module']));
  report.wasmSha256 = digest(await readFile(options['--wasm']));
  globalThis.require = createRequire(import.meta.url); globalThis.__dirname = dirname(options['--module']);
  const factory = await import(pathToFileURL(options['--module']).href);
  oc = await factory.default({ locateFile: () => options['--wasm'] });
  try { verifyHlrOwner(); } catch (error) { report.failures.push(String(error?.stack || error)); }
  for (const name of classes) { const empty = new oc[name](); assert(empty.IsNull()); empty.delete(); }
  for (let index = 0; index < report.policy.warmupIterations; index++) iteration(index);
  const baseline = oc.HEAPU8.buffer.byteLength;
  report.samples.push({ iteration: 0, wasmHeapBytes: baseline });
  const start = performance.now();
  for (let index = 1; index <= report.policy.measuredIterations; index++) {
    iteration(index + report.policy.warmupIterations);
    if (index % 250 === 0) report.samples.push({ iteration: index, wasmHeapBytes: oc.HEAPU8.buffer.byteLength });
  }
  report.elapsedMs = performance.now() - start;
  report.checks.validChecks = validChecks; report.checks.volumeChecks = volumeChecks;
  report.checks.inputBrepUnchangedChecks = brepChecks;
  report.checks.heapGrowthBytes = oc.HEAPU8.buffer.byteLength - baseline;
  const lifetimes = report.policy.warmupIterations + report.policy.measuredIterations;
  assert.equal(validChecks, lifetimes * 2);
  for (const value of Object.values(report.checks.classes)) assert.equal(value.aliasLifetimes, lifetimes);
  assert(report.checks.heapGrowthBytes <= report.policy.maximumHeapGrowthBytes,
    `Owned shape memory grew by ${report.checks.heapGrowthBytes} bytes after warmup; maximum ${report.policy.maximumHeapGrowthBytes}.`);
  report.ok = report.failures.length === 0;
} catch (error) { report.failures.push(String(error?.stack || error)); }
finally {
  await mkdir(dirname(options['--report']), { recursive: true });
  await writeFile(options['--report'], JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
  if (!report.ok) process.exitCode = 1;
}
