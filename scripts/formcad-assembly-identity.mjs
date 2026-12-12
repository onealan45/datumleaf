import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import * as runtime from '../src/static/studio-v5-runtime-document.js';
import { prepareStudioV5Project, parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { createStudioBom, updateStudioBomDefinition } from '../src/static/studio-bom.js';
import { studioV5TranslationMatrix } from '../src/static/studio-v5-assembly.js';
import { createStandardPartProject } from '../src/static/studio-standard-parts.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = resolve(root, process.argv[2] || 'reports/prd-assembly-identity/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 'datumleaf.prd-assembly-identity/v1', ok: false,
  verifier: { path: 'scripts/formcad-assembly-identity.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) },
  environment: { platform: process.platform, node: process.version }, checks: {} };
let kernel, revision = 0;
const near = (actual, expected) => assert(Math.abs(actual - expected) < 1e-6, `${actual} differs from ${expected}`);
function apply(project, operations) {
  const before = JSON.stringify(project);
  const result = applyCadTransaction(project, { transactionId: `identity-${++revision}`, label: 'Assembly identity acceptance',
    expectedRevision: 0, atomic: true, operations });
  assert.equal(JSON.stringify(project), before);
  return runtime.canonicalStudioV5Project(result.project);
}
function ids(value, result = new Set()) {
  if (Array.isArray(value)) value.forEach((entry) => ids(entry, result));
  else if (value && typeof value === 'object') for (const [key, entry] of Object.entries(value)) {
    if (key === 'id') result.add(entry); else ids(entry, result);
  }
  return result;
}
function editHeight(project, partId, height) {
  const assemblyId = project.rootDocument.assemblyId;
  const featureId = project.partDefinitions.find((part) => part.id === partId).features.find((feature) => feature.type === 'extrude').id;
  return apply(project, [
    { kind: 'document.activate', input: { definition: { kind: 'part', partId } } },
    { kind: 'feature.update', input: { featureId, patch: { h: height } } },
    { kind: 'document.activate', input: { definition: { kind: 'assembly', assemblyId } } },
  ]);
}
async function exact(project, expected, label) {
  const result = await kernel.request({ kind: 'rebuild', requestId: `identity-rebuild-${++revision}`, projectId: project.projectId,
    revision, document: project, includeExactBrep: true }, 180_000);
  assert.deepEqual(result.errors, []); assert.equal(result.bodies.length, 2);
  assert.equal(result.effectiveDocumentHash, runtime.studioV5CanonicalHash(project));
  const bodies = expected.map(({ id, partId, x, width = 12, depth = 8, height }) => {
    const body = result.bodies.find((entry) => entry.occurrenceInstance?.occurrenceId === id);
    assert(body && body.geometry.valid && body.geometry.brepValid && !body.error && !body.lastValid);
    assert.equal(body.geometry.solidCount, 1); assert.equal(body.occurrenceInstance.definition.partId, partId);
    near(body.geometry.volume, width * depth * height);
    body.geometry.bounds.flat().forEach((value, index) => near(value, [x - width / 2, -depth / 2, 0, x + width / 2, depth / 2, height][index]));
    return { occurrenceId: id, partId, volume: body.geometry.volume, bounds: body.geometry.bounds, sourceBodyId: body.sourceBodyId };
  });
  const bom = createStudioBom(project); assert.deepEqual(bom.diagnostics, []);
  report.checks[label] = { bodies, bom: bom.flatRows.map(({ partId, partNumber, name, quantity }) => ({ partId, partNumber, name, quantity })) };
  return result;
}
const expected = (rightPart, rightHeight, leftHeight = 18) => [
  { id: 'instance-left', partId: 'part-moving-block', x: 0, height: leftHeight },
  { id: 'instance-right', partId: rightPart, x: 40, height: rightHeight },
];

try {
  let project = JSON.parse(await readFile(resolve(root, 'tests/assembly-runtime/two-part-constrained.partmode.json'), 'utf8'));
  project.projectId = 'prd-shared-independent'; project.name = 'Shared and independent component identity';
  const assembly = project.assemblyDefinitions[0];
  assembly.mates = []; assembly.occurrencePatterns = [];
  assembly.occurrences = [{ id: 'instance-left', name: 'Left block', definition: { kind: 'part', partId: 'part-moving-block' },
    baseTransform: studioV5TranslationMatrix([0, 0, 0]), fixed: true, visible: true, suppressed: false }];
  project = updateStudioBomDefinition(project, { kind: 'part', id: 'part-moving-block' }, { name: 'Shared block', partNumber: 'BLOCK-001' });
  project = updateStudioBomDefinition(project, { kind: 'part', id: 'part-base-block' }, { partNumber: 'BLOCK-002-COPY-1' });
  project = apply(project, [{ kind: 'component.duplicate', input: { occurrenceId: 'instance-left', id: 'instance-right',
    name: 'Right block', baseTransform: studioV5TranslationMatrix([40, 0, 0]) } }]);
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  await exact(project, expected('part-moving-block', 14, 14), 'linkedInstances');
  project = updateStudioBomDefinition(project, { kind: 'part', id: 'part-moving-block' }, { name: 'Shared block revised', partNumber: 'BLOCK-002' });
  project = editHeight(project, 'part-moving-block', 18);
  await exact(project, expected('part-moving-block', 18), 'sharedNamePnAndDimension');
  const sharedRow = createStudioBom(project).flatRows;
  assert.equal(sharedRow.length, 1); assert.equal(sharedRow[0].quantity, 2);
  assert.equal(sharedRow[0].name, 'Shared block revised'); assert.equal(sharedRow[0].partNumber, 'BLOCK-002');
  const source = project.partDefinitions.find((part) => part.id === 'part-moving-block');
  const sourceIds = ids(source);
  const independent = apply(project, [{ kind: 'component.makeIndependent', input: { occurrenceId: 'instance-right',
    partId: 'part-independent-block', name: 'Independent right block' } }]);
  const copied = independent.partDefinitions.find((part) => part.id === 'part-independent-block');
  assert([...ids(copied)].every((id) => !sourceIds.has(id)), 'Independent definition and all owned IDs must be new');
  assert.equal(copied.metadata.partNumber, 'BLOCK-002-COPY-2', 'Independent PN must be new and avoid existing PN collisions');
  assert.deepEqual(independent.partDefinitions.find((part) => part.id === source.id), source);
  const edited = editHeight(independent, copied.id, 22);
  await exact(edited, expected(copied.id, 22), 'independentDimensionAndBom');
  const rows = createStudioBom(edited).flatRows;
  assert.equal(rows.length, 2); assert(rows.every((row) => row.quantity === 1));
  assert.equal(new Set(rows.map((row) => row.partNumber)).size, 2);
  const saved = JSON.stringify(prepareStudioV5Project(edited));
  const reopened = parseStudioV5Project(saved); assert.equal(JSON.stringify(reopened), saved);
  await writeFile(resolve(dirname(reportPath), 'shared-independent.mcad'), saved + '\n');
  await kernel.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  await exact(reopened, expected(copied.id, 22), 'freshWorkerReopen');
  const beforeOccurrence = reopened.assemblyDefinitions[0].occurrences.find((entry) => entry.id === 'instance-right');
  const replaced = apply(reopened, [{ kind: 'component.replace', input: { occurrenceId: 'instance-right', definition: { kind: 'part', partId: 'part-base-block' } } }]);
  const afterOccurrence = replaced.assemblyDefinitions[0].occurrences.find((entry) => entry.id === 'instance-right');
  assert.equal(afterOccurrence.id, beforeOccurrence.id); assert.deepEqual(afterOccurrence.baseTransform, beforeOccurrence.baseTransform);
  const replacementExpected = expected('part-base-block', 8); replacementExpected[1].width = 20; replacementExpected[1].depth = 10;
  await exact(replaced, replacementExpected, 'replacementPreservesOccurrence');
  await writeFile(resolve(dirname(reportPath), 'replacement.mcad'), JSON.stringify(replaced) + '\n');
  let catalog = createStandardPartProject('iso4017-hex-screw');
  const catalogPart = catalog.partDefinitions[0];
  const configuration = catalog.partConfigurationSets[0].configurations[1];
  const catalogAssembly = structuredClone(assembly);
  catalogAssembly.id = 'catalog-independent-assembly';
  catalogAssembly.occurrences = ['catalog-left', 'catalog-right'].map((id, index) => ({
    id, name: id, definition: { kind: 'part', partId: catalogPart.id }, parameterOverrides: configuration.parameterOverrides,
    baseTransform: studioV5TranslationMatrix([index * 40, 0, 0]), fixed: true, visible: true, suppressed: false,
  }));
  catalog.assemblyDefinitions = [catalogAssembly]; catalog.rootDocument = { kind: 'assembly', assemblyId: catalogAssembly.id };
  catalog = apply(catalog, [{ kind: 'component.makeIndependent', input: { occurrenceId: 'catalog-right', partId: 'catalog-custom-copy' } }]);
  const custom = catalog.partDefinitions.find((part) => part.id === 'catalog-custom-copy');
  assert.equal(custom.metadata.standardPart, false); assert.equal(custom.extensions.standardPartCatalog, undefined);
  const catalogBom = createStudioBom(catalog); assert.deepEqual(catalogBom.diagnostics, []);
  assert.equal(catalogBom.flatRows.length, 2); assert.equal(new Set(catalogBom.flatRows.map((row) => row.partNumber)).size, 2);
  const catalogRebuild = await kernel.request({ kind: 'rebuild', requestId: `identity-catalog-${++revision}`, projectId: catalog.projectId,
    revision, document: catalog }, 180_000);
  assert.deepEqual(catalogRebuild.errors, []); assert.equal(catalogRebuild.bodies.length, 2);
  assert(catalogRebuild.bodies.every((body) => body.geometry.valid && body.geometry.brepValid));
  near(catalogRebuild.bodies[0].geometry.volume, catalogRebuild.bodies[1].geometry.volume);
  report.checks.independentCatalogBecomesCustom = { partNumber: custom.metadata.partNumber,
    preservedConfiguredVolume: catalogRebuild.bodies[0].geometry.volume, catalogIdentityDetached: true };
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
} finally {
  await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
