// Prepare a saved display preview from the unchanged representative project.
// This records the expensive full exact build separately; it measures neither
// browser cold opening nor selected-part hydration and cannot pass T16.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { serialize } from 'node:v8';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';
import { canonicalStudioV5Project, studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { studioV5IdentityMatrix, studioV5MultiplyMatrices, studioV5TransformBounds } from '../src/static/studio-v5-assembly.js';
import { studioV5AppearanceMap } from '../src/static/studio-v5-inspection.js';
import { STUDIO_DISPLAY_PREVIEW_SCHEMA, STUDIO_DISPLAY_PREVIEW_LIMITS, studioDisplaySourceKey, encodeStudioProjectFile, decodeStudioProjectFile } from '../src/static/studio-project-file.js';
import { Color } from '../src/static/vendor/three.module.min.js';
import { fingerprintInputs } from './formcad-release-evidence.mjs';

const root = resolve(import.meta.dirname, '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--definitions', '--occurrences', '--output'].includes(key) && process.argv[index + 1],
    'Usage: node --expose-gc scripts/formcad-preview-scale-fixture.mjs [--definitions 1000] [--occurrences 10000] [--output NEW_DIRECTORY]');
  assert(!(key in options), 'Duplicate option: ' + key);
  options[key] = process.argv[index + 1];
}
const definitionCount = Number(options['--definitions'] ?? 1000);
const occurrenceCount = Number(options['--occurrences'] ?? 10000);
const output = resolve(root, options['--output'] || `reports/preview-scale/${definitionCount}x${occurrenceCount}-${new Date().toISOString().replaceAll(':', '-')}`);
await mkdir(output, { recursive: true });
assert.equal((await readdir(output)).length, 0, 'Use a new output directory; prior evidence must not be overwritten.');

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const bytesOf = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength);
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const sourceCommit = git(['rev-parse', 'HEAD']);
const dirtyInputs = git(['status', '--porcelain', '--untracked-files=normal', '--', 'src', 'scripts', 'tests', 'package.json', 'package-lock.json', 'tsconfig.json', 'LICENSE']);
const started = performance.now();
let stage = 'inputs', kernel = null;
const progress = [];
const report = {
  schema: 'datumleaf.preview-scale-fixture/v1', ok: false,
  purpose: 'Prepare a source-bound saved preview from a full production exact build; not a browser measurement or T16 pass.',
  formalReleaseEvidence: false, browserStarted: false,
  startedAt: new Date().toISOString(), sourceCommit, dirtyInputs,
  node: process.version, platform: process.platform, architecture: process.arch,
  hardware: { cpu: cpus()[0]?.model, logicalCpus: cpus().length, totalMemoryBytes: totalmem() },
  definitionCount, occurrenceCount, artifacts: {}, checks: [], errors: [],
  fullExactBuild: { completed: false, requestTimeoutMs: 900000, originalKernelGateTimeoutMs: 300000, originalGateChanged: false },
  memory: { scope: 'Process RSS includes the native worker; heapUsed is main-thread only. Samples are not an absolute peak. OS resourceUsage is also retained. No T16 budget or soak assessment is claimed.', samples: [] },
};
const sample = () => report.memory.samples.push({ elapsedMs: performance.now() - started, stage, ...process.memoryUsage() });
const enter = next => { stage = next; sample(); console.log(JSON.stringify({ stage, elapsedMs: performance.now() - started })); };
const timer = setInterval(sample, 500);
sample();

