import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { prepareStudioV5Project, parseStudioV5Project } from '../src/static/studio-project-v5.js';
import { studioV5CanonicalHash, studioV5RootPart } from '../src/static/studio-v5-runtime-document.js';
import { createStudioAnalyticMateSignature } from '../src/static/studio-analytic-mate-reference.js';
import { TOPOLOGY_BODY_ID, TOPOLOGY_FILLET_ID, TOPOLOGY_EDGE_REFERENCE, AMBIGUOUS_EDGE_SIGNATURE,
  createTopologyPlate, createAmbiguousFilletPlate, topologyPlateVolume } from '../tests/fixtures/topology-lifecycle.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = resolve(root, process.argv[2] || 'reports/topology-lifecycle/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sourcePaths = ['scripts/formcad-topology-lifecycle.mjs', 'tests/fixtures/topology-lifecycle.mjs',
  'src/static/studio-kernel.worker.js', 'src/static/studio-topo-naming.js', 'src/static/studio-topology-reference-resolver.js'];
const report = { schema: 'datumleaf.topology-lifecycle/v1', ok: false,
  verifier: { path: sourcePaths[0], sha256: digest(await readFile(resolve(root, sourcePaths[0]))),
    dependencies: [{ path: sourcePaths[1], sha256: digest(await readFile(resolve(root, sourcePaths[1]))) }] },
  scope: 'T03 production exact-kernel references, hole insertion/deletion and fresh-worker saved-project reopening; browser repair controls require the companion offline test.',
  environment: { platform: process.platform, node: process.version },
  sources: await Promise.all(sourcePaths.map(async path => ({ path, sha256: digest(await readFile(resolve(root, path))) }))),
  wasmSha256: digest(await readFile(resolve(root, 'src/static/vendor/replicad_single.wasm'))), checks: {}, cases: [] };
const close = (actual, expected, label, tolerance = 2e-5) =>
  assert(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance, `${label}: ${actual} differs from ${expected}`);
let kernel, revision = 0, reader;
async function restart() { await kernel?.dispose(); kernel = await createHeadlessKernel(); await kernel.waitForKernel(); }
async function rebuild(document) {
  return kernel.request({ kind: 'rebuild', requestId: 'topology-' + ++revision,
    projectId: document.projectId, revision, document, includeExactBrep: true }, 60000);
}
function reopened(document) {
  const json = JSON.stringify(prepareStudioV5Project(document));
  const result = parseStudioV5Project(json);
  assert.equal(JSON.stringify(result), json);
  assert.equal(studioV5CanonicalHash(result), studioV5CanonicalHash(document));
  return result;
}
async function exactCylinderAxes(brep) {
  if (!reader) {
    const vendor = resolve(root, 'src/static/vendor');
    globalThis.require = createRequire(import.meta.url); globalThis.__dirname = vendor;
    const rc = await import('../src/static/vendor/replicad.module.js');
    const { default: initialize } = await import('../src/static/vendor/replicad-oc.module.js');
    const oc = await initialize({ locateFile: () => resolve(vendor, 'replicad_single.wasm') });
    rc.setOC(oc); reader = { rc, oc };
  }
  const shape = reader.rc.deserializeShape(brep), faces = shape.faces, axes = [];
  try {
    for (const face of faces) if (face.geomType === 'CYLINDRE') {
      const signature = createStudioAnalyticMateSignature(reader.oc, face, value => value);
      axes.push({ axis: signature.a, direction: signature.d, radius: signature.r });
    }
  } finally { for (const face of faces) face.delete(); shape.delete(); }
  return axes;
}
async function verifyPlate(label, document, holes, width = 100) {
  const result = await rebuild(document);
  assert.deepEqual(result.errors, [], label); assert.deepEqual(result.warnings || [], [], label);
  assert.equal(result.effectiveDocumentHash, studioV5CanonicalHash(document));
  assert.equal(result.bodies.length, 1);
  const body = result.bodies[0]; assert.equal(body.bodyId, TOPOLOGY_BODY_ID);
  assert(!body.error && !body.lastValid && body.geometry.valid && body.geometry.brepValid);
  assert.equal(body.geometry.solidCount, 1); assert.equal(body.geometry.faceCount, 7 + holes.length);
  close(body.geometry.volume, topologyPlateVolume(width, holes.length), label + ' volume');
  assert.equal(typeof body.exactBrep, 'string'); assert(body.exactBrep.length > 100);
  const axes = await exactCylinderAxes(body.exactBrep);
  assert.equal(axes.length, 1 + holes.length);
  const fillets = axes.filter(axis => Math.abs(axis.radius - 2) < 1e-8);
  assert.equal(fillets.length, 1); close(fillets[0].axis[0], -width / 2 + 2, label + ' fillet x');
  close(fillets[0].axis[1], -28, label + ' fillet y'); close(Math.abs(fillets[0].direction[2]), 1, label + ' fillet axis');
  const actualHoles = axes.filter(axis => Math.abs(axis.radius - 3) < 1e-8);
  assert.equal(actualHoles.length, holes.length);
  for (const id of holes) {
    const x = id === 'left' ? -20 : 20;
    assert.equal(actualHoles.filter(axis => Math.abs(axis.axis[0] - x) < 1e-8 && Math.abs(axis.axis[1]) < 1e-8).length, 1);
  }
  const feature = studioV5RootPart(document).features.find(feature => feature.id === TOPOLOGY_FILLET_ID);
  assert.deepEqual(feature.edges, [TOPOLOGY_EDGE_REFERENCE], 'Upstream edits may not rewrite the authored reference');
  report.cases.push({ label, width, holes, canonicalHash: result.effectiveDocumentHash,
    exactBrepSha256: digest(body.exactBrep), volumeMm3: body.geometry.volume, expectedVolumeMm3: topologyPlateVolume(width, holes.length),
    filletAxis: fillets[0], holeAxes: actualHoles, authoredReference: feature.edges[0], validSingleSolid: true });
  return body;
}

