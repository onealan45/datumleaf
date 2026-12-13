import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cpus, freemem, totalmem, release } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { createRepresentativeScaleProject } from '../tests/fixtures/representative-scale.mjs';
import { studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { decodeStudioProjectFile } from '../src/static/studio-project-file.js';
import { measurementDeadline } from './measurement-deadline.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runFile = promisify(execFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const families = ['aluminum-extrusion', 'linear-rail', 'motor', 'bearing', 'hollow-chamber'];
const sourcePaths = ['scripts/measurement-deadline.mjs', 'scripts/formcad-preview-scale-fixture.mjs', 'scripts/lightweight-scale-browser.test.mjs',
  'tests/fixtures/representative-scale.mjs', 'src/static/formcad-equipment.js',
  'src/static/studio-project-file.js', 'src/static/studio-v5-runtime-document.js',
  'src/static/studio-lightweight-preview.js', 'src/static/studio.js', 'src/static/studio-kernel.worker.js'];
const usage = 'node scripts/formcad-lightweight-scale-browser.mjs --fixtures DIRECTORY [--html PATH] [--build-manifest PATH] [--report PATH] [--executable PATH | --channel chrome|msedge] [--cold-timeout-ms N] [--exact-timeout-ms N] [--memory-budget-mib N] [--validate-only]';

export function parseOptions(argv) {
  const values = {}, flags = new Set(['--validate-only', '--help']);
  const keys = new Set(['--fixtures', '--html', '--build-manifest', '--report', '--executable', '--channel', '--cold-timeout-ms', '--exact-timeout-ms', '--memory-budget-mib']);
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    assert((keys.has(key) || flags.has(key)) && !(key in values), 'Unknown or duplicate option: ' + key);
    if (flags.has(key)) values[key] = true;
    else { assert(argv[index + 1] && !argv[index + 1].startsWith('--'), 'Missing value for ' + key); values[key] = argv[++index]; }
  }
  if (values['--help']) return { help: true };
  assert(values['--fixtures'], usage);
  assert(!(values['--executable'] && values['--channel']), 'Choose an executable or a channel.');
  assert(!values['--channel'] || ['chrome', 'msedge'].includes(values['--channel']), 'Unsupported browser channel.');
  const bounded = (key, fallback, minimum, maximum) => {
    const value = Number(values[key] ?? fallback);
    assert(Number.isInteger(value) && value >= minimum && value <= maximum, 'Invalid ' + key);
    return value;
  };
  const html = resolve(root, values['--html'] || 'dist/Datumleaf.html');
  return { fixtures: resolve(values['--fixtures']), html,
    buildManifest: resolve(values['--build-manifest'] || resolve(dirname(html), 'offline-build.json')),
    report: resolve(root, values['--report'] || 'reports/lightweight-scale-browser/report.json'),
    executable: values['--executable'], channel: values['--channel'] || (values['--executable'] ? null : 'chrome'),
    coldTimeoutMs: bounded('--cold-timeout-ms', 180000, 10000, 900000),
    exactTimeoutMs: bounded('--exact-timeout-ms', 180000, 10000, 900000),
    memoryBudgetBytes: bounded('--memory-budget-mib', Math.max(256, Math.floor(Math.min(8192, totalmem() / 1024 ** 2 * .65, freemem() / 1024 ** 2 * .7))), 256, 65536) * 1024 ** 2,
    validateOnly: values['--validate-only'] === true };
}

export function containedArtifact(directory, entry) {
  assert(entry && typeof entry.path === 'string' && entry.path && !isAbsolute(entry.path)
    && !/[\\:]/.test(entry.path) && !entry.path.split('/').some(part => !part || part === '.' || part === '..'), 'Unsafe artifact path.');
  assert(Number.isSafeInteger(entry.bytes) && entry.bytes > 0 && /^[a-f0-9]{64}$/.test(entry.sha256), 'Invalid artifact identity.');
  return resolve(directory, entry.path);
}

async function identity(path) {
  const info = await stat(path), hash = createHash('sha256');
  assert(info.isFile(), 'Expected file: ' + path);
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { path, bytes: info.size, sha256: hash.digest('hex') };
}

function close(actual, expected, tolerance, label) {
  const a = Array.isArray(actual) ? actual.flat(Infinity) : [actual];
  const b = Array.isArray(expected) ? expected.flat(Infinity) : [expected];
  assert.equal(a.length, b.length, label + ': dimensions');
  a.forEach((value, index) => assert(Number.isFinite(value) && Number.isFinite(b[index]) && Math.abs(value - b[index]) <= tolerance, label + ': ' + value + ' != ' + b[index]));
}

export function validateProducer(report) {
  assert.equal(report.schema, 'datumleaf.preview-scale-fixture/v1');
  assert.equal(report.ok, true); assert.deepEqual(report.errors, []);
  assert.equal(report.browserStarted, false); assert.equal(report.formalReleaseEvidence, false);
  assert.equal(report.inputsStable, true); assert.deepEqual(report.finalInputs, report.inputs);
  assert.equal(report.workerDisposedBeforeEncoding, true); assert.equal(report.fullExactBuild.completed, true);
  assert.equal(report.fullExactBuild.originalGateChanged, false);
  assert.equal(report.fullExactBuild.originalKernelGateTimeoutMs, 300000);
  assert(Number.isFinite(report.fullExactBuildMs) && report.fullExactBuildMs > 0);
  assert.equal(report.fullExactBuild.withinOriginal300sGate, report.fullExactBuildMs <= 300000);
  for (const key of ['exactBodies', 'analyticVolumeChecks', 'analyticBoundsChecks', 'authoredPlacementChecks']) assert.equal(report.geometry[key], report.occurrenceCount, key);
  assert.equal(report.geometry.templates, report.definitionCount);
  assert.equal(report.geometry.sourceDefinitions, report.definitionCount);
  assert.equal(report.geometry.familyCount, 5);
  assert.equal(report.canonicalFileSha256, report.artifacts.canonical.sha256);
}

