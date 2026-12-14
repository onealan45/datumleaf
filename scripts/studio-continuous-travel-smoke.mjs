import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { travelProject } from '../tests/fixtures/travel.mjs';
import { canonicalStudioV5Project } from '../src/static/studio-v5-runtime-document.js';
import { solveStudioV5Assembly, studioV5TranslationMatrix } from '../src/static/studio-v5-assembly.js';
import { relativeTravelPose, studioTravelDrivers, previewStudioAssemblyDrag } from '../src/static/studio-assembly-drag.js';
import { inspectContinuousTravel } from '../src/static/studio-continuous-travel.js';
import { studioAdvancedMateExtension } from '../src/static/studio-advanced-mates.js';

const [channel = 'chrome', html = 'dist/Datumleaf.html', dir = 'reports/studio6/motion/' + channel] = process.argv.slice(2);
await mkdir(dir, { recursive: true });
const source = JSON.parse(await readFile('tests/assembly-runtime/two-part-constrained.partmode.json', 'utf8'));
const report = { channel, hash: createHash('sha256').update(await readFile(html)).digest('hex'), checks: {}, errors: [] };
const sampleProject = kind => {
  const project = travelProject(source, kind === 'rotation' ? 'revolute' : kind === 'loop' ? 'four-bar' : 'slider');
  project.projectId = 'motion-' + kind;
  project.name = 'Motion ' + kind;
  const assembly = project.assemblyDefinitions[0];
  const [base, moving] = assembly.occurrences;
  const [guide] = assembly.mates;
  if (!['loop', 'limit'].includes(kind)) assembly.mates = [guide];
  if (kind === 'thin') {
    project.partDefinitions[0].features[0].h = 0.08;
    project.partDefinitions[1].features[0].h = 0.05;
  }
  if (kind === 'relative') base.fixed = false;
  if (kind === 'touch' || kind === 'near') {
    const x = kind === 'touch' ? 16 : 16.001;
    moving.baseTransform = studioV5TranslationMatrix([x, 0, 0]);
    project.partDefinitions[0].referenceGeometry.find(ref => ref.id === guide.references[0].ownerId).definition.origin[0] = x;
  }
  if (kind === 'rotation') {
    moving.baseTransform = studioV5TranslationMatrix([-20, 0, 0]);
    guide.references[1].ownerId = 'part-moving-block-axis-20';
    assembly.occurrences.push({ ...base, id: 'stopper', name: 'Stopper', baseTransform: studioV5TranslationMatrix([0, -20, 0]) });
  }
  if (kind === 'sync' || kind === 'coupled') {
    assembly.occurrences.push({ ...moving, id: 'upper', name: 'Upper', baseTransform: studioV5TranslationMatrix([0, 0, 60]) });
    const second = structuredClone(guide);
    second.id = second.name = 'second';
    second.occurrenceIds[1] = second.references[1].occurrencePath[0] = 'upper';
    assembly.mates.push(second);
    if (kind === 'coupled') {
      const references = [guide.references[1], second.references[1]].map((ref, index) => {
        const role = index === 0 ? 'first-axis' : 'second-axis';
        return { ...ref, semanticPath: { role }, signature: { role } };
      });
      assembly.mates.push({ id: 'symmetric', name: 'Opposing slides', kind: 'linear-coupler', occurrenceIds: ['moving', 'upper'],
        references, suppressed: false, extensions: { advancedMate: studioAdvancedMateExtension('linear-coupler', { ratio: -1, offset: 60 }) } });
    }
  }
  return canonicalStudioV5Project(project);
};
const relative = sampleProject('relative');
const driver = studioTravelDrivers(relative.assemblyDefinitions[0])[0];
assert(driver.relative);
const posed = relativeTravelPose(relative, driver, 12);
const transforms = solveStudioV5Assembly(posed, posed.rootDocument.assemblyId).transforms;
assert(Math.abs(transforms.get('moving')[14] - transforms.get('base')[14] - 12) < 1e-5);
assert(transforms.get('base')[14] < 0 && transforms.get('moving')[14] > 0);
const pair = sampleProject('sync');
const local = previewStudioAssemblyDrag(pair, 'moving', studioV5TranslationMatrix([0, 0, 20]));
assert.equal(local.solver.drivenOccurrenceCount, 2);
assert.deepEqual(local.solver.drivenMateIds, ['guide']);
assert.deepEqual(local.affectedOccurrenceIds, ['moving']);
assert.deepEqual(local.project.assemblyDefinitions[0].occurrences[2], pair.assemblyDefinitions[0].occurrences[2]);
assert.deepEqual(local.project.assemblyDefinitions[0].occurrences[0], pair.assemblyDefinitions[0].occurrences[0]);
const duplicate = structuredClone(pair);
const coupled = sampleProject('coupled');
const follower = previewStudioAssemblyDrag(coupled, 'moving', studioV5TranslationMatrix([0, 0, 19]));
assert(Math.abs(follower.occurrenceTransforms.upper[14] - 41) < 1e-6);
duplicate.assemblyDefinitions[0].mates.push({ ...duplicate.assemblyDefinitions[0].mates[0], id: 'redundant' });
assert(solveStudioV5Assembly(duplicate, duplicate.rootDocument.assemblyId).redundantMateIds.includes('redundant'));
assert.throws(() => previewStudioAssemblyDrag(pair, 'moving', studioV5TranslationMatrix([1, 0, 20])), error =>
  error.code === 'ASSEMBLY_DRAG_UNSATISFIED' && error.message.includes('guide') && !error.message.includes('second'));