try {
  await restart();
  const stock = await rebuild(createTopologyPlate()); assert.deepEqual(stock.errors, []);
  const target = stock.bodies[0].mesh.edges.filter(edge => edge.name === TOPOLOGY_EDGE_REFERENCE.name);
  assert.equal(target.length, 1); assert.deepEqual(target[0].sig, TOPOLOGY_EDGE_REFERENCE.sig);
  report.checks.originalUniqueEdge = { name: target[0].name, signature: target[0].sig };
  let first;
  for (const [label, holes] of [['original-fillet', []], ['add-first-upstream-hole', ['left']],
    ['add-second-upstream-hole', ['left', 'right']], ['delete-first-upstream-hole', ['right']], ['delete-all-upstream-holes', []]]) {
    const body = await verifyPlate(label, reopened(createTopologyPlate({ holes, edge: TOPOLOGY_EDGE_REFERENCE })), holes);
    if (!first) first = body;
    if (label === 'delete-all-upstream-holes') assert.equal(body.exactBrep, first.exactBrep);
  }
  const edited = reopened(createTopologyPlate({ width: 120, holes: ['right'], edge: TOPOLOGY_EDGE_REFERENCE }));
  const before = await verifyPlate('width-change-with-stale-signature', edited, ['right'], 120);
  await restart();
  const after = await verifyPlate('fresh-worker-save-reopen', reopened(edited), ['right'], 120);
  assert.equal(after.exactBrep, before.exactBrep);
  report.checks.freshWorkerReopen = { exactBytesEqual: true, canonicalHash: studioV5CanonicalHash(edited) };

  await restart();
  const missingDocument = createTopologyPlate({ edge: { ...TOPOLOGY_EDGE_REFERENCE, name: 'deleted-persistent-edge' } });
  const missing = await rebuild(missingDocument);
  assert.equal(missing.errors.length, 1); assert.equal(missing.errors[0].code, 'TOPOLOGY_REFERENCE_MISSING');
  assert.equal(missing.errors[0].featureId, TOPOLOGY_FILLET_ID);
  assert(missing.bodies.every(body => !body.exactBrep && !body.geometry && !body.lastValid));
  report.checks.noSignatureFallback = { code: missing.errors[0].code, featureId: missing.errors[0].featureId, noPublishedExactBody: true };

  await restart();
  const thin = await rebuild(createAmbiguousFilletPlate()); assert.deepEqual(thin.errors, []);
  const candidates = thin.bodies[0].mesh.edges.filter(edge => Math.abs(edge.sig.l - AMBIGUOUS_EDGE_SIGNATURE.l) < 0.05
    && Math.hypot(...edge.sig.p.map((value, index) => value - AMBIGUOUS_EDGE_SIGNATURE.p[index])) < 0.05);
  assert.equal(candidates.length, 2); assert.notEqual(candidates[0].name, candidates[1].name);
  await restart();
  const ambiguous = await rebuild(reopened(createAmbiguousFilletPlate(AMBIGUOUS_EDGE_SIGNATURE)));
  assert.equal(ambiguous.errors.length, 1); assert.equal(ambiguous.errors[0].code, 'TOPOLOGY_REFERENCE_AMBIGUOUS');
  assert.equal(ambiguous.errors[0].featureId, 'ambiguous-fillet'); assert.match(ambiguous.errors[0].message, /2 edge candidates/);
  assert(ambiguous.bodies.every(body => !body.exactBrep && !body.geometry && !body.lastValid));
  report.checks.ambiguityRefused = { candidateNames: candidates.map(edge => edge.name), authoredSignature: AMBIGUOUS_EDGE_SIGNATURE,
    code: ambiguous.errors[0].code, featureId: ambiguous.errors[0].featureId, noPublishedExactBody: true };
  const fixturePath = resolve(dirname(reportPath), 'topology-two-holes.mcad');
  const ambiguousPath = resolve(dirname(reportPath), 'topology-ambiguous.mcad');
  await writeFile(fixturePath, JSON.stringify(reopened(createTopologyPlate({ holes: ['left', 'right'], edge: TOPOLOGY_EDGE_REFERENCE }))) + '\n');
  await writeFile(ambiguousPath, JSON.stringify(reopened(createAmbiguousFilletPlate(AMBIGUOUS_EDGE_SIGNATURE))) + '\n');
  report.fixtures = { valid: { path: fixturePath, sha256: digest(await readFile(fixturePath)) },
    ambiguous: { path: ambiguousPath, sha256: digest(await readFile(ambiguousPath)) } };
  report.ok = true;
} catch (error) { report.failure = { message: String(error), stack: error?.stack }; }
finally { await kernel?.dispose(); await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ ok: report.ok, report: reportPath, cases: report.cases.map(item => item.label), checks: Object.keys(report.checks), failure: report.failure }, null, 2));
if (!report.ok) process.exitCode = 1;
