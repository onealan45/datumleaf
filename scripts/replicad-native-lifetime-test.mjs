import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = resolve(root, 'src/static/vendor');
globalThis.require = createRequire(import.meta.url);
globalThis.__dirname = vendor;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const metadata = JSON.parse(await readFile(resolve(root, 'patches/replicad-native-lifetime.json'), 'utf8'));
const output = resolve(root, 'reports/representative-scale/replicad-native-lifetime.json');
const temporary = await mkdtemp(resolve(tmpdir(), 'datumleaf-native-lifetime-'));
const report = { schema: 'datumleaf.native-lifetime/v1', ok: false, beforeSha256: metadata.baseSha256, afterSha256: metadata.patchedSha256, oracle: 'Exact vertices, normals, triangles, edge polylines, group ranges and persistent BREP geometry; session display IDs are excluded.', cases: [], owners: {}, failurePaths: [] };
const nativeTrack = (oc, name, inspect = () => {}) => {
  const original = oc[name]; const instances = []; let deleted = 0;
  const track = (value) => {
    const release = value.delete.bind(value); let released = false;
    value.delete = () => { assert.equal(released, false, name + ' double delete'); released = true; deleted++; release(); };
    instances.push({ value, released: () => released }); inspect(value); return value;
  };
  oc[name] = new Proxy(original, { construct: (target, args) => track(Reflect.construct(target, args)), apply: (target, receiver, args) => track(Reflect.apply(target, receiver, args)) });
  return { counts: () => ({ constructed: instances.length, deleted }), restore: () => { oc[name] = original; for (const entry of instances) if (!entry.released()) entry.value.delete(); } };
};
const meshValue = (shape) => {
  const mesh = shape.mesh({ tolerance: 0.05, angularTolerance: 0.3 }); const edges = shape.meshEdges();
  return { vertices: mesh.vertices, normals: mesh.normals, triangles: mesh.triangles, faceGroups: mesh.faceGroups.map(({ start, count }) => ({ start, count })), edgeLines: edges.lines, edgeGroups: edges.edgeGroups.map(({ start, count }) => ({ start, count })) };
};
try {
  const installed = await readFile(resolve(root, metadata.module));
  assert.equal(digest(installed), metadata.patchedSha256);
  await mkdir(dirname(resolve(temporary, metadata.module)), { recursive: true });
  await writeFile(resolve(temporary, metadata.module), installed);
  execFileSync('git', ['apply', '--reverse', resolve(root, metadata.patch)], { cwd: temporary });
  const baseline = await readFile(resolve(temporary, metadata.module)); assert.equal(digest(baseline), metadata.baseSha256);
  await writeFile(resolve(temporary, 'baseline.mjs'), baseline);
  const rc = await import(pathToFileURL(resolve(vendor, 'replicad.module.js')).href);
  const before = await import(pathToFileURL(resolve(temporary, 'baseline.mjs')).href);
  const factory = await import(pathToFileURL(resolve(vendor, 'replicad-oc.module.js')).href);
  const oc = await factory.default({ locateFile: () => resolve(vendor, 'replicad_single.wasm') }); rc.setOC(oc); before.setOC(oc);
  const factories = [
    ['box', () => before.makeBox([0, 0, 0], [40, 30, 20])],
    ['hollow-cylinder', () => { const outer = before.makeCylinder(30, 80); const inner = before.makeCylinder(24, 80, [0, 0, 8]); try { return outer.cut(inner); } finally { outer.delete(); inner.delete(); } }],
    ['slotted-bored-block', () => {
      let shape = before.makeBox([0, 0, 0], [40, 40, 100]);
      for (const [start, end] of [[[16, 0, 0], [24, 8, 100]], [[32, 16, 0], [40, 24, 100]], [[16, 32, 0], [24, 40, 100]], [[0, 16, 0], [8, 24, 100]]]) { const tool = before.makeBox(start, end); const next = shape.cut(tool); shape.delete(); tool.delete(); shape = next; }
      const bore = before.makeCylinder(3.4, 100, [20, 20, 0]); try { return shape.cut(bore); } finally { shape.delete(); bore.delete(); }
    }],
  ];
  for (const [id, create] of factories) {
    const authored = create(); const brep = authored.serialize(); authored.delete();
    const source = before.deserializeShape(brep); const actualShape = rc.deserializeShape(brep);
    try {
      const expected = meshValue(source); const actual = meshValue(actualShape); assert.equal(digest(JSON.stringify(actual)), digest(JSON.stringify(expected)), id + ' mesh arrays changed');
      const analyzer = new oc.BRepCheck_Analyzer(actualShape.wrapped, true, false); try { assert(analyzer.IsValid_2()); } finally { analyzer.delete(); }
      report.cases.push({ id, triangles: actual.triangles.length / 3, edgeGroups: actual.edgeGroups.length, meshSha256: digest(JSON.stringify(actual)), equalArrays: true, brepValid: true });
    } finally { source.delete(); actualShape.delete(); }
  }
  for (const [label, module] of [['baseline', before], ['patched', rc]]) {
    const shape = module.makeBox([0, 0, 0], [10, 10, 10]); const tracker = nativeTrack(oc, 'BRepMesh_IncrementalMesh_2');
    try { for (let index = 0; index < 20; index++) shape.mesh(); report.owners[label] = tracker.counts(); assert.equal(report.owners[label].constructed, 20); assert.equal(report.owners[label].deleted, label === 'patched' ? 20 : 0); }
    finally { tracker.restore(); shape.delete(); }
  }
  const authored = rc.makeBox([0, 0, 0], [10, 10, 10]); const brep = authored.serialize(); authored.delete();
  const canonicalShape = before.deserializeShape(brep); const canonicalAfterRead = canonicalShape.serialize(); canonicalShape.delete();
  report.brepReadOwners = {};
  for (const [label, module] of [['baseline', before], ['patched', rc]]) {
    const tracker = nativeTrack(oc.BRepToolsWrapper, 'Read');
    try {
      for (let index = 0; index < 20; index++) { const shape = module.deserializeShape(brep); try { assert.equal(digest(shape.serialize()), digest(canonicalAfterRead)); } finally { shape.delete(); } }
      report.brepReadOwners[label] = tracker.counts(); assert.equal(report.brepReadOwners[label].constructed, 20); assert.equal(report.brepReadOwners[label].deleted, label === 'patched' ? 20 : 0);
    } finally { tracker.restore(); }
  }
  {
    const tracker = nativeTrack(oc.BRepToolsWrapper, 'Read'); const cast = oc.TopoDS.Solid_1;
    oc.TopoDS.Solid_1 = () => { throw new Error('injected-downcast-failure'); };
    try { assert.throws(() => rc.deserializeShape(brep), /injected-downcast-failure/); assert.deepEqual(tracker.counts(), { constructed: 1, deleted: 1 }); report.failurePaths.push({ operation: 'deserializeShape', rawOwners: tracker.counts(), exceptionPreserved: true }); }
    finally { oc.TopoDS.Solid_1 = cast; tracker.restore(); }
  }
  for (const operation of ['mesh', 'meshEdges']) {
    const shape = rc.makeBox([0, 0, 0], [10, 10, 10]); const locationTracker = nativeTrack(oc, 'TopLoc_Location_1');
    const triangulate = oc.BRep_Tool.Triangulation; const faceDelete = rc.Face.prototype.delete; let deletedFaces = 0;
    rc.Face.prototype.delete = function () { deletedFaces++; return faceDelete.call(this); };
    oc.BRep_Tool.Triangulation = () => { throw new Error('injected-triangulation-failure'); };
    try {
      assert.throws(() => shape[operation](), /injected-triangulation-failure/);
      const locations = locationTracker.counts(); assert.equal(locations.constructed, 1); assert.equal(locations.deleted, 1); assert.equal(deletedFaces, 6);
      report.failurePaths.push({ operation, locations, deletedFaces, exceptionPreserved: true });
    } finally { oc.BRep_Tool.Triangulation = triangulate; delete rc.Face.prototype.delete; locationTracker.restore(); shape.delete(); }
  }
  report.unmeshedEdgePointOwners = {};
  const pointOwner = oc.GCPnts_TangentialDeflection_2.prototype;
  let expectedLine;
  for (const [label, module] of [['baseline', before], ['patched', rc]]) {
    const edge = module.makeLine([0, 0, 0], [1, 2, 3]); const tracker = nativeTrack(pointOwner, 'Value');
    try {
      const mesh = edge.meshEdges(); expectedLine ||= mesh.lines; assert.deepEqual(mesh.lines, expectedLine);
      const counts = tracker.counts(); assert(counts.constructed >= 2); assert.equal(counts.deleted, label === 'patched' ? counts.constructed : 0); report.unmeshedEdgePointOwners[label] = counts;
    } finally { tracker.restore(); edge.delete(); }
  }
  {
    const edge = rc.makeLine([0, 0, 0], [1, 2, 3]); const tracker = nativeTrack(pointOwner, 'Value', (point) => { point.Transformed = () => { throw new Error('injected-edge-point-transform-failure'); }; });
    try { assert.throws(() => edge.meshEdges(), /injected-edge-point-transform-failure/); assert.deepEqual(tracker.counts(), { constructed: 1, deleted: 1 }); report.failurePaths.push({ operation: 'unmeshed-edge-point', rawOwners: tracker.counts(), exceptionPreserved: true }); }
    finally { tracker.restore(); edge.delete(); }
  }
  const replay = resolve(root, 'scripts/apply-replicad-native-lifetime.mjs');
  const applied = JSON.parse(execFileSync(process.execPath, [replay, '--apply', '--root', temporary], { encoding: 'utf8' })); assert.equal(applied.status, 'applied');
  const again = JSON.parse(execFileSync(process.execPath, [replay, '--apply', '--root', temporary], { encoding: 'utf8' })); assert.equal(again.status, 'already-applied');
  const corrupted = Buffer.concat([installed, Buffer.from('\n// unexpected input\n')]); await writeFile(resolve(temporary, metadata.module), corrupted);
  const rejected = spawnSync(process.execPath, [replay, '--apply', '--root', temporary], { encoding: 'utf8' }); assert.notEqual(rejected.status, 0); assert.deepEqual(await readFile(resolve(temporary, metadata.module)), corrupted);
  report.patchReplay = { applied: true, idempotent: true, unknownInputRejectedBeforeMutation: true }; report.ok = true;
} catch (error) { report.failure = String(error?.stack || error); throw error; }
finally { await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); await rm(temporary, { recursive: true, force: true }); console.log(JSON.stringify(report)); }
