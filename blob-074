import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import {
  STUDIO_V5_PROJECT_LIMITS,
  prepareStudioV5Project,
  parseStudioV5Project,
} from '../src/static/studio-project-v5.js';
import { canonicalStudioV5Project } from '../src/static/studio-v5-runtime-document.js';
import { solveStudioV5Assembly, studioV5TranslationMatrix } from '../src/static/studio-v5-assembly.js';
import { createAssemblyDrawingPlan } from '../src/static/studio-assembly-drawing-plan.js';
import { solveAssemblyConstraintSystem } from '../src/static/studio-assembly-constraint-core.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const baseline = process.argv.includes('--baseline');
const exactKernel = process.argv.includes('--kernel');
const writeFixtures = process.argv.includes('--write-fixtures');
const reportOptionIndex = process.argv.indexOf('--report');
if (reportOptionIndex >= 0 && (!process.argv[reportOptionIndex + 1] || process.argv[reportOptionIndex + 1].startsWith('--'))) throw new Error('--report requires a file path');
const fixture = JSON.parse(readFileSync(resolve(root, 'tests/assembly-runtime/two-part-constrained.partmode.json'), 'utf8'));
const rounds = 3;
const reports = [];
const memory = () => {
  const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage();
  return { rss, mainThreadHeapUsed: heapUsed, external, arrayBuffers };
};

function measure(fn, repetitions = rounds) {
  const samples = [];
  let value;
  for (let index = 0; index < repetitions; index++) {
    const started = performance.now();
    value = fn();
    samples.push(performance.now() - started);
  }
  return { value, milliseconds: samples.map((value) => Number(value.toFixed(3))), medianMs: Number([...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)].toFixed(3)) };
}

export function createScaleProject(definitionCount, occurrenceCount) {
  assert.ok(definitionCount >= 1 && occurrenceCount >= definitionCount);
  const seed = fixture.partDefinitions[0];
  const partDefinitions = Array.from({ length: definitionCount }, (_, index) => {
    const part = JSON.parse(JSON.stringify(seed).replaceAll('base-', 'scale-' + index + '-'));
    part.name = '測試零件 ' + (index + 1);
    part.referenceGeometry = [];
    part.features[0].h = 8 + index / 1000;
    part.metadata.partNumber = 'FC-SCALE-' + String(index + 1).padStart(4, '0');
    part.metadata.description = '20 × 10 mm rectangular extrusion; height ' + part.features[0].h + ' mm';
    return part;
  });
  const occurrences = Array.from({ length: occurrenceCount }, (_, index) => ({
    id: 'scale-occurrence-' + String(index).padStart(5, '0'),
    name: '設備元件 ' + (index + 1),
    definition: { kind: 'part', partId: partDefinitions[index % definitionCount].id },
    baseTransform: studioV5TranslationMatrix([(index % 100) * 30, Math.floor(index / 100) * 20, 0]),
    fixed: true,
    suppressed: false,
    visible: true,
  }));
  return {
    schemaVersion: 5,
    projectId: 'formcad-scale-' + definitionCount + '-' + occurrenceCount,
    name: definitionCount + ' 個獨立定義 / ' + occurrenceCount + ' 個實例',
    units: 'mm',
    parameters: [],
    materials: [],
    partDefinitions,
    assemblyDefinitions: [{
      id: 'assembly-scale', name: '大型設備資料驗證', parameters: [], occurrences,
      mates: [], occurrencePatterns: [], explodedViews: [], sectionViews: [], metadata: {},
    }],
    rootDocument: { kind: 'assembly', assemblyId: 'assembly-scale' },
    resources: [],
    metadata: { fixture: 'formcad-scale/v1', geometry: 'one exact rectangular extrusion per distinct definition', productionEquipment: false },
  };
}

