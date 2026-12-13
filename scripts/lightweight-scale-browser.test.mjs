import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { containedArtifact, parseOptions, validateColdState, validateMemory, validateProducer, validateSelectedState } from './formcad-lightweight-scale-browser.mjs';

const clone = value => structuredClone(value);
const hash = 'a'.repeat(64);
const artifact = { path: 'fixture.mcad', bytes: 100, sha256: hash };
const fixture = { projectId: 'fixture', documentHash: hash, definitionCount: 5, occurrenceCount: 10 };
const prior = { applied: -1, revision: 0 };
const cold = { projectId: fixture.projectId, hash, applied: -1, revision: 2, exactBodies: 0, topologyEntries: 0, worker: false, errors: [],
  readiness: { mode: 'lightweight', exactGeometry: false, retainedVariantCount: 0, selectedScope: null,
    preview: { bodies: 10, templates: 5, exactTopologyEntries: 0 } } };
const geometry = { valid: true, brepValid: true, solidCount: 1, volume: 100, bounds: [[0, 0, 0], [10, 10, 1]] };
const target = { bodyId: 'occ:body', partId: 'part', sourceBodyId: 'body', sourceKey: 'source', occurrencePath: ['occ'],
  expectedVolumeMm3: 100, expectedLocalBounds: geometry.bounds, expectedWorldBounds: [[20, 0, 0], [30, 10, 1]],
  nativeRenderTransform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 0, 0, 1] };
const scope = { kind: 'part-variant', documentHash: hash, partId: 'part', exactGeometry: true, parameterOverrides: {},
  placementAuthority: 'authored-unmated-placement', localBodies: [{ bodyId: 'body', geometry }], occurrencePaths: [['occ']] };
const selected = { ...cold, worker: true, readiness: { ...cold.readiness, selectedPreviewBodyId: target.bodyId,
  selectedScope: scope, evaluatedPartIds: ['part'], retainedVariantCount: 1, hydrating: false } };
const nativeMemory = { retainedShapeEntries: 0, retainedAssemblySolutions: 0, retainedHydratedVariants: 1, retainedHydratedBodies: 1, wasmHeapBytes: 16777216 };
const response = { status: 'exact', documentHash: hash, projectId: 'fixture', revision: 2, scope,
  evaluation: { evaluatedPartIds: ['part'], retainedVariantCount: 1 },
  bodies: [{ bodyId: target.bodyId, sourceBodyId: 'body', sourceKey: 'source', hasMesh: true,
    occurrenceInstance: { occurrencePath: ['occ'], definition: { kind: 'part', partId: 'part' } },
    geometry: { ...geometry, bounds: target.expectedWorldBounds }, renderTransform: target.nativeRenderTransform, error: null, lastValid: false }] };
const producer = { schema: 'datumleaf.preview-scale-fixture/v1', ok: true, errors: [], browserStarted: false, formalReleaseEvidence: false,
  inputsStable: true, inputs: { digest: hash }, finalInputs: { digest: hash }, workerDisposedBeforeEncoding: true,
  fullExactBuild: { completed: true, originalGateChanged: false, originalKernelGateTimeoutMs: 300000, withinOriginal300sGate: false },
  fullExactBuildMs: 529572, occurrenceCount: 10, definitionCount: 5, canonicalFileSha256: hash, artifacts: { canonical: artifact },
  geometry: { exactBodies: 10, analyticVolumeChecks: 10, analyticBoundsChecks: 10, authoredPlacementChecks: 10, templates: 5, sourceDefinitions: 5, familyCount: 5 } };
const memory = { expectedPids: [101, 102, 103], missingPids: [], privateBytes: 65, workingSetBytes: 95,
  processes: [{ id: 101, type: 'browser', privateBytes: 20, workingSetBytes: 30 },
    { id: 102, type: 'renderer', privateBytes: 40, workingSetBytes: 60 },
    { id: 103, type: 'owned-descendant', privateBytes: 5, workingSetBytes: 5 }] };

test('CLI permits source checks without permitting a headless/software browser mode', () => {
  const options = parseOptions(['--fixtures', 'fixture', '--validate-only', '--channel', 'msedge']);
  assert(options.validateOnly); assert.equal(options.channel, 'msedge');
  for (const args of [[], ['--fixtures', 'a', '--fixtures', 'b'], ['--fixtures', 'a', '--unknown', 'x'],
    ['--fixtures', 'a', '--headless', 'true'], ['--fixtures', 'a', '--channel', 'chromium'],
    ['--fixtures', 'a', '--channel', 'chrome', '--executable', 'x'],
    ['--fixtures', 'a', '--cold-timeout-ms', 'NaN'], ['--fixtures', 'a', '--exact-timeout-ms', '900001'],
    ['--fixtures', 'a', '--memory-budget-mib', '0']]) assert.throws(() => parseOptions(args));
});