async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
async function artifact(name, contents) {
  const data = typeof contents === 'string' ? Buffer.from(contents) : contents;
  const sha256 = digest(data);
  await writeFile(resolve(output, name), data, { flag: 'wx' });
  assert.equal(await fileHash(resolve(output, name)), sha256, name + ': disk readback digest');
  return { path: name, bytes: data.byteLength, sha256 };
}
async function hostInputs() {
  return Promise.all(['kernel-host.js', 'kernel-thread.js', 'static-hooks.js'].map(async name => {
    const path = '.build/src/headless/' + name;
    const bytes = await readFile(resolve(root, path));
    return { path, bytes: bytes.length, sha256: digest(bytes) };
  }));
}
function closeNumbers(actual, expected, tolerance, name) {
  assert.equal(actual.length, expected.length, name + ' length');
  for (let index = 0; index < actual.length; index++) {
    assert(Number.isFinite(actual[index]) && Math.abs(actual[index] - expected[index]) <= tolerance,
      `${name}[${index}]: ${actual[index]} != ${expected[index]}`);
  }
}

// Independent envelopes of these five authored nominal families, in mm.
// Worker mesh.bounds includes tessellation padding and is not an exact oracle.
function analyticBounds(definition) {
  const p = definition.parameters;
  switch (definition.family) {
    case 'aluminum-extrusion': return [[-p.width / 2, -p.width / 2, 0], [p.width / 2, p.width / 2, p.length]];
    case 'linear-rail': return [[-p.width / 2, -p.length / 2, 0], [p.width / 2, p.length / 2, p.height]];
    case 'motor': return [[-p.width / 2, -p.width / 2, 0], [p.width / 2, p.width / 2, p.length + p.pilot_height + p.shaft_length]];
    case 'bearing': return [[-p.outer_dia / 2, -p.outer_dia / 2, 0], [p.outer_dia / 2, p.outer_dia / 2, p.width]];
    case 'hollow-chamber': return [[-p.flange_dia / 2, -p.flange_dia / 2, 0], [p.flange_dia / 2, p.flange_dia / 2, p.height]];
    default: throw new Error('No independent envelope oracle for ' + definition.family);
  }
}

// Read authored fixed placements directly, without asking the worker solver
// to certify its own occurrence count or returned placement matrices.
function authoredLeaves(project) {
  const assemblies = new Map(project.assemblyDefinitions.map(assembly => [assembly.id, assembly]));
  const leaves = new Map();
  function walk(id, matrix, path, ancestors) {
    assert(!ancestors.has(id), 'Fixture must not contain an assembly cycle.');
    const assembly = assemblies.get(id);
    assert(assembly, 'Missing assembly ' + id);
    assert.equal(assembly.mates.length, 0);
    assert.equal(assembly.occurrencePatterns.length, 0);
    const next = new Set([...ancestors, id]);
    for (const occurrence of assembly.occurrences) {
      assert(occurrence.fixed && occurrence.visible && !occurrence.suppressed);
      assert.equal(Object.keys(occurrence.parameterOverrides || {}).length, 0);
      const occurrencePath = [...path, occurrence.id];
      const transform = studioV5MultiplyMatrices(matrix, occurrence.baseTransform);
      if (occurrence.definition.kind === 'assembly') walk(occurrence.definition.assemblyId, transform, occurrencePath, next);
      else {
        const key = JSON.stringify(occurrencePath);
        assert(!leaves.has(key), 'Duplicate authored occurrence path');
        leaves.set(key, { partId: occurrence.definition.partId, occurrencePath, matrix: transform });
      }
    }
  }
  assert.equal(project.rootDocument.kind, 'assembly');
  walk(project.rootDocument.assemblyId, studioV5IdentityMatrix(), [], new Set());
  return leaves;
}

function appearanceResolver(project) {
  const appearances = studioV5AppearanceMap(project);
  const parts = new Map(project.partDefinitions.map(part => [part.id, part]));
  const materials = new Map(project.materials.map(material => [material.id, material]));
  const occurrences = new Map(project.assemblyDefinitions.flatMap(assembly => assembly.occurrences.map(occurrence => [occurrence.id, occurrence])));
  return body => {
    const part = parts.get(body.occurrenceInstance.definition.partId);
    const source = part.bodies.find(entry => entry.id === body.sourceBodyId);
    assert(source, 'Native source body must remain in the canonical part.');
    const occurrence = [...body.occurrenceInstance.occurrencePath].reverse().map(id => occurrences.get(id)).find(entry => entry?.appearanceOverrideId)
      || occurrences.get(body.occurrenceInstance.sourceOccurrenceId);
    const material = materials.get(source.materialId);
    const appearanceId = occurrence?.appearanceOverrideId || source.appearanceId || material?.appearanceId || part.defaultAppearanceId || project.metadata?.defaultAppearanceId;
    return new Color(appearances.get(appearanceId)?.baseColor || 0xa7b8c9).getHex();
  };
}