const axis = { unit: 'mm', start: 0, end: 100, direction: [1, 0, 0] };
const bounds = [[0, 0, 0], [1, 1, 1]];
const exhausted = inspectContinuousTravel({ motion: [axis], solids: [{ axis, bounds }, { bounds }], maxChecks: 2,
  inspect: () => ({ state: 'clearance', minimumClearanceMm: 0.01, interferenceVolumeMm3: 0 }) });
assert.equal(exhausted.state, 'unknown');
const browser = await chromium.launch({ channel, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let page;
try {
  for (const [kind, start, end, expected] of [
    ['thin', -17, 60, 'interference'], ['near', -20, 20, 'clearance'], ['touch', -20, 20, 'contact'],
    ['rotation', 0, 180, 'interference'], ['sync', 0, 40, 'interference'], ['coupled', 0, 40, 'interference'], ['loop', 0, 15, 'unknown'],
    ['limit', 10, 101, 'unknown'], ['initial', 0, 50, 'interference'], ['relative', 0, 12, 'samples'],
  ]) {
    const path = resolve(dir, kind + '.mcad');
    const project = sampleProject(kind);
    await writeFile(path, JSON.stringify(project));
    await page?.context().close();
    page = await browser.newPage({ offline: true, locale: 'zh-TW', viewport: { width: 1366, height: 768 } });
    page.on('pageerror', e => report.errors.push(e.message));
    page.on('request', r => { if (/^https?:/.test(r.url())) report.errors.push(r.url()); });
    await page.goto(pathToFileURL(resolve(html)).href);
    await page.waitForFunction(() => {
      const app = window.__bwStudio;
      return app?.mode().kind === 'idle' && app.documentRevision() > 0 && app.documentRevision() === app.appliedRevision();
    });
    await page.locator('#bw-open-file').setInputFiles(path);
    await page.waitForFunction(id => {
      const s = window.__bwStudio;
      return JSON.parse(s.docJson()).projectId === id && s.mode().kind === 'idle' && s.documentRevision() === s.appliedRevision();
    }, project.projectId);
    const snapshot = () => page.evaluate(() => window.__bwStudio.docJson());
    const original = await snapshot();
    await page.locator('[data-workspace="assembly"]').click();
    await page.locator('#bw-travel-inspection').click();
    const dialog = page.locator('#bw-travel-dialog');
    const field = name => dialog.locator('[name="' + name + '"]');
    if (kind === 'rotation') await field('right').selectOption('stopper:body-base-block');
    const dual = kind === 'sync' || kind === 'coupled';
    if (dual) await field('right').selectOption('upper:body-moving-block');
    await field('start').fill(String(start));
    await field('end').fill(String(end));
    await field('count').fill('2');
    const submit = async () => {
      await dialog.locator('[type="submit"]').click();
      await page.waitForFunction(() => document.querySelector('#bw-travel-results strong') || document.querySelector('#bw-travel-dialog [role="alert"]').textContent);
      assert.equal(await dialog.locator('[role="alert"]').innerText(), '');
      assert.equal(await snapshot(), original);
    };
    if (kind === 'thin' || kind === 'rotation' || kind === 'relative') {
      await submit();
      const states = await dialog.locator('tbody tr').evaluateAll(rows => rows.map(row => row.dataset.state));
      assert.deepEqual(states, kind === 'relative' ? ['interference', 'clearance'] : ['clearance', 'clearance']);
      report.checks[kind + 'Samples'] = states;
      if (kind === 'relative') continue;
    }
    await field('method').selectOption('continuous');
    if (dual) {
      await field('second').selectOption('second');
      await field('secondEnd').fill('-40');
    }
    await submit();
    const summary = dialog.locator('#bw-travel-results strong');
    const state = await summary.getAttribute('data-travel-state');
    report.checks[kind] = { state, label: await summary.innerText(), rows: await dialog.locator('tbody tr').allInnerTexts() };
    console.log(kind, report.checks[kind].label);
    await page.screenshot({ path: resolve(dir, kind + '.png') });
    assert.equal(state, expected);
    if (kind === 'thin' || dual) {
      await summary.locator('button').click();
      await page.waitForFunction(original => window.__bwStudio.docJson() !== original, original);
      const result = JSON.parse(await snapshot()).assemblyDefinitions[0].occurrences;
      const z = result[1].baseTransform[14];
      assert(Math.abs(z - (kind === 'thin' ? -0.05 : 23)) < 1e-4);
      if (dual) assert(Math.abs(result[2].baseTransform[14] - 37) < 1e-4);
      assert.deepEqual(result[0], project.assemblyDefinitions[0].occurrences[0]);
      await page.locator('#bw-undo').click();
      await page.waitForFunction(original => window.__bwStudio.docJson() === original, original);
      report.checks[kind].jump = z;
    }
  }
  assert.deepEqual(report.errors, []);
  report.ok = true;
} finally {
  await writeFile(resolve(dir, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
