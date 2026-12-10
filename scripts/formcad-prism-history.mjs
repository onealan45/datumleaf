import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioProfileFeatureHistory } from '../src/static/studio-profile-feature-history.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
globalThis.require = createRequire(import.meta.url); globalThis.__dirname = resolve(root, 'src/static/vendor');
const { default: initialize } = await import('../src/static/vendor/replicad-oc.module.js');
const rc = await import('../src/static/vendor/replicad.module.js');
const wasm = await WebAssembly.compile(await readFile(resolve(root, 'src/static/vendor/replicad_single.wasm')));
const oc = await initialize({ instantiateWasm(imports, receive) { const instance = new WebAssembly.Instance(wasm, imports); receive(instance, wasm); return instance.exports; } });
rc.setOC(oc); const history = createStudioProfileFeatureHistory(rc);
const reportPath = resolve(root, process.argv[2] || 'reports/prism-history/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const report = { schema: 'datumleaf.prism-history/v1', ok: false, checks: {} };
const resources = [], own = value => { resources.push(value); return value; };
const hash = value => createHash('sha256').update(value).digest('hex');
function wireFromEdges(edges, prefix) {
  const builder = new oc.BRepBuilderAPI_MakeWire_1(), sources = [];
  try {
    for (const [index, edge] of edges.entries()) {
      builder.Add_1(edge.wrapped); assert(builder.IsDone());
      const raw = builder.Edge();
      try { sources.push({ sketchId: prefix, entityId: 'edge-' + index, edge: own(rc.cast(raw)) }); }
      finally { raw.delete(); }
    }
    const raw = builder.Wire();
    try { return { wire: own(rc.cast(raw)), sources }; } finally { raw.delete(); }
  } finally { builder.delete(); }
}
function rectangle(points, prefix) {
  return wireFromEdges(points.map((point, index) => own(rc.makeLine(point, points[(index + 1) % points.length]))), prefix);
}
function check(label, face, sources, vector, expectedVolume, expectedFaces) {
  const outcome = history.extrudeWithHistory({ featureId: label, profileFace: face, profileEdges: sources, vector });
  try {
    const analyzer = new oc.BRepCheck_Analyzer(outcome.shape.wrapped, true, false);
    try { assert(analyzer.IsValid_2()); } finally { analyzer.delete(); }
    assert(Math.abs(rc.measureVolume(outcome.shape) - expectedVolume) < 1e-6);
    assert.deepEqual(outcome.diagnostics, []);
    const names = outcome.names.map(entry => entry.name).sort(); assert.equal(names.length, expectedFaces); assert.equal(new Set(names).size, expectedFaces);
    assert(history.exactNameEvidence(outcome).every(entry => entry.exactMatchCount === 1));
    const repeated = history.extrudeWithHistory({ featureId: label, profileFace: face, profileEdges: [...sources].reverse(), vector });
    try { assert.deepEqual(repeated.names.map(entry => entry.name).sort(), names); } finally { history.disposeOutcome(repeated); }
    const serialized = outcome.shape.serialize(), reopened = rc.deserializeShape(serialized);
    try { assert(Math.abs(rc.measureVolume(reopened) - expectedVolume) < 1e-6); } finally { reopened.delete(); }
    report.checks[label] = { volume: rc.measureVolume(outcome.shape), expectedVolume, exactNamedFaces: expectedFaces, sourceOrderIndependent: true, brepSha256: hash(serialized) };
  } finally { history.disposeOutcome(outcome); }
}
try {
  const points = [[0, 0, 0], [20, 0, 0], [20, 10, 0], [0, 10, 0]];
  const spline = wireFromEdges([own(rc.makeBezierCurve([points[0], [5, -4, 0], [15, -4, 0], points[1]])),
    ...points.slice(1).map((point, index) => own(rc.makeLine(point, points[(index + 2) % 4])))], 'spline');
  const face = own(rc.makeFace(spline.wire));
  // Cubic boundary integral -integral(y dx) is exactly 42 mm²; the rectangle is 200 mm².
  check('bezier', face, spline.sources, [0, 0, 8], (200 + 42) * 8, 6);
  check('reversed', face, spline.sources, [0, 0, -8], (200 + 42) * 8, 6);
  const outer = rectangle([[-20, -20, 0], [20, -20, 0], [20, 20, 0], [-20, 20, 0]], 'outer');
  const inner = rectangle([[-18, -18, 0], [-18, 18, 0], [18, 18, 0], [18, -18, 0]], 'inner');
  const tube = own(rc.makeFace(outer.wire, [inner.wire]));
  check('hollowTube', tube, [...outer.sources, ...inner.sources], [0, 0, 100], (40 * 40 - 36 * 36) * 100, 10);
  assert.throws(() => history.extrudeWithHistory({ featureId: 'zero', profileFace: face, vector: [0, 0, 0] }), /nonzero/);
  const incomplete = history.extrudeWithHistory({ featureId: 'missing', profileFace: face, profileEdges: spline.sources.slice(1), vector: [0, 0, 8] });
  try { assert(incomplete.diagnostics.some(entry => entry.code === 'PROFILE_HISTORY_UNNAMED_FACE')); }
  finally { history.disposeOutcome(incomplete); }
  const ambiguous = history.extrudeWithHistory({ featureId: 'ambiguous', profileFace: face, profileEdges: [...spline.sources, { ...spline.sources[0], entityId: 'false-source' }], vector: [0, 0, 8] });
  try { assert(ambiguous.diagnostics.some(entry => entry.severity === 'error')); }
  finally { history.disposeOutcome(ambiguous); }
  report.checks.refusals = { zeroVector: true, missingHistoryDiagnosed: true, competingSourceDiagnosed: true }; report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
finally { for (const resource of resources.reverse()) resource.delete(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify(report)); if (!report.ok) process.exitCode = 1;
