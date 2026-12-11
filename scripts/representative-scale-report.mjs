import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createRepresentativeScaleProject, REPRESENTATIVE_SCALE_CASES } from '../tests/fixtures/representative-scale.mjs';

export const REPRESENTATIVE_SCALE_VERIFIERS = Object.freeze([
  'scripts/formcad-representative-browser.mjs',
  'scripts/representative-scale-report.mjs',
  'scripts/measurement-deadline.mjs',
  'tests/fixtures/representative-scale.mjs',
  'src/static/formcad-equipment.js',
]);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const finitePositive = (value) => Number.isFinite(value) && value > 0;
const percentile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * fraction) - 1)];
const finiteNonnegative = value => Number.isFinite(value) && value >= 0;

function trend(points) {
  if (points.length < 3 || points.some(point => !point.every(Number.isFinite))) return null;
  const x = points.map(point => point[0]), y = points.map(point => point[1]);
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const mx = mean(x), my = mean(y), variance = x.reduce((sum, value) => sum + (value - mx) ** 2, 0);
  if (!(variance > 0)) return null;
  const slope = points.reduce((sum, point) => sum + (point[0] - mx) * (point[1] - my), 0) / variance;
  const thirds = [0, 1, 2].map(index => mean(y.slice(Math.floor(index * y.length / 3), Math.floor((index + 1) * y.length / 3))));
  return { samples: points.length, firstBytes: y[0], lastBytes: y.at(-1), growthBytes: y.at(-1) - y[0],
    rangeBytes: Math.max(...y) - Math.min(...y), slope, windowMeanBytes: thirds,
    sustainedPositiveTrend: slope > 0 && thirds[1] > thirds[0] && thirds[2] > thirds[1] };
}

// Describes the raw measurements; no arbitrary growth allowance certifies a
// leak-free process. Release acceptance additionally needs a bound review.
export function representativeMemoryAssessment(entry) {
  const samples = entry.memory?.samples ?? [];
  const cycles = entry.openCloseCycles?.samples ?? [];
  const warmupCycles = Math.min(5, Math.floor(cycles.length / 3));
  const postWarmup = cycles.slice(warmupCycles).map((cycle, index) => [index + warmupCycles + 1, cycle.afterCloseMemory?.browserProcesses?.privateBytes]);
  const soakSamples = samples.filter(sample => sample.label === 'continuous-ui-soak');
  return { status: 'measured-review-required', maximumPrivateBytes: Math.max(0, ...samples.map(sample => sample.browserProcesses?.privateBytes ?? NaN)),
    warmupCycles, cycles: trend(postWarmup), soak: trend(soakSamples.map(sample => [sample.elapsedMs / 60000, sample.browserProcesses?.privateBytes])),
    soakSampleSpanMs: soakSamples.length > 1 ? soakSamples.at(-1).elapsedMs - soakSamples[0].elapsedMs : 0,
    slopeUnits: { cycles: 'bytes per cycle', soak: 'bytes per minute' } };
}

function memorySampleErrors(samples, budget, prefix) {
  const errors = [];
  if (!Array.isArray(samples) || !samples.length) return [prefix + 'raw process-memory samples are absent.'];
  for (const sample of samples) {
    const processes = sample.browserProcesses?.processes;
    if (!Array.isArray(processes) || !processes.length || processes.some(process => !Number.isInteger(process.id) || process.id <= 0
      || !finiteNonnegative(process.privateBytes) || process.error) || new Set(processes.map(process => process.id)).size !== processes.length
      || !processes.some(process => process.type === 'browser' && process.privateBytes > 0) || !processes.some(process => process.type === 'renderer' && process.privateBytes > 0)
      || !Array.isArray(sample.browserProcesses?.missingPids) || sample.browserProcesses.missingPids.length) {
      errors.push(prefix + 'complete measured browser/renderer process rows are required.'); break;
    }
    const actual = processes.reduce((sum, process) => sum + process.privateBytes, 0);
    if (actual !== sample.browserProcesses.privateBytes) { errors.push(prefix + 'process-memory sum is inconsistent.'); break; }
    if (actual > budget) { errors.push(prefix + 'actual measured memory exceeds its recorded budget.'); break; }
  }
  return errors;
}

