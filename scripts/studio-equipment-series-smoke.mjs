import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { createAutomationProject, createEquipmentProject, EQUIPMENT_SERIES, equipmentAnalyticVolume } from '../src/static/formcad-equipment.js';
import { STANDARD_PART_FAMILIES } from '../src/static/studio-standard-parts.js';
import { insertFastenerDefinition } from '../src/static/studio-equipment-series.js';
import { createStudioV5ComponentOccurrence } from '../src/static/studio-v5-runtime-document.js';
import { prepareStudioV5Project } from '../src/static/studio-project-v5.js';
import { studioV5MultiplyMatrices, studioV5RotationMatrix, studioV5TranslationMatrix } from '../src/static/studio-v5-assembly.js';
import { resolveStudioV5Datums } from '../src/static/studio-v5-modeling.js';
import { createStudioBom } from '../src/static/studio-bom.js';
import { createExternalHoleProject, externalHoleIds as ids, applyExternalOperations, externalHoleLinkInput } from '../tests/fixtures/external-hole-project.mjs';
import { resolveStudioExternalSketchPart } from '../src/static/studio-external-sketch.js';

const [channel = 'chrome', html = 'dist/Datumleaf.html', dir = 'reports/studio6/motion/series-' + channel] = process.argv.slice(2);
await mkdir(dir, { recursive: true });
const report = { channel, hash: createHash('sha256').update(await readFile(html)).digest('hex'), checks: {}, errors: [] };
const near = (actual, expected) => assert(Math.abs(actual - expected) < 0.00001, actual + ' vs ' + expected);
const full = createAutomationProject();
const motion = full.assemblyDefinitions.find(item => item.id === 'assembly-automation-motion');
const joined = new Set(motion.mates.flatMap(mate => mate.occurrenceIds));
const assembly = { ...motion, occurrences: motion.occurrences.filter(item => joined.has(item.id)) };
const partIds = new Set(assembly.occurrences.map(item => item.definition.partId));
const initial = prepareStudioV5Project({ ...full, partDefinitions: full.partDefinitions.filter(item => partIds.has(item.id)),
  assemblyDefinitions: [assembly], partConfigurationSets: [], rootDocument: { kind: 'assembly', assemblyId: assembly.id }, metadata: {} });
