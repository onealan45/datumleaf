import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { deserialize } from 'node:v8';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../src/static/vendor/three.module.min.js';
import { createEdgeTemplate, createMergedEdgeBuffers } from '../src/static/formcad-render-batches.js';
import { studioV5MultiplyMatrices } from '../src/static/studio-v5-assembly.js';
import { baselineEdgeTemplate, baselineMergedEdgeGeometry } from '../tests/fixtures/render-edge-buffer-baseline.mjs';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--native', '--report'].includes(process.argv[index]) && process.argv[index + 1]);
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
const output = resolve(root, options.report || 'reports/render-allocation/edge-buffers.json');
await mkdir(dirname(output), { recursive: true });
const digest = value => createHash('sha256').update(value).digest('hex');
const bytes = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength);
const key = signature => JSON.stringify(signature || null);
const fixture = createRepresentativeScaleProject(100, 10000);
const report = { schema: 'datumleaf.render-edge-buffer-comparison/v1', ok: false, notReleaseEvidence: true,
  scope: 'Exact buffer equivalence for 100 real equipment definitions repeated 100 times; no 1000-definition, Windows, GPU, or full T16 performance claim.',
  definitions: 100, occurrences: 10000, node: process.version, platform: process.platform,
  fixtureSha256: digest(JSON.stringify(fixture.project)),
  verifier: { path: 'scripts/formcad-render-edge-buffers.mjs', sha256: digest(await readFile(fileURLToPath(import.meta.url))) },
  sources: await Promise.all(['src/static/studio.js', 'src/static/formcad-render-batches.js',
    'src/static/studio-kernel.worker.js', 'src/static/vendor/replicad_single.wasm',
    'tests/fixtures/representative-scale.mjs', 'tests/fixtures/render-edge-buffer-baseline.mjs']
    .map(async path => ({ path, sha256: digest(await readFile(resolve(root, path))) }))), checks: {} };
