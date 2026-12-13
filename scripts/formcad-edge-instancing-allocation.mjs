import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { deserialize } from 'node:v8';
import * as THREE from '../src/static/vendor/three.module.min.js';
import { createEdgeTemplate, createMergedEdgeBuffers, createSharedEdgeBatches } from '../src/static/formcad-render-batches.js';
import { studioV5MultiplyMatrices } from '../src/static/studio-v5-assembly.js';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';

const script = fileURLToPath(import.meta.url);
const root = resolve(dirname(script), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--native', '--report', '--implementation'].includes(process.argv[index]) && process.argv[index + 1],
    'Usage: node scripts/formcad-edge-instancing-allocation.mjs --native PATH [--report PATH]');
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
assert(options.native, 'A captured { project, result } production-kernel response is required.');
const nativePath = resolve(root, options.native);
const digest = value => createHash('sha256').update(value).digest('hex');

function bufferPayload(objects) {
  const arrays = new Set();
  for (const object of objects) for (const attribute of Object.values(object.geometry.attributes)) {
    arrays.add(attribute.isInterleavedBufferAttribute ? attribute.data.array : attribute.array);
  }
  return { arrays: arrays.size, bytes: [...arrays].reduce((sum, array) => sum + array.byteLength, 0) };
}

async function measure(implementation) {
  assert(['baseline', 'instanced'].includes(implementation));
  const captured = deserialize(await readFile(nativePath));
  const { project, result } = captured;
  const definitionCount = project.metadata.definitionCount;
  const occurrenceCount = project.metadata.occurrenceCount;
  const expected = createRepresentativeScaleProject(definitionCount, occurrenceCount);
  assert.equal(digest(JSON.stringify(project)), digest(JSON.stringify(expected.project)), 'The captured project must be the unchanged rich representative fixture.');
  assert.deepEqual(result.errors, []);
  assert.equal(result.bodies.length, occurrenceCount);
  const definitions = new Map(expected.manifest.definitions.map(entry => [entry.partId, entry]));
  const templates = new Map();
  for (const body of result.bodies) {
    const definition = definitions.get(body.occurrenceInstance?.definition?.partId);
    assert(definition);
    assert.equal(body.error, null);
    assert.equal(body.geometry.brepValid, true);
    assert.equal(body.geometry.solidCount, 1);
    assert(Math.abs(body.geometry.volume - definition.expectedVolumeMm3)
      <= Math.max(1e-5, definition.expectedVolumeMm3 * 1e-8), 'Every exact occurrence must pass its analytic volume check.');
    if (body.mesh) templates.set(body.sourceKey, createEdgeTemplate(THREE, body.mesh.edges));
  }
  assert.equal(templates.size, definitionCount);
  const cadToScene = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
  const sceneToCad = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
  const lines = result.bodies.map((body, index) => {
    const template = templates.get(body.sourceKey);
    const matrix = studioV5MultiplyMatrices(sceneToCad, studioV5MultiplyMatrices(body.renderTransform, cadToScene));
    return { geometry: template.geometry, matrix: new THREE.Matrix4().fromArray(matrix), material: { clippingPlanes: [], clipIntersection: false },
      userData: { edgeEntries: template.entries, baseColor: index % 3 === 0 ? '#08a7c4' : 0x30475c, pickedSignatures: new Set() } };
  });
  const sourceHash = createHash('sha256');
  for (const template of templates.values()) {
    const points = template.geometry.getAttribute('position').array;
    sourceHash.update(Buffer.from(points.buffer, points.byteOffset, points.byteLength));
    sourceHash.update(JSON.stringify(template.entries));
  }
  for (const line of lines) sourceHash.update(JSON.stringify([line.matrix.elements, line.userData.baseColor]));
  globalThis.gc?.();
  const before = process.memoryUsage();
  const started = performance.now();
  let objects;
  let expandedBuffers;
  let shared;
  if (implementation === 'baseline') {
    expandedBuffers = createMergedEdgeBuffers(THREE, lines, value => JSON.stringify(value || null));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(expandedBuffers.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(expandedBuffers.colors, 3));
    objects = [{ geometry }];
  } else {
    shared = createSharedEdgeBatches(THREE, lines);
    assert.equal(shared.uniqueLines.length, 0);
    objects = shared.objects;
  }
  const elapsedMs = performance.now() - started;
  const after = process.memoryUsage();
  const payload = bufferPayload(objects);
  const representedVertices = implementation === 'baseline' ? expandedBuffers.vertexCount
    : objects.reduce((sum, object) => sum + object.geometry.getAttribute('position').count * object.geometry.instanceCount, 0);
  const expectedVertices = lines.reduce((sum, line) => sum + line.geometry.getAttribute('position').count, 0);
  assert.equal(representedVertices, expectedVertices);
  if (implementation === 'instanced') {
    const groups = new Map();
    for (const line of lines) {
      const group = groups.get(line.geometry) || [];
      group.push(line); groups.set(line.geometry, group);
    }
    assert.equal(objects.length, groups.size);
    let groupIndex = 0;
    for (const [geometry, occurrences] of groups) {
      const actual = objects[groupIndex++].geometry;
      assert.deepEqual(actual.getAttribute('position').array, geometry.getAttribute('position').array);
      assert.equal(actual.instanceCount, occurrences.length);
      const placements = actual.getAttribute('occurrenceMatrix0').data.array;
      const colors = actual.getAttribute('color').array;
      const color = new THREE.Color();
      for (let index = 0; index < occurrences.length; index++) {
        for (let component = 0; component < 16; component++) {
          assert.equal(placements[index * 16 + component], Math.fround(occurrences[index].matrix.elements[component]));
        }
        color.set(occurrences[index].userData.baseColor).toArray().forEach((component, channel) =>
          assert.equal(colors[index * 3 + channel], Math.fround(component)));
      }
    }
  }
  const measurement = { implementation, definitionCount, occurrenceCount, analyticVolumeChecks: occurrenceCount,
    sourceAndPlacementSha256: sourceHash.digest('hex'), representedVertices, createdRenderObjects: objects.length,
    elapsedMs, payload, memoryBefore: before, memoryAfter: after,
    rssIncreaseBytes: after.rss - before.rss, arrayBufferIncreaseBytes: after.arrayBuffers - before.arrayBuffers,
    maximumProcessRssBytes: process.resourceUsage().maxRSS * 1024 };
  for (const object of objects) { object.geometry.dispose(); object.material?.dispose(); }
  for (const template of templates.values()) template.geometry.dispose();
  return measurement;
}