function checkDataScale(definitionCount, occurrenceCount) {
  const candidate = createScaleProject(definitionCount, occurrenceCount);
  const before = memory();
  try {
    const validation = measure(() => prepareStudioV5Project(candidate));
    const prepared = validation.value;
    const serialization = measure(() => JSON.stringify(canonicalStudioV5Project(prepared)));
    const text = serialization.value;
    const reopening = measure(() => parseStudioV5Project(text));
    const reopened = reopening.value;
    assert.equal(JSON.stringify(canonicalStudioV5Project(reopened)), text, 'save/reopen changed canonical document');
    const solving = measure(() => solveStudioV5Assembly(reopened, reopened.rootDocument.assemblyId));
    const solution = solving.value;
    assert.equal(solution.leafOccurrences.length, occurrenceCount);
    assert.equal(solution.errors.length, 0);
    assert.equal(solution.state, 'fully-constrained');
    assert.equal(new Set(solution.leafOccurrences.map((entry) => entry.id)).size, occurrenceCount);
    for (let index = 0; index < occurrenceCount; index++) {
      assert.deepEqual(solution.leafOccurrences[index].transform, candidate.assemblyDefinitions[0].occurrences[index].baseTransform);
    }
    const bom = measure(() => createAssemblyDrawingPlan(reopened, solution, { views: ['front'] }));
    assert.equal(bom.value.bom.length, definitionCount);
    assert.equal(bom.value.bom.reduce((total, row) => total + row.quantity, 0), occurrenceCount);
    for (const row of bom.value.bom) {
      assert.match(row.partNumber, /^FC-SCALE-\d{4}$/);
      assert.equal(row.quantity, occurrenceCount / definitionCount);
    }
    const report = {
      definitions: definitionCount, occurrences: occurrenceCount, status: 'passed',
      documentBytes: Buffer.byteLength(text),
      validation: { samplesMs: validation.milliseconds, medianMs: validation.medianMs },
      canonicalSerialization: { samplesMs: serialization.milliseconds, medianMs: serialization.medianMs },
      reopen: { samplesMs: reopening.milliseconds, medianMs: reopening.medianMs },
      assemblySolve: { samplesMs: solving.milliseconds, medianMs: solving.medianMs },
      bomPlan: { samplesMs: bom.milliseconds, medianMs: bom.medianMs, rows: bom.value.bom.length, quantity: occurrenceCount },
      memoryBefore: before, memoryAfter: memory(),
      geometry: { shape: 'rectangular extrusion', featuresPerDefinition: 1, widthMm: 20, depthMm: 10, heightMm: '8 + definitionIndex / 1000', allOccurrencesFixed: true, activeMates: 0 },
    };
    if (writeFixtures) writeFileSync(resolve(root, 'tests/formcad-scale-' + definitionCount + 'x' + occurrenceCount + '.partmode.json'), text + '\n');
    reports.push(report);
    console.log(JSON.stringify(report));
    return reopened;
  } catch (error) {
    const report = { definitions: definitionCount, occurrences: occurrenceCount, status: 'rejected', code: error.code, message: error.message };
    reports.push(report);
    console.log(JSON.stringify(report));
    if (!baseline) throw error;
    return null;
  }
}

function assertRejection(candidate, code) {
  assert.throws(() => prepareStudioV5Project(candidate), (error) => error.code === code, 'expected ' + code);
}