let kernel;
const templates = new Map();
try {
  let result;
  if (options.native) {
    const path = resolve(root, options.native), data = await readFile(path);
    const captured = deserialize(data);
    assert.equal(digest(JSON.stringify(captured.project)), report.fixtureSha256);
    result = captured.result;
    report.nativeInput = { path: options.native, bytes: data.length, sha256: digest(data), kind: 'previously captured native response' };
  } else {
    const { createHeadlessKernel } = await import('../.build/src/headless/kernel-host.js');
    kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') });
    await kernel.waitForKernel();
    const started = performance.now();
    result = await kernel.request({ kind: 'rebuild', requestId: 'render-buffer-comparison',
      projectId: fixture.project.projectId, revision: 1, document: fixture.project }, 300000);
    report.nativeInput = { kind: 'fresh production kernel response', elapsedMs: performance.now() - started };
    await kernel.dispose(); kernel = null;
  }
  assert.deepEqual(result.errors, []); assert.equal(result.bodies.length, 10000);
  const definitions = new Map(fixture.manifest.definitions.map(entry => [entry.partId, entry]));
  for (const body of result.bodies) {
    const expected = definitions.get(body.occurrenceInstance?.definition?.partId);
    assert(expected); assert.equal(body.geometry?.brepValid, true); assert.equal(body.geometry.solidCount, 1);
    assert.equal(body.error, null);
    assert(Math.abs(body.geometry.volume - expected.expectedVolumeMm3) <= Math.max(1e-5, expected.expectedVolumeMm3 * 1e-8));
    if (!body.mesh) continue;
    const before = baselineEdgeTemplate(THREE, body.mesh.edges);
    const after = createEdgeTemplate(THREE, body.mesh.edges);
    assert.deepEqual(after.entries, before.entries);
    assert(bytes(after.geometry.getAttribute('position').array).equals(bytes(before.geometry.getAttribute('position').array)));
    before.geometry.dispose();
    templates.set(body.sourceKey, { ...after, mesh: body.mesh });
  }
  assert.equal(templates.size, 100);
  report.checks.nativeGeometryAndTemplateBytes = { exactBodies: result.bodies.length, templates: templates.size,
    analyticVolumeChecks: result.bodies.length, templateVertexCount: [...templates.values()]
      .reduce((count, template) => count + template.geometry.getAttribute('position').count, 0) };

  const cadToScene = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
  const sceneToCad = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
  const lines = result.bodies.map((body, index) => {
    const template = templates.get(body.sourceKey);
    const cadMatrix = studioV5MultiplyMatrices(sceneToCad, studioV5MultiplyMatrices(body.renderTransform, cadToScene));
    return { geometry: template.geometry, matrix: new THREE.Matrix4().fromArray(cadMatrix), userData: {
      edgeEntries: template.entries, baseColor: index % 3 === 0 ? '#08a7c4' : 0x30475c,
      pickedSignatures: new Set(index % 7 === 0 && template.entries.length ? [key(template.entries[0].sig)] : []),
    } };
  });
  const expanded = result.bodies.reduce((totals, body) => {
    const template = templates.get(body.sourceKey);
    totals.faceEntries += template.mesh.topologyFaces.length;
    totals.edgeEntries += template.mesh.edges.length;
    totals.vertexEntries += template.mesh.topologyVertices.length;
    totals.edgeSegmentVertices += template.geometry.getAttribute('position').count;
    return totals;
  }, { faceEntries: 0, edgeEntries: 0, vertexEntries: 0, edgeSegmentVertices: 0 });
  report.expanded = expanded;

  const originalFloat32 = globalThis.Float32Array, allocations = [];
  const started = performance.now();
  let merged;
  globalThis.Float32Array = new Proxy(originalFloat32, { construct(target, args) {
    const array = Reflect.construct(target, args);
    allocations.push({ length: array.length, bytes: array.byteLength, numericLength: typeof args[0] === 'number' });
    return array;
  } });
  try { merged = createMergedEdgeBuffers(THREE, lines, key); }
  finally { globalThis.Float32Array = originalFloat32; }
  assert.equal(merged.vertexCount, expanded.edgeSegmentVertices);
  assert.equal(allocations.length, 2);
  assert(allocations.every(entry => entry.numericLength && entry.length === expanded.edgeSegmentVertices * 3));
  const actualBufferBytes = merged.positions.byteLength + merged.colors.byteLength;
  report.checks.exactAllocation = { allocations, elapsedMs: performance.now() - started,
    finalTypedBufferBytes: actualBufferBytes,
    eliminatedJsNumberPayloadLowerBoundBytes: expanded.edgeSegmentVertices * 3 * 2 * 8,
    note: 'The eliminated number storage is an arithmetic lower bound, not a measured old-process peak. JS array capacity and allocator overhead are excluded.' };

  // The original code is compared in bounded chunks to avoid recreating its
  // multi-gigabyte temporary arrays. Every occurrence and every byte still
  // participates in the comparison in its original order.
  let offset = 0, chunks = 0;
  for (let first = 0; first < lines.length; first += 100) {
    const previous = baselineMergedEdgeGeometry(THREE, lines.slice(first, first + 100), key);
    const positions = previous.getAttribute('position').array, colors = previous.getAttribute('color').array;
    assert.equal(positions.length, colors.length);
    assert(bytes(positions).equals(bytes(merged.positions.subarray(offset, offset + positions.length))), 'Position buffer differs at occurrence ' + first);
    assert(bytes(colors).equals(bytes(merged.colors.subarray(offset, offset + colors.length))), 'Color buffer differs at occurrence ' + first);
    offset += positions.length; chunks++; previous.dispose();
    globalThis.gc?.();
  }
  assert.equal(offset, merged.positions.length);
  report.checks.completeBufferBytes = { comparedChunks: chunks, comparedOccurrences: lines.length,
    positions: { bytes: merged.positions.byteLength, sha256: digest(bytes(merged.positions)) },
    colors: { bytes: merged.colors.byteLength, sha256: digest(bytes(merged.colors)) },
    oldFullPeakMemoryMeasured: false, allBytesEqual: true };
  report.ok = true;
} catch (error) {
  report.failure = String(error?.stack || error); process.exitCode = 1;
} finally {
  await kernel?.dispose();
  for (const template of templates.values()) template.geometry.dispose();
  report.maximumRss = process.resourceUsage().maxRSS * 1024;
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: output, expanded: report.expanded,
  allocations: report.checks.exactAllocation, maximumRss: report.maximumRss, failure: report.failure }));
