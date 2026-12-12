import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { prepareStudioV5Project, parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { createStudioBom, studioBomCsv, updateStudioBomDefinition } from '../src/static/studio-bom.js';
import { createStudioDrawingBookSvg } from '../src/static/studio-drawing-pdf.js';
import { inspectStudioDrawingBook } from '../src/static/studio-drawing-book.js';
import { studioAssemblyEditContextDisplayProject } from '../src/static/studio-assembly-edit-context.js';
import { KERNEL_IDLE_TIMEOUT_MS, KERNEL_TOTAL_TIMEOUT_MS, watchKernelRequest } from '../src/static/studio-kernel-request.js';
import { EQUIPMENT_OUTPUT_DEPENDENCIES, equipmentOutputProjection } from './equipment-output-projection.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  assert(['--report', '--source'].includes(key) && process.argv[index + 1]);
  options[key.slice(2)] = process.argv[index + 1];
}
const reportPath = resolve(root, options.report || 'reports/equipment-workflow/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const sha256 = value => createHash('sha256').update(value).digest('hex');
const staticRoot = resolve(process.env.PARTMODE_STATIC_DIR || resolve(root, 'src/static'));
const kernelInputs = Object.fromEntries(await Promise.all(['replicad-oc.module.js', 'replicad_single.wasm'].map(async name =>
  [name, sha256(await readFile(resolve(staticRoot, 'vendor', name)))])));
const sourcePath = resolve(root, options.source || 'tests/fixtures/equipment-workflow/equipment-ap242-mm.step');
const sourceBytes = await readFile(sourcePath);
const manifestPath = resolve(dirname(sourcePath), 'fixtures.json');
const manifestBytes = await readFile(manifestPath);
const sourceManifest = JSON.parse(manifestBytes.toString('utf8'));
const sourceOracle = sourceManifest.cases.find(item => item.source.sha256 === sha256(sourceBytes));
assert(sourceOracle, 'The native source oracle must identify this exact STEP file');
const expectedBodyCount = sourceOracle.graph.leaves.length;
const redQuantity = sourceOracle.graph.leaves.filter(item => item.name === 'Red block 紅色塊').length;
const blueQuantity = sourceOracle.graph.leaves.filter(item => item.name === 'Blue bracket 藍支座').length;
assert.equal(sourceOracle.graph.leaves.filter(item => item.name === 'Green pin 綠插銷').length, 1);
const expectedInitialBom = [...new Set(sourceOracle.graph.leaves.map(item => item.name))]
  .map(name => [sourceManifest.engineeringPartNumbers[name], sourceOracle.graph.leaves.filter(item => item.name === name).length]).sort();
assert(expectedInitialBom.every(([pn]) => pn));
const expectedFinalBom = expectedInitialBom.filter(([pn]) => pn !== 'EQ-PIN-303').map(([pn, quantity]) => [pn, quantity + (pn === 'EQ-BKT-202' ? 1 : 0)]);
const report = { schema: 'datumleaf.equipment-workflow/v1', ok: false,
  verifier: { path: 'scripts/formcad-equipment-workflow.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))),
    dependencies: await Promise.all([sourcePath, manifestPath, ...EQUIPMENT_OUTPUT_DEPENDENCIES.map(path => resolve(root, path))]
      .map(async path => ({ path: relative(root, path).replaceAll('\\', '/'), sha256: sha256(await readFile(path)) }))) },
  source: { name: sourceOracle.source.name, sha256: sha256(sourceBytes), exactInstances: expectedBodyCount },
  environment: { platform: process.platform, node: process.version, kernelInputs }, checks: {}, states: [],
  limitations: ['Synthetic equipment uses repeated shared module definitions; this functional workflow does not replace latency and memory performance gates.',
    'PNs are authored through the BOM editing API, not recovered from source PRODUCT.id.',
    'Actual PN search, isolation and visible commands are exercised by the companion offline browser workflow.'] };
const close = (actual, expected, label) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < 2e-5, `${label}: ${actual} differs from ${expected}`);
const saveReopen = project => parseStudioV5Project(JSON.stringify(prepareStudioV5Project(project)));
let kernel, project, revision = 0;
async function progressiveRequest(message) {
  const request = { ...message, reportProgress: true };
  const started = performance.now();
  let lastProgressAt = started, watcher;
  const receipt = { requestId: request.requestId, kind: request.kind, projectId: request.projectId, revision: request.revision,
    idleTimeoutMs: KERNEL_IDLE_TIMEOUT_MS, totalTimeoutMs: KERNEL_TOTAL_TIMEOUT_MS, maximumProgressGapMs: 0, checkpoints: [] };
  report.requestProgress ||= [];
  report.requestProgress.push(receipt);
  try {
    const result = await new Promise((resolveResult, reject) => {
      watcher = watchKernelRequest(request, error => { reject(error); void kernel.dispose(); }, {
        onProgress: message => {
          const now = performance.now();
          receipt.maximumProgressGapMs = Math.max(receipt.maximumProgressGapMs, now - lastProgressAt);
          lastProgressAt = now;
          const previous = receipt.checkpoints.at(-1);
          const checkpoint = { sequence: message.sequence, phase: message.phase,
            completed: message.completed, total: message.total, elapsedMs: now - started };
          receipt.checkpoints.push(checkpoint);
          if (!previous || previous.phase !== message.phase || previous.total !== message.total ||
              message.completed === message.total || message.sequence % 100 === 0) {
            console.log(JSON.stringify({ requestId: request.requestId, ...checkpoint }));
          }
        },
      });
      kernel.request(request, KERNEL_TOTAL_TIMEOUT_MS, message => {
        assert.equal(watcher.progress(message), true, 'Native progress must match this request and have a monotonic sequence');
      }).then(resolveResult, reject);
    });
    assert(receipt.checkpoints.length > 1, 'Long native requests must report real completed checkpoints');
    receipt.terminalKind = result.kind;
    return result;
  } catch (error) {
    receipt.failure = { message: String(error), code: error.code || null };
    throw error;
  } finally {
    watcher?.finish();
    receipt.elapsedMs = performance.now() - started;
    receipt.maximumProgressGapMs = Math.max(receipt.maximumProgressGapMs, performance.now() - lastProgressAt);
  }
}
function record(label) {
  const rssBytes = process.memoryUsage().rss;
  report.states.push({ label, projectId: project.projectId, canonicalHash: studioV5CanonicalHash(project), rssBytes });
  console.log(JSON.stringify({ stage: label, instances: expectedBodyCount, rssBytes }));
}
function apply(kind, input) {
  const before = JSON.stringify(project);
  const result = applyCadTransaction(project, { transactionId: 'equipment-' + ++revision, expectedRevision: 0, atomic: true,
    label: kind, operations: [{ kind, input }] });
  assert.equal(JSON.stringify(project), before);
  project = saveReopen(result.project); record(kind);
}
async function rebuild(expectedCount = expectedBodyCount) {
  const result = await kernel.request({ kind: 'rebuild', requestId: 'equipment-rebuild-' + ++revision, projectId: project.projectId,
    revision, document: project, includeExactBrep: true }, 180_000);
  assert.deepEqual(result.errors, []); assert.deepEqual(result.warnings || [], []);
  assert.equal(result.effectiveDocumentHash, studioV5CanonicalHash(studioAssemblyEditContextDisplayProject(project) || project)); assert.equal(result.bodies.length, expectedCount);
  for (const body of result.bodies) assert(!body.error && !body.lastValid && body.geometry?.valid && body.geometry.brepValid && body.geometry.solidCount === 1);
  return result;
}
async function inspect(mode, bodyIds) {
  const result = await progressiveRequest({ kind: 'inspect-v5', requestId: 'equipment-inspect-' + ++revision, projectId: project.projectId,
    revision, document: project, mode, bodyIds });
  assert.deepEqual(result.errors, []); assert.equal(result.inspection.effectiveDocumentHash, studioV5CanonicalHash(project));
  return result.inspection;
}
function bodyAt(result, names) {
  const occurrences = new Map(project.assemblyDefinitions.flatMap(assembly => assembly.occurrences).map(occurrence => [occurrence.id, occurrence.name]));
  const bodies = result.bodies.filter(body => JSON.stringify(body.occurrenceInstance.occurrencePath.map(id => occurrences.get(id))) === JSON.stringify(names));
  assert.equal(bodies.length, 1); return bodies[0];
}
async function writeJsonArtifact(name, value) {
  const path = resolve(dirname(reportPath), name);
  const bytes = JSON.stringify(value) + '\n';
  await writeFile(path, bytes);
  return { path, identity: { file: basename(path), bytes: Buffer.byteLength(bytes), sha256: sha256(bytes) } };
}
async function writeDrawingOutput(drawing, finalBom) {
  const native = await writeJsonArtifact('equipment-native-projection.json', drawing);
  const expectedNames = new Map(Object.entries(sourceManifest.engineeringPartNumbers).map(([name, pn]) => [pn, name]));
  const projection = await writeJsonArtifact('equipment-sheet-projection.json', equipmentOutputProjection(drawing, project, revision,
    expectedBodyCount, expectedFinalBom.map(([partNumber, quantity]) => ({ partNumber, quantity, name: expectedNames.get(partNumber) })), native.identity));
  const sheet = createStudioDrawingBookSvg(drawing, project.name, inspectStudioDrawingBook(project), project.extensions.drawingStandards,
    project.extensions.drawingAnnotations, project.extensions.drawingTables, project);
  assert.equal(sheet.manifest.schema, 'datumleaf.drawing-sheet-svg/v1');
  assert.equal(sheet.manifest.exactProjectionEvidence.kind, 'occt-hlr-exact');
  for (const [pn] of expectedFinalBom) assert(sheet.svg.includes(pn));
  const svgPath = resolve(dirname(reportPath), 'equipment-service.svg');
  const csvPath = resolve(dirname(reportPath), 'equipment-bom.csv');
  const csv = studioBomCsv(finalBom.flatRows);
  await writeFile(svgPath, sheet.svg);
  await writeFile(csvPath, csv);
  report.outputArtifacts = { native: native.identity, projection: projection.identity,
    svg: { file: basename(svgPath), bytes: Buffer.byteLength(sheet.svg), sha256: sha256(sheet.svg) },
    csv: { file: basename(csvPath), bytes: Buffer.byteLength(csv), sha256: sha256(csv) } };
  return { svgSha256: report.outputArtifacts.svg.sha256, csvSha256: report.outputArtifacts.csv.sha256, exactSolidCount: expectedBodyCount,
    views: drawing.views.map(view => view.view), sheet: sheet.manifest.sheet, bom: drawing.manifest.bom,
    exactProjectionEvidence: sheet.manifest.exactProjectionEvidence };
}
async function inspectSavedDrawingOutput() {
  const artifactPath = key => resolve(dirname(reportPath), report.outputArtifacts[key].file);
  const inspectionPath = resolve(dirname(reportPath), 'equipment-output-inspection.json');
  await promisify(execFile)(process.env.FORMCAD_PDF_PYTHON || 'python', [resolve(root, 'scripts/formcad-inspect-equipment-output.py'),
    '--svg', artifactPath('svg'), '--csv', artifactPath('csv'), '--native', artifactPath('native'), '--projection', artifactPath('projection'), '--report', inspectionPath],
  { timeout: 240000, maxBuffer: 1024 * 1024, encoding: 'utf8' });
  const inspectionBytes = await readFile(inspectionPath);
  const inspection = JSON.parse(inspectionBytes.toString('utf8'));
  assert.equal(inspection.ok, true, inspection.failure);
  assert.equal(inspection.svg.sha256, report.outputArtifacts.svg.sha256);
  assert.equal(inspection.csv.sha256, report.outputArtifacts.csv.sha256);
  assert.deepEqual(inspection.csvRows.rows.map(row => [row.partNumber, row.quantity]).sort(), expectedFinalBom);
  return { file: basename(inspectionPath), sha256: sha256(inspectionBytes), result: inspection };
}