export function validateColdState(state, prior, fixture) {
  assert.equal(state.projectId, fixture.projectId); assert.equal(state.hash, fixture.documentHash);
  assert.equal(state.readiness.mode, 'lightweight'); assert.equal(state.readiness.exactGeometry, false);
  assert.equal(state.exactBodies, 0); assert.equal(state.topologyEntries, 0); assert.equal(state.worker, false);
  assert.equal(state.applied, prior.applied, 'A display cache must not advance the applied exact revision.');
  assert(state.revision > prior.revision);
  assert.equal(state.readiness.preview.bodies, fixture.occurrenceCount);
  assert.equal(state.readiness.preview.templates, fixture.definitionCount);
  assert.equal(state.readiness.preview.exactTopologyEntries, 0);
  assert.equal(state.readiness.retainedVariantCount, 0); assert.equal(state.readiness.selectedScope, null);
  assert.deepEqual(state.errors, []);
}

export function validateSelectedState(state, cold, target, native, memory, response) {
  assert.equal(state.hash, cold.hash); assert.equal(state.projectId, cold.projectId);
  assert.equal(state.revision, cold.revision); assert.equal(state.applied, cold.applied);
  assert.equal(state.readiness.mode, 'lightweight'); assert.equal(state.readiness.exactGeometry, false);
  assert.equal(state.exactBodies, 0); assert.equal(state.topologyEntries, 0); assert.equal(state.worker, true);
  assert.equal(state.readiness.hydrating, false); assert.deepEqual(state.errors, []);
  assert.equal(state.readiness.selectedPreviewBodyId, target.bodyId);
  assert.equal(state.readiness.retainedVariantCount, 1); assert.deepEqual(state.readiness.evaluatedPartIds, [target.partId]);
  const scope = state.readiness.selectedScope;
  assert(scope?.exactGeometry && scope.kind === 'part-variant');
  assert.equal(scope.documentHash, cold.hash); assert.equal(scope.partId, target.partId);
  assert.equal(scope.placementAuthority, 'authored-unmated-placement'); assert.deepEqual(scope.parameterOverrides, {});
  assert.equal(scope.localBodies.length, 1); assert.equal(scope.localBodies[0].bodyId, target.sourceBodyId);
  const geometry = scope.localBodies[0].geometry;
  assert(geometry.valid && geometry.brepValid && geometry.solidCount === 1);
  close(geometry.volume, target.expectedVolumeMm3, Math.max(1e-5, target.expectedVolumeMm3 * 1e-8), 'Selected native local volume');
  close(geometry.bounds, target.expectedLocalBounds, 1e-6, 'Selected native local bounds');
  assert.equal(memory.retainedShapeEntries, 0); assert.equal(memory.retainedAssemblySolutions, 0);
  assert.equal(memory.retainedHydratedVariants, 1); assert.equal(memory.retainedHydratedBodies, 1);
  assert(Number.isSafeInteger(memory.wasmHeapBytes) && memory.wasmHeapBytes > 0);
  assert.equal(response.status, 'exact'); assert.equal(response.documentHash, cold.hash);
  assert.equal(response.projectId, cold.projectId); assert.equal(response.revision, cold.revision);
  assert.deepEqual(response.scope, scope); assert.deepEqual(response.evaluation.evaluatedPartIds, [target.partId]);
  assert.equal(response.evaluation.retainedVariantCount, 1);
  const expected = new Map(native.instances.filter(body => body.partId === target.partId).map(body => [body.bodyId, body]));
  assert.equal(response.bodies.length, expected.size);
  assert.equal(response.bodies.filter(body => body.hasMesh).length, 1);
  assert.deepEqual(scope.occurrencePaths.map(path => JSON.stringify(path)).sort(), [...expected.values()].map(body => JSON.stringify(body.occurrencePath)).sort());
  for (const body of response.bodies) {
    const oracle = expected.get(body.bodyId); assert(oracle, 'Unexpected or repeated selected occurrence.'); expected.delete(body.bodyId);
    assert.equal(body.sourceBodyId, oracle.sourceBodyId); assert.equal(body.sourceKey, oracle.sourceKey);
    assert.deepEqual(body.occurrenceInstance.occurrencePath, oracle.occurrencePath);
    assert.equal(body.occurrenceInstance.definition.partId, oracle.partId);
    assert(body.geometry.valid && body.geometry.brepValid && body.geometry.solidCount === 1 && !body.error && !body.lastValid);
    close(body.geometry.volume, oracle.expectedVolumeMm3, Math.max(1e-5, oracle.expectedVolumeMm3 * 1e-8), 'Native occurrence volume');
    close(body.geometry.bounds, oracle.expectedWorldBounds, 1e-6, 'Native occurrence world bounds');
    close(body.renderTransform, oracle.nativeRenderTransform, 1e-9, 'Native occurrence placement');
  }
  assert.equal(expected.size, 0);
  return { localVolumeMm3: geometry.volume, localBounds: geometry.bounds, occurrenceGeometryChecks: response.bodies.length,
    onlyOneEvaluatedVariant: true, fullShapeEntries: 0, globalTopologyEntries: 0, globalExact: false };
}

