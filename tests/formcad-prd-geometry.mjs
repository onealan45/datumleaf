// Numeric oracles from MCAD-PRD-v1.0 T01, T07 and T11. These use the same
// OCCT worker as the product, but compare results to independent dimensions
// and closed-form values. They do not certify the browser workflow.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import * as runtime from '../src/static/studio-v5-runtime-document.js';
import * as projects from '../src/static/studio-project-v5.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';
import { createStudioAnalyticMateSignature } from '../src/static/studio-analytic-mate-reference.js';

const evidence = { schema: 'formcad.prd-geometry/v1', assertions: [] };
function close(label, actual, expected, tolerance = 2e-5) {
  assert.ok(Number.isFinite(actual), `${label}: non-finite value ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} ± ${tolerance}; received ${actual}`);
  evidence.assertions.push({ label, actual, expected, tolerance });
}

let serial = 0;
const kernel = await createHeadlessKernel();
await kernel.waitForKernel();

async function request(document, kind, extra = {}) {
  const result = await kernel.request({
    kind, requestId: `formcad-prd-${++serial}`, projectId: document.projectId,
    revision: serial, document, ...extra,
  }, 180_000);
  assert.deepEqual(result.errors ?? [], [], `${kind} returned errors`);
  return result;
}

async function exact(document) {
  const result = await request(document, 'rebuild', { includeExactBrep: true });
  assert.equal(result.kind, 'rebuild-result');
  assert.equal(result.effectiveDocumentHash, runtime.studioV5CanonicalHash(document));
  for (const body of result.bodies ?? []) {
    assert.equal(body.geometry?.brepValid, true, `${body.bodyId} B-rep validity`);
    assert.equal(body.geometry?.valid, true, `${body.bodyId} validity`);
    assert.equal(body.geometry?.solidCount, 1, `${body.bodyId} solid count`);
    assert.ok(!body.error && !body.lastValid, `${body.bodyId} stale or failed geometry`);
  }
  return result;
}

function reopen(document) {
  const saved = JSON.stringify(projects.prepareStudioV5Project(document));
  const reopened = projects.parseStudioV5Project(saved);
  assert.equal(JSON.stringify(reopened), saved, 'canonical project round trip');
  return reopened;
}

let exactReader;
async function verifyHoleEdges(body, width) {
  // Read analytic cylinders from the returned exact B-rep, not the authored
  // sketch expressions or the rounded selectable-display signatures.
  if (!exactReader) {
    const vendor = resolve(dirname(fileURLToPath(import.meta.url)), '../src/static/vendor');
    globalThis.require = createRequire(import.meta.url);
    globalThis.__dirname = vendor;
    const rc = await import('../src/static/vendor/replicad.module.js');
    const factory = await import('../src/static/vendor/replicad-oc.module.js');
    const oc = await factory.default({ locateFile: () => resolve(vendor, 'replicad_single.wasm') });
    rc.setOC(oc);
    exactReader = { rc, oc };
  }
  assert.equal(typeof body.exactBrep, 'string');
  const shape = exactReader.rc.deserializeShape(body.exactBrep);
  const faces = shape.faces;
  const centers = new Map();
  try {
    for (const face of faces) {
      if (face.geomType !== 'CYLINDRE') continue;
      const signature = createStudioAnalyticMateSignature(exactReader.oc, face, value => value);
      close(`T01 width ${width} actual hole radius (mm)`, signature.r, 3);
      close(`T01 width ${width} actual hole axis`, Math.abs(signature.d[2]), 1);
      close(`T01 width ${width} actual hole x edge distance (mm)`, width / 2 - Math.abs(signature.a[0]), 10);
      close(`T01 width ${width} actual hole y edge distance (mm)`, 30 - Math.abs(signature.a[1]), 10);
      const key = signature.a.slice(0, 2).map(value => Math.round(value * 1e8)).join(',');
      centers.set(key, signature.a.slice(0, 2));
    }
    assert.equal(centers.size, 4, 'Four distinct analytic cylindrical hole axes');
    evidence.assertions.push({ label: `T01 width ${width} distinct exact hole centers (mm)`, actual: [...centers.values()] });
  } finally {
    for (const face of faces) face.delete();
    shape.delete();
  }
}