function nativePreview(result, project, manifest) {
  assert.equal(result.kind, 'rebuild-result');
  assert.equal(result.projectId, project.projectId);
  assert.equal(result.revision, 1);
  assert.equal(result.effectiveDocumentHash, studioV5CanonicalHash(project));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.bodies.length, occurrenceCount);
  const definitions = new Map(manifest.definitions.map(definition => [definition.partId, definition]));
  const leaves = authoredLeaves(project);
  assert.equal(leaves.size, occurrenceCount);
  const sourceRows = new Map(), previewTemplates = [], instanceRows = [], previewBodies = [];
  const bodyIds = new Set(), seenLeaves = new Set();
  const expectedPerDefinition = occurrenceCount / definitionCount;
  const sourceCounts = new Map(), color = appearanceResolver(project);
  const cadToScene = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
  const sceneToCad = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
  for (const body of result.bodies) {
    const partId = body.occurrenceInstance?.definition?.partId;
    const expected = definitions.get(partId);
    assert(expected, 'Every native body must map to an original fixture definition.');
    const leafKey = JSON.stringify(body.occurrenceInstance.occurrencePath);
    const leaf = leaves.get(leafKey);
    assert(leaf && leaf.partId === partId && !seenLeaves.has(leafKey), 'Exact occurrence membership must be one-to-one.');
    seenLeaves.add(leafKey);
    assert(!bodyIds.has(body.bodyId), 'Duplicate runtime body');
    bodyIds.add(body.bodyId);
    assert.equal(body.error, null); assert.equal(body.lastValid, false);
    assert.equal(body.visible, true); assert.equal(body.suppressed, false);
    assert.equal(body.geometry.valid, true); assert.equal(body.geometry.brepValid, true);
    assert.equal(body.geometry.solidCount, 1);
    assert(Number.isFinite(body.geometry.volume) && Math.abs(body.geometry.volume - expected.expectedVolumeMm3) <= Math.max(1e-5, expected.expectedVolumeMm3 * 1e-8), body.bodyId + ': analytic volume');
    const matrix = studioV5MultiplyMatrices(sceneToCad, studioV5MultiplyMatrices(body.renderTransform, cadToScene));
    closeNumbers(matrix, leaf.matrix, 1e-9, body.bodyId + ': authored placement');
    const expectedLocalBounds = analyticBounds(expected);
    const expectedWorldBounds = studioV5TransformBounds(expectedLocalBounds, leaf.matrix);
    closeNumbers(body.geometry.bounds.flat(), expectedWorldBounds.flat(), 1e-6, body.bodyId + ': analytic world bounds');
    const sourceKey = studioDisplaySourceKey(body);
    sourceCounts.set(partId, (sourceCounts.get(partId) || 0) + 1);
    if (body.mesh) {
      assert(!sourceRows.has(sourceKey), 'Only one actual mesh template per source is allowed.');
      const buffers = {};
      for (const field of ['vertices', 'normals', 'triangles']) {
        const array = body.mesh[field];
        assert(array instanceof (field === 'triangles' ? Uint32Array : Float32Array));
        buffers[field] = { type: array.constructor.name, elements: array.length, bytes: array.byteLength, sha256: digest(bytesOf(array)) };
      }
      sourceRows.set(sourceKey, { sourceKey, partId, sourceBodyId: body.sourceBodyId, family: expected.family,
        variant: expected.variant, geometrySignature: expected.geometrySignature, nativeMeshBodyId: body.bodyId,
        expectedVolumeMm3: expected.expectedVolumeMm3, expectedLocalBounds, nativeWorldGeometry: body.geometry,
        nativeMeshBoundsWithTessellationPadding: body.mesh.bounds, topologyCounts: body.mesh.topologyCounts,
        buffers, rawSource: 'native-response.v8: result.bodies entry identified by nativeMeshBodyId' });
      // Transferred worker arrays are already detached from the worker. Reuse
      // them once per source; never expand geometry for every occurrence.
      previewTemplates.push({ sourceKey, vertices: body.mesh.vertices, normals: body.mesh.normals, triangles: body.mesh.triangles });
    }
    const displayBody = { bodyId: body.bodyId, sourceKey, bodyName: body.bodyName, partId, sourceBodyId: body.sourceBodyId,
      occurrencePath: body.occurrenceInstance.occurrencePath, matrix, color: color(body), visible: true, suppressed: false };
    previewBodies.push(displayBody);
    instanceRows.push({ ...displayBody, family: expected.family, variant: expected.variant,
      nativeRenderTransform: body.renderTransform, expectedVolumeMm3: expected.expectedVolumeMm3,
      expectedLocalBounds, expectedWorldBounds, nativeGeometry: body.geometry, valid: true, analyticVolumeChecked: true, analyticBoundsChecked: true });
  }
  assert.equal(seenLeaves.size, leaves.size);
  assert.equal(sourceRows.size, definitionCount);
  assert.equal(sourceCounts.size, definitionCount);
  assert.equal(new Set([...sourceRows.values()].map(source => source.partId)).size, definitionCount);
  for (const count of sourceCounts.values()) assert.equal(count, expectedPerDefinition);
  for (const body of previewBodies) {
    const source = sourceRows.get(body.sourceKey);
    assert(source && source.partId === body.partId && source.sourceBodyId === body.sourceBodyId,
      'Every occurrence must reference the actual mesh for its own canonical source body.');
  }
  const decodedBytes = previewTemplates.reduce((sum, template) => sum + ['vertices', 'normals', 'triangles'].reduce((bytes, field) => bytes + template[field].byteLength, 0), 0);
  assert(decodedBytes <= STUDIO_DISPLAY_PREVIEW_LIMITS.decodedBytes, 'The original exact meshes must fit the unchanged production preview budget.');
  const preview = { schema: STUDIO_DISPLAY_PREVIEW_SCHEMA, coordinateSpace: 'cad-mm-column-major',
    documentHash: studioV5CanonicalHash(project), producer: 'Datumleaf display cache v1', authoritative: false,
    templates: previewTemplates, bodies: previewBodies };
  const sources = [...sourceRows.values()];
  const targets = manifest.families.flatMap(({ family }) => {
    const variants = manifest.definitions.filter(definition => definition.family === family);
    return [...new Map([variants[0], variants.at(-1)].map(definition => [definition.partId, definition])).values()]
      .map(definition => instanceRows.find(body => body.partId === definition.partId));
  });
  return { preview, sources, instances: instanceRows, targets, decodedBytes };
}