export function validateMemory(sample) {
  assert(Array.isArray(sample.expectedPids) && sample.expectedPids.length > 0);
  assert.equal(new Set(sample.expectedPids).size, sample.expectedPids.length);
  assert.deepEqual(sample.missingPids, [], 'A live owned browser process has no memory measurement.');
  const rows = new Map();
  for (const row of sample.processes) {
    assert(Number.isSafeInteger(row.id) && row.id > 0 && !rows.has(row.id), 'Duplicate or invalid process id.');
    assert(Number.isSafeInteger(row.privateBytes) && row.privateBytes >= 0 && Number.isSafeInteger(row.workingSetBytes) && row.workingSetBytes >= 0);
    rows.set(row.id, row);
  }
  assert.deepEqual([...rows.keys()].sort((a, b) => a - b), [...sample.expectedPids].sort((a, b) => a - b));
  assert(sample.processes.some(row => row.type === 'browser' && row.privateBytes > 0));
  assert(sample.processes.some(row => row.type === 'renderer' && row.privateBytes > 0));
  assert.equal(sample.privateBytes, sample.processes.reduce((sum, row) => sum + row.privateBytes, 0));
  assert.equal(sample.workingSetBytes, sample.processes.reduce((sum, row) => sum + row.workingSetBytes, 0));
  return sample;
}

