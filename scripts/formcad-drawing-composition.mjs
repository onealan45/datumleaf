import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHeadlessKernel } from '../.build/src/headless/kernel-host.js';
import { prepareStudioV5Project } from '../src/static/studio-project-v5.js';
import { applyCadTransaction } from '../src/static/studio-agent-service.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  assert(['--static', '--report', '--compare'].includes(process.argv[index]) && process.argv[index + 1]);
  options[process.argv[index].slice(2)] = process.argv[index + 1];
}
const staticDir = resolve(root, options.static || process.env.PARTMODE_STATIC_DIR || 'src/static');
const reportPath = resolve(root, options.report || 'reports/drawing-composition/report.json');
await mkdir(dirname(reportPath), { recursive: true });
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const bytes = await readFile(resolve(root, 'tests/fixtures/equipment-workflow/equipment-ap242-mm.step'));
const workerSource = await readFile(resolve(staticDir, 'studio-kernel.worker.js'), 'utf8');
const report = {
  schema: 'datumleaf.drawing-composition/v1',
  ok: false,
  sourceSha256: hash(bytes),
  verifier: { path: 'scripts/formcad-drawing-composition.mjs', sha256: hash(await readFile(fileURLToPath(import.meta.url))) },
  environment: {
    platform: process.platform,
    node: process.version,
    workerSha256: hash(workerSource),
    replicadSha256: hash(await readFile(resolve(staticDir, 'vendor/replicad.module.js'))),
    glueSha256: hash(await readFile(resolve(staticDir, 'vendor/replicad-oc.module.js'))),
    wasmSha256: hash(await readFile(resolve(staticDir, 'vendor/replicad_single.wasm'))),
  },
  checks: {},
};

