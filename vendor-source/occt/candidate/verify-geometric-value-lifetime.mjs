import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const classes = ['gp_Pnt', 'gp_XYZ', 'gp_Trsf', 'gp_Vec', 'gp_Dir', 'gp_Ax1', 'gp_Ax2'];
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const name = process.argv[index], value = process.argv[index + 1];
  assert(['--module', '--wasm', '--report', '--case'].includes(name) && value && !options[name],
    'Usage: node verify-geometric-value-lifetime.mjs --module PATH --wasm PATH --report PATH');
  options[name] = name === '--case' ? value : resolve(value);
}
assert(options['--module'] && options['--wasm'] && options['--report']);
assert(!options['--case'] || classes.includes(options['--case']));
const scriptPath = fileURLToPath(import.meta.url);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const report = { schema: 'datumleaf.geometric-value-lifetime/v1', ok: false,
  moduleSha256: digest(await readFile(options['--module'])), wasmSha256: digest(await readFile(options['--wasm'])),
  verifier: { path: 'vendor-source/occt/candidate/verify-geometric-value-lifetime.mjs', sha256: digest(await readFile(scriptPath)) },
  environment: { platform: process.platform, architecture: process.arch, node: process.version },
  policy: { classes, warmupIterations: 256, measuredIterationsPerMode: 1_000_000, maximumHeapGrowthBytes: 8 * 1024 ** 2,
    modes: ['derived-constructor-control', 'native-getter-value'], freshProcessPerClass: true,
    scope: 'Owned native value lifetime with unchanged mathematical values. This is not T16 performance certification.' },
  cases: [] };
await mkdir(dirname(options['--report']), { recursive: true });

async function oneClass(type) {
  globalThis.require = createRequire(import.meta.url); globalThis.__dirname = dirname(options['--module']);
  const factory = await import(pathToFileURL(options['--module']).href);
  const oc = await factory.default({ locateFile: () => options['--wasm'] });
  const point = new oc.gp_Pnt_3(1, 2, 3), transform = new oc.gp_Trsf_1(), direction = new oc.gp_Dir_4(0, 0, 1);
  const vector = new oc.gp_Vec_4(1, 2, 3), axis1 = new oc.gp_Ax1_2(point, direction), axis2 = new oc.gp_Ax2_3(point, direction);
  const xyz = (object, expected) => { assert.equal(object.X(), expected[0]); assert.equal(object.Y(), expected[1]); assert.equal(object.Z(), expected[2]); };
  const identity = (object) => { for (let row = 1; row <= 3; row++) for (let col = 1; col <= 4; col++) assert.equal(object.Value(row, col), row === col ? 1 : 0); };
  const cases = {
    gp_Pnt: { getter: () => point.Transformed(transform), constructor: () => new oc.gp_Pnt_3(1, 2, 3), check: (p) => xyz(p, [1, 2, 3]), operation: 'gp_Pnt.Transformed(identity)' },
    gp_XYZ: { getter: () => point.XYZ(), constructor: () => new oc.gp_XYZ_2(1, 2, 3), check: (p) => xyz(p, [1, 2, 3]), operation: 'gp_Pnt.XYZ()' },
    gp_Trsf: { getter: () => transform.Inverted(), constructor: () => new oc.gp_Trsf_1(), check: identity, operation: 'gp_Trsf.Inverted()' },
    gp_Vec: { getter: () => vector.Transformed(transform), constructor: () => new oc.gp_Vec_4(1, 2, 3), check: (p) => xyz(p, [1, 2, 3]), operation: 'gp_Vec.Transformed(identity)' },
    gp_Dir: { getter: () => direction.Transformed(transform), constructor: () => new oc.gp_Dir_4(0, 0, 1), check: (p) => xyz(p, [0, 0, 1]), operation: 'gp_Dir.Transformed(identity)' },
    gp_Ax1: { getter: () => axis2.Axis(), constructor: () => new oc.gp_Ax1_2(point, direction), check: (p) => assert.equal(p.IsCoaxial(axis1, 1e-9, 1e-9), true), operation: 'gp_Ax2.Axis()' },
    gp_Ax2: { getter: () => axis2.Transformed(transform), constructor: () => new oc.gp_Ax2_3(point, direction), check: (p) => { assert.equal(p.Angle(axis2), 0); assert.equal(p.IsCoplanar_1(axis2, 1e-9, 1e-9), true); }, operation: 'gp_Ax2.Transformed(identity)' },
  };
  const selected = cases[type], evidence = { class: type, operation: selected.operation, modes: [], sourcesUnchanged: false, ok: false };
  try {
    const first = selected.getter(), alias = first.clone(), partner = selected.getter();
    try {
      assert(first.isAliasOf(alias)); assert.equal(first.isAliasOf(partner), false);
      first.delete(); selected.check(alias);
      alias.delete(); selected.check(partner);
      evidence.cloneAndRetainedPartnerPreserved = true;
    } finally {
      for (const value of [first, alias, partner]) if (!value.isDeleted()) value.delete();
    }
    for (const mode of ['constructor', 'getter']) {
      function once() { const object = selected[mode](); try { selected.check(object); } finally { object.delete(); } }
      for (let index = 0; index < report.policy.warmupIterations; index++) once();
      const baselineHeapBytes = oc.HEAP8.buffer.byteLength, samples = [{ iteration: 0, heapBytes: baselineHeapBytes }];
      const started = performance.now();
      for (let index = 1; index <= report.policy.measuredIterationsPerMode; index++) {
        once();
        if (index % 100_000 === 0) samples.push({ iteration: index, heapBytes: oc.HEAP8.buffer.byteLength });
      }
      const heapGrowthBytes = oc.HEAP8.buffer.byteLength - baselineHeapBytes;
      evidence.modes.push({ mode, baselineHeapBytes, heapGrowthBytes, elapsedMs: performance.now() - started, samples,
        valuesUnchanged: true, withinMemoryBound: heapGrowthBytes <= report.policy.maximumHeapGrowthBytes });
    }
    xyz(point, [1, 2, 3]); xyz(direction, [0, 0, 1]); xyz(vector, [1, 2, 3]); identity(transform);
    const comparisonAxis = axis2.Axis();
    try { assert.equal(axis1.IsCoaxial(comparisonAxis, 1e-9, 1e-9), true); }
    finally { comparisonAxis.delete(); }
    evidence.sourcesUnchanged = true;
    assert(evidence.modes.every((mode) => mode.withinMemoryBound), type + ' owned native values grew beyond the bounded lifetime threshold.');
    evidence.ok = true;
  } catch (error) { evidence.failure = String(error.stack || error); }
  finally { axis2.delete(); axis1.delete(); vector.delete(); direction.delete(); transform.delete(); point.delete(); }
  return evidence;
}

