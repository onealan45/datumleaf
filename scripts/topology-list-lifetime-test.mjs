import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = resolve(root, 'src/static/vendor');
globalThis.require = createRequire(import.meta.url); globalThis.__dirname = vendor;
const rc = await import(pathToFileURL(resolve(vendor, 'replicad.module.js')).href);
const factory = await import(pathToFileURL(resolve(vendor, 'replicad-oc.module.js')).href);
const oc = await factory.default({ locateFile: () => resolve(vendor, 'replicad_single.wasm') }); rc.setOC(oc);
const { createStudioTopoNaming } = await import(pathToFileURL(resolve(root, 'src/static/studio-topo-naming.js')).href);
const topology = createStudioTopoNaming(rc);
const report = { schema: 'datumleaf.topology-list-lifetime/v1', ok: false, cases: [] };
const trackResult = (owner, name) => {
  const original = owner[name]; const entries = []; let deleted = 0;
  owner[name] = function (...args) {
    const value = original.apply(this, args); const release = value.delete.bind(value); let released = false;
    value.delete = () => { assert.equal(released, false, name + ' double delete'); released = true; deleted++; release(); };
    entries.push({ value, released: () => released }); return value;
  };
  return { counts: () => ({ created: entries.length, deleted }), restore: () => { owner[name] = original; for (const entry of entries) if (!entry.released()) entry.value.delete(); } };
};
const listPrototype = oc.TopTools_ListOfShape_1.prototype;
try {
  const box = rc.makeBox([0, 0, 0], [10, 10, 10]);
  const source = new oc.TopTools_ListOfShape_1(); const appended = source.Append_1(box.wrapped);
  const copy = new oc.TopTools_ListOfShape_1(); const assigned = copy.Assign(source);
  try {
    assert.equal(assigned.isAliasOf(copy), false);
    copy.RemoveFirst(); assert.equal(copy.Size(), 0); assert.equal(source.Size(), 1); assert.equal(assigned.Size(), 1);
    assigned.delete(); assert.equal(copy.Size(), 0); assert.equal(source.Size(), 1);
    const raw = source.First_1(); try { assert(raw.IsSame(box.wrapped)); } finally { raw.delete(); }
    report.cases.push({ id: 'assign-returns-independent-list', sourceIntact: true, returnedCopyReleased: true });
  } finally { if (!assigned.isDeleted()) assigned.delete(); appended?.delete(); copy.delete(); source.delete(); box.delete(); }

  for (const injectFailure of [false, true]) {
    const target = rc.makeBox([0, 0, 0], [10, 10, 10]); const tool = rc.makeBox([5, -5, -5], [15, 15, 15]);
    const targetNames = topology.exactFaces(target).map((face, index) => ({ name: 'target:' + index, face }));
    const toolNames = topology.exactFaces(tool).map((face, index) => ({ name: 'tool:' + index, face }));
    const assignedOwners = trackResult(listPrototype, 'Assign'); const rawOwners = trackResult(listPrototype, 'First_1');
    const removeFirst = listPrototype.RemoveFirst;
    if (injectFailure) listPrototype.RemoveFirst = () => { throw new Error('injected-history-drain-failure'); };
    try {
      if (injectFailure) {
        assert.throws(() => topology.booleanWithNames('cut', target, tool, targetNames, toolNames), /injected-history-drain-failure/);
      } else {
        const result = topology.booleanWithNames('cut', target, tool, targetNames, toolNames);
        try {
          const analyzer = new oc.BRepCheck_Analyzer(result.shape.wrapped, true, false);
          try { assert(analyzer.IsValid_2()); } finally { analyzer.delete(); }
          assert(Math.abs(rc.measureVolume(result.shape) - 500) < 1e-9); assert.equal(result.names.length, 6); assert(result.shape.serialize().length > 0);
        } finally { topology.disposeTable(result.names); result.shape.delete(); }
      }
      const assigned = assignedOwners.counts(); const raw = rawOwners.counts(); assert(assigned.created > 0); assert(raw.created > 0);
      assert.equal(assigned.deleted, assigned.created); assert.equal(raw.deleted, raw.created);
      report.cases.push({ id: injectFailure ? 'partial-drain-failure' : 'exact-boolean-history', assigned, raw, ...(injectFailure ? { originalExceptionPreserved: true } : { volumeMm3: 500, validBrep: true, persistentFaces: 6 }) });
    } finally { listPrototype.RemoveFirst = removeFirst; rawOwners.restore(); assignedOwners.restore(); topology.disposeTable(targetNames); topology.disposeTable(toolNames); target.delete(); tool.delete(); }
  }
  report.ok = true;
} catch (error) { report.failure = String(error?.stack || error); throw error; }
finally {
  const output = resolve(root, 'reports/representative-scale/topology-list-lifetime.json'); await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report));
}