function verifyExpansionBounds() {
  assertRejection(createScaleProject(1, STUDIO_V5_PROJECT_LIMITS.occurrences + 1), 'LIMIT_OCCURRENCES');
  assertRejection(createScaleProject(STUDIO_V5_PROJECT_LIMITS.partDefinitions + 1, STUDIO_V5_PROJECT_LIMITS.partDefinitions + 1), 'LIMIT_PARTS');
  const repeated = createScaleProject(1, 2);
  repeated.assemblyDefinitions[0].occurrencePatterns = [{
    id: 'oversized-pattern', name: 'Two seeds multiplied', kind: 'linear',
    sourceOccurrenceIds: repeated.assemblyDefinitions[0].occurrences.map((entry) => entry.id),
    generatedCount: 5000, definition: { direction: [1, 0, 0], spacing: 30 }, suppressed: false,
  }];
  assertRejection(repeated, 'LIMIT_EXPANDED_OCCURRENCES');
  assert.throws(() => solveStudioV5Assembly(repeated, repeated.rootDocument.assemblyId),
    (error) => error.code === 'LIMIT_EXPANDED_OCCURRENCES', 'runtime expansion must stay bounded even without the file boundary');
  repeated.assemblyDefinitions[0].occurrencePatterns[0].generatedCount = 4999;
  const patternSolution = solveStudioV5Assembly(prepareStudioV5Project(repeated), repeated.rootDocument.assemblyId);
  assert.equal(patternSolution.leafOccurrences.length, 10000);
  assert.equal(new Set(patternSolution.leafOccurrences.map((entry) => entry.id)).size, 10000);
  const nested = createScaleProject(1, 100);
  const child = nested.assemblyDefinitions[0];
  const parent = {
    ...structuredClone(child), id: 'assembly-scale-parent', name: 'Repeated modules',
    occurrences: Array.from({ length: 101 }, (_, index) => ({
      id: 'module-' + index, name: 'Module ' + index,
      definition: { kind: 'assembly', assemblyId: child.id },
      baseTransform: studioV5TranslationMatrix([0, 0, index * 30]), fixed: true, visible: true, suppressed: false,
    })),
  };
  nested.assemblyDefinitions.push(parent);
  nested.rootDocument = { kind: 'assembly', assemblyId: parent.id };
  assertRejection(nested, 'LIMIT_EXPANDED_OCCURRENCES');
  parent.occurrences.pop();
  const validNested = prepareStudioV5Project(nested);
  const solution = solveStudioV5Assembly(validNested, parent.id);
  assert.equal(solution.leafOccurrences.length, 10000);
  assert.equal(new Set(solution.leafOccurrences.map((entry) => entry.id)).size, 10000);
  assert.deepEqual(solution.leafOccurrences.at(-1).transform.slice(12, 15), [2970, 0, 2970]);
  const cycle = createScaleProject(1, 10000);
  const occurrences = cycle.assemblyDefinitions[0].occurrences;
  for (let index = 1; index < occurrences.length; index++) occurrences[index].parentOccurrenceId = occurrences[index - 1].id;
  const chain = measure(() => prepareStudioV5Project(cycle), 1);
  occurrences[0].parentOccurrenceId = occurrences.at(-1).id;
  assertRejection(cycle, 'CYCLIC_OCCURRENCE_PARENT');
  const deep = createScaleProject(1, 1);
  for (let index = 0; index < STUDIO_V5_PROJECT_LIMITS.assemblyDepth; index++) {
    const priorId = deep.assemblyDefinitions.at(-1).id;
    const assemblyId = 'deep-module-' + index;
    deep.assemblyDefinitions.push({
      id: assemblyId, name: assemblyId, parameters: [],
      occurrences: [{ id: 'deep-occurrence-' + index, name: 'Module', definition: { kind: 'assembly', assemblyId: priorId }, baseTransform: studioV5TranslationMatrix([0, 0, 0]), fixed: true, visible: true, suppressed: false }],
      mates: [], occurrencePatterns: [], explodedViews: [], sectionViews: [], metadata: {},
    });
    deep.rootDocument = { kind: 'assembly', assemblyId };
  }
  assertRejection(deep, 'LIMIT_ASSEMBLY_DEPTH');
  return { exceededExplicitRejected: true, exceededDefinitionsRejected: true, multipliedPatternRejected: true, runtimeExpansionBounded: true, patterned10000Valid: true, nestedExpansionRejected: true, nested10000Valid: true, parentChain10000ValidationMs: chain.medianMs, parentCycleRejected: true, assemblyDepthRejected: true };
}

function verifyIndependentConstraintComponents() {
  const pairCount = 1000;
  const occurrences = [];
  const mates = [];
  for (let index = 0; index < pairCount; index++) {
    const fixedId = 'fixed-' + index;
    const movingId = 'moving-' + index;
    occurrences.push({ id: fixedId, transform: studioV5TranslationMatrix([index * 30, 0, 0]), fixed: true });
    occurrences.push({ id: movingId, transform: studioV5TranslationMatrix([index * 30, 0, 0]), fixed: false });
    mates.push({
      id: 'coincident-' + index, kind: 'coincident', occurrenceIds: [fixedId, movingId],
      frames: [{ origin: [0, 0, 0], direction: [0, 0, 1], xDirection: [1, 0, 0] }, { origin: [0, 0, 0], direction: [0, 0, 1], xDirection: [1, 0, 0] }],
    });
  }
  const measured = measure(() => solveAssemblyConstraintSystem({ occurrences, mates }), 1);
  assert.equal(measured.value.satisfied, true);
  assert.equal(measured.value.rank, pairCount * 3);
  assert.equal(measured.value.components.length, pairCount);
  for (let index = 0; index < pairCount; index++) assert.equal(measured.value.degreesOfFreedom.get('moving-' + index), 3);
  return { occurrences: pairCount * 2, mates: pairCount, independentComponents: pairCount, rank: measured.value.rank, perMovingOccurrenceDof: 3, elapsedMs: measured.medianMs };
}