const rail = initial.partDefinitions.find(item => item.extensions?.formcadEquipment?.familyId === 'linear-rail');
const railOccurrence = assembly.occurrences.find(item => item.definition.partId === rail.id);
const fixture = resolve(dir, 'rail.mcad');
await writeFile(fixture, JSON.stringify(initial));
for (const [familyId, specs] of Object.entries(EQUIPMENT_SERIES)) for (const spec of specs) {
  const project = createEquipmentProject(familyId, spec.values);
  const part = project.partDefinitions[0];
  const datums = resolveStudioV5Datums(project, part.id);
  for (const frame of part.referenceGeometry) assert(datums.resolve(frame.id).origin.every(Number.isFinite));
  report.checks[familyId + '/' + spec.id] = { datums: part.referenceGeometry.length, volume: equipmentAnalyticVolume(familyId, spec.values) };
}
let catalogProject = structuredClone(initial);
const sizes = [];
for (const family of STANDARD_PART_FAMILIES) for (const row of family.rows) {
  const selection = insertFastenerDefinition(catalogProject, family.id, row.designation);
  catalogProject = createStudioV5ComponentOccurrence(catalogProject, { ...selection, id: 'size-' + sizes.length, fixed: true });
  sizes.push(row.partNumber);
}
const rows = createStudioBom(catalogProject).flatRows;
assert(sizes.every(pn => rows.some(row => row.partNumber === pn && row.quantity === 1)));
report.checks.catalog = sizes;
const oblique = createExternalHoleProject({ projection: false });
const source = oblique.assemblyDefinitions[0].occurrences[0];
source.baseTransform = studioV5MultiplyMatrices(studioV5TranslationMatrix([100, 20, -40]), studioV5RotationMatrix([1, 0, 0], 30));
const projection = { kind: 'sketch.external.create', input: { ...externalHoleLinkInput(), projectEllipse: true } };
const linked = applyExternalOperations(oblique, [projection]);
function ellipse(project) {
  const part = resolveStudioExternalSketchPart(project, ids.targetPart);
  return part.sketches.find(entry => entry.id === ids.targetSketch).extensions.externalProjectionEvidence.circles[0];
}
near(ellipse(linked).minorRadius, 3 * Math.cos(Math.PI / 6));
const shifted = structuredClone(linked);
shifted.parameters.find(p => p.name === 'rail_hole_x').value = 32;
near(ellipse(shifted).center[0], 52);
const invalid = structuredClone(linked);
invalid.assemblyDefinitions[0].occurrences[0].baseTransform = studioV5RotationMatrix([1, 0, 0], 90);
assert.throws(() => ellipse(invalid), { code: 'EXTERNAL_REFERENCE_DEGENERATE' });
const tilted = resolve(dir, 'oblique.mcad');
await writeFile(tilted, JSON.stringify(oblique));
const browser = await chromium.launch({ channel, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let page;
const doc = () => page.evaluate(() => JSON.parse(window.__bwStudio.docJson()));
const results = () => page.evaluate(() => window.__bwStudio.bodyResults().map(({ geometry, occurrenceInstance, sourceBodyId, lastValid, error }) =>
  ({ part: occurrenceInstance?.definition?.partId, sourceBodyId, valid: geometry?.brepValid && geometry?.valid && !lastValid && !error, bounds: geometry?.bounds, volume: geometry?.volume })));
async function change(action) {
  const before = await page.evaluate(() => window.__bwStudio.documentRevision());
  await action();
  await page.waitForFunction(rev => {
    const app = window.__bwStudio;
    return app.documentRevision() > rev && app.appliedRevision() === app.documentRevision() && app.mode().kind === 'idle';
  }, before);
  assert.deepEqual(await page.evaluate(() => window.__bwStudio.errors()), []);
  assert((await results()).every(item => item.valid));
}
async function open(path) {
  await page?.context().close();
  page = await browser.newPage({ offline: true, locale: 'zh-TW', viewport: { width: 1366, height: 768 } });
  page.on('pageerror', e => report.errors.push(e.message));
  page.on('request', r => { if (/^https?:/.test(r.url())) report.errors.push(r.url()); });
  await page.goto(pathToFileURL(resolve(html)).href);
  await page.waitForFunction(() => {
    const app = window.__bwStudio;
    return app?.mode().kind === 'idle' && app.documentRevision() > 0 && app.documentRevision() === app.appliedRevision();
  });
  await change(() => page.locator('#bw-open-file').setInputFiles(path));
}
const click = selector => page.locator(selector).first().click();
const field = name => page.locator('#bw-v5-command [name="' + name + '"]');
const apply = () => change(() => click('#bw-v5-command-apply'));
const shot = name => page.screenshot({ path: resolve(dir, name + '.png') });
const save = async name => {
  const path = resolve(dir, name + '.mcad');
  const [file] = await Promise.all([page.waitForEvent('download'), click('#bw-save-file')]);
  await file.saveAs(path);
  return path;
};
try {
  await open(fixture);
  const before = (await results()).find(entry => entry.part === rail.id);
  await click('[data-occurrence-id="' + railOccurrence.id + '"] [data-occurrence-action="select"]');
  await click('[data-occurrence-context="variant"]');
  await field('catalogSeries').selectOption('LR25');
  await click('#bw-v5-command details summary');
  await field('catalogMount').selectOption('mount-first');
  await field('catalogModel').fill('TEST-25');
  await click('#bw-v5-command-apply');
  await page.locator('#bw-v5-command-error').filter({ hasText: '來源' }).waitFor();
  assert.equal((await doc()).partDefinitions.find(p => p.id === rail.id).metadata.partNumber, rail.metadata.partNumber);
  await field('catalogSource').fill('Synthetic fixture');
  await field('catalogVersion').fill('A1');
  await shot('series');
  await apply();
  const after = await results();
  const updated = await doc();
  const resized = updated.partDefinitions.find(part => part.id === rail.id);
  assert.deepEqual(updated.assemblyDefinitions[0].mates, initial.assemblyDefinitions[0].mates);
  assert.deepEqual(rail.referenceGeometry, resized.referenceGeometry);
  assert.equal(resized.metadata.properties['安裝參照'], 'mount-first');
  assert.equal(resized.metadata.manufacturerModel, 'TEST-25');
  near(after.find(entry => entry.part === rail.id).volume, equipmentAnalyticVolume('linear-rail', { ...EQUIPMENT_SERIES['linear-rail'][2].values, length: 440 }));
  near(after.find(entry => entry.part !== rail.id).bounds[0][2], 770);
  const frame = resolveStudioV5Datums(updated, rail.id).resolve(resized.referenceGeometry.find(item => item.name === 'mount-first').id);
  near(frame.origin[1], -200);
  report.checks.resize = { before, after, mount: frame.origin };
  await change(() => click('#bw-undo'));
  near((await results()).find(entry => entry.part !== rail.id).bounds[0][2], 765);
  await change(() => click('#bw-redo'));
  for (const [index, family] of STANDARD_PART_FAMILIES.entries()) {
    await click('[data-assembly-command="insert"]:visible');
    await field('definition').selectOption('catalog:' + family.id);
    await field('catalogSize').selectOption(family.rows[1].designation);
    await field('x').fill(String(200 + 100 * index));
    await field('fixed').check();
    await apply();
    const familyId = 'generic-' + family.id;
    await click('[data-assembly-command="insert"]:visible');
    await field('definition').selectOption('equipment:' + familyId);
    const spec = EQUIPMENT_SERIES[familyId][1];
    await field('catalogSeries').selectOption(spec.id);
    await field('x').fill(String(250 + 100 * index));
    await field('fixed').check();
    await apply();
    const generic = (await doc()).partDefinitions.find(item => item.extensions?.formcadEquipment?.familyId === familyId);
    near((await results()).find(item => item.part === generic.id).volume, equipmentAnalyticVolume(familyId, spec.values));
  }
  await open(await save('catalog'));
  const reopened = await doc();
  const bom = createStudioBom(reopened).flatRows;
  assert.equal(bom.length, 8);
  assert(bom.some(row => row.manufacturerModel === 'TEST-25' && row.partNumber.endsWith('LR25')));
  for (const family of STANDARD_PART_FAMILIES) assert(bom.some(row => row.partNumber === family.rows[1].partNumber));
  report.checks.reopened = bom.map(row => row.partNumber);
  await open(tilted);
  await click('#bw-sketch-reuse-open');
  await page.locator('#bw-sketch-external-source').selectOption(JSON.stringify([[ids.sourceOccurrence], ids.sourceFeature]));
  await page.locator('#bw-sketch-external-members').selectOption(['rail-hole-a', 'rail-hole-b']);
  await page.locator('#bw-sketch-external-ellipse').check();
  await change(() => click('#bw-sketch-external-create'));
  await click('#bw-sketch-reuse-cut');
  await field('through').check();
  await apply();
  const cutVolume = async () => (await results()).find(item => item.sourceBodyId === 'body-bracket-base').volume;
  const expected = (120 * 80 - 2 * Math.PI * 9 * Math.cos(Math.PI / 6)) * 6;
  near(await cutVolume(), expected);
  await open(await save('cut'));
  near(await cutVolume(), expected);
  await shot('oblique');
  report.checks.oblique = { expected, actual: await cutVolume() };
  assert.deepEqual(report.errors, []);
  report.ok = true;
  console.log('Verified catalog, datum-driven resize and oblique cut', report.hash);
} finally {
  if (page && !report.ok) {
    await shot('failure');
    console.log((await page.locator('body').innerText()).slice(-700));
  }
  await writeFile(resolve(dir, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