export async function validateInputs(options) {
  const reportFile = resolve(options.fixtures, 'report.json');
  const producer = JSON.parse(await readFile(reportFile, 'utf8')); validateProducer(producer);
  const artifacts = {};
  for (const [name, expected] of Object.entries(producer.artifacts)) {
    const path = containedArtifact(options.fixtures, expected);
    try {
      const actual = await identity(path); assert.equal(actual.sha256, expected.sha256, name + ': file hash'); assert.equal(actual.bytes, expected.bytes, name + ': file size');
      artifacts[name] = { ...expected, verifiedLocally: true };
    } catch (error) {
      if (error.code !== 'ENOENT' || !['nativeResponse', 'progress'].includes(name)) throw error;
      artifacts[name] = { ...expected, verifiedLocally: false, availability: 'Producer archive; excluded from the browser transfer package.' };
    }
  }
  for (const name of ['inputs', 'canonical', 'fixtureManifest', 'nativeSources', 'selectionTargets', 'preview']) assert(artifacts[name]?.verifiedLocally, 'Missing required artifact: ' + name);
  const jsonArtifact = async name => JSON.parse(await readFile(containedArtifact(options.fixtures, artifacts[name]), 'utf8'));
  const [inputs, canonical, manifest, native, targets] = await Promise.all(['inputs', 'canonical', 'fixtureManifest', 'nativeSources', 'selectionTargets'].map(jsonArtifact));
  const sourceHash = createHash('sha256');
  assert.equal(inputs.algorithm, 'sha256-path-and-content-v1'); assert.equal(inputs.fileCount, inputs.files.length);
  assert.equal(new Set(inputs.files.map(row => row.path)).size, inputs.files.length);
  for (const row of [...inputs.files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    containedArtifact(root, row); sourceHash.update(row.path + '\0' + row.sha256 + '\n');
  }
  assert.equal(sourceHash.digest('hex'), inputs.digest, 'Producer input fingerprint'); assert.equal(inputs.digest, producer.inputs.digest);
  const producerSource = await identity(containedArtifact(root, producer.verifier));
  assert.equal(producerSource.sha256, producer.verifier.sha256, 'Actual fixture producer source');
  assert.equal(producerSource.bytes, producer.verifier.bytes);
  assert(inputs.files.some(row => row.path === producer.verifier.path && row.sha256 === producer.verifier.sha256));
  const original = createRepresentativeScaleProject(producer.definitionCount, producer.occurrenceCount);
  assert.deepEqual(manifest, original.manifest, 'Original representative fixture must be unchanged.');
  assert.equal(studioV5CanonicalHash(original.project), producer.canonicalDocumentHash);
  assert.equal(studioV5CanonicalHash(canonical), producer.canonicalDocumentHash);
  assert.equal(native.schema, 'datumleaf.preview-native-manifest/v1'); assert.equal(targets.schema, 'datumleaf.preview-selection-targets/v1');
  assert.equal(native.canonicalDocumentHash, producer.canonicalDocumentHash); assert.equal(targets.canonicalDocumentHash, producer.canonicalDocumentHash);
  assert.deepEqual(native.fixture, producer.artifacts.fixtureManifest); assert.deepEqual(native.nativeResponse, producer.artifacts.nativeResponse);
  assert.deepEqual(targets.nativeSourceManifest, producer.artifacts.nativeSources);
  assert.equal(native.sources.length, producer.definitionCount); assert.equal(native.instances.length, producer.occurrenceCount);
  const instances = new Map(native.instances.map(body => [body.bodyId, body]));
  const sources = new Map(native.sources.map(source => [source.sourceKey, source]));
  assert.equal(instances.size, native.instances.length); assert.equal(sources.size, native.sources.length);
  const decoded = await decodeStudioProjectFile(await readFile(containedArtifact(options.fixtures, artifacts.preview)));
  assert.deepEqual(decoded.warnings, []); assert(decoded.preview, 'Production codec rejected the saved preview.');
  assert.equal(studioV5CanonicalHash(decoded.document), producer.canonicalDocumentHash);
  assert.equal(decoded.preview.templates.length, sources.size); assert.equal(decoded.preview.bodies.length, instances.size);
  for (const template of decoded.preview.templates) {
    const source = sources.get(template.sourceKey); assert(source);
    for (const field of ['vertices', 'normals', 'triangles']) {
      const values = template[field], expected = source.buffers[field];
      assert.equal(values.constructor.name, expected.type); assert.equal(values.byteLength, expected.bytes); assert.equal(values.length, expected.elements);
      assert.equal(digest(Buffer.from(values.buffer, values.byteOffset, values.byteLength)), expected.sha256, template.sourceKey + ': native mesh ' + field);
    }
  }
  for (const body of decoded.preview.bodies) {
    const expected = instances.get(body.bodyId); assert(expected);
    for (const field of ['sourceKey', 'partId', 'sourceBodyId', 'occurrencePath', 'matrix', 'visible', 'suppressed', 'color']) assert.deepEqual(body[field], expected[field], 'Preview instance ' + field);
  }
  for (const target of targets.targets) assert.deepEqual(target, instances.get(target.bodyId), 'Selection target must be an actual native source occurrence.');
  const selectedTargets = families.map(family => { const target = targets.targets.find(row => row.family === family); assert(target, 'Missing family ' + family); return target; });
  const html = await identity(options.html), buildFile = await identity(options.buildManifest);
  const build = JSON.parse(await readFile(options.buildManifest, 'utf8'));
  assert.equal(build.schema, 'formcad.offline-build/v1'); assert.equal(build.sha256, html.sha256); assert.equal(build.bytes, html.bytes);
  const dependencies = [];
  for (const path of sourcePaths) {
    const actual = await identity(resolve(root, path)); dependencies.push({ ...actual, path });
    if (path.startsWith('src/static/')) {
      const embedded = build.sources.find(row => row.path === path);
      assert(embedded && embedded.sha256 === actual.sha256, 'Built HTML is stale for ' + path);
    }
  }
  return { projectId: canonical.projectId, documentHash: producer.canonicalDocumentHash,
    definitionCount: producer.definitionCount, occurrenceCount: producer.occurrenceCount,
    previewPath: containedArtifact(options.fixtures, artifacts.preview), selectedTargets, allTargets: targets.targets, native,
    receipt: { report: await identity(reportFile), producer: { verifier: producer.verifier, sourceCommit: producer.sourceCommit, dirtyInputs: producer.dirtyInputs,
      inputs: producer.inputs, fullExactBuildMs: producer.fullExactBuildMs, fullExactBuild: producer.fullExactBuild,
      geometry: producer.geometry, workerDisposedBeforeEncoding: producer.workerDisposedBeforeEncoding },
      artifacts, canonicalDocumentHash: producer.canonicalDocumentHash, html, buildManifest: buildFile,
      buildInputFingerprint: build.inputFingerprint, wasm: build.wasm,
      verifier: { ...(await identity(import.meta.filename)), path: relative(root, import.meta.filename).replaceAll('\\', '/'), dependencies },
      decodedNativeBufferChecks: native.sources.length * 3, decodedPlacementChecks: native.instances.length,
      originalRepresentativeFixtureUnchanged: true, selectedFamilies: families } };
}

function observeWorkers() {
  const NativeWorker = window.Worker;
  window.__lightweightScaleProbe = { workers: [], requests: [], responses: [], failures: [], progress: [] };
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      const probe = window.__lightweightScaleProbe;
      const worker = { id: probe.workers.length, createdAt: performance.now() }; probe.workers.push(worker);
      this.addEventListener('message', event => {
        const data = event.data || {}, at = performance.now();
        if (data.kind === 'kernel-status') { worker.status = { at, ...data }; if (data.status === 'failed') probe.failures.push({ at, ...data }); }
        if (data.kind === 'kernel-progress') probe.progress.push({ at, ...data });
        if (data.kind === 'kernel-error' || data.kind === 'error') probe.failures.push({ at, ...data });
        if (data.kind === 'part-hydration-result') probe.responses.push({ at, kind: data.kind, requestId: data.requestId,
          projectId: data.projectId, revision: data.revision, documentHash: data.documentHash, status: data.status,
          scope: data.scope, evaluation: data.evaluation,
          bodies: (data.bodies || []).map(body => ({ bodyId: body.bodyId, sourceBodyId: body.sourceBodyId, sourceKey: body.sourceKey,
            occurrenceInstance: body.occurrenceInstance, renderTransform: body.renderTransform, geometry: body.geometry,
            hasMesh: Boolean(body.mesh), error: body.error, lastValid: body.lastValid })) });
      });
    }
    postMessage(data, ...transfer) {
      if (data && ['hydrate-part-v5', 'rebuild', 'rebuild-v5'].includes(data.kind)) window.__lightweightScaleProbe.requests.push({ at: performance.now(),
        kind: data.kind, requestId: data.requestId, projectId: data.projectId, revision: data.revision, documentHash: data.documentHash, selection: data.selection });
      return super.postMessage(data, ...transfer);
    }
  };
}

const stateInPage = () => {
  const studio = window.__bwStudio;
  return { projectId: studio.projectId(), hash: studio.canonicalHash(), revision: studio.documentRevision(), applied: studio.appliedRevision(),
    readiness: studio.geometryReadiness(), exactBodies: studio.bodyResults().length, topologyEntries: studio.topologyInventoryForTest().length,
    worker: studio.kernelWorkerActive(), errors: studio.errors(), generation: studio.kernelGeneration(), restarts: studio.kernelRestartCount() };
};