function acceptanceReviewErrors(report, review, reportSha256) {
  const errors = [], criteria = review?.criteria;
  if (review?.schema !== 'datumleaf.representative-scale-review/v1' || review.status !== 'accepted'
    || !/^[a-f0-9]{64}$/.test(reportSha256 || '') || review.reportSha256 !== reportSha256
    || typeof review.rationale !== 'string' || review.rationale.trim().length < 20) {
    return ['Full T16 release acceptance needs an explicit baseline review bound to these actual report bytes.'];
  }
  const required = ['coldStartMs', 'selectionP95Ms', 'renderP95Ms', 'maximumPrivateBytes',
    'maximumCycleGrowthBytes', 'maximumCycleSlopeBytesPerCycle', 'maximumSoakGrowthBytes', 'maximumSoakSlopeBytesPerMinute'];
  if (!criteria || required.some(key => !finiteNonnegative(criteria[key]))
    || ['coldStartMs', 'selectionP95Ms', 'renderP95Ms', 'maximumPrivateBytes'].some(key => !finitePositive(criteria[key]))) {
    return ['The baseline review must state finite numerical acceptance criteria, including retained memory.'];
  }
  for (const entry of report.cases ?? []) {
    const prefix = entry.id + ': ', memory = representativeMemoryAssessment(entry);
    if (entry.coldStartTotalMs > criteria.coldStartMs
      || ['tree', 'viewport'].some(key => entry.selectionLatency?.[key]?.p95Ms > criteria.selectionP95Ms)
      || entry.orbit?.p95ObservedRenderIntervalMs > criteria.renderP95Ms) errors.push(prefix + 'measured performance exceeds the reviewed criteria.');
    if (memory.maximumPrivateBytes > criteria.maximumPrivateBytes) errors.push(prefix + 'measured memory exceeds the reviewed criteria.');
    if (entry.id !== 'equipment-1000x10000') continue;
    for (const [kind, growth, slope] of [['cycles', 'maximumCycleGrowthBytes', 'maximumCycleSlopeBytesPerCycle'],
      ['soak', 'maximumSoakGrowthBytes', 'maximumSoakSlopeBytesPerMinute']]) {
      const measured = memory[kind];
      if (!measured || measured.sustainedPositiveTrend || measured.growthBytes > criteria[growth] || measured.slope > criteria[slope]) {
        errors.push(prefix + kind + ' memory is incomplete, persistently increasing, or exceeds the reviewed baseline.');
      }
    }
  }
  return errors;
}
export async function representativeScaleVerifiers(root) {
  return Promise.all(REPRESENTATIVE_SCALE_VERIFIERS.map(async (path) => ({ path, sha256: digest(await readFile(resolve(root, path))) })));
}