try {
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  const imported = await kernel.request({ kind: 'import-step-v5', requestId: 'equipment-import', projectId: 'equipment-import', revision: ++revision,
    filename: 'native-equipment.step', blob: new Blob([sourceBytes]) }, 180_000);
  project = saveReopen(imported.project); record('nativeStepImport');
  assert.equal(project.partDefinitions.length, sourceOracle.graph.definitions.filter(item => item.kind === 'part').length);
  assert.equal(project.assemblyDefinitions.length, sourceOracle.graph.definitions.filter(item => item.kind === 'assembly').length);
  const originalResources = structuredClone(project.resources);
  const rootAssemblyId = project.rootDocument.assemblyId;
  const rootAssembly = project.assemblyDefinitions.find(assembly => assembly.id === rootAssemblyId);
  const red = project.partDefinitions.find(part => part.name === 'Red block 紅色塊');
  const blue = project.partDefinitions.find(part => part.name === 'Blue bracket 藍支座');
  const green = project.partDefinitions.find(part => part.name === 'Green pin 綠插銷');
  const moduleLeft = rootAssembly.occurrences.find(occurrence => occurrence.name === 'module left');
  const gold = rootAssembly.occurrences.find(occurrence => occurrence.name === 'block gold override');
  const pin = rootAssembly.occurrences.find(occurrence => occurrence.name === 'pin centre');
  const originalPin = structuredClone(pin);
  const baseline = await rebuild();
  const nativeOccurrences = new Map(project.assemblyDefinitions.flatMap(assembly => assembly.occurrences).map(item => [item.id, item.name]));
  const nativeLeaves = new Map(sourceOracle.graph.leaves.map(item => [JSON.stringify(item.path), item]));
  for (const body of baseline.bodies) {
    const expected = nativeLeaves.get(JSON.stringify(body.occurrenceInstance.occurrencePath.map(id => nativeOccurrences.get(id))));
    assert(expected, 'Every runtime instance must map to its native hierarchy path');
    close(body.geometry.volume, expected.geometry.volume, body.bodyId + ' native volume');
    body.geometry.bounds.flat().forEach((value, index) => close(value, expected.geometry.bounds.flat()[index], body.bodyId + ' native bounds'));
  }
  report.checks.import = { exactBodies: baseline.bodies.length, localDefinitions: project.partDefinitions.length, resources: originalResources.length,
    everyNativeInstanceBoundsAndVolumeMatched: true };
  for (const part of project.partDefinitions) {
    const partNumber = sourceManifest.engineeringPartNumbers[part.name];
    assert(partNumber);
    project = saveReopen(updateStudioBomDefinition(project, { kind: 'part', id: part.id }, { partNumber, classification: 'Synthetic equipment component' }));
  }
  const initialBom = createStudioBom(project);
  assert.deepEqual(initialBom.flatRows.map(row => [row.partNumber, row.quantity]).sort(), expectedInitialBom);
  record('authorEngineeringPNs'); report.checks.authoredPNs = initialBom.flatRows;
  apply('section.create', { id: 'equipment-section', name: 'Module service section', kind: 'plane',
    planes: [{ normal: [1, 0, 0], offset: 100 }], scopeOccurrenceIds: [moduleLeft.id], cap: true });
  const leftBlock = bodyAt(baseline, ['module left', 'block occurrence']);
  const leftBracket = bodyAt(baseline, ['module left', 'bracket occurrence']);
  apply('measurement.create', { id: 'equipment-clearance', name: 'Module interface clearance', measurementKind: 'minimum-clearance',
    definition: { bodyIds: [leftBlock.bodyId, leftBracket.bodyId] } });
  const measured = await inspect('measurements');
  assert.equal(measured.measurementResults.length, 1); assert.equal(measured.measurementResults[0].valid, true);
  close(measured.measurementResults[0].value, Math.sqrt(674), 'Analytic module clearance');
  const displayOnly = await rebuild();
  assert.deepEqual(displayOnly.bodies.filter(body => body.exactBrep).map(body => body.exactBrep), baseline.bodies.filter(body => body.exactBrep).map(body => body.exactBrep));
  report.checks.sectionAndMeasurement = { unchangedExactGeometry: true, clearanceMm: measured.measurementResults[0].value, expectedClearanceMm: Math.sqrt(674) };
  apply('assembly.context.enter', { occurrenceId: gold.id });
  const local = await rebuild();
  const target = local.bodies.find(body => body.sourceBodyId === red.bodies[0].id && body.mesh);
  assert(target, 'The active shared part retains one local topology template');
  const topFaces = target.mesh.topologyFaces.filter(face => face.geomType === 'PLANE' && face.sig.n[2] > 0.999 && Math.abs(face.sig.p[2] - 30) < 1e-6);
  assert.equal(topFaces.length, 1);
  apply('directEdit.create', { id: 'equipment-plane-edit', name: 'Service clearance: extend block 2 mm', operation: 'push-pull',
    targetBodyId: red.bodies[0].id, targetFace: { name: topFaces[0].name, sig: topFaces[0].sig }, distance: 2 });
  const editedLocal = await rebuild();
  close(editedLocal.bodies.find(body => body.sourceBodyId === red.bodies[0].id).geometry.volume, 6400, 'Edited exact solid');
  apply('assembly.context.exit', {});
  assert.equal(project.rootDocument.assemblyId, rootAssemblyId);
  const edited = await rebuild();
  const redInstances = edited.bodies.filter(body => body.occurrenceInstance.definition.partId === red.id);
  assert.equal(redInstances.length, redQuantity); redInstances.forEach(body => close(body.geometry.volume, 6400, 'Shared edited block'));
  assert.deepEqual(project.resources, originalResources);
  report.checks.directEdit = { operation: 'push-pull', distanceMm: 2, localVolumeMm3: 6400, changedSharedInstances: redQuantity, originalImportedResourcesUnchanged: true };
  apply('component.replace', { occurrenceId: pin.id, definition: { kind: 'part', partId: blue.id } });
  const replaced = project.assemblyDefinitions.find(assembly => assembly.id === rootAssemblyId).occurrences.find(occurrence => occurrence.id === pin.id);
  assert.deepEqual(replaced.baseTransform, originalPin.baseTransform); assert.equal(replaced.id, originalPin.id);
  const replacement = await rebuild();
  assert.equal(replacement.bodies.filter(body => body.occurrenceInstance.definition.partId === blue.id).length, blueQuantity + 1);
  const finalBom = createStudioBom(project);
  assert.deepEqual(finalBom.flatRows.map(row => [row.partNumber, row.quantity]).sort(), expectedFinalBom);
  report.checks.replacement = { occurrenceIdPreserved: true, placementPreserved: true, bom: finalBom.flatRows };
  const clearance = await inspect('clearance', [leftBlock.bodyId, leftBracket.bodyId]);
  assert.equal(clearance.pairs.length, 1); close(clearance.pairs[0].minimumClearanceMm, Math.sqrt(674), 'Post-edit clearance');
  const interference = await inspect('interference');
  assert.equal(interference.bodyCount, expectedBodyCount);
  assert(interference.pairs.every(pair => pair.interferenceVolumeMm3 < 1e-7));
  report.checks.inspection = { clearance: clearance.pairs[0], checkedBodies: interference.bodyCount,
    broadPhasePairs: interference.broadPhasePairs, exactPairClassCount: interference.exactPairClassCount, exactPairs: interference.pairs, noInterference: true };
  record('completeExactInspection');
  apply('drawing.book.initialize', { title: 'Equipment service drawing', templateId: 'iso-a3-landscape', name: 'Service revision A',
    scale: 'fit', views: ['front', 'top', 'right', 'iso'] });
  {
    const drawing = await progressiveRequest({ kind: 'drawing-v5', requestId: 'equipment-drawing-' + ++revision, projectId: project.projectId,
      revision, document: project, views: ['front', 'top', 'right', 'iso'] });
    assert.deepEqual(drawing.errors, []); assert.equal(drawing.manifest.exactProjectionEvidence.kind, 'occt-hlr-exact');
    assert.equal(drawing.manifest.hlrPerformance.placedCompoundEvidence.solidCount, expectedBodyCount);
    assert.deepEqual(drawing.manifest.bom, finalBom.flatRows);
    report.checks.drawingAndBom = await writeDrawingOutput(drawing, finalBom);
  }
  record('completeExactDrawing');
  const persisted = JSON.stringify(project);
  await writeFile(resolve(dirname(reportPath), 'equipment-complete.mcad'), persisted + '\n');
  await kernel.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  project = parseStudioV5Project(persisted); record('freshWorkerReopen');
  const reopened = await rebuild();
  assert.deepEqual(reopened.bodies.filter(body => body.exactBrep).map(body => body.exactBrep), replacement.bodies.filter(body => body.exactBrep).map(body => body.exactBrep));
  assert.deepEqual(createStudioBom(project).flatRows, finalBom.flatRows);
  assert.equal(project.assemblyDefinitions.find(assembly => assembly.id === rootAssemblyId).sectionViews[0].id, 'equipment-section');
  const restoredMeasurement = await inspect('measurements'); close(restoredMeasurement.measurementResults[0].value, Math.sqrt(674), 'Restored clearance');
  assert.equal(new Set(report.states.map(state => state.projectId)).size, 1);
  report.checks.reopen = { sameProjectThroughEveryStage: true, projectSha256: sha256(persisted), exactGeometryUnchanged: true, savedMeasurementMm: restoredMeasurement.measurementResults[0].value };
  await kernel.dispose(); kernel = undefined;
  report.checks.drawingAndBom.outputInspection = await inspectSavedDrawingOutput();
  record('independentOutputReadback');
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
finally { await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), report: reportPath, failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