function plate() {
  return runtime.createStudioV5RuntimePartProject({
    projectId: 'formcad-prd-t01', bodyId: 'plate-body', name: 'T01 Mounting plate', units: 'mm',
    parameters: [{ name: 'width', value: 100 }, { name: 'height', value: 60 },
      { name: 'thickness', value: 8 }, { name: 'edge', value: 10 }],
    features: [{
      id: 'plate-extrude', name: 'Plate', type: 'extrude',
      sketch: { z: 0, shapes: [{ id: 'plate-profile', kind: 'rect', x: 0, y: 0, w: 'width', h: 'height' }] },
      h: 'thickness', through: false,
      resultPolicy: { kind: 'new-body', bodyName: 'Mounting plate' }, createdBodyId: 'plate-body',
    }],
  });
}

function withHoles(document) {
  const updated = structuredClone(document);
  const part = runtime.studioV5RootPart(updated);
  part.features.push({
    id: 'plate-holes', name: 'Four diameter 6 holes', type: 'cut',
    sketch: { z: 0, shapes: [
      { id: 'hole-1', kind: 'circle', x: '-width/2+edge', y: '-height/2+edge', r: 3 },
      { id: 'hole-2', kind: 'circle', x: 'width/2-edge', y: '-height/2+edge', r: 3 },
      { id: 'hole-3', kind: 'circle', x: 'width/2-edge', y: 'height/2-edge', r: 3 },
      { id: 'hole-4', kind: 'circle', x: '-width/2+edge', y: 'height/2-edge', r: 3 },
    ] }, h: 'thickness', through: true,
    resultPolicy: { kind: 'subtract', targetBodyIds: ['plate-body'] },
    inputRefs: [], suppressed: false,
  });
  part.featureOrder.push('plate-holes');
  return runtime.prepareStudioV5RuntimeProject(updated);
}

function cubes(offset) {
  const document = runtime.createStudioV5RuntimePartProject({
    projectId: `formcad-prd-t11-${offset}`, name: `T11 Cubes ${offset}`, units: 'mm', parameters: [],
    features: [],
  });
  runtime.studioV5RootPart(document).features = [0, offset].map((x, index) => ({
      id: `cube-${index}`, type: 'extrude', name: `Cube ${index}`,
      sketch: { z: 0, shapes: [{ id: `cube-profile-${index}`, kind: 'rect', x: x + 5, y: 5, w: 10, h: 10 }] },
      h: 10, through: false,
      resultPolicy: { kind: 'new-body', bodyName: `Cube ${index}` }, createdBodyId: `cube-body-${index}`,
    }));
  return runtime.prepareStudioV5RuntimeProject(document);
}

function sheet() {
  const blank = runtime.createStudioV5RuntimePartProject({
    projectId: 'formcad-prd-t07', name: 'T07 Sheet metal', units: 'mm', parameters: [], features: [],
  });
  return applyCadTransaction(blank, {
    transactionId: 'formcad-t07', label: 'PRD sheet fixture', expectedRevision: 0, atomic: true,
    operations: [
      { kind: 'datum.create', input: { id: 'sheet-plane', name: 'Sheet plane', datumKind: 'plane',
        definition: { mode: 'principal', origin: [0, 0, 0], normal: [0, 0, 1], xDirection: [1, 0, 0] } } },
      { kind: 'sketch.profile.create', input: { id: 'sheet-profile', name: 'Base profile', planeDatumId: 'sheet-plane',
        curveKind: 'polyline', points: [[0, 0], [100, 0], [100, 60], [0, 60]] } },
      { kind: 'sheetMetal.flange.create', input: { id: 'sheet-base', name: 'Base', bodyName: 'Folded sheet',
        kind: 'base-flange', profileSketchId: 'sheet-profile', thickness: 1, bendRadius: 2, kFactor: 0.4 } },
      { kind: 'sheetMetal.flange.create', input: { id: 'sheet-edge', kind: 'edge-flange', baseFeatureId: 'sheet-base',
        segmentIndex: 0, side: 'up', bendRadius: 2, flangeLength: 20, kFactor: 0.4 } },
      { kind: 'sheetMetal.flatPattern.create', input: { id: 'sheet-flat', name: 'Flat', bodyName: 'Flat sheet', baseFeatureId: 'sheet-base' } },
    ],
  }).project;
}