try {
  const initialInputs = await fingerprintInputs(root, true);
  const initialHost = await hostInputs();
  report.inputs = { algorithm: initialInputs.algorithm, digest: initialInputs.digest, fileCount: initialInputs.fileCount };
  report.verifier = initialInputs.files.find(entry => entry.path === 'scripts/formcad-preview-scale-fixture.mjs');
  report.hostInputs = initialHost;
  report.artifacts.inputs = await artifact('producer-inputs.json', json({ ...initialInputs, compiledHost: initialHost, sourceCommit, dirtyInputs }));
  const { project, manifest } = createRepresentativeScaleProject(definitionCount, occurrenceCount);
  report.canonicalDocumentHash = studioV5CanonicalHash(project);
  report.artifacts.canonical = await artifact('equipment-canonical.mcad', JSON.stringify(canonicalStudioV5Project(project)) + '\n');
  report.canonicalFileSha256 = report.artifacts.canonical.sha256;
  report.artifacts.fixtureManifest = await artifact('fixture-manifest.json', json(manifest));
  enter('full-exact-build');
  const readyStart = performance.now();
  kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') });
  await kernel.waitForKernel();
  report.kernelReadyMs = performance.now() - readyStart;
  const buildStart = performance.now();
  let lastProgressLog = buildStart;
  let result = await kernel.request({ kind: 'rebuild', requestId: 'preview-fixture-source', projectId: project.projectId, revision: 1, document: project }, report.fullExactBuild.requestTimeoutMs, message => {
    progress.push({ elapsedMs: performance.now() - started, ...message });
    if (performance.now() - lastProgressLog >= 30000) {
      lastProgressLog = performance.now();
      console.log(JSON.stringify({ stage, elapsedMs: performance.now() - started, progress: message }));
    }
  });
  report.fullExactBuildMs = performance.now() - buildStart;
  report.fullExactBuild = { ...report.fullExactBuild, completed: true, withinOriginal300sGate: report.fullExactBuildMs <= 300000 };
  report.kernelMemoryBeforeDispose = (await kernel.request({ kind: 'memory-stats', requestId: 'preview-fixture-memory', projectId: project.projectId, revision: 1 }, 10000)).memory;
  enter('dispose-full-worker');
  const disposeStart = performance.now();
  await kernel.dispose();
  await assert.rejects(kernel.request({ kind: 'memory-stats', requestId: 'closed-worker-control' }), /disposed/);
  kernel = null;
  report.workerDisposedBeforeEncoding = true;
  report.workerDisposeMs = performance.now() - disposeStart;
  enter('verify-and-capture-native');
  const verificationStart = performance.now();
  const prepared = nativePreview(result, project, manifest);
  report.fullExactBuild.geometryVerified = true;
  report.artifacts.nativeResponse = await artifact('native-response.v8', serialize({ schema: 'datumleaf.preview-native-source/v1', canonicalDocumentHash: report.canonicalDocumentHash, project, manifest, result }));
  result = null;
  report.artifacts.nativeSources = await artifact('native-source-manifest.json', json({ schema: 'datumleaf.preview-native-manifest/v1', canonicalDocumentHash: report.canonicalDocumentHash,
    fixture: report.artifacts.fixtureManifest, nativeResponse: report.artifacts.nativeResponse,
    volumeTolerance: { absoluteMm3: 1e-5, relative: 1e-8, rule: 'max(absolute, expectedVolume * relative)' },
    boundsToleranceMm: 1e-6, matrixTolerance: 1e-9, sources: prepared.sources, instances: prepared.instances }));
  report.artifacts.selectionTargets = await artifact('selection-targets.json', json({ schema: 'datumleaf.preview-selection-targets/v1', canonicalDocumentHash: report.canonicalDocumentHash,
    nativeSourceManifest: report.artifacts.nativeSources, selection: 'First and last distinct dimensional variant from each original family; first occurrence of each part.', targets: prepared.targets }));
  report.geometry = { exactBodies: occurrenceCount, analyticVolumeChecks: occurrenceCount, analyticBoundsChecks: occurrenceCount,
    authoredPlacementChecks: occurrenceCount, sourceDefinitions: prepared.sources.length,
    sourceTriangles: prepared.preview.templates.reduce((sum, template) => sum + template.triangles.length / 3, 0),
    decodedMeshBytes: prepared.decodedBytes, templates: prepared.preview.templates.length,
    familyCount: manifest.families.length, selectionTargets: prepared.targets.length };
  report.nativeVerificationMs = performance.now() - verificationStart;
  report.checks.push('Original canonical membership, all exact bodies, analytic volumes/bounds and authored placements match.', 'Every display template uses the actual transferred native buffers and source identity.');
  if (global.gc) global.gc();
  enter('production-preview-encode');
  const encodeStart = performance.now();
  const encoded = await encodeStudioProjectFile(project, { preview: prepared.preview });
  report.encodeMs = performance.now() - encodeStart;
  assert.equal(encoded.previewIncluded, true, 'Production codec dropped the preview.');
  assert.deepEqual(encoded.warnings, []);
  assert.equal(encoded.documentHash, report.canonicalDocumentHash);
  report.artifacts.preview = await artifact('equipment-preview.mcad', encoded.bytes);
  enter('production-preview-readback');
  const decodeStart = performance.now();
  const reopened = await decodeStudioProjectFile(await readFile(resolve(output, 'equipment-preview.mcad')));
  assert.deepEqual(reopened.warnings, []);
  assert.equal(studioV5CanonicalHash(reopened.document), report.canonicalDocumentHash);
  assert.deepEqual(canonicalStudioV5Project(reopened.document), canonicalStudioV5Project(project));
  assert.equal(reopened.preview.authoritative, false);
  assert.equal(reopened.preview.templates.length, prepared.sources.length);
  assert.deepEqual(reopened.preview.bodies, prepared.preview.bodies);
  for (let index = 0; index < prepared.sources.length; index++) {
    const expected = prepared.sources[index], actual = reopened.preview.templates[index];
    assert.equal(actual.sourceKey, expected.sourceKey);
    for (const field of ['vertices', 'normals', 'triangles']) {
      assert.equal(actual[field].byteLength, expected.buffers[field].bytes);
      assert.equal(digest(bytesOf(actual[field])), expected.buffers[field].sha256);
      assert(bytesOf(actual[field]).equals(bytesOf(prepared.preview.templates[index][field])), 'Saved preview must preserve every actual native mesh byte.');
    }
    assert.equal(actual.topologyFaces, undefined);
  }
  assert.equal(reopened.preview.geometry, undefined);
  report.decodeAndCompareMs = performance.now() - decodeStart;
  report.checks.push('The actual saved file reopens through the production codec with identical canonical data, every template byte and every body record.', 'Saved display cache carries no exact-kernel/topology authority; full native worker was terminated before encoding.');
  enter('source-recheck');
  report.finalInputs = await fingerprintInputs(root);
  assert.equal(report.finalInputs.digest, report.inputs.digest, 'Producer or product sources changed during generation.');
  assert.deepEqual(await hostInputs(), initialHost);
  assert.equal(git(['rev-parse', 'HEAD']), sourceCommit);
  report.inputsStable = true;
  report.ok = true;
} catch (error) {
  report.errors.push({ message: String(error?.message || error), stack: error?.stack });
  process.exitCode = 1;
} finally {
  clearInterval(timer);
  if (kernel) { await kernel.dispose(); kernel = null; report.workerDisposedAfterFailure = true; }
  sample();
  report.memory.maximumSampledRssBytes = Math.max(...report.memory.samples.map(entry => entry.rss));
  report.memory.resourceUsage = process.resourceUsage();
  report.memory.osHighWaterRssBytes = report.memory.resourceUsage.maxRSS * 1024;
  report.memory.resourceUsageMaxRssUnit = 'KiB (Node process.resourceUsage contract)';
  report.memory.explicitGcAvailable = typeof global.gc === 'function';
  report.totalMs = performance.now() - started;
  report.finishedAt = new Date().toISOString();
  report.artifacts.progress = await artifact('native-progress.json', json(progress));
  await writeFile(resolve(output, 'report.json'), json(report), { flag: 'wx' });
  console.log(JSON.stringify({ ok: report.ok, output, canonicalDocumentHash: report.canonicalDocumentHash,
    fullExactBuildMs: report.fullExactBuildMs, withinOriginal300sGate: report.fullExactBuild.withinOriginal300sGate,
    preview: report.artifacts.preview, geometry: report.geometry, maximumSampledRssBytes: report.memory.maximumSampledRssBytes,
    osHighWaterRssBytes: report.memory.osHighWaterRssBytes, errors: report.errors }, null, 2));
}
