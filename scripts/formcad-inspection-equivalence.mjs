import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { prepareStudioV5Project } from '../src/static/studio-project-v5.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, process.argv[2] || 'reports/inspection-equivalence/report.json');
await mkdir(dirname(output), { recursive: true });
const hash = value => createHash('sha256').update(value).digest('hex');
const staticRoot = resolve(process.env.PARTMODE_STATIC_DIR || resolve(root, 'src/static'));
const kernelInputs = Object.fromEntries(await Promise.all(['replicad-oc.module.js', 'replicad_single.wasm'].map(async name =>
  [name, hash(await readFile(resolve(staticRoot, 'vendor', name)))])));
const source = await readFile(resolve(root, 'tests/fixtures/equipment-workflow/equipment-ap242-mm.step'));
const report = { schema: 'datumleaf.inspection-equivalence/v1', ok: false, sourceSha256: hash(source), environment: { platform: process.platform, node: process.version, kernelInputs },
  verifier: { path: 'scripts/formcad-inspection-equivalence.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))) }, checks: {} };
const near = (actual, expected, label) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < 2e-5, `${label}: ${actual} differs from ${expected}`);
function matrix(x = 0, y = 0, z = 0, degrees = 0) {
  const angle = degrees * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  return [c,s,0,0,-s,c,0,0,0,0,1,0,x,y,z,1];
}
const cases = [
  { id: 'overlap', parts: ['Red block 紅色塊','Red block 紅色塊'], matrices: [matrix(),matrix(5)], volume: 3000, distance: 0 },
  { id: 'contained-solid', parts: ['Red block 紅色塊','Blue bracket 藍支座'], matrices: [matrix(),matrix(1,4,7)], volume: 1536, distance: 0 },
  { id: 'touching', parts: ['Red block 紅色塊','Red block 紅色塊'], matrices: [matrix(),matrix(10)], volume: 0, distance: 0 },
  { id: 'inside-hollow-tube', parts: ['Hollow frame tube 空心框架管','Red block 紅色塊'], matrices: [matrix(),matrix(10,10,10)], volume: 0, distance: 8 },
  { id: 'rotated-shared-solid', parts: ['Red block 紅色塊','Red block 紅色塊'], matrices: [matrix(),matrix(15,20,0,180)], volume: 3000, distance: 0 },
  { id: 'rail-through-carriage', parts: ['Linear rail 滑軌','Transfer carriage 傳輸座'], matrices: [matrix(),matrix(-19,-12,65)], volume: 0, distance: 1 },
];
let kernel, revision = 0;
try {
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const imported = await kernel.request({ kind: 'import-step-v5', requestId: 'inspection-fixture', projectId: 'inspection-fixture', revision: ++revision,
    filename: 'equipment.step', blob: new Blob([source]) }, 180000);
  const sourceProject = imported.project;
  function projectFor(names, matrices) {
    const project = structuredClone(sourceProject);
    project.assemblyDefinitions = [{ id: 'inspection-assembly', name: 'Inspection analytic oracle', parameters: [], mates: [], occurrencePatterns: [],
      explodedViews: [], sectionViews: [], metadata: {}, extensions: {}, occurrences: names.map((name, index) => {
        const part = project.partDefinitions.find(item => item.name === name); assert(part);
        return { id: 'inspection-' + index, name: name + ' ' + index, definition: { kind: 'part', partId: part.id }, baseTransform: matrices[index],
          fixed: true, suppressed: false, visible: true };
      }) }];
    project.rootDocument = { kind: 'assembly', assemblyId: 'inspection-assembly' };
    return prepareStudioV5Project(project);
  }
  async function inspect(project, mode) {
    const response = await kernel.request({ kind: 'inspect-v5', requestId: 'inspection-case-' + ++revision, projectId: project.projectId,
      revision, document: project, mode }, 180000);
    assert.deepEqual(response.errors, []); assert(response.inspection.aggregate.valid);
    return response.inspection;
  }
  const failures = [];
  for (const test of cases) try {
    const project = projectFor(test.parts, test.matrices);
    const interference = await inspect(project, 'interference'); assert.equal(interference.bodyCount, 2);
    const volume = interference.pairs.reduce((sum, pair) => sum + pair.interferenceVolumeMm3, 0); near(volume, test.volume, test.id + ' common volume');
    const clearance = await inspect(project, 'clearance'); assert.equal(clearance.pairs.length, 1);
    report.checks[test.id] = { volumeMm3: volume, distanceMm: clearance.pairs[0].minimumClearanceMm,
      broadPhasePairs: interference.broadPhasePairs, exactPairClassCount: interference.exactPairClassCount,
      bodies: clearance.properties.map(body => ({ name: body.bodyName, volumeMm3: body.volumeMm3, bounds: body.bounds })) };
    near(clearance.pairs[0].minimumClearanceMm, test.distance, test.id + ' exact clearance');
    const measured = applyCadTransaction(project, { transactionId: 'saved-' + test.id, expectedRevision: 0, atomic: true,
      label: 'Save exact clearance', operations: [{ kind: 'measurement.create', input: { id: 'clearance-' + test.id,
        name: test.id, measurementKind: 'minimum-clearance', definition: { bodyIds: clearance.properties.map(body => body.bodyId) } } }] });
    const saved = await inspect(prepareStudioV5Project(JSON.parse(JSON.stringify(measured.project))), 'measurements');
    assert.equal(saved.measurementResults.length, 1); assert.equal(saved.measurementResults[0].valid, true);
    report.checks[test.id].savedClearanceMm = saved.measurementResults[0].value;
    near(saved.measurementResults[0].value, test.distance, test.id + ' saved exact clearance');
  } catch (error) { failures.push({ case: test.id, message: String(error) }); }
  const angle = Math.PI / 6;
  const duplicate = projectFor(Array(4).fill('Red block 紅色塊'), [matrix(),matrix(5),matrix(100,100,0,30),matrix(100+5*Math.cos(angle),100+5*Math.sin(angle),0,30)]);
  const repeated = await inspect(duplicate, 'interference');
  assert.equal(repeated.bodyCount, 4); assert.equal(repeated.pairs.length, 2);
  for (const pair of repeated.pairs) near(pair.interferenceVolumeMm3, 3000, 'Rigidly transformed duplicate pair');
  assert.equal(repeated.exactPairClassCount, 1);
  report.checks.rigidDuplicatePair = { pairs: repeated.pairs, exactPairClassCount: repeated.exactPairClassCount };
  if (failures.length) { report.failures = failures; throw new Error(failures.map(item => item.message).join('; ')); }
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error.stack }; }
finally { await kernel?.dispose(); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: output, checks: Object.keys(report.checks), failure: report.failure?.message }));
if (!report.ok) process.exitCode = 1;