try {
  const solidPlate = plate();
  const stock = await exact(solidPlate);
  close('T01 plate volume 100 × 60 × 8 (mm³)', stock.bodies[0].geometry.volume, 48000);
  const drilled = withHoles(solidPlate);
  const drilledResult = await exact(reopen(drilled));
  close('T01 four Ø6 holes (mm³)', drilledResult.bodies[0].geometry.volume, 47095.22131576614);
  await verifyHoleEdges(drilledResult.bodies[0], 100);
  const changed = structuredClone(drilled);
  changed.parameters.find(parameter => parameter.name === 'width').value = 150;
  const changedResult = await exact(reopen(changed));
  close('T01 width edited to 150 (mm³)', changedResult.bodies[0].geometry.volume, 71095.22131576614);
  await verifyHoleEdges(changedResult.bodies[0], 150);
  close('T01 edited width (mm)', changedResult.bodies[0].geometry.bounds[1][0] - changedResult.bodies[0].geometry.bounds[0][0], 150);
  // Ask OCCT for the physical center; a positive/negative formula error that
  // preserves total removed volume would still move the centroid.
  const plateProperties = await request(changed, 'inspect-v5', { mode: 'properties' });
  close('T01 symmetric hole centroid x (mm)', plateProperties.inspection.properties[0].centerOfMassMm[0], 0);
  close('T01 symmetric hole centroid y (mm)', plateProperties.inspection.properties[0].centerOfMassMm[1], 0);

  const sheetProject = reopen(sheet());
  const sheetPart = runtime.studioV5RootPart(sheetProject);
  const bend = sheetPart.features.find(feature => feature.id === 'sheet-edge').extensions.sheetMetal;
  close('T07 bend allowance R2 t1 K0.4 at 90° (mm)', bend.bendAllowance, 3.7699111843077517, 1e-10);
  const sheetResult = await exact(sheetProject);
  const flatId = sheetPart.bodies.find(body => body.createdByFeatureId === 'sheet-flat').id;
  const flat = sheetResult.bodies.find(body => body.bodyId === flatId);
  const folded = sheetResult.bodies.find(body => body.bodyId !== flatId);
  // Separate physical folded volume and neutral-axis developed area oracles.
  close('T07 folded exact volume (mm³)', folded.geometry.volume, 8392.699081698724, 2e-4);
  close('T07 flat exact volume (mm³)', flat.geometry.volume, 8376.991118430776, 2e-4);

  for (const [offset, overlap, clearance] of [[8, 200, 0], [10, 0, 0], [12, 0, 2]]) {
    const fixture = reopen(cubes(offset));
    const rebuilt = await exact(fixture);
    assert.equal(rebuilt.bodies.length, 2);
    for (const body of rebuilt.bodies) close(`T11 offset ${offset} cube ${body.bodyId} volume (mm³)`, body.geometry.volume, 1000);
    const result = await request(fixture, 'inspect-v5', {
      mode: 'clearance', bodyIds: ['cube-body-0', 'cube-body-1'], pairBodyIds: ['cube-body-0', 'cube-body-1'],
    });
    assert.equal(result.inspection.pairs.length, 1, 'one exact pair expected');
    const pair = result.inspection.pairs[0];
    close(`T11 offset ${offset} interference volume (mm³)`, pair.interferenceVolumeMm3, overlap);
    close(`T11 offset ${offset} minimum clearance (mm)`, pair.minimumClearanceMm, clearance);
    const interference = await request(fixture, 'inspect-v5', {
      mode: 'interference', bodyIds: ['cube-body-0', 'cube-body-1'],
    });
    close(`T11 offset ${offset} broad-phase + exact interference (mm³)`,
      interference.inspection.pairs.reduce((sum, item) => sum + item.interferenceVolumeMm3, 0), overlap);
  }
  evidence.result = 'passed';
  evidence.scope = 'exact worker numeric cases; excludes UI, independent CAD exchange and large assemblies';
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await kernel.dispose();
}
