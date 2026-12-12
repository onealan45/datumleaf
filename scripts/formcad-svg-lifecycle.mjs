import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--static', '--report', '--reference'].includes(process.argv[index]) && process.argv[index + 1]);
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
const staticDir = resolve(root, options.static || process.env.PARTMODE_STATIC_DIR || 'src/static');
const reportPath = resolve(root, options.report || 'reports/svg-lifecycle/report.json');
const gluePath = resolve(staticDir, 'vendor/replicad-oc.module.js');
const wasmPath = resolve(staticDir, 'vendor/replicad_single.wasm');
const hash = value => createHash('sha256').update(value).digest('hex');
const original = await readFile(resolve(staticDir, 'vendor/replicad.module.js'), 'utf8');
let source = original;
const replacements = [
  ['const deletetableRegistry = new globalThis.FinalizationRegistry(',
    'globalThis.__svgRegistryCounts = { registers: 0, unregisters: 0, finalizations: 0 };\nconst diagnosticNativeRegistry = new globalThis.FinalizationRegistry('],
  ['  (heldValue) => {\n    try {',
    '  (heldValue) => {\n    globalThis.__svgRegistryCounts.finalizations++;\n    try {'],
  ['class WrappingObj {',
    'const deletetableRegistry = { register(...args) { globalThis.__svgRegistryCounts.registers++; return diagnosticNativeRegistry.register(...args); }, unregister(...args) { const removed = diagnosticNativeRegistry.unregister(...args); if (removed) globalThis.__svgRegistryCounts.unregisters++; return removed; } };\nclass WrappingObj {'],
];
for (const [from, to] of replacements) {
  assert.equal(source.split(from).length - 1, 1, 'Ownership observer must replace exactly one expression');
  source = source.replace(from, to);
}
await mkdir(dirname(reportPath), { recursive: true });
const temporary = await mkdtemp(join(tmpdir(), 'datumleaf-svg-lifecycle-'));
const instrumented = resolve(temporary, 'replicad-svg.mjs');
await writeFile(instrumented, source);
const report = {
  schema: 'datumleaf.svg-lifecycle/v1', ok: false,
  verifier: { path: 'scripts/formcad-svg-lifecycle.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, node: process.version, glueSha256: hash(await readFile(gluePath)),
    wasmSha256: hash(await readFile(wasmPath)), replicadSha256: hash(original) },
  observer: { instrumentedReplicadSha256: hash(source), replacements: replacements.map(([from, to]) => ({ from, to, count: 1 })) },
  checks: {}, stages: [],
};
let rc, oc;
const drawings = {};
function record(stage) {
  const counts = { ...globalThis.__svgRegistryCounts };
  const value = { stage, ...counts, pending: counts.registers - counts.unregisters - counts.finalizations,
    heapUsed: process.memoryUsage().heapUsed, rssBytes: process.memoryUsage().rss, nativeCapacityBytes: oc.HEAPU8.length };
  report.stages.push(value);
  return value;
}
const factories = {
  rectangle: api => api.drawRectangle(10, 20),
  circle: api => api.drawCircle(5),
  ellipse: api => api.drawEllipse(9, 4),
  bezier: api => api.draw([0, 0]).lineTo([20, 0]).lineTo([20, 10]).cubicBezierCurveTo([0, 10], [16, 18], [4, 18]).close(),
};
try {
  globalThis.require = createRequire(import.meta.url);
  globalThis.__dirname = dirname(gluePath);
  const { default: factory } = await import(pathToFileURL(gluePath).href);
  oc = await factory({ locateFile: () => wasmPath });
  rc = await import(pathToFileURL(instrumented).href);
  rc.setOC(oc);
  let reference;
  if (options.reference) {
    const referencePath = resolve(root, options.reference);
    report.referenceReplicadSha256 = hash(await readFile(referencePath));
    reference = await import(pathToFileURL(referencePath).href);
    reference.setOC(oc);
  }
  for (const [name, make] of Object.entries(factories)) drawings[name] = make(rc);
  const baseline = record('before-serialization');
  for (const [name, drawing] of Object.entries(drawings)) {
    const expected = JSON.stringify(drawing.toSVGPaths());
    if (reference) {
      const originalDrawing = factories[name](reference);
      try { assert.equal(expected, JSON.stringify(originalDrawing.toSVGPaths()), name + ' original SVG geometry'); }
      finally { rc.disposeDrawing(originalDrawing); }
    }
    for (let index = 0; index < 250; index++) assert.equal(JSON.stringify(drawing.toSVGPaths()), expected, name + ' repeated SVG');
    const current = record(name + '-after-250');
    assert.equal(current.pending, baseline.pending, name + ' SVG temporaries must be released before yielding to garbage collection');
    report.checks[name] = { serializations: 251, svgSha256: hash(expected), temporaryOwnerGrowth: 0,
      nativeReferenceMatched: Boolean(reference) };
  }
  for (const [name, drawing] of Object.entries(drawings)) { rc.disposeDrawing(drawing); delete drawings[name]; }
  assert.equal(record('source-drawings-disposed').pending, 0);
  report.completedSerializations = 1004;
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error.stack }; }
finally {
  for (const drawing of Object.values(drawings)) rc?.disposeDrawing(drawing);
  await rm(temporary, { recursive: true, force: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), failure: report.failure?.message, report: reportPath }));
if (!report.ok) process.exitCode = 1;