if (options.implementation) {
  console.log(JSON.stringify(await measure(options.implementation)));
} else {
  const output = resolve(root, options.report || 'reports/edge-instancing/allocation.json');
  await mkdir(dirname(output), { recursive: true });
  const report = { schema: 'datumleaf.edge-instancing-allocation/v1', ok: false, notReleaseEvidence: true,
    scope: 'Measured old and new edge buffer construction in separate fresh Node processes using one unchanged rich production-kernel response. GPU rendering and full T16 require separate verification.',
    node: process.version, platform: process.platform,
    memoryMeasurement: 'Actual process RSS and ArrayBuffer bytes before and immediately after construction with outputs retained. The process high-water value includes loading and validation; neither measurement is GPU memory.',
    nativeInput: { path: options.native, sha256: digest(await readFile(nativePath)) },
    sources: await Promise.all(['src/static/formcad-render-batches.js', 'src/static/vendor/three.module.min.js',
      'src/static/vendor/three.core.min.js', 'tests/fixtures/representative-scale.mjs',
      'scripts/formcad-edge-instancing-allocation.mjs'].map(async path => ({ path, sha256: digest(await readFile(resolve(root, path))) }))) };
  try {
    for (const implementation of ['baseline', 'instanced']) {
      const { stdout } = await promisify(execFile)(process.execPath, ['--expose-gc', script, '--native', nativePath, '--implementation', implementation], { maxBuffer: 1024 * 1024 });
      report[implementation] = JSON.parse(stdout);
    }
    assert.equal(report.baseline.sourceAndPlacementSha256, report.instanced.sourceAndPlacementSha256);
    assert.equal(report.baseline.representedVertices, report.instanced.representedVertices);
    assert(report.instanced.payload.bytes < report.baseline.payload.bytes);
    report.payloadReductionBytes = report.baseline.payload.bytes - report.instanced.payload.bytes;
    report.payloadReductionFraction = report.payloadReductionBytes / report.baseline.payload.bytes;
    report.ok = true;
  } catch (error) { report.failure = String(error.stack || error); process.exitCode = 1; }
  finally { await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
  console.log(JSON.stringify({ ...report, sources: undefined, report: output }));
}