async function windowsMemory(cdp, owner, attempt = 0) {
  const before = (await measurementDeadline(cdp.send('SystemInfo.getProcessInfo'), 5000, 'Process enumeration')).processInfo;
  const command = '$rootId=' + owner.id + ';$all=@(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name);'
    + '$ids=[System.Collections.Generic.HashSet[int]]::new();[void]$ids.Add($rootId);do{$changed=$false;foreach($row in $all){if($ids.Contains([int]$row.ParentProcessId) -and $ids.Add([int]$row.ProcessId)){$changed=$true}}}while($changed);'
    + '$expected=@($all|Where-Object{$ids.Contains([int]$_.ProcessId)}|ForEach-Object{[int]$_.ProcessId});'
    + '$rows=@(foreach($id in $expected){$p=Get-Process -Id $id -ErrorAction SilentlyContinue;if($null -ne $p){@{id=$id;name=$p.ProcessName;startTime=$p.StartTime.ToUniversalTime().ToString("o");privateBytes=$p.PrivateMemorySize64;workingSetBytes=$p.WorkingSet64}}});'
    + '@{expectedPids=$expected;processes=$rows}|ConvertTo-Json -Depth 5 -Compress';
  const { stdout } = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { timeout: 15000, maxBuffer: 1024 * 1024 });
  const observed = JSON.parse(stdout.trim());
  const after = (await measurementDeadline(cdp.send('SystemInfo.getProcessInfo'), 5000, 'Live process enumeration')).processInfo;
  const types = new Map([...before, ...after].map(row => [Number(row.id), row.type]));
  const rows = observed.processes.map(row => ({ ...row, type: types.get(row.id) || 'owned-descendant' }));
  const ownRow = rows.find(row => row.id === owner.id); assert(ownRow, 'Owned browser exited during memory sampling.');
  if (owner.startTime) assert.equal(ownRow.startTime, owner.startTime, 'Owned process id was reused.'); else owner.startTime = ownRow.startTime;
  const live = new Set([...observed.expectedPids, ...after.map(row => Number(row.id))]);
  const missingPids = [...live].filter(id => !rows.some(row => row.id === id));
  if (missingPids.length && attempt === 0) return windowsMemory(cdp, owner, 1);
  return validateMemory({ expectedPids: [...live], processes: rows, missingPids,
    privateBytes: rows.reduce((sum, row) => sum + row.privateBytes, 0), workingSetBytes: rows.reduce((sum, row) => sum + row.workingSetBytes, 0),
    enumeration: 'Windows owned process descendants union refreshed CDP processes', cdpProcesses: after });
}

async function framebufferHit(page, bodyId) {
  const hit = await measurementDeadline(page.evaluate(id => window.__bwStudio.previewRenderedHitForTest(id), bodyId), 15000, 'Actual preview framebuffer');
  if (!hit) return null;
  assert(hit.ndc.every(value => Number.isFinite(value) && Math.abs(value) <= 1) && hit.difference > 12 && hit.pixel[3] > 0);
  assert(hit.framebuffer.triangles > 0 && hit.framebuffer.renderCalls > 0);
  if (bodyId) assert.equal(hit.bodyId, bodyId);
  const uncovered = await measurementDeadline(page.evaluate(({ x, y }) => document.elementFromPoint(x, y) === document.querySelector('#bw-studio > canvas'), hit), 5000, 'Pointer target visibility');
  return uncovered ? hit : null;
}

async function prepareTarget(page, target, samples) {
  const start = performance.now();
  await page.locator('[data-workspace="view"]').click();
  await page.locator('[data-view="top"]:visible').first().click();
  await page.locator('[data-view="fit"]:visible').first().click();
  const canvas = await page.locator('#bw-studio > canvas').first().boundingBox(); assert(canvas);
  const center = { x: canvas.x + canvas.width * .55, y: canvas.y + canvas.height * .5 };
  assert(await page.evaluate(point => document.elementFromPoint(point.x, point.y) === document.querySelector('#bw-studio > canvas'), center));
  for (let index = 0; index < 12; index++) {
    const point = await measurementDeadline(page.evaluate(id => window.__bwStudio.previewHitPointForTest(id), target.bodyId), 10000, 'Read-only target ray');
    assert(point, 'The actual target has no on-screen ray hit after Fit.');
    const dx = Math.max(-canvas.width * .25, Math.min(canvas.width * .25, center.x - point.x));
    const dy = Math.max(-canvas.height * .25, Math.min(canvas.height * .25, center.y - point.y));
    if (Math.abs(dx) + Math.abs(dy) > 6) {
      await page.locator('[data-nav-mode="pan"]:visible').first().click();
      await page.mouse.move(center.x, center.y); await page.mouse.down();
      await page.mouse.move(center.x + dx, center.y + dy, { steps: 8 }); await page.mouse.up();
      samples.push({ kind: 'pan', dx, dy, elapsedMs: performance.now() - start });
    }
    const hit = await framebufferHit(page, target.bodyId);
    if (hit && Math.abs(hit.x - center.x) < canvas.width * .2 && Math.abs(hit.y - center.y) < canvas.height * .2) {
      await page.locator('[data-nav-mode="orbit"]:visible').first().click();
      return { elapsedMs: performance.now() - start, hit };
    }
    const centered = await measurementDeadline(page.evaluate(id => window.__bwStudio.previewHitPointForTest(id), target.bodyId), 10000, 'Target position after actual pan');
    assert(centered, 'The target left the viewport during pointer preparation.');
    if (Math.abs(centered.x - center.x) > canvas.width * .15 || Math.abs(centered.y - center.y) > canvas.height * .15) continue;
    await page.mouse.move(center.x, center.y); await page.mouse.wheel(0, -900);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    samples.push({ kind: 'wheel', deltaY: -900, elapsedMs: performance.now() - start });
  }
  throw new Error('Real View/Pan/Zoom inputs could not expose the selected family within the bounded preparation.');
}