test('artifact references cannot escape the immutable fixture directory', () => {
  assert.equal(containedArtifact('/tmp/fixture', artifact), resolve('/tmp/fixture/fixture.mcad'));
  for (const path of ['../fixture.mcad', '/fixture.mcad', 'C:\\fixture.mcad', 'sub/../fixture.mcad', './fixture.mcad', 'sub//fixture.mcad']) {
    assert.throws(() => containedArtifact('/tmp/fixture', { ...artifact, path }));
  }
  assert.throws(() => containedArtifact('/tmp/fixture', { ...artifact, sha256: 'unbound' }));
});

test('producer full-build 300-second failure remains a failure and is never relabeled as preview timing', () => {
  validateProducer(producer);
  for (const mutate of [p => p.fullExactBuild.completed = false, p => p.fullExactBuild.withinOriginal300sGate = true,
    p => p.fullExactBuild.originalGateChanged = true, p => p.fullExactBuildMs = 0,
    p => p.workerDisposedBeforeEncoding = false, p => p.geometry.analyticBoundsChecks = 9,
    p => p.canonicalFileSha256 = 'b'.repeat(64), p => p.finalInputs.digest = 'b'.repeat(64)]) {
    const value = clone(producer); mutate(value); assert.throws(() => validateProducer(value));
  }
});

test('cold display cache cannot create native authority or hide stale topology', () => {
  validateColdState(cold, prior, fixture);
  for (const mutate of [s => s.applied = 2, s => s.exactBodies = 1, s => s.topologyEntries = 1,
    s => s.worker = true, s => s.readiness.exactGeometry = true, s => s.readiness.retainedVariantCount = 1,
    s => s.readiness.preview.bodies = 9, s => s.hash = 'b'.repeat(64)]) {
    const value = clone(cold); mutate(value); assert.throws(() => validateColdState(value, prior, fixture));
  }
});

test('selected native receipt verifies local and placed geometry without promoting the whole project', () => {
  const result = validateSelectedState(selected, cold, target, { instances: [target] }, nativeMemory, response);
  assert.equal(result.occurrenceGeometryChecks, 1); assert.equal(result.globalExact, false);
  for (const mutate of [s => s.applied = 2, s => s.readiness.exactGeometry = true,
    s => s.topologyEntries = 1, s => s.readiness.selectedScope.partId = 'other',
    s => s.readiness.selectedScope.localBodies[0].geometry.volume = 90,
    s => s.readiness.selectedScope.localBodies[0].geometry.bounds[1][0] = 11]) {
    const value = clone(selected); mutate(value);
    assert.throws(() => validateSelectedState(value, cold, target, { instances: [target] }, nativeMemory, response));
  }
});

test('selected native occurrence mismatch, missing geometry, extra full cache and stale result are refused', () => {
  for (const mutate of [r => r.documentHash = 'b'.repeat(64), r => r.bodies = [],
    r => r.bodies[0].geometry.bounds[0][0] = 19, r => r.bodies[0].renderTransform[12] = 21,
    r => r.bodies[0].geometry.brepValid = false, r => r.bodies[0].hasMesh = false,
    r => r.bodies.push(clone(r.bodies[0]))]) {
    const value = clone(response); mutate(value);
    assert.throws(() => validateSelectedState(selected, cold, target, { instances: [target] }, nativeMemory, value));
  }
  for (const field of ['retainedShapeEntries', 'retainedAssemblySolutions']) {
    assert.throws(() => validateSelectedState(selected, cold, target, { instances: [target] }, { ...nativeMemory, [field]: 1 }, response));
  }
});

test('full owned browser process sum includes utility descendants and refuses missing PIDs or invalid totals', () => {
  validateMemory(memory);
  for (const mutate of [m => m.missingPids.push(103), m => m.processes.pop(),
    m => m.processes.push(clone(m.processes[0])), m => m.expectedPids.push(104),
    m => m.processes[1].type = 'unknown', m => m.privateBytes = 60,
    m => m.processes[0].privateBytes = NaN]) {
    const value = clone(memory); mutate(value); assert.throws(() => validateMemory(value));
  }
});
