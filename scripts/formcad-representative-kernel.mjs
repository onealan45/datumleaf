import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { cpus, totalmem, freemem } from 'node:os';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createRepresentativeScaleProject, REPRESENTATIVE_SCALE_CASES } from '../tests/fixtures/representative-scale.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  if (!['--case', '--report', '--memory-budget-mib'].includes(process.argv[index]) || !process.argv[index + 1]) throw new Error('Usage: node scripts/formcad-representative-kernel.mjs [--case equipment-10x100|equipment-100x1000|equipment-100x10000|equipment-1000x10000] [--report PATH] [--memory-budget-mib N]');
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
const entry = REPRESENTATIVE_SCALE_CASES.find((item) => item.id === (options.case || 'equipment-100x1000'));
assert(entry, 'Unknown representative fixture.');
const { project, manifest } = createRepresentativeScaleProject(entry.definitions, entry.occurrences);
const output = resolve(root, options.report || 'reports/representative-scale/' + entry.id + '-kernel.json');
await mkdir(dirname(output), { recursive: true });
const digest = (value) => createHash('sha256').update(value).digest('hex');
const memoryBudgetBytes = Number(options['memory-budget-mib'] ?? Math.floor(Math.min(3072, freemem() / 1024 ** 2 * 0.6))) * 1024 ** 2;
assert(Number.isFinite(memoryBudgetBytes) && memoryBudgetBytes >= 256 * 1024 ** 2);
const sourcePaths = ['src/static/studio-kernel.worker.js', 'src/static/studio-topo-naming.js', 'src/static/studio-pattern-feature-history.js', 'src/static/studio-imported-topology-registry.js', 'src/static/vendor/replicad.module.js', 'tests/fixtures/representative-scale.mjs'];
const sources = await Promise.all(sourcePaths.map(async (path) => ({ path, sha256: digest(await readFile(resolve(root, path))) })));
const report = { schema: 'datumleaf.representative-kernel/v1', ok: false, case: entry.id, node: process.version, platform: process.platform, hardware: { cpu: cpus()[0]?.model, logicalCpus: cpus().length, totalMemoryBytes: totalmem() }, sources, fixtureSha256: digest(JSON.stringify(project) + '\n'), wasmSha256: digest(await readFile(resolve(root, 'src/static/vendor/replicad_single.wasm'))), scope: 'Exact production worker geometry and analytic volumes. Does not measure browser interaction or satisfy full T16.', memory: { scope: 'Node process RSS includes the worker; heapUsed covers the main thread only. Sampled high-water, not absolute peak. Sampling starts after fixture generation.', budgetBytes: memoryBudgetBytes, budgetExceeded: false, samples: [] } };
const kernel = await createHeadlessKernel();
const started = performance.now();
let failBudget;
const budgetFailure = new Promise((_, reject) => { failBudget = reject; }); budgetFailure.catch(() => {});
const sample = () => { const memory = process.memoryUsage(); report.memory.samples.push({ elapsedMs: performance.now() - started, ...memory }); if (memory.rss > memoryBudgetBytes) { report.memory.budgetExceeded = true; failBudget(new Error('Representative kernel exceeded its ' + memoryBudgetBytes + '-byte process RSS budget.')); } };
const timer = setInterval(sample, 500);
sample();
try {
  await kernel.waitForKernel();
  report.kernelReadyMs = performance.now() - started;
  const buildStart = performance.now();
  const result = await Promise.race([kernel.request({ kind: 'rebuild', requestId: 'representative-exact', projectId: project.projectId, revision: 1, document: project }, 300000), budgetFailure]);
  report.rebuildMs = performance.now() - buildStart;
  if (result.diagnosticHeapGrowth) report.diagnosticHeapGrowth = result.diagnosticHeapGrowth;
  if (result.diagnosticLiveSamples) report.diagnosticLiveSamples = result.diagnosticLiveSamples;
  if (result.diagnosticNativeOwners) report.diagnosticNativeOwners = result.diagnosticNativeOwners;
  if (result.diagnosticRawOwners) report.diagnosticRawOwners = result.diagnosticRawOwners;
  assert.deepEqual(result.errors, []);
  assert.equal(result.bodies.length, entry.occurrences);
  const definitions = new Map(manifest.definitions.map((item) => [item.partId, item]));
  const unique = new Map();
  let faces = 0;
  for (const body of result.bodies) {
    const expected = definitions.get(body.occurrenceInstance?.definition?.partId);
    assert(expected); assert.equal(body.error, null); assert.equal(body.geometry.brepValid, true); assert.equal(body.geometry.solidCount, 1);
    assert(Math.abs(body.geometry.volume - expected.expectedVolumeMm3) <= Math.max(1e-5, expected.expectedVolumeMm3 * 1e-8), body.bodyId + ' analytic volume mismatch');
    faces += body.geometry.faceCount;
    if (!unique.has(expected.partId)) unique.set(expected.partId, { partId: expected.partId, family: expected.family, faces: body.geometry.faceCount, actualVolumeMm3: body.geometry.volume, expectedVolumeMm3: expected.expectedVolumeMm3 });
  }
  assert.equal(unique.size, entry.definitions);
  const meshes = result.bodies.filter((body) => body.mesh);
  assert.equal(meshes.length, entry.definitions);
  const semanticHash = createHash('sha256');
  for (const body of result.bodies) {
    semanticHash.update(JSON.stringify({ bodyId: body.bodyId, sourceKey: body.sourceKey, renderTransform: body.renderTransform, geometry: body.geometry, lastValid: body.lastValid }));
    if (!body.mesh) continue;
    const mesh = body.mesh;
    semanticHash.update(JSON.stringify({ faces: mesh.topologyFaces.map(({ name, sig, geomType }) => ({ name, sig, geomType })), planar: mesh.planarFaces.map(({ name, sig, outline }) => ({ name, sig, outline })), vertices: mesh.topologyVertices, counts: mesh.topologyCounts, diagnostics: mesh.topologyDiagnostics }));
    for (const field of ['vertices', 'normals', 'triangles']) if (mesh[field]) semanticHash.update(Buffer.from(mesh[field].buffer, mesh[field].byteOffset, mesh[field].byteLength));
    for (const edge of mesh.edges) { semanticHash.update(JSON.stringify({ name: edge.name, sig: edge.sig })); semanticHash.update(Buffer.from(edge.points.buffer, edge.points.byteOffset, edge.points.byteLength)); }
  }
  report.semanticOutputSha256 = semanticHash.digest('hex');
  report.kernelMemory = (await kernel.request({ kind: 'memory-stats', requestId: 'representative-memory', projectId: project.projectId, revision: 1 }, 10000)).memory;
  report.geometry = { exactBodies: result.bodies.length, sourceDefinitions: unique.size, occurrenceFaceCount: faces, uniqueSourceFaceCount: [...unique.values()].reduce((sum, item) => sum + item.faces, 0), sourceTriangles: meshes.reduce((sum, body) => sum + body.mesh.triangles.length / 3, 0), sourceMeshBytes: meshes.reduce((sum, body) => sum + ['vertices', 'normals', 'triangles'].reduce((bytes, field) => bytes + (body.mesh[field]?.byteLength || 0), 0), 0), analyticVolumeChecks: result.bodies.length, definitions: [...unique.values()] };
  report.ok = true;
} catch (error) { report.failure = String(error?.stack || error); throw error; }
finally { clearInterval(timer); sample(); await kernel.dispose(); report.totalMs = performance.now() - started; await writeFile(output, JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify({ ok: report.ok, case: entry.id, kernelReadyMs: report.kernelReadyMs, rebuildMs: report.rebuildMs, geometry: report.geometry && { ...report.geometry, definitions: undefined }, maximumSampledRssBytes: Math.max(...report.memory.samples.map((item) => item.rss)), output, failure: report.failure }, null, 2)); }
