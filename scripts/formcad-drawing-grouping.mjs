import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { prepareStudioV5Project } from '../src/static/studio-project-v5.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--static', '--report'].includes(process.argv[index]) && process.argv[index + 1]);
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
const staticDir = resolve(root, options.static || process.env.PARTMODE_STATIC_DIR || 'src/static');
const reportPath = resolve(root, options.report || 'reports/drawing-grouping/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fixturePath = resolve(root, 'tests/fixtures/equipment-workflow/equipment-ap242-mm.step');
const fixture = await readFile(fixturePath);
const workerSource = await readFile(resolve(staticDir, 'studio-kernel.worker.js'), 'utf8');
const edgeClasses = ['visible', 'hidden', 'regularVisible', 'regularHidden', 'tangentVisible', 'tangentHidden'];
const report = {
  schema: 'datumleaf.drawing-grouping/v1', ok: false,
  verifier: { path: 'scripts/formcad-drawing-grouping.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))),
    dependencies: [{ path: 'tests/fixtures/equipment-workflow/equipment-ap242-mm.step', sha256: hash(fixture) }] },
  environment: { platform: process.platform, node: process.version, inputs: Object.fromEntries(await Promise.all([
    'studio-kernel.worker.js', 'vendor/replicad.module.js', 'vendor/replicad-oc.module.js', 'vendor/replicad_single.wasm',
  ].map(async path => [path, hash(await readFile(resolve(staticDir, path)))]))) },
  comparison: { kind: 'svg-primitive-multiset-by-native-edge-class', coordinateResolutionMm: 1e-9,
    viewBoxToleranceMm: 1e-9, svgCoordinateResolutionMm: 1e-5,
    preserved: ['line endpoints', 'quadratic and cubic control points', 'arc radii and rotation', 'arc flags', 'primitive multiplicity', 'all six edge classes'] },
  checks: {},
};

const rounded = value => {
  assert(Number.isFinite(value));
  return Math.round(value * 1e9) / 1e9;
};
const point = values => values.map(rounded);
const samePoint = (left, right) => left[0] === right[0] && left[1] === right[1];
const unoriented = (forward, reverse) => [JSON.stringify(forward), JSON.stringify(reverse)].sort()[0];
function primitives(paths) {
  const result = [];
  const arity = { M: 2, L: 2, Q: 4, C: 6, A: 7, Z: 0 };
  for (const path of paths) {
    const tokenPattern = /[MLQCAZ]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/gu;
    assert.equal(path.replace(tokenPattern, '').replace(/[\s,]/gu, ''), '', 'Unsupported SVG syntax must be rejected');
    const tokens = [...path.matchAll(tokenPattern)].map(match => match[0]);
    let cursor = 0, current, start;
    while (cursor < tokens.length) {
      const command = tokens[cursor++];
      assert(Object.hasOwn(arity, command), 'Each emitted SVG primitive needs an explicit command');
      const values = tokens.slice(cursor, cursor + arity[command]).map(Number);
      assert.equal(values.length, arity[command]);
      values.forEach(value => assert(Number.isFinite(value)));
      cursor += values.length;
      if (command === 'M') { current = point(values); start = current; continue; }
      assert(current && start);
      const end = command === 'Z' ? start : point(values.slice(-2));
      if (command === 'L' || command === 'Z') {
        if (command !== 'Z' || !samePoint(current, end)) result.push(unoriented(['L', current, end], ['L', end, current]));
      } else if (command === 'Q') {
        const control = point(values.slice(0, 2));
        result.push(unoriented(['Q', current, control, end], ['Q', end, control, current]));
      } else if (command === 'C') {
        const first = point(values.slice(0, 2)), second = point(values.slice(2, 4));
        result.push(unoriented(['C', current, first, second, end], ['C', end, second, first, current]));
      } else if (command === 'A') {
        let [rx, ry, angle, large, sweep] = values;
        assert(rx > 0 && ry > 0 && [0, 1].includes(large) && [0, 1].includes(sweep));
        rx = rounded(rx); ry = rounded(ry);
        if (rx < ry) { [rx, ry] = [ry, rx]; angle += 90; }
        angle = rx === ry ? 0 : rounded(((angle % 180) + 180) % 180) % 180;
        result.push(unoriented(['A', current, rx, ry, angle, large, sweep, end],
          ['A', end, rx, ry, angle, large, 1 - sweep, current]));
      }
      current = end;
    }
  }
  return result.sort();
}
const canonicalView = view => Object.fromEntries(edgeClasses.map(key => [key, primitives(view[key])]));
assert.deepEqual(primitives(['M 0 0 L 1 2 L 3 4']), primitives(['M 3 4 L 1 2 M 1 2 L 0 0']));
assert.deepEqual(primitives(['M 0 0 Q 1 3 2 0']), primitives(['M 2 0 Q 1 3 0 0']));
assert.deepEqual(primitives(['M 0 0 C 1 3 4 2 5 0']), primitives(['M 5 0 C 4 2 1 3 0 0']));
assert.deepEqual(primitives(['M 0 0 A 4 2 30 0 1 5 3']), primitives(['M 5 3 A 4 2 210 0 0 0 0']));
assert.notDeepEqual(primitives(['M 0 0 A 4 2 30 0 1 5 3']), primitives(['M 0 0 A 4.001 2 30 0 1 5 3']));
assert.notDeepEqual(primitives(['M 0 0 L 1 2 L 3 4']), primitives(['M 0 0 L 1 2']));
assert.throws(() => primitives(['M 0 0 T 2 2']));

function matrix(x = 0, y = 0, z = 0, yaw = 0, roll = 0) {
  const a = yaw * Math.PI / 180, b = roll * Math.PI / 180;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  return [ca, sa, 0, 0, -sa * cb, ca * cb, sb, 0, sa * sb, -ca * sb, cb, 0, x, y, z, 1];
}
const red = 'Red block 紅色塊', blue = 'Blue bracket 藍支座', tube = 'Hollow frame tube 空心框架管', pin = 'Green pin 綠插銷';
const cases = [
  { id: 'separated-rotated', parts: [red, blue], matrices: [matrix(), matrix(40, 30, 5, 33)], frontGroups: 2 },
  { id: 'overlapping', parts: [red, red], matrices: [matrix(), matrix(5)], frontGroups: 1 },
  { id: 'contained', parts: [red, blue], matrices: [matrix(), matrix(1, 4, 7)], frontGroups: 1 },
  { id: 'coincident', parts: [red, red], matrices: [matrix(), matrix()], frontGroups: 1 },
  { id: 'touching', parts: [red, red], matrices: [matrix(), matrix(10)], frontGroups: 1 },
  { id: 'tolerance-touching', parts: [red, red], matrices: [matrix(), matrix(10 + 5e-8)], frontGroups: 1 },
  { id: 'hollow-clearance', parts: [tube, red], matrices: [matrix(), matrix(10, 10, 10)], frontGroups: 1 },
  { id: 'separated-depth-occlusion', parts: [red, red], matrices: [matrix(), matrix(0, 50)], frontGroups: 1 },
  { id: 'curved-separated-rotated', parts: [pin, pin], matrices: [matrix(), matrix(40, 30, 5, 33, 29)], frontGroups: 2 },
  { id: 'curved-occlusion', parts: [red, pin], matrices: [matrix(), matrix(5, 50, 2)], frontGroups: 1 },
];
const allViews = ['front', 'top', 'right', 'iso', {
  id: 'drawing-view-000001', name: 'Oblique', direction: [1 / 3, 2 / 3, -2 / 3], xAxis: [2 / Math.sqrt(5), -1 / Math.sqrt(5), 0],
}];
async function runCases(directory, selectedCases = cases, views = allViews) {
  const kernel = await createHeadlessKernel({ staticDir: directory });
  const results = {};
  try {
    await kernel.waitForKernel();
    const imported = await kernel.request({ kind: 'import-step-v5', requestId: 'grouping-import', projectId: 'grouping', revision: 1,
      filename: 'equipment.step', blob: new Blob([fixture]) }, 180000);
    for (const test of selectedCases) {
      const project = structuredClone(imported.project);
      project.assemblyDefinitions = [{ id: 'grouping-assembly', name: 'Projection overlap groups', parameters: [], mates: [],
        occurrencePatterns: [], explodedViews: [], sectionViews: [], metadata: {}, extensions: {},
        occurrences: test.parts.map((name, index) => ({ id: 'component-' + index, name: name + ' ' + index,
          definition: { kind: 'part', partId: project.partDefinitions.find(part => part.name === name).id },
          baseTransform: test.matrices[index], fixed: true, suppressed: false, visible: true })) }];
      project.rootDocument = { kind: 'assembly', assemblyId: 'grouping-assembly' };
      const document = prepareStudioV5Project(project);
      const result = await kernel.request({ kind: 'drawing-v5', requestId: 'grouping-' + test.id, projectId: document.projectId,
        revision: 2, document, views }, 180000);
      assert.deepEqual(result.errors, [], test.id);
      assert.equal(result.views.length, views.length);
      assert.equal(result.manifest.hlrPerformance.exactBodyInstanceCount, 2);
      results[test.id] = { views: result.views, performance: result.manifest.hlrPerformance };
    }
    return results;
  } finally { await kernel.dispose(); }
}

const temporary = [];
async function modifiedStatic(label, from, to) {
  assert.equal(workerSource.split(from).length - 1, 1, label + ' must replace exactly one expression');
  const directory = await mkdtemp(join(tmpdir(), 'datumleaf-hlr-' + label + '-'));
  temporary.push(directory);
  await cp(staticDir, directory, { recursive: true, dereference: true });
  const modified = workerSource.replace(from, to);
  await writeFile(resolve(directory, 'studio-kernel.worker.js'), modified);
  report[label] = { originalWorkerSha256: hash(workerSource), referenceWorkerSha256: hash(modified),
    replacements: [{ from, to, count: 1 }] };
  return directory;
}
try {
  const oracle = await modifiedStatic('wholeCompoundOracle',
    'drawingGroupedAssemblyPayload(compound, assemblyDrawing, camera, view)', 'drawingProjectionPayload(compound, camera)');
  const before = await runCases(oracle);
  const after = await runCases(staticDir);
  for (const test of cases) {
    const reference = before[test.id], actual = after[test.id];
    assert.deepEqual(actual.performance.placedCompoundEvidence, reference.performance.placedCompoundEvidence);
    assert.equal(actual.performance.projectionGroups.length, allViews.length);
    assert.equal(actual.performance.projectionGroups.find(group => group.view === 'front').groupCount, test.frontGroups, test.id);
    assert.equal(actual.performance.assemblyHlrPasses, actual.performance.projectionGroups.reduce((sum, group) => sum + group.groupCount, 0));
    const evidence = [];
    for (let index = 0; index < actual.views.length; index++) {
      const current = actual.views[index], original = reference.views[index];
      assert.equal(current.view, original.view);
      const currentPrimitives = canonicalView(current), originalPrimitives = canonicalView(original);
      assert.deepEqual(currentPrimitives, originalPrimitives, test.id + ' ' + current.view + ' primitive geometry/classification');
      current.viewBox.forEach((value, coordinate) => assert(Math.abs(value - original.viewBox[coordinate]) <= 1e-9,
        test.id + ' ' + current.view + ' native view box'));
      const missing = structuredClone(currentPrimitives);
      assert(missing.visible.length); missing.visible.pop();
      assert.notDeepEqual(missing, originalPrimitives, 'Missing visible geometry must be detected');
      const reclassified = structuredClone(currentPrimitives);
      reclassified.hidden.push(reclassified.visible.pop());
      assert.notDeepEqual(reclassified, originalPrimitives, 'Incorrect hidden classification must be detected');
      evidence.push({ view: current.view, primitiveSha256: hash(JSON.stringify(currentPrimitives)),
        counts: Object.fromEntries(edgeClasses.map(key => [key, currentPrimitives[key].length])), viewBox: current.viewBox });
    }
    report.checks[test.id] = { wholeCompoundGeometryMatched: true, groups: actual.performance.projectionGroups, views: evidence };
  }
  const independentParts = await modifiedStatic('negativeControl', '  const groups = new Map();',
    '  const groups = new Map();\n  parents.forEach((_, index) => { parents[index] = index; });');
  const occluded = cases.find(test => test.id === 'separated-depth-occlusion');
  const incorrect = await runCases(independentParts, [occluded], ['front']);
  const wrongView = canonicalView(incorrect[occluded.id].views[0]);
  const correctView = canonicalView(before[occluded.id].views[0]);
  assert.notDeepEqual(wrongView, correctView, 'Per-part HLR must fail the actual occlusion oracle');
  report.negativeControl.detected = true;
  report.negativeControl.wrongPrimitiveSha256 = hash(JSON.stringify(wrongView));
  report.negativeControl.correctPrimitiveSha256 = hash(JSON.stringify(correctView));
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error.stack }; }
finally {
  await Promise.all(temporary.map(directory => rm(directory, { recursive: true, force: true })));
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), negativeControlDetected: report.negativeControl?.detected,
  failure: report.failure?.message, report: reportPath }));
if (!report.ok) process.exitCode = 1;