async function verifyExactScale(projects) {
  const { createHeadlessKernel } = await import('../.build/src/headless/kernel-host.js');
  const exact = [];
  for (const project of projects) {
    const kernel = await createHeadlessKernel({ staticDir: resolve(root, 'src/static') });
    try {
      await kernel.waitForKernel();
      const before = memory();
      const started = performance.now();
      const response = await kernel.request({ kind: 'rebuild', requestId: project.projectId, projectId: project.projectId, revision: 1, document: project }, 180000);
      const elapsedMs = performance.now() - started;
      assert.equal(response.kind, 'rebuild-result');
      assert.deepEqual(response.errors, []);
      assert.equal(response.bodies.length, project.assemblyDefinitions[0].occurrences.length);
      const sourceMeshes = response.bodies.filter((body) => body.mesh);
      assert.equal(sourceMeshes.length, project.partDefinitions.length);
      assert.equal(response.bodies.filter((body) => body.sharesSourceGeometry === true).length, response.bodies.length - sourceMeshes.length);
      const partIndex = new Map(project.partDefinitions.map((part, index) => [part.id, index]));
      let meshBytes = 0;
      for (const body of sourceMeshes) {
        for (const key of ['vertices', 'normals', 'triangles']) meshBytes += body.mesh[key]?.byteLength || 0;
      }
      for (const body of response.bodies) {
        assert.equal(body.error, null);
        const index = partIndex.get(body.occurrenceInstance.definition.partId);
        const expectedVolume = 20 * 10 * (8 + index / 1000);
        assert.ok(Math.abs(body.geometry.volume - expectedVolume) < 1e-6, 'exact OCCT volume mismatch');
      }
      const report = {
        definitions: project.partDefinitions.length, occurrences: response.bodies.length,
        status: 'passed', exactRebuildMs: Number(elapsedMs.toFixed(3)), exactVolumeChecks: response.bodies.length,
        serializedSourceMeshes: sourceMeshes.length, sharedGeometryInstances: response.bodies.length - sourceMeshes.length,
        transferredTypedMeshBytes: meshBytes, geometryShareRatio: response.bodies.length / sourceMeshes.length,
        memoryBefore: before, memoryAfter: memory(),
        sceneDisplay: 'not measured; this is the production exact worker in Node, not browser FPS',
      };
      exact.push(report);
      console.log(JSON.stringify({ exact: report }));
    } finally {
      await kernel.dispose();
    }
  }
  return exact;
}

const projects = [checkDataScale(1, 10000), checkDataScale(100, 1000), checkDataScale(100, 10000), checkDataScale(1000, 10000)].filter(Boolean);
const report = {
  schema: 'formcad.assembly-scale/v1',
  timestamp: new Date().toISOString(), node: process.version, platform: process.platform, architecture: process.arch,
  limits: STUDIO_V5_PROJECT_LIMITS, rounds, mode: baseline ? 'baseline' : 'acceptance', data: reports,
  memoryInterpretation: 'RSS is sampled for the entire Node process including worker threads; JS heap is main thread only. These are before/after samples, not peak usage.',
};
if (!baseline) {
  report.expansionBounds = verifyExpansionBounds();
  report.independentMateComponents = verifyIndependentConstraintComponents();
}
if (exactKernel && !baseline) report.exactKernel = await verifyExactScale(projects.filter((project) => project.assemblyDefinitions[0].occurrences.length === 10000));
const reportPath = reportOptionIndex >= 0
  ? resolve(process.cwd(), process.argv[reportOptionIndex + 1])
  : resolve(root, 'tests/formcad-scale-' + (baseline ? 'baseline' : exactKernel ? 'exact-results' : 'results') + '.json');
mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ status: 'complete', reportPath, exactKernelExecuted: Boolean(report.exactKernel) }));
