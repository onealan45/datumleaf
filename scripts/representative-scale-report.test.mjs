import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRepresentativeScaleProject, REPRESENTATIVE_SCALE_CASES } from '../tests/fixtures/representative-scale.mjs';
import { representativeScaleEvidenceErrors, representativeScaleVerifiers } from './representative-scale-report.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const hash = text => createHash('sha256').update(text).digest('hex');
const htmlSha256 = hash('unit-test HTML; not measured acceptance evidence');
let fixture;
before(async () => {
  const samples = Array.from({ length: 20 }, (_, index) => ({ elapsedMs: index + 1, confirmed: true }));
  fixture = {
    schema: 'datumleaf.representative-scale/v1', ok: true, mode: 'full', status: 'completed',
    acceptance: { performanceTargetsConfirmed: false, certified: false },
    environment: { platform: 'win32', protocol: 'file:', offline: true, freshContextPerCase: true, freshBrowserPerCase: true,
      viewport: { width: 1920, height: 1080 }, node: 'unit fixture', browser: 'unit fixture', browserExecutable: 'fixture.exe',
      userAgent: 'unit fixture', headless: false, hardware: { totalMemoryBytes: 16 * 1024 ** 3, logicalCpus: 16, windows: { gpuAdapters: [{}] } } },
    html: { sha256: htmlSha256, bytes: 100 }, verifiers: await representativeScaleVerifiers(root),
    pageErrors: [], consoleErrors: [], httpRequests: [], crashes: [],
    cases: REPRESENTATIVE_SCALE_CASES.filter(entry => entry.required).map(expected => {
      const { project } = createRepresentativeScaleProject(expected.definitions, expected.occurrences);
      const canonical = JSON.stringify(project);
      const initial = { bodyCount: expected.occurrences, exactValidBodies: expected.occurrences, visibleBodies: expected.occurrences,
        sourceGeometryCount: expected.definitions, volumeChecks: expected.occurrences, uniqueVolumeChecks: expected.definitions,
        errors: [], geometryErrors: [], occurrenceFaceCount: 1, uniqueSourceFaceCount: 1, triangles: 1, families: Array(5).fill('unit fixture') };
      return { id: expected.id, status: 'completed', fixture: { sha256: hash(canonical + '\n'), definitions: expected.definitions,
        occurrences: expected.occurrences, uniqueGeometrySignatures: expected.definitions }, initial, final: initial,
        documentIntegrity: { initialCanonicalSha256: hash(canonical), finalCanonicalSha256: hash(canonical) },
        browserLaunchMs: 1, coldStartTotalMs: 2, openAndExactRebuildMs: 1,
        webgl: { renderer: 'Unit fixture hardware GPU', unmaskedInfoAvailable: true, softwareDetected: false },
        selectionLatency: { tree: { samples, p95Ms: 19 }, viewport: { samples, p95Ms: 19 } },
        orbit: { input: 'real pointer drag', completedSceneRenders: 20, pointerMoves: 20, maxDirectionDisplacement: 1,
          completionIntervalsMs: [1, 2, 3], p95ObservedRenderIntervalMs: 3 },
        hideRestore: { hiddenBodies: expected.occurrences - 1, affectedBodies: 1, restoredBodies: expected.occurrences },
        memory: { samples: Array(2).fill({ browserProcesses: { privateBytes: 1 } }), samplingErrors: [], budgetExceeded: false, budgetBytes: 1 },
        soak: { durationMs: 1800000, activeOrbitMs: 1800000, trustedPointerEvents: 600, maximumTrustedInputGapMs: 1000,
          samples: Array(20).fill({ completedSceneRenders: 1, maxDirectionDisplacement: 1 }) },
        openCloseCycles: { samples: Array.from({ length: 20 }, (_, i) => ({ openBodies: 10000, closedBodies: 0,
          dataPreserved: true, releasedKernel: { retainedShapeEntries: 0 }, openKernelGeneration: 2 * i + 1,
          closedKernelGeneration: 2 * i + 2, afterCloseMemory: { browserProcesses: { privateBytes: 1 } } })),
          method: 'file input open; UI Clear with confirmation; same application page; product-managed worker lifecycle',
          memoryRetention: { assessment: 'measurements-require-baseline-review' } } };
    }),
  };
});
test('a complete synthetic contract fixture is accepted; it is not a performance measurement', async () => {
  assert.deepEqual(await representativeScaleEvidenceErrors(root, fixture, { htmlSha256 }), []);
});
for (const [name, mutate, reason] of [
  ['baseline substitution', r => { r.mode = 'baseline'; }, /baseline run/],
  ['stale artifact', r => { r.html.sha256 = hash('old HTML'); }, /different HTML/],
  ['stale equipment source', r => { r.verifiers.at(-1).sha256 = hash('old generator'); }, /equipment source/],
  ['software rendering', r => { r.cases[0].webgl.softwareDetected = true; }, /hardware WebGL/],
  ['wrong platform', r => { r.environment.platform = 'linux'; }, /Windows browser/],
  ['simple duplicate geometry', r => { r.cases[2].fixture.uniqueGeometrySignatures = 1; }, /diversity/],
  ['missing independent definitions', r => { r.cases.pop(); }, /required representative cases|Missing case/],
  ['short soak', r => { r.cases[2].soak.durationMs = 1799999; }, /30 minutes/],
  ['synthetic pointer activity', r => { r.cases[2].soak.trustedPointerEvents = 0; }, /30 minutes/],
  ['omitted reopen cycles', r => { r.cases[2].openCloseCycles.samples.pop(); }, /Twenty real/],
  ['retained native shapes', r => { r.cases[2].openCloseCycles.samples[19].releasedKernel.retainedShapeEntries = 1; }, /BRep release/],
  ['incorrect latency percentile', r => { r.cases[0].selectionLatency.tree.p95Ms = 1; }, /p95 is inconsistent/],
  ['browser crash', r => { r.crashes.push({ kind: 'page-crash' }); }, /crashes must/],
]) test('rejects ' + name, async () => {
  const changed = structuredClone(fixture); mutate(changed);
  const errors = await representativeScaleEvidenceErrors(root, changed, { htmlSha256 });
  assert.match(errors.join('\n'), reason);
});