try {
  if (options['--case']) {
    report.cases.push(await oneClass(options['--case']));
  } else {
    const caseDirectory = resolve(dirname(options['--report']), basename(options['--report'], '.json') + '-cases');
    await mkdir(caseDirectory, { recursive: true });
    for (const type of classes) {
      const path = resolve(caseDirectory, type + '.json');
      const child = spawnSync(process.execPath, [scriptPath, '--module', options['--module'], '--wasm', options['--wasm'], '--report', path, '--case', type],
        { encoding: 'utf8', timeout: 60_000, maxBuffer: 1_000_000 });
      let result;
      try { result = JSON.parse(await readFile(path, 'utf8')); }
      catch { throw new Error(type + ' fresh process produced no report: ' + String(child.error || child.stderr || child.stdout)); }
      assert.equal(result.moduleSha256, report.moduleSha256); assert.equal(result.wasmSha256, report.wasmSha256);
      assert.equal(result.verifier.sha256, report.verifier.sha256); assert.equal(result.cases.length, 1);
      report.cases.push({ ...result.cases[0], freshProcess: true, processExitCode: child.status, reportSha256: digest(await readFile(path)) });
    }
  }
  report.ok = report.cases.length === (options['--case'] ? 1 : classes.length) && report.cases.every((entry) => entry.ok && (entry.processExitCode === undefined || entry.processExitCode === 0));
} catch (error) { report.failure = String(error.stack || error); }
finally {
  await writeFile(options['--report'], JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ok: report.ok, cases: report.cases.map((entry) => ({ class: entry.class, ok: entry.ok, growthBytes: entry.modes.map((mode) => mode.heapGrowthBytes) })), report: options['--report'], failure: report.failure }));
  if (!report.ok) process.exitCode = 1;
}