function matrix(x = 0, y = 0, z = 0, degrees = 0) {
  const angle = degrees * Math.PI / 180;
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  return [cosine, sine, 0, 0, -sine, cosine, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}
const red = 'Red block 紅色塊', blue = 'Blue bracket 藍支座', tube = 'Hollow frame tube 空心框架管';
const cases = [
  { id: 'separated-rotated', parts: [red, blue], matrices: [matrix(), matrix(40, 30, 5, 33)], volume: 7536 },
  { id: 'overlapping', parts: [red, red], matrices: [matrix(), matrix(5)], volume: 12000 },
  { id: 'contained', parts: [red, blue], matrices: [matrix(), matrix(1, 4, 7)], volume: 7536 },
  { id: 'coincident', parts: [red, red], matrices: [matrix(), matrix()], volume: 12000 },
  { id: 'touching', parts: [red, red], matrices: [matrix(), matrix(10)], volume: 12000 },
  { id: 'hollow-clearance', parts: [tube, red], matrices: [matrix(), matrix(10, 10, 10)], volume: 78960 },
  { id: 'direct-edit-compound', parts: [red, red], matrices: [matrix(), matrix(40, 30, 5, 33)], volume: 12800, directEdit: true },
];
const edgeClasses = ['visible', 'hidden', 'regularVisible', 'regularHidden', 'tangentVisible', 'tangentHidden'];
const near = (left, right, label) => assert(Number.isFinite(left) && Math.abs(left - right) < 2e-5,
  `${label}: ${left} differs from ${right}`);

async function runCases(sourceDirectory, requireComposition) {
  const kernel = await createHeadlessKernel({ staticDir: sourceDirectory });
  const results = {};
  let revision = 0;
  try {
    await kernel.waitForKernel();
    const imported = await kernel.request({
      kind: 'import-step-v5', requestId: 'composition-import', projectId: 'composition', revision: ++revision,
      filename: 'equipment.step', blob: new Blob([bytes]),
    }, 180000);
    for (const test of cases) {
      const project = structuredClone(imported.project);
      project.assemblyDefinitions = [{
        id: 'composition-assembly', name: 'Exact component composition', parameters: [], mates: [],
        occurrencePatterns: [], explodedViews: [], sectionViews: [], metadata: {}, extensions: {},
        occurrences: test.parts.map((name, index) => ({
          id: 'component-' + index, name: name + ' ' + index,
          definition: { kind: 'part', partId: project.partDefinitions.find((part) => part.name === name).id },
          baseTransform: test.matrices[index], fixed: true, suppressed: false, visible: true,
        })),
      }];
      project.rootDocument = { kind: 'assembly', assemblyId: 'composition-assembly' };
      let document = prepareStudioV5Project(project);
      if (test.directEdit) {
        const part = document.partDefinitions.find(entry => entry.name === red);
        const local = prepareStudioV5Project({ ...document, rootDocument: { kind: 'part', partId: part.id } });
        const built = await kernel.request({ kind: 'rebuild', requestId: 'composition-before-edit',
          projectId: local.projectId, revision: ++revision, document: local }, 180000);
        assert.deepEqual(built.errors, []);
        const body = built.bodies.find(entry => entry.bodyId === part.bodies[0].id);
        const topFaces = body.mesh.topologyFaces.filter(face => face.geomType === 'PLANE'
          && face.sig.n[2] > 0.999 && Math.abs(face.sig.p[2] - 30) < 1e-6);
        assert.equal(topFaces.length, 1);
        const edited = applyCadTransaction(local, { transactionId: 'composition-edit', expectedRevision: 0, atomic: true, label: 'Extend imported block',
          operations: [{ kind: 'directEdit.create', input: { id: 'composition-plane-edit', name: 'Extend imported block',
            operation: 'push-pull', targetBodyId: part.bodies[0].id,
            targetFace: { name: topFaces[0].name, sig: topFaces[0].sig }, distance: 2 } }] });
        document = prepareStudioV5Project({ ...edited.project, rootDocument: project.rootDocument });
      }
      const views = ['front', 'top', 'right', 'iso', {
        id: 'drawing-view-000001', name: 'Oblique', direction: [1 / 3, 2 / 3, -2 / 3],
        xAxis: [2 / Math.sqrt(5), -1 / Math.sqrt(5), 0],
      }];
      const result = await kernel.request({
        kind: 'drawing-v5', requestId: 'composition-' + test.id, projectId: document.projectId,
        revision: ++revision, document, views,
      }, 180000);
      assert.deepEqual(result.errors, [], test.id);
      assert.equal(result.views.length, views.length);
      const evidence = result.manifest.hlrPerformance.placedCompoundEvidence;
      assert(evidence.brepValid);
      near(evidence.volumeMm3, test.volume, test.id + ' summed component volume');
      assert.equal(result.manifest.hlrPerformance.exactBodyInstanceCount, 2);
      if (requireComposition) {
        assert.equal(evidence.composition?.method, 'validated-rigid-solid-composition');
        assert.equal(evidence.composition.checkedMembershipCount, 2);
        assert.equal(evidence.composition.checkedCompoundSourceCount, test.directEdit ? 1 : 0);
      } else assert.equal(evidence.composition, undefined);
      const payload = result.views.map((view) => ({
        view: view.view, viewBox: view.viewBox,
        ...Object.fromEntries(edgeClasses.map((key) => [key, [...view[key]].sort()])),
      }));
      results[test.id] = { evidence, views: payload };
    }
    return results;
  } finally { await kernel.dispose(); }
}

async function verifyCoverageBoundary() {
  const gluePath = resolve(staticDir, 'vendor/replicad-oc.module.js');
  globalThis.require = createRequire(import.meta.url);
  globalThis.__dirname = dirname(gluePath);
  const { default: factory } = await import(pathToFileURL(gluePath).href);
  const oc = await factory({ locateFile: () => resolve(staticDir, 'vendor/replicad_single.wasm') });
  const rc = await import(pathToFileURL(resolve(staticDir, 'vendor/replicad.module.js')).href);
  rc.setOC(oc);
  const start = workerSource.indexOf('function drawingSingleSolid(');
  const end = workerSource.indexOf('function drawingAssemblyShapeEvidence(');
  assert(start >= 0 && end > start);
  const helperSource = workerSource.slice(start, end);
  const { singleSolid, coversRoot } = new Function('rc', 'safeDelete', helperSource
    + '\nreturn { singleSolid: drawingSingleSolid, coversRoot: drawingSolidCoversRoot };')(rc, item => item?.delete());
  const owned = [];
  const own = shape => { owned.push(shape); return shape; };
  const compound = shapes => {
    const builder = new oc.TopoDS_Builder(), value = new oc.TopoDS_Compound();
    try {
      builder.MakeCompound(value);
      for (const shape of shapes) builder.Add(value, shape.wrapped);
      return own(rc.cast(value));
    } finally { value.delete(); builder.delete(); }
  };
  const checks = {};
  try {
    const box = own(rc.drawRectangle(10, 20).sketchOnPlane('XY').extrude(30));
    const other = own(box.clone().translate([40, 0, 0]));
    const faces = box.faces; faces.forEach(own);
    const extraFace = own(faces[0].clone().translate([80, 0, 0]));
    const edge = own(rc.makeLine([90, 0, 0], [100, 0, 0]));
    const vertex = own(rc.makeVertex([110, 0, 0]));
    const single = compound([box]);
    const fixtures = [
      ['solid-root', box, true, true],
      ['compound-single-solid', single, true, true],
      ['nested-compound-single-solid', compound([single]), true, true],
      ['compound-extra-face', compound([box, extraFace]), true, false],
      ['compound-duplicate-owned-face', compound([box, faces[0]]), true, false],
      ['compound-extra-edge', compound([box, edge]), true, false],
      ['compound-extra-vertex', compound([box, vertex]), true, false],
      ['compound-two-solids', compound([box, other]), false, false],
      ['compound-surface-only', compound([extraFace]), false, false],
      ['compound-empty', compound([]), false, false],
    ];
    for (const [name, shape, expectedSingle, expectedCoverage] of fixtures) {
      const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false);
      let solid;
      try {
        const brepValid = analyzer.IsValid_2();
        assert.equal(brepValid, true, name + ' is a valid native topology fixture');
        solid = singleSolid(shape.wrapped);
        assert.equal(Boolean(solid), expectedSingle, name + ' unique solid');
        const completeCoverage = Boolean(solid && coversRoot(shape.wrapped, solid));
        assert.equal(completeCoverage, expectedCoverage, name + ' topology coverage');
        checks[name] = { brepValid, hasExactlyOneSolid: Boolean(solid), completeCoverage };
      } finally { solid?.delete(); analyzer.delete(); }
    }
    return { helperSourceSha256: hash(helperSource), checks };
  } finally { for (const shape of owned.reverse()) shape.delete(); }
}

