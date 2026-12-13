import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import * as runtime from '../src/static/studio-v5-runtime-document.js';
import { parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { solveStudioV5Assembly, studioV5TranslationMatrix, studioV5RotationMatrix, studioV5MultiplyMatrices } from '../src/static/studio-v5-assembly.js';
import { previewStudioAssemblyDrag } from '../src/static/studio-assembly-drag.js';
import { studioAdvancedMateExtension } from '../src/static/studio-advanced-mates.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = resolve(root, process.argv[2] || 'reports/prd-mechanism/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const report = { schema: 'datumleaf.prd-mechanism/v1', ok: false,
  verifier: { path: 'scripts/formcad-mechanism-acceptance.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, node: process.version }, tolerances: { placementMm: 1e-5, volumeMm3: 1e-6 }, checks: {} };
const source = JSON.parse(await readFile(resolve(root, 'tests/assembly-runtime/two-part-constrained.partmode.json'), 'utf8'));
const identity = studioV5TranslationMatrix([0, 0, 0]);
const near = (actual, expected, tolerance = 1e-6) => assert(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);
const matrixNear = (actual, expected) => actual.forEach((value, index) => near(value, expected[index], index >= 12 && index <= 14 ? 1e-5 : 1e-6));
const translated = (x, y, z) => studioV5TranslationMatrix([x, y, z]);
const rotated = (degrees) => studioV5MultiplyMatrices(translated(0, 0, 20), studioV5RotationMatrix([0, 0, 1], degrees));
const reference = (occurrenceId, datumId, role) => ({ ownerKind: 'datum', ownerId: datumId, occurrencePath: [occurrenceId], semanticPath: { role }, signature: { role } });
const datum = (id, origin, normal, xDirection) => ({ id, name: id, kind: 'plane', suppressed: false, definition: { origin, normal, xDirection } });
let kernel, revision = 0;
function projectFor(id) {
  const project = structuredClone(source); project.projectId = id; project.name = id;
  const base = project.partDefinitions[0], moving = project.partDefinitions[1];
  for (const [part, prefix] of [[base, 'base'], [moving, 'moving']]) {
    part.referenceGeometry.push({ id: `${prefix}-axis`, name: `${prefix} guide axis`, kind: 'axis', suppressed: false, definition: { origin: [0, 0, 0], direction: [0, 0, 1] } });
    part.referenceGeometry.push(datum(`${prefix}-station`, [0, 0, 0], [0, 0, 1], [1, 0, 0]));
  }
  const assembly = project.assemblyDefinitions[0];
  assembly.mates = []; assembly.occurrencePatterns = []; assembly.explodedViews = []; assembly.sectionViews = [];
  assembly.occurrences = [
    { id: 'ground', name: 'Fixed base', definition: { kind: 'part', partId: base.id }, baseTransform: identity, fixed: true, visible: true, suppressed: false },
    { id: 'moving', name: 'Moving carriage', definition: { kind: 'part', partId: moving.id }, baseTransform: translated(0, 0, 50), fixed: false, visible: true, suppressed: false },
  ];
  return runtime.canonicalStudioV5Project(project);
}
const assembly = (project) => runtime.studioV5RootAssembly(project);
const solve = (project) => solveStudioV5Assembly(project, project.rootDocument.assemblyId);
const basic = (kind, id, value = 0) => ({ id, name: id, kind, value, occurrenceIds: ['ground', 'moving'],
  references: [reference('ground', kind === 'distance' ? 'base-station' : 'base-axis', 'anchor'),
    reference('moving', kind === 'distance' ? 'moving-station' : 'moving-axis', 'moving')], suppressed: false });
function add(project, mates) { return mates.reduce((candidate, mate) => runtime.createStudioV5AssemblyMate(candidate, mate), project); }
function solution(project, dof) {
  const solved = solve(project); assert.deepEqual(solved.errors, []); assert.equal(solved.usedLastValid, false);
  assert.equal(solved.degreesOfFreedom.get('moving'), dof); assert.equal(solved.degreesOfFreedom.get('ground'), 0);
  matrixNear(solved.transforms.get('ground'), identity); return solved;
}
async function exact(project, expectations) {
  const result = await kernel.request({ kind: 'rebuild', requestId: `mechanism-rebuild-${++revision}`, projectId: project.projectId,
    revision, document: project }, 180_000);
  assert.deepEqual(result.errors, []); assert.equal(result.bodies.length, expectations.length);
  const bodies = expectations.map(({ id, volume, bounds }) => {
    const body = result.bodies.find((entry) => entry.occurrenceInstance.occurrenceId === id);
    assert(body?.geometry.valid && body.geometry.brepValid && !body.lastValid && !body.error); assert.equal(body.geometry.solidCount, 1);
    near(body.geometry.volume, volume); body.geometry.bounds.flat().forEach((value, index) => near(value, bounds.flat()[index], 1e-5));
    return { id, volume: body.geometry.volume, bounds: body.geometry.bounds };
  });
  return bodies;
}
const groundGeometry = { id: 'ground', volume: 1600, bounds: [[-10, -5, 0], [10, 5, 8]] };
const sliderGeometry = (station) => [groundGeometry, { id: 'moving', volume: 1344, bounds: [[-6, -4, station], [6, 4, station + 14]] }];
async function saveReopen(project, filename) {
  const text = JSON.stringify(runtime.canonicalStudioV5Project(project));
  await writeFile(resolve(dirname(reportPath), filename), text + '\n');
  const reopened = parseStudioV5Project(text); assert.equal(JSON.stringify(reopened), text); return reopened;
}

try {
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  let slider = add(projectFor('prd-slider-0-100'), [basic('slider', 'guide-slider'), {
    id: 'travel-limit', name: '0–100 mm travel', kind: 'limit-distance', occurrenceIds: ['ground', 'moving'],
    references: [reference('ground', 'base-station', 'anchor'), reference('moving', 'moving-station', 'moving')], suppressed: false,
    extensions: { advancedMate: studioAdvancedMateExtension('limit-distance', { minimum: 0, maximum: 100 }) },
  }]);
  const initial = solution(slider, 1); assert.equal(initial.solverRank, 5);
  const samples = [];
  for (const station of [0, 25, 50, 75, 100]) {
    const before = JSON.stringify(slider);
    const preview = previewStudioAssemblyDrag(slider, 'moving', translated(0, 0, station));
    assert.equal(JSON.stringify(slider), before); matrixNear(preview.occurrenceTransforms.ground, identity);
    slider = runtime.canonicalStudioV5Project(preview.project); const solved = solution(slider, 1);
    const component = solved.solverComponents.find((entry) => entry.occurrenceIds.includes('moving'));
    assert.equal(component.rank, 5); assert.equal(component.activeLimitRank, station === 0 || station === 100 ? 1 : 0);
    assert.deepEqual(component.activeLimits.map((entry) => entry.bound), station === 0 ? ['minimum'] : station === 100 ? ['maximum'] : []);
    const bodies = await exact(slider, sliderGeometry(station));
    const interference = await kernel.request({ kind: 'inspect-v5', requestId: `mechanism-interference-${++revision}`, projectId: slider.projectId,
      revision, document: slider, mode: 'interference' }, 180_000);
    assert.deepEqual(interference.errors, []); assert.equal(interference.inspection.aggregate.valid, true);
    const overlap = interference.inspection.pairs.reduce((sum, pair) => sum + pair.interferenceVolumeMm3, 0);
    near(overlap, station === 0 ? 768 : 0); samples.push({ station, remainingDof: 1, activeLimits: component.activeLimits, bodies, exactOverlapMm3: overlap });
  }
  const sourceBeforeRefusal = JSON.stringify(slider);
  for (const station of [-1, 101]) assert.throws(() => previewStudioAssemblyDrag(slider, 'moving', translated(0, 0, station)), (error) => error.code === 'ASSEMBLY_DRAG_UNSATISFIED');
  assert.throws(() => previewStudioAssemblyDrag(slider, 'moving', translated(1, 0, 50)), (error) => error.code === 'ASSEMBLY_DRAG_UNSATISFIED');
  assert.throws(() => previewStudioAssemblyDrag(slider, 'ground', translated(0, 0, 5)), (error) => error.code === 'ASSEMBLY_DRAG_OCCURRENCE_FIXED');
  assert.equal(JSON.stringify(slider), sourceBeforeRefusal); await exact(slider, sliderGeometry(100));
  slider = await saveReopen(slider, 'slider-0-100.mcad');
  report.checks.slider = { remainingDof: 1, rangeMm: [0, 100], samples, refused: [-1, 101, 'off-axis', 'fixed-ground'] };

  const redundant = add(slider, [basic('slider', 'guide-slider-copy')]);
  const redundantSolution = solution(redundant, 1); assert(redundantSolution.redundantMateIds.includes('guide-slider-copy'));
  report.checks.redundancy = { rank: redundantSolution.solverRank, mateIds: redundantSolution.redundantMateIds };
  const conflicting = add(slider, [basic('distance', 'station-a', 20), basic('distance', 'station-b', 40)]);
  const conflictingSolution = solve(conflicting); assert.equal(conflictingSolution.state, 'conflicting'); assert(conflictingSolution.errors.length > 0);
  matrixNear(conflictingSolution.transforms.get('ground'), identity);
  matrixNear(conflictingSolution.transforms.get('moving'), translated(0, 0, 100));
  assert(conflictingSolution.conflicts.some((entry) => entry.includes('station-a') && entry.includes('station-b')));
  report.checks.conflict = { fixedGroundPreserved: true, movingAuthoredTransformPreserved: true, conflicts: conflictingSolution.conflicts };

  let revolute = projectFor('prd-rotary'); assembly(revolute).occurrences[1].baseTransform = rotated(0);
  revolute = add(revolute, [basic('revolute', 'rotary-axis', 20)]); solution(revolute, 1);
  const rotarySamples = [];
  for (const degrees of [-90, 0, 45, 120]) {
    revolute = runtime.canonicalStudioV5Project(previewStudioAssemblyDrag(revolute, 'moving', rotated(degrees)).project);
    solution(revolute, 1);
    const angle = degrees * Math.PI / 180, x = 6 * Math.abs(Math.cos(angle)) + 4 * Math.abs(Math.sin(angle));
    const y = 6 * Math.abs(Math.sin(angle)) + 4 * Math.abs(Math.cos(angle));
    rotarySamples.push({ degrees, bodies: await exact(revolute, [groundGeometry, { id: 'moving', volume: 1344, bounds: [[-x, -y, 20], [x, y, 34]] }]) });
  }
  revolute = await saveReopen(revolute, 'rotary.mcad'); report.checks.rotary = { remainingDof: 1, samples: rotarySamples };

  let loop = projectFor('prd-rigid-closed-loop');
  const loopAssembly = assembly(loop), basePart = loop.partDefinitions[0], movingPart = loop.partDefinitions[1];
  const directions = [['x', [1, 0, 0], [0, 1, 0]], ['y', [0, 1, 0], [0, 0, 1]], ['z', [0, 0, 1], [1, 0, 0]]];
  for (const [part, prefix, origin] of [[basePart, 'g0', [0, 0, 0]], [basePart, 'ga', [30, 0, 0]],
    [movingPart, 'm0', [0, 0, 0]], [movingPart, 'ab', [0, 40, 0]], [movingPart, 'bg', [-30, -40, 0]]]) {
    for (const [axis, normal, xDirection] of directions) part.referenceGeometry.push(datum(`${prefix}-${axis}`, origin, normal, xDirection));
  }
  loopAssembly.occurrences[1].id = 'link-a'; loopAssembly.occurrences[1].baseTransform = translated(9, -4, 7);
  loopAssembly.occurrences.push({ ...structuredClone(loopAssembly.occurrences[1]), id: 'link-b', name: 'Loop link B', baseTransform: translated(-6, 8, 3) });
  const loopMates = [['ground', 'link-a', 'ga', 'm0'], ['link-a', 'link-b', 'ab', 'm0'], ['link-b', 'ground', 'bg', 'g0']]
    .flatMap(([left, right, from, to], index) => directions.map(([axis]) => ({ id: `loop-${index}-${axis}`, name: `Loop ${index} ${axis}`,
      kind: 'coincident', occurrenceIds: [left, right], references: [reference(left, `${from}-${axis}`, 'anchor'), reference(right, `${to}-${axis}`, 'moving')], suppressed: false })));
  loop = add(runtime.canonicalStudioV5Project(loop), loopMates);
  const closed = solve(loop); assert.deepEqual(closed.errors, []); assert.equal(closed.state, 'fully-constrained'); assert.equal(closed.solverRank, 12);
  assert([...closed.degreesOfFreedom.values()].every((value) => value === 0)); matrixNear(closed.transforms.get('ground'), identity);
  matrixNear(closed.transforms.get('link-a'), translated(30, 0, 0)); matrixNear(closed.transforms.get('link-b'), translated(30, 40, 0));
  const reversed = structuredClone(loop); assembly(reversed).mates.reverse(); const reversedSolution = solve(reversed);
  assert.deepEqual(reversedSolution.errors, []);
  for (const id of ['ground', 'link-a', 'link-b']) matrixNear(reversedSolution.transforms.get(id), closed.transforms.get(id));
  const loopBodies = await exact(loop, [groundGeometry,
    { id: 'link-a', volume: 1344, bounds: [[24, -4, 0], [36, 4, 14]] }, { id: 'link-b', volume: 1344, bounds: [[24, 36, 0], [36, 44, 14]] }]);
  loop = await saveReopen(loop, 'rigid-closed-loop.mcad');
  report.checks.closedLoop = { kind: 'three-occurrence rigid closed mate loop', rank: closed.solverRank, remainingDof: 0,
    redundantMateIds: closed.redundantMateIds, declarationOrderIndependent: true, bodies: loopBodies };
  await kernel.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  await exact(slider, sliderGeometry(100)); await exact(loop, [groundGeometry,
    { id: 'link-a', volume: 1344, bounds: [[24, -4, 0], [36, 4, 14]] }, { id: 'link-b', volume: 1344, bounds: [[24, 36, 0], [36, 44, 14]] }]);
  report.checks.freshWorkerReopen = true; report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
finally { await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
