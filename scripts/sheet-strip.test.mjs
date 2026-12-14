import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { createEmptyStudioV5PartProject } from '../src/static/studio-project-v5.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { createStudioSketchDxf } from '../src/static/studio-drawing-dxf.js';
import { planSheetStrip, studioSheetMetalFlatSketch } from '../src/static/studio-sheet-metal.js';
import { sheetStripFromSolid } from '../src/static/studio-sheet-strip.js';

const blank = { origin: [0, 0, 0], length: 80, width: 50, thickness: 2, k: 0.44, stock: 'base', mode: 'manual', table: [], bends: [], left: 0, right: 0, flat: false };
const recipes = {
  plain: blank,
  offset: { ...blank, bends: [[90, 2, 12], [-90, 2, 18]] },
  hem: { ...blank, bends: [[180, 1, 12]] },
  partial: { ...blank, left: 7, right: 9, bends: [[90, 2, 15]] },
  channel: { ...blank, bends: [[65, 2, 20], [70, 3, 10], [-30, 2, 16]] },
};
function change(project, strip, edit = false) {
  return applyCadTransaction(project, {
    transactionId: 'strip-update', label: 'strip', atomic: true, expectedRevision: 0,
    operations: [edit ? { kind: 'sheetMetal.flange.update', input: { featureId: 'strip-main', patch: { strip } } } :
      { kind: 'sheetMetal.flange.create', input: { kind: 'bend-strip', id: 'strip-main', strip } }],
  }).project;
}

test('interpolation requires a bracket at each thickness and disallows extrapolation', () => {
  const strip = { ...recipes.offset, mode: 'interpolate', table: [[1, 1, 0.3], [1, 3, 0.4], [3, 1, 0.5], [3, 3, 0.6]] };
  const plan = planSheetStrip(strip);
  assert(Math.abs(plan.bends[0].k - 0.45) < 1e-9);
  assert(Math.abs(plan.total - 110 - Math.PI * 2.9) < 1e-9);
  assert.throws(() => planSheetStrip({ ...strip, thickness: 4 }), /外推/);
  assert.throws(() => planSheetStrip({ ...strip, mode: 'exact' }), /找不到/);
  assert.throws(() => planSheetStrip({ ...strip, table: strip.table.slice(0, 3) }), /找不到/);
  assert.throws(() => planSheetStrip({ ...strip, left: 25, right: 25 }), /退縮/);
  assert.throws(() => planSheetStrip({ ...strip, stock: 'blank', length: 10 }), /不足/);
});

test('OCCT rebuilds each profile, editable flat and folded forms and conversion candidate', async t => {
  const kernel = await createHeadlessKernel();
  let revision = 0;
  const rebuild = project => kernel.request({
    kind: 'rebuild', requestId: 'sheet-strip-' + ++revision, revision, projectId: project.projectId,
    document: project, includeExactBrep: true,
  }, 90000);
  try {
    await kernel.waitForKernel();
    for (const [name, strip] of Object.entries(recipes)) {
      await t.test(name, async () => {
        const project = change(createEmptyStudioV5PartProject({ projectId: 'strip-' + name }), strip);
        const plan = planSheetStrip(strip);
        const flat = change(project, { ...strip, flat: true }, true);
        const folded = change(JSON.parse(JSON.stringify(flat)), strip, true);
        for (const [source, expected] of [[project, plan.foldedVolume], [flat, plan.flatVolume], [folded, plan.foldedVolume]]) {
          const result = await rebuild(source);
          assert.deepEqual(result.errors, []);
          const body = result.bodies[0];
          assert(body.exactBrep && body.geometry.valid);
          assert.equal(body.geometry.solidCount, 1);
          assert(Math.abs(body.geometry.volume - expected) < 1e-5);
          if (name === 'plain') assert.equal(sheetStripFromSolid(body.geometry).length, 80);
          if (source === project && strip.bends.length) assert.throws(() => sheetStripFromSolid(body.geometry));
        }
        const dxf = createStudioSketchDxf(studioSheetMetalFlatSketch(plan), { bendLines: plan.bendLines });
        assert(dxf.includes('AC1009'));
        assert.equal(plan.bendLines.length, 3 * strip.bends.length);
      });
    }
    const invalid = change(createEmptyStudioV5PartProject({ projectId: 'strip-invalid' }), { ...blank, bends: [[180, 2, 20], [90, 2, 20]] });
    assert((await rebuild(invalid)).errors.length > 0);
  } finally {
    await kernel.dispose();
  }
});