let oracleDirectory;
try {
  report.coverageBoundary = await verifyCoverageBoundary();
  let baseline;
  if (options.compare) {
    const baselineBytes = await readFile(resolve(root, options.compare));
    const archived = JSON.parse(baselineBytes);
    assert.equal(archived.ok, true, 'whole-compound baseline must have passed');
    baseline = archived.checks;
    report.oracle = { kind: 'archived-whole-compound', sha256: hash(baselineBytes), environment: archived.environment };
  } else {
    const currentCall = "drawingAssemblyShapeEvidence(compound, placed, 'Assembly drawing placed compound', request.onProgress)";
    const originalCall = "drawingShapeEvidence(compound, 'Assembly drawing placed compound')";
    assert.equal(workerSource.split(currentCall).length - 1, 1, 'whole-compound oracle must replace exactly one call');
    const oracleSource = workerSource.replace(currentCall, originalCall);
    oracleDirectory = await mkdtemp(join(tmpdir(), 'datumleaf-drawing-composition-'));
    await cp(staticDir, oracleDirectory, { recursive: true, dereference: true });
    await writeFile(resolve(oracleDirectory, 'studio-kernel.worker.js'), oracleSource);
    report.oracle = {
      kind: 'full-native-compound-analyzer-volume-hlr',
      originalWorkerSha256: hash(workerSource),
      referenceWorkerSha256: hash(oracleSource),
      replacements: [{ from: currentCall, to: originalCall, count: 1 }],
      glueSha256: report.environment.glueSha256,
      wasmSha256: report.environment.wasmSha256,
    };
    baseline = await runCases(oracleDirectory, false);
  }
  const current = await runCases(staticDir, true);
  for (const test of cases) {
    const before = baseline[test.id], after = current[test.id];
    assert(before, test.id + ' baseline');
    for (const key of ['brepValid', 'solidCount', 'faceCount', 'edgeCount']) {
      assert.equal(after.evidence[key], before.evidence[key], test.id + ' ' + key);
    }
    near(after.evidence.volumeMm3, before.evidence.volumeMm3, test.id + ' native volume');
    after.evidence.bounds.flat().forEach((value, index) => near(value, before.evidence.bounds.flat()[index], test.id + ' native bounds'));
    assert.deepEqual(after.views, before.views, test.id + ' exact HLR paths');
    report.checks[test.id] = { ...after, wholeCompoundOracleMatched: true, referenceEvidence: before.evidence };
  }
  report.ok = true;
} catch (error) {
  report.failure = { message: String(error), stack: error.stack };
} finally {
  if (oracleDirectory) await rm(oracleDirectory, { recursive: true, force: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ ok: report.ok, checks: Object.keys(report.checks), failure: report.failure?.message, report: reportPath }));
if (!report.ok) process.exitCode = 1;
