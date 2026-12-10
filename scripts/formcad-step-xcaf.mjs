import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { parseStudioV5Project, prepareStudioV5Project } from '../src/static/studio-project-v5.js';
import { studioV5CanonicalHash } from '../src/static/studio-v5-runtime-document.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = resolve(root, process.argv[2] || 'reports/step-xcaf/report.json');
const output = dirname(reportPath);
await mkdir(output, { recursive: true });
const sha256 = value => createHash('sha256').update(value).digest('hex');
const staticRoot = resolve(process.env.PARTMODE_STATIC_DIR || resolve(root, 'src/static'));
const kernelInputs = Object.fromEntries(await Promise.all(['replicad-oc.module.js', 'replicad_single.wasm'].map(async name =>
  [name, sha256(await readFile(resolve(staticRoot, 'vendor', name)))])));
const fixtureDirectory = resolve(root, 'tests/fixtures/step-xcaf');
const fixturesBytes = await readFile(resolve(fixtureDirectory, 'fixtures.json'));
const fixtures = JSON.parse(fixturesBytes);
const report = { schema: 'datumleaf.step-xcaf/v1', ok: false,
  verifier: { path: 'scripts/formcad-step-xcaf.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) },
  fixtures: { path: 'tests/fixtures/step-xcaf/fixtures.json', sha256: sha256(fixturesBytes) },
  environment: { platform: process.platform, node: process.version, kernelInputs }, checks: {}, exports: [],
  tolerances: { positionMm: 2e-5, volumeMm3: 2e-5, srgbChannel: 1 / 255 + 1e-6 },
};
const close = (actual, expected, label, tolerance = 2e-5) => assert(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance,
  `${label}: ${actual} differs from ${expected}`);
let kernel, revision = 0;
const saved = project => parseStudioV5Project(JSON.stringify(prepareStudioV5Project(project)));
function appearanceRgb(project, appearanceId) {
  const material = project.materials.find(entry => entry.appearanceId === appearanceId);
  const hex = material?.extensions?.studioAppearance?.baseColor;
  assert(/^#[a-f0-9]{6}$/i.test(hex), `Missing colour ${appearanceId}`);
  return [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
}
function compareColor(project, appearanceId, expected, label) {
  appearanceRgb(project, appearanceId).forEach((value, index) => close(value, expected[index], label + ' colour', report.tolerances.srgbChannel));
}
function inspectProject(project, fixture, label, sourceImport = true) {
  const expected = fixture.graph;
  assert.equal(project.units, 'mm');
  if (sourceImport) {
    assert.equal(project.metadata.importMode, 'external-xcaf-hierarchy');
    assert.equal(project.metadata.sourceUnits, fixture.sourceUnits);
    assert.equal(project.metadata.sourceUnitScaleToMm, fixture.sourceUnits === 'in' ? 25.4 : 1);
  }
  assert.equal(project.name, 'Native machine 原生機構');
  assert.equal(project.partDefinitions.length, 3, 'Three shared local part definitions must remain three');
  assert.equal(project.resources.length, 3, 'Repeated occurrences must not duplicate exact B-rep resources');
  assert.equal(project.assemblyDefinitions.length, 2);
  assert.equal(project.rootDocument.kind, 'assembly');
  const expectedDefinitions = new Map(expected.definitions.map(item => [item.id, item]));
  const actualDefinitions = new Map([...project.partDefinitions, ...project.assemblyDefinitions].map(item => [item.id, item]));
  for (const wanted of expected.definitions) {
    const matches = [...actualDefinitions.values()].filter(item => item.name === wanted.name);
    assert.equal(matches.length, 1, 'A product name must identify its own definition: ' + wanted.name);
    const actual = matches[0];
    if (wanted.kind === 'part') {
      assert.equal(actual.bodies.length, 1);
      assert.equal(actual.features.length, 1);
      assert.equal(actual.features[0].type, 'imported-step');
      assert.equal(actual.extensions.studioImportedStep.sourceXcafDefinition, true);
      compareColor(project, actual.bodies[0].appearanceId, wanted.color, wanted.name);
    } else {
      assert.equal(actual.occurrences.length, wanted.occurrences.length);
      for (const expectedOccurrence of wanted.occurrences) {
        const occurrence = actual.occurrences.find(item => item.name === expectedOccurrence.name);
        assert(occurrence, 'Missing component occurrence ' + expectedOccurrence.name);
        const definition = actualDefinitions.get(occurrence.definition.partId || occurrence.definition.assemblyId);
        assert.equal(definition?.name, expectedDefinitions.get(expectedOccurrence.definition).name);
        occurrence.baseTransform.forEach((value, index) => close(value, expectedOccurrence.transform[index], occurrence.name + ' placement', 2e-9));
        if (expectedOccurrence.color) compareColor(project, occurrence.appearanceOverrideId, expectedOccurrence.color, occurrence.name);
        else assert(!occurrence.appearanceOverrideId, 'A colour override must not be invented');
      }
    }
  }
  const rootAssembly = actualDefinitions.get(project.rootDocument.assemblyId);
  const shared = rootAssembly.occurrences.filter(item => item.name.startsWith('module '));
  assert.equal(shared.length, 2);
  assert.equal(shared[0].definition.assemblyId, shared[1].definition.assemblyId);
  const blockId = project.partDefinitions.find(item => item.name === 'Red block 紅色塊').id;
  assert.equal(rootAssembly.occurrences.find(item => item.name === 'block gold override').definition.partId, blockId);
  assert(project.assemblyDefinitions.find(item => item.id === shared[0].definition.assemblyId).occurrences.some(item => item.definition.partId === blockId));
  report.checks[label] = { parts: 3, assemblies: 2, exactResources: 3, sharedSubassembly: true, sharedPart: true,
    names: [...actualDefinitions.values()].map(item => item.name), sourceUnits: project.metadata.sourceUnits,
    colours: project.materials.map(item => ({ color: item.extensions.studioAppearance.baseColor, opacity: item.extensions.studioAppearance.opacity })) };
}
async function importStep(bytes, filename) {
  const result = await kernel.request({ kind: 'import-step-v5', requestId: `xcaf-import-${++revision}`, projectId: 'xcaf-' + revision,
    revision, blob: new Blob([bytes]), filename }, 180_000);
  assert.equal(result.kind, 'import-result'); assert.equal(result.manifest.exactGeometry, true);
  return saved(result.project);
}
async function rebuild(project, fixture, label) {
  const result = await kernel.request({ kind: 'rebuild', requestId: `xcaf-rebuild-${++revision}`, projectId: project.projectId,
    revision, document: project, includeExactBrep: true }, 180_000);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings || [], []);
  assert.equal(result.effectiveDocumentHash, studioV5CanonicalHash(project));
  assert.equal(result.bodies.length, 6);
  const occurrences = new Map(project.assemblyDefinitions.flatMap(assembly => assembly.occurrences).map(item => [item.id, item]));
  const geometries = [];
  for (const body of result.bodies) {
    const path = body.occurrenceInstance.occurrencePath.map(id => occurrences.get(id)?.name);
    const wanted = fixture.graph.leaves.find(item => JSON.stringify(item.path) === JSON.stringify(path));
    assert(wanted, 'Unexpected expanded body path ' + path.join('/'));
    assert(!body.error && !body.lastValid && body.geometry?.valid && body.geometry.brepValid);
    assert.equal(body.geometry.solidCount, 1);
    close(body.geometry.volume, wanted.geometry.volume, path.join('/') + ' exact volume');
    body.geometry.bounds.flat().forEach((value, index) => close(value, wanted.geometry.bounds.flat()[index], path.join('/') + ' bounds'));
    body.geometry.centerOfMass.forEach((value, index) => close(value, wanted.geometry.center[index], path.join('/') + ' centre'));
    geometries.push({ path, volume: body.geometry.volume, bounds: body.geometry.bounds, valid: true, source: body.sourceKey });
  }
  assert.equal(new Set(result.bodies.map(body => body.sourceKey)).size, 3);
  assert.equal(result.bodies.filter(body => body.exactBrep).length, 3);
  assert.equal(result.bodies.filter(body => body.sharesSourceGeometry).length, 3);
  report.checks[label] = { geometries, exactDefinitions: 3, sharedPlacements: 3 };
  return result;
}
async function exportStep(project, bodyIds, name) {
  const exported = await kernel.request({ kind: 'export-step', requestId: `xcaf-export-${++revision}`, projectId: project.projectId,
    revision, document: project, bodyIds }, 180_000);
  assert.deepEqual(exported.errors, []); assert(exported.blob instanceof Blob);
  const bytes = Buffer.from(await exported.blob.arrayBuffer());
  await writeFile(resolve(output, name + '.step'), bytes);
  return bytes;
}

try {
  kernel = await createHeadlessKernel(); await kernel.waitForKernel();
  for (const fixture of fixtures.cases) {
    const source = await readFile(resolve(fixtureDirectory, fixture.source.name));
    assert.equal(sha256(source), fixture.source.sha256);
    const project = await importStep(source, fixture.source.name);
    inspectProject(project, fixture, fixture.id + '-hierarchy');
    const original = await rebuild(project, fixture, fixture.id + '-geometry');
    if (fixture.id === 'ap214-mm') {
      const red = project.partDefinitions.find(part => part.name === 'Red block 紅色塊');
      const partDocument = saved({ ...project, rootDocument: { kind: 'part', partId: red.id } });
      const solo = await exportStep(partDocument, [red.bodies[0].id], 'single-part');
      const readback = await importStep(solo, 'single-part.step');
      assert.equal(readback.partDefinitions.length, 1); assert.equal(readback.assemblyDefinitions.length, 0);
      assert.equal(readback.partDefinitions[0].name, red.name);
      compareColor(readback, readback.partDefinitions[0].bodies[0].appearanceId, fixture.graph.definitions.find(item => item.name === red.name).color, 'Single part');
      const rootAssembly = project.assemblyDefinitions.find(assembly => assembly.id === project.rootDocument.assemblyId);
      const goldId = rootAssembly.occurrences.find(occurrence => occurrence.name === 'block gold override').id;
      const gold = original.bodies.find(body => body.occurrenceInstance.occurrencePath[0] === goldId);
      const subset = await exportStep(project, [gold.bodyId], 'selected-occurrence');
      const selected = await importStep(subset, 'selected-occurrence.step');
      assert.equal(selected.partDefinitions.length, 1);
      compareColor(selected, selected.partDefinitions[0].bodies[0].appearanceId, fixture.graph.leaves.find(item => item.path[0] === 'block gold override').color, 'Selected occurrence');
      report.checks.singlePartAndSelectedExport = { singlePartSha256: sha256(solo), selectedOccurrenceSha256: sha256(subset), coloursRetained: true };
    }
    await writeFile(resolve(output, fixture.id + '.mcad'), JSON.stringify(project, null, 2) + '\n');
    await kernel.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel();
    const reopened = saved(project);
    inspectProject(reopened, fixture, fixture.id + '-reopen-hierarchy');
    const repeat = await rebuild(reopened, fixture, fixture.id + '-reopen-geometry');
    assert.deepEqual(repeat.bodies.filter(body => body.exactBrep).map(body => sha256(body.exactBrep)), original.bodies.filter(body => body.exactBrep).map(body => sha256(body.exactBrep)));
    const bytes = await exportStep(reopened, repeat.bodies.map(body => body.bodyId), fixture.id);
    report.exports.push({ id: fixture.id, name: fixture.id + '.step', bytes: bytes.length, sha256: sha256(bytes) });
    const readback = await importStep(bytes, fixture.id + '.step');
    inspectProject(readback, fixture, fixture.id + '-step-hierarchy', false);
    await rebuild(readback, fixture, fixture.id + '-step-geometry');
  }
  await assert.rejects(() => importStep(Buffer.from('not a STEP document'), 'broken.step'), /STEP/i);
  const recovered = await importStep(await readFile(resolve(fixtureDirectory, fixtures.cases[0].source.name)), fixtures.cases[0].source.name);
  inspectProject(recovered, fixtures.cases[0], 'validAfterRejectedImport');
  await rebuild(recovered, fixtures.cases[0], 'geometryAfterRejectedImport');
  report.checks.rejectMalformed = { refused: true, subsequentValidImport: true };
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error?.stack };
} finally {
  await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, report: reportPath, checks: Object.keys(report.checks), failure: report.failure?.message }, null, 2));
if (!report.ok) process.exitCode = 1;