export async function representativeScaleEvidenceErrors(root, report, { requireFull = true, htmlSha256, requireAcceptanceReview = false, acceptanceReview, reportSha256 } = {}) {
  const errors = [];
  const check = (condition, message) => { if (!condition) errors.push(message); };
  check(report?.schema === 'datumleaf.representative-scale/v1', 'Unexpected representative scale report schema.');
  if (report?.schema !== 'datumleaf.representative-scale/v1') return errors;
  check(report?.ok === true && report?.status === 'completed', 'The representative run did not complete successfully.');
  if (!report || typeof report !== 'object') return errors;
  check(!requireFull || report.mode === 'full', 'A baseline run cannot satisfy full T16 evidence.');
  check(report.acceptance?.performanceTargetsConfirmed === false && report.acceptance?.certified === false, 'Proposed performance targets must not be presented as confirmed certification.');
  check(report.environment?.protocol === 'file:' && report.environment?.offline === true && report.environment?.freshContextPerCase === true && report.environment?.freshBrowserPerCase === true, 'The run must use fresh browsers and offline file contexts.');
  check(report.environment?.viewport?.width === 1920 && report.environment?.viewport?.height === 1080, 'The reference viewport must be 1920 by 1080.');
  check(typeof report.environment?.node === 'string' && typeof report.environment?.browser === 'string', 'Node and browser versions are required.');
  check(typeof report.environment?.browserExecutable === 'string' && report.environment.browserExecutable.length > 0
    && typeof report.environment?.userAgent === 'string' && report.environment.userAgent.length > 0, 'Browser executable and actual user agent are required.');
  check(finitePositive(report.environment?.hardware?.totalMemoryBytes) && finitePositive(report.environment?.hardware?.logicalCpus), 'Measured CPU and host memory inventory is required.');
  if (report.environment?.platform === 'win32') check(report.environment?.hardware?.windows?.gpuAdapters?.length > 0, 'Windows GPU adapter inventory is required independently of the actual WebGL renderer.');
  if (requireFull) {
    check(report.environment?.platform === 'win32' && report.environment.headless === false, 'Full T16 must run in a visible Windows browser.');
    check(report.environment?.hardware?.totalMemoryBytes >= 15 * 1024 ** 3, 'Full T16 requires the nominal 16 GB reference memory class, allowing OS-reserved memory.');
  }
  check(/^[0-9a-f]{64}$/.test(report.html?.sha256 || '') && finitePositive(report.html?.bytes), 'The measured HTML bytes must have a SHA-256.');
  if (htmlSha256) check(report.html?.sha256 === htmlSha256, 'The report refers to a different HTML artifact.');
  const expectedVerifiers = await representativeScaleVerifiers(root);
  check(JSON.stringify(report.verifiers) === JSON.stringify(expectedVerifiers), 'Verifier, fixture generator, or equipment source differs from the recorded source.');
  for (const field of ['pageErrors', 'consoleErrors', 'httpRequests', 'crashes']) check(Array.isArray(report[field]) && report[field].length === 0, field + ' must be present and empty.');
  check(!report.cleanupErrors?.length, 'Browser cleanup failed; the measurement lifecycle did not finish.');
  const required = requireFull ? REPRESENTATIVE_SCALE_CASES.filter((entry) => entry.required) : REPRESENTATIVE_SCALE_CASES.filter((entry) => report.cases?.some((item) => item.id === entry.id));
  check(Array.isArray(report.cases) && report.cases.length === required.length && required.length > 0, 'The required representative cases are missing or duplicated.');
  for (const expected of required) {
    const entry = report.cases?.find((item) => item.id === expected.id);
    if (!entry) { errors.push('Missing case ' + expected.id); continue; }
    const prefix = expected.id + ': ';
    check(entry.status === 'completed', prefix + 'case did not complete.');
    const generated = createRepresentativeScaleProject(expected.definitions, expected.occurrences);
    const canonical = JSON.stringify(generated.project);
    check(entry.fixture?.sha256 === digest(canonical + '\n'), prefix + 'fixture differs from the required rich equipment geometry.');
    check(entry.fixture?.definitions === expected.definitions && entry.fixture?.occurrences === expected.occurrences && entry.fixture?.uniqueGeometrySignatures === expected.definitions, prefix + 'definition or occurrence diversity does not match.');
    check(entry.initial?.bodyCount === expected.occurrences && entry.initial?.exactValidBodies === expected.occurrences && entry.initial?.visibleBodies === expected.occurrences, prefix + 'exact occurrence count/validity is incomplete.');
    check(entry.initial?.sourceGeometryCount === expected.definitions && entry.initial?.volumeChecks === expected.occurrences && entry.initial?.uniqueVolumeChecks === expected.definitions, prefix + 'source geometry/analytic volume coverage is incomplete.');
    check(entry.initial?.errors?.length === 0 && entry.initial?.geometryErrors?.length === 0, prefix + 'exact geometry reported errors.');
    check(finitePositive(entry.initial?.occurrenceFaceCount) && finitePositive(entry.initial?.uniqueSourceFaceCount) && finitePositive(entry.initial?.triangles) && entry.initial?.families?.length === 5, prefix + 'measured complexity counts are missing.');
    check(entry.documentIntegrity?.initialCanonicalSha256 === digest(canonical) && entry.documentIntegrity?.finalCanonicalSha256 === digest(canonical), prefix + 'the project data changed during view interactions.');
    check(finitePositive(entry.browserLaunchMs) && finitePositive(entry.coldStartTotalMs) && finitePositive(entry.openAndExactRebuildMs), prefix + 'cold timing is missing.');
    check(typeof entry.webgl?.renderer === 'string' && typeof entry.webgl?.softwareDetected === 'boolean', prefix + 'actual WebGL renderer is missing.');
    if (requireFull) check(entry.webgl?.softwareDetected === false && entry.webgl.unmaskedInfoAvailable === true,
      prefix + 'full T16 requires observed hardware WebGL rendering, not a software renderer.');
    for (const key of ['tree', 'viewport']) {
      const samples = entry.selectionLatency?.[key]?.samples;
      check(Array.isArray(samples) && samples.length >= (requireFull ? 20 : 3) && samples.every((sample) => finitePositive(sample.elapsedMs) && sample.confirmed === true), prefix + key + ' selection samples are incomplete.');
      if (samples?.length) check(Math.abs(entry.selectionLatency[key].p95Ms - percentile(samples.map((sample) => sample.elapsedMs), 0.95)) < 0.001, prefix + key + ' selection p95 is inconsistent.');
    }
    const orbit = entry.orbit;
    check(orbit?.input === 'real pointer drag' && finitePositive(orbit.completedSceneRenders) && orbit.pointerMoves > 2 && orbit.maxDirectionDisplacement > 1e-4, prefix + 'pointer-driven render evidence is missing.');
    check(Array.isArray(orbit?.completionIntervalsMs) && orbit.completionIntervalsMs.length > 0 && finitePositive(orbit.p95ObservedRenderIntervalMs), prefix + 'completed-render intervals are missing.');
    if (orbit?.completionIntervalsMs?.length) check(Math.abs(orbit.p95ObservedRenderIntervalMs - percentile(orbit.completionIntervalsMs, 0.95)) < 0.001, prefix + 'render p95 is inconsistent.');
    check(entry.hideRestore?.hiddenBodies === expected.occurrences - entry.hideRestore?.affectedBodies && entry.hideRestore?.restoredBodies === expected.occurrences, prefix + 'visibility round trip failed.');
    check(entry.final?.bodyCount === expected.occurrences && entry.final?.exactValidBodies === expected.occurrences && entry.final?.volumeChecks === expected.occurrences && entry.final?.geometryErrors?.length === 0, prefix + 'final geometry/volume coverage is incomplete.');
    const samples = entry.memory?.samples;
    check(Array.isArray(samples) && samples.length > 1 && samples.every((sample) => finitePositive(sample.browserProcesses?.privateBytes)), prefix + 'scoped browser-process memory is missing.');
    check(entry.memory?.samplingErrors?.length === 0, prefix + 'memory sampling did not complete reliably.');
    check(entry.memory?.budgetExceeded === false && finitePositive(entry.memory?.budgetBytes), prefix + 'memory budget was exceeded or not recorded.');
    check(entry.memory?.budgetBytes === report.settings?.memoryBudgetBytes, prefix + 'case memory budget differs from the run setting.');
    errors.push(...memorySampleErrors(samples, entry.memory?.budgetBytes, prefix));
  }
  if (requireFull) {
    const stress = report.cases?.find((entry) => entry.id === 'equipment-1000x10000');
    const soak = stress?.soak;
    check(soak?.durationMs >= 30 * 60_000 && soak.activeOrbitMs >= soak.durationMs * 0.6 && soak.trustedPointerEvents >= 600 && soak.maximumTrustedInputGapMs <= 30_000, 'The worst-case scene needs 30 minutes of continuous real UI interaction.');
    check(soak?.samples?.length >= 20 && soak.samples.every((sample) => sample.completedSceneRenders > 0 && sample.maxDirectionDisplacement > 1e-4), 'The soak lacks rendered camera-motion evidence.');
    const cycles = stress?.openCloseCycles?.samples;
    check(Array.isArray(cycles) && cycles.length >= 20 && cycles.every((cycle) => cycle.openBodies === 10000 && cycle.closedBodies === 0 && cycle.dataPreserved === true && cycle.releasedKernel?.retainedShapeEntries === 0 && finitePositive(cycle.openKernelGeneration) && finitePositive(cycle.closedKernelGeneration) && finitePositive(cycle.afterCloseMemory?.browserProcesses?.privateBytes)), 'Twenty real open/clear/reopen cycles with data, BRep release, and memory checks are required.');
    check(stress?.openCloseCycles?.method === 'file input open; UI Clear with confirmation; same application page; product-managed worker lifecycle', 'Open/close cycles must not be replaced by killing browser contexts.');
    check(stress?.openCloseCycles?.memoryRetention?.assessment === 'measurements-require-baseline-review', 'Memory retention must report measured growth without an unsupported leak-free claim.');
    for (const cycle of cycles ?? []) errors.push(...memorySampleErrors([cycle.afterCloseMemory], stress?.memory?.budgetBytes, 'open/clear cycle: '));
    const memory = representativeMemoryAssessment(stress ?? {});
    check(memory.soak?.samples >= 20 && memory.soakSampleSpanMs >= soak?.durationMs * 0.8,
      'The 30-minute soak needs actual process-memory samples spanning its active duration.');
    if (requireAcceptanceReview) errors.push(...acceptanceReviewErrors(report, acceptanceReview, reportSha256));
  }
  return errors;
}