async function measureFamily(options, fixture, target, report, save) {
  const sample = { family: target.family, target, status: 'running', phases: {}, metadataProbes: [], memory: [], pointerPreparation: [], networkRequests: [], errors: [], raw: {} };
  report.samples.push(sample); await save();
  let browser, context, page, cdp, owner, closing = false, operationDeadline = null;
  let rejectFatal; const fatalPromise = new Promise((_, reject) => { rejectFatal = reject; }); fatalPromise.catch(() => {});
  const fatal = error => { sample.errors.push(String(error)); rejectFatal(error); };
  const bounded = (promise, ms, label) => Promise.race([measurementDeadline(promise,
    operationDeadline === null ? ms : Math.max(1, Math.min(ms, operationDeadline - performance.now())), label), fatalPromise]);
  const probe = async (label, fn) => {
    const start = performance.now(), deadline = operationDeadline; operationDeadline = null;
    try { return await fn(); }
    finally { const elapsedMs = performance.now() - start; sample.metadataProbes.push({ label, elapsedMs }); operationDeadline = deadline === null ? null : deadline + elapsedMs; }
  };
  const snapshot = () => bounded(page.evaluate(stateInPage), 15000, 'Geometry authority snapshot');
  const memory = async label => probe('memory:' + label, async () => {
    const value = { label, browser: await windowsMemory(cdp, owner), node: process.memoryUsage(), freeHostMemoryBytes: freemem() };
    sample.memory.push(value); assert(value.browser.privateBytes <= options.memoryBudgetBytes, 'Owned browser private memory exceeded its operational budget.');
    return value;
  });
  const wallStart = performance.now();
  try {
    const launchStart = performance.now();
    operationDeadline = launchStart + options.coldTimeoutMs;
    browser = await chromium.launch({ headless: false, timeout: Math.min(60000, options.coldTimeoutMs), ...(options.executable ? { executablePath: options.executable } : { channel: options.channel }) });
    browser.on('disconnected', () => { if (!closing) fatal(new Error('Browser disconnected during measurement.')); });
    context = await bounded(browser.newContext({ viewport: { width: 1920, height: 1080 }, offline: true, acceptDownloads: false }), 15000, 'Fresh offline context');
    await bounded(context.addInitScript(observeWorkers), 15000, 'Read-only native message observer');
    context.on('request', request => { if (/^https?:/i.test(request.url())) { sample.networkRequests.push(request.url()); fatal(new Error('Unexpected network request in offline measurement.')); } });
    page = await bounded(context.newPage(), 15000, 'Fresh browser page'); page.setDefaultTimeout(15000); page.setDefaultNavigationTimeout(options.coldTimeoutMs);
    page.on('pageerror', fatal); page.on('crash', () => fatal(new Error('Renderer crashed.')));
    page.on('console', message => { if (message.type() === 'error') fatal(new Error('Console: ' + message.text())); });
    sample.phases.browserLaunchAndContextMs = performance.now() - launchStart;
    await probe('owned-browser-identity', async () => {
      cdp = await bounded(browser.newBrowserCDPSession(), 5000, 'Browser metadata session');
      const processes = await bounded(cdp.send('SystemInfo.getProcessInfo'), 5000, 'Owned browser identity');
      const entry = processes.processInfo.find(row => row.type === 'browser'); assert(entry);
      owner = { id: Number(entry.id) }; sample.browser = { version: browser.version(), ownerId: owner.id };
      assert(Number.isSafeInteger(owner.id) && owner.id > 0);
      const { stdout } = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-Process -Id ' + owner.id + ' -ErrorAction Stop).StartTime.ToUniversalTime().ToString("o")'], { timeout: 10000 });
      owner.startTime = stdout.trim(); assert(/^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/.test(owner.startTime));
    });
    const bootStart = performance.now();
    await bounded(page.goto(pathToFileURL(options.html).href, { waitUntil: 'domcontentloaded' }), options.coldTimeoutMs, 'HTML boot');
    await bounded(page.waitForFunction(() => window.__bwStudio?.mode().kind === 'idle'), options.coldTimeoutMs, 'Application boot');
    sample.phases.htmlBootMs = performance.now() - bootStart;
    const before = await probe('initial-authority', snapshot); sample.raw.beforeOpen = before;
    const openStart = performance.now();
    await bounded(page.locator('#bw-open-file').setInputFiles(fixture.previewPath), options.coldTimeoutMs, 'Open actual saved preview file');
    await bounded(page.waitForFunction(id => window.__bwStudio?.projectId() === id && window.__bwStudio.geometryReadiness().mode === 'lightweight', fixture.projectId), options.coldTimeoutMs, 'Saved preview decode and render');
    let hit;
    for (const candidate of [...fixture.allTargets].sort((a, b) => (b.family === 'hollow-chamber') - (a.family === 'hollow-chamber') || b.variant - a.variant)) {
      hit = await bounded(framebufferHit(page, candidate.bodyId), 15000, 'Cold actual framebuffer'); if (hit) break;
    }
    assert(hit, 'No actual native-source preview surface is both visible in the framebuffer and reachable by pointer.');
    await bounded(page.mouse.click(hit.x, hit.y), 15000, 'Cold actual pointer');
    await bounded(page.waitForFunction(id => window.__bwStudio.geometryReadiness().selectedPreviewBodyId === id, hit.bodyId), 15000, 'Real cold preview selection');
    sample.phases.fileOpenToVisiblePointerMs = performance.now() - openStart;
    operationDeadline = null;
    sample.savedPreviewColdMs = sample.phases.browserLaunchAndContextMs + sample.phases.htmlBootMs + sample.phases.fileOpenToVisiblePointerMs;
    sample.coldWallIncludingMetadataMs = performance.now() - wallStart; sample.raw.coldFramebufferHit = hit;
    assert(sample.savedPreviewColdMs <= options.coldTimeoutMs, 'Saved-preview cold operation exceeded its configured total deadline.');
    const cold = await probe('cold-authority', snapshot); sample.raw.cold = cold;
    validateColdState(cold, before, fixture);
    sample.raw.gpu = await probe('actual-gpu', () => bounded(page.evaluate(() => {
      const canvas = document.querySelector('#bw-studio > canvas'), gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      if (!gl) return null;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return { renderer: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER), vendor: gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR), unmasked: Boolean(ext), userAgent: navigator.userAgent, devicePixelRatio };
    }), 10000, 'WebGL device probe'));
    assert(sample.raw.gpu?.unmasked && !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(sample.raw.gpu.renderer), 'A visible hardware WebGL device is required.');
    sample.browser.actualChannel = /Edg\//.test(sample.raw.gpu.userAgent) ? 'msedge' : /Chrome\//.test(sample.raw.gpu.userAgent) ? 'chrome' : 'unidentified';
    assert.notEqual(sample.browser.actualChannel, 'unidentified');
    if (options.channel) assert.equal(sample.browser.actualChannel, options.channel);
    await memory('saved-preview'); await save();
    sample.targetPreparation = await bounded(prepareTarget(page, target, sample.pointerPreparation), 90000, 'Bounded real target preparation');
    const prepared = await probe('pre-selection-authority', snapshot); validateColdState(prepared, before, fixture);
    const workerCountBefore = await probe('pre-selection-worker-count', () => bounded(page.evaluate(() => window.__lightweightScaleProbe.workers.length), 5000, 'Cold worker inventory'));
    assert.equal(workerCountBefore, 0, 'A fresh saved-preview sample must not warm the native kernel before selected-part timing.');
    const selectedStart = performance.now();
    operationDeadline = selectedStart + options.exactTimeoutMs;
    hit = await bounded(framebufferHit(page, target.bodyId), 15000, 'Selected actual framebuffer'); assert(hit, 'Prepared target lost its actual framebuffer surface.');
    await bounded(page.mouse.click(hit.x, hit.y), 15000, 'Selected actual pointer');
    await bounded(page.waitForFunction(id => window.__bwStudio.geometryReadiness().selectedPreviewBodyId === id, target.bodyId), 15000, 'Real family selection');
    sample.phases.selectedPointerMs = performance.now() - selectedStart;
    await bounded(page.locator('#bw-lightweight-load-part').click(), 15000, 'Visible Load selected part control');
    await bounded(page.waitForFunction(partId => {
      const probe = window.__lightweightScaleProbe;
      if (probe.failures.length) throw new Error(JSON.stringify(probe.failures.at(-1)));
      const response = probe.responses.at(-1);
      if (response && response.status !== 'exact') throw new Error('Selected part required a full rebuild.');
      const readiness = window.__bwStudio.geometryReadiness();
      return readiness.selectedScope?.partId === partId && readiness.selectedScope.exactGeometry === true && !readiness.hydrating;
    }, target.partId), options.exactTimeoutMs, 'Selected native part including kernel startup');
    await bounded(page.locator('#bw-lightweight-part-details').waitFor({ state: 'visible' }), 15000, 'Visible native properties');
    const exactHit = await bounded(framebufferHit(page, target.bodyId), 15000, 'Selected native framebuffer'); assert(exactHit);
    sample.selectedExactMs = performance.now() - selectedStart;
    operationDeadline = null;
    assert(sample.selectedExactMs <= options.exactTimeoutMs, 'Selected-exact total operation deadline exceeded.');
    sample.raw.selectedFramebufferHit = exactHit;
    const selected = await probe('selected-authority', snapshot);
    const nativeMemory = await probe('native-cache-ownership', () => bounded(page.evaluate(() => window.__bwStudio.kernelMemoryForTest()), 15000, 'Native memory ownership'));
    const observed = await probe('native-response-observer', () => bounded(page.evaluate(() => window.__lightweightScaleProbe), 15000, 'Actual native response'));
    assert.equal(observed.workers.length, workerCountBefore + 1, 'Each selected measurement must include a new native worker.');
    assert.equal(observed.workers.at(-1).status?.status, 'ready');
    sample.phases.kernelStartupObservedMs = observed.workers.at(-1).status.at - observed.workers.at(-1).createdAt;
    assert.equal(observed.responses.length, 1); assert.deepEqual(observed.failures, []);
    const requests = observed.requests.filter(row => row.kind === 'hydrate-part-v5'); assert.equal(requests.length, 1);
    assert.equal(requests[0].selection.partId, target.partId); assert.deepEqual(requests[0].selection.occurrencePath, target.occurrencePath);
    assert.equal(observed.responses[0].requestId, requests[0].requestId);
    assert.equal(observed.requests.filter(row => ['rebuild', 'rebuild-v5'].includes(row.kind) && row.projectId === fixture.projectId).length, 0, 'Scoped load must not perform a full document rebuild.');
    sample.verification = validateSelectedState(selected, cold, target, fixture.native, nativeMemory, observed.responses[0]);
    sample.raw.selected = selected; sample.raw.nativeMemory = nativeMemory; sample.raw.workerObservation = observed;
    await memory('selected-exact');
    const screenshot = resolve(dirname(options.report), target.family + '.png'); await bounded(page.screenshot({ path: screenshot }), 15000, 'Evidence screenshot');
    sample.screenshot = await identity(screenshot);
    assert.deepEqual(sample.networkRequests, []); assert.deepEqual(sample.errors, []);
    sample.status = 'passed';
  } catch (error) {
    sample.status = 'failed'; sample.failure = String(error?.stack || error); throw error;
  } finally {
    closing = true;
    const cleanupStart = performance.now(), errors = [];
    try { if (context) await measurementDeadline(context.close(), 10000, 'Offline context cleanup'); } catch (error) { errors.push(String(error)); }
    try { if (browser) await measurementDeadline(browser.close(), 10000, 'Owned browser cleanup'); } catch (error) { errors.push(String(error)); }
    if (errors.length && owner?.startTime) {
      try {
        const command = '$p=Get-Process -Id ' + owner.id + ' -ErrorAction SilentlyContinue;if($null -ne $p -and $p.StartTime.ToUniversalTime().ToString("o") -eq "' + owner.startTime + '"){& taskkill.exe /PID ' + owner.id + ' /T /F}';
        await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { timeout: 10000 });
      } catch (error) { errors.push(String(error)); }
    }
    sample.cleanup = { elapsedMs: performance.now() - cleanupStart, errors, forcedCleanupRequested: errors.length > 0 && Boolean(owner?.startTime) };
    if (errors.length) { sample.status = 'failed'; report.errors.push({ family: target.family, cleanup: errors }); }
    sample.totalWallMs = performance.now() - wallStart;
    await save();
  }
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseOptions(argv); if (options.help) { console.log(usage); return; }
  const report = { schema: 'datumleaf.lightweight-scale-browser/v1', ok: false, validationOnly: options.validateOnly,
    formalReleaseEvidence: false, t16Replacement: false, performanceAccepted: false, browserStarted: false, measurementCompleted: false,
    startedAt: new Date().toISOString(), settings: options, samples: [], errors: [],
    environment: { platform: process.platform, architecture: process.arch, node: process.version, osRelease: release(), headless: false,
      protocol: 'file:', offline: true, freshBrowserPerFamily: true, freshProfilePerFamily: true, viewport: { width: 1920, height: 1080 },
      browserExecutable: options.executable || options.channel, browserChannel: options.channel || (/msedge\.exe$/i.test(options.executable || '') ? 'msedge' : /chrome\.exe$/i.test(options.executable || '') ? 'chrome' : 'explicit-executable'),
      hardware: { cpu: cpus()[0]?.model, logicalCpus: cpus().length, totalMemoryBytes: totalmem(), freeMemoryBytes: freemem() } },
    timing: { savedPreviewCold: 'Fresh browser launch/context + HTML boot + real file open/decode/hash/render + completed framebuffer readback + actual pointer selection. Metadata probes excluded and individually recorded; total wall time also retained.',
      selectedExact: 'Actual family pointer selection + visible Load selected part click + new worker/WASM startup + exact response + visible status and framebuffer completion. Real View/Pan/Zoom preparation and metadata probes recorded separately.',
      osCache: 'OS file caches are not flushed. Input verification reads files before browser launch. Cold means a fresh browser process/profile/context, not a cold operating-system disk cache.',
      thresholds: 'Configured deadlines and memory budget are operational bounds, not original T16 acceptance targets.' },
    memoryScope: { browser: 'Windows owned process descendants union refreshed CDP process list; every live PID must have a row. Sum private bytes and working sets separately; shared pages may be counted more than once in working sets.',
      node: 'Measurement process reported separately.', samples: 'Boundary samples after cold preview and selected exact; not an allocation-traced peak or a long-duration soak.', excluded: ['GPU VRAM', 'unrelated user browser instances'] } };
  await mkdir(dirname(options.report), { recursive: true });
  const save = () => writeFile(options.report, JSON.stringify(report, null, 2) + '\n');
  try {
    const start = performance.now(); const fixture = await validateInputs(options);
    report.inputValidationMs = performance.now() - start; report.inputs = fixture.receipt; report.inputValidationPassed = true;
    report.producerFullExactBuildMs = fixture.receipt.producer.fullExactBuildMs;
    report.originalFullExactBuildGate = fixture.receipt.producer.fullExactBuild;
    await save();
    if (options.validateOnly) { report.status = 'inputs-validated-browser-not-run'; return report; }
    assert.equal(process.platform, 'win32', 'This visible hardware measurement is Windows-only. Use --validate-only for CLI and source checks elsewhere.');
    const hardwareStart = performance.now();
    const { stdout } = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$cpu=@(Get-CimInstance Win32_Processor|Select-Object Name,NumberOfCores,NumberOfLogicalProcessors);$gpu=@(Get-CimInstance Win32_VideoController|Select-Object Name,DriverVersion,AdapterRAM);@{cpu=$cpu;gpu=$gpu}|ConvertTo-Json -Depth 5 -Compress'], { timeout: 15000 });
    report.environment.windowsHardware = JSON.parse(stdout.trim()); report.hardwareProbeMs = performance.now() - hardwareStart;
    report.browserStarted = true;
    for (const target of fixture.selectedTargets) await measureFamily(options, fixture, target, report, save);
    assert.equal(report.samples.length, 5); assert(report.samples.every(row => row.status === 'passed'));
    report.measurementCompleted = true; report.ok = true; report.status = 'baseline-measured';
    return report;
  } catch (error) { report.status = 'failed'; report.errors.push(String(error?.stack || error)); throw error; }
  finally { report.finishedAt = new Date().toISOString(); await save(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(report => { if (report) console.log(JSON.stringify({ status: report.status, measurementCompleted: report.measurementCompleted, samples: report.samples.length })); })
    .catch(error => { console.error(error.stack || error); process.exitCode = 1; });
}
